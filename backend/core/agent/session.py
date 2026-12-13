"""One live call: bridges an audio transport (Twilio or browser) to Gemini Live.

The session owns the transcript, runs tools in worker threads, streams events to
the console, enforces the call time limit, and hands the call to post-call QA.
"""
import asyncio
import logging
import os
import re
import time

from asgiref.sync import sync_to_async
from django.utils import timezone
from google import genai
from google.genai import types

from .. import live
from ..models import Call, Policy
from .audio import level
from .prompt import opening_cue, system_instruction
from .tools import CallTools, declarations

log = logging.getLogger("recova.session")

LIVE_MODEL = os.environ.get("RECOVA_LIVE_MODEL", "gemini-3.8-live")
VOICE = os.environ.get("RECOVA_VOICE", "Aoede")
DATE_LIKE = re.compile(r"\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|first|second|"
                       r"third|fourth|fifth|tenth|twenty|thirty|nineteen|thousand|"
                       r"[\u0966-\u096F]", re.I)
AI_WORDS = ("ai ", "a.i", "artificial", "एआई", "virtual assistant", "ai assistant", "ai agent")

_client = None
_text_client = None
SESSIONS = {}  # call_id -> CallSession, for hang-up from the API


def client():
    global _client
    if _client is None:
        _client = genai.Client(
            vertexai=True,
            project=os.environ.get("GOOGLE_CLOUD_PROJECT", "recova-hackathon-1212"),
            location=os.environ.get("GOOGLE_CLOUD_LOCATION", "us-central1"))
    return _client


def text_client():
    """Text models (planner, QA) are served from the global endpoint."""
    global _text_client
    if _text_client is None:
        _text_client = genai.Client(
            vertexai=True,
            project=os.environ.get("GOOGLE_CLOUD_PROJECT", "recova-hackathon-1212"),
            location=os.environ.get("RECOVA_TEXT_LOCATION", "global"))
    return _text_client


class Transport:
    """What a session needs from the line it is talking on."""

    async def send_audio(self, pcm24: bytes):
        raise NotImplementedError

    async def clear(self):
        pass

    async def hangup(self):
        pass


class CallSession:
    def __init__(self, call_id: int, transport: Transport):
        self.call_id = call_id
        self.transport = transport
        self.tools = CallTools(call_id)
        self.audio_in = asyncio.Queue(maxsize=200)
        self.buffers = {"agent": "", "borrower": ""}
        self.transcript = []
        self.started = time.monotonic()
        self.ending = False
        self.closed = asyncio.Event()
        self._turn_audio_bytes = 0
        self._turn_audio_start = None
        self._last_level = {"agent": 0.0, "borrower": 0.0}
        self._task = None
        # live measurements
        self.latencies = []
        self.interruptions = 0
        self._noise_floor = 0.2
        self._last_speech = None
        self._borrower_spoke = False
        self._tools_since_speech = False

    # -- public API used by transports --------------------------------------
    def start(self):
        SESSIONS[self.call_id] = self
        self._task = asyncio.create_task(self._run())
        return self._task

    def push_audio(self, pcm16k: bytes):
        if self.closed.is_set():
            return
        try:
            self.audio_in.put_nowait(pcm16k)
        except asyncio.QueueFull:
            pass
        self._track_speech(pcm16k)
        self._level("borrower", pcm16k)

    def _track_speech(self, pcm):
        """End-of-speech tracking for latency, with an adaptive noise floor."""
        lv = level(pcm)
        if lv < self._noise_floor:
            self._noise_floor = 0.7 * self._noise_floor + 0.3 * lv
        else:
            self._noise_floor += (lv - self._noise_floor) * 0.003
        if lv > max(self._noise_floor + 0.14, 0.28):
            self._last_speech = time.monotonic()
            self._borrower_spoke = True
            self._tools_since_speech = False

    async def stop(self, reason="hangup"):
        if self.closed.is_set():
            return
        log.info("call %s stopping: %s", self.call_id, reason)
        self.closed.set()
        await self.audio_in.put(None)
        if self._task and asyncio.current_task() is not self._task:
            try:
                await asyncio.wait_for(asyncio.shield(self._task), timeout=5)
            except (asyncio.TimeoutError, asyncio.CancelledError, Exception):  # noqa: BLE001
                self._task.cancel()

    # -- the call -------------------------------------------------------------
    async def _run(self):
        call = await sync_to_async(self._mark_started)()
        policy = await sync_to_async(Policy.get)()
        instruction = await sync_to_async(system_instruction)(call)
        opening = await sync_to_async(opening_cue)(call)
        config = types.LiveConnectConfig(
            response_modalities=["AUDIO"],
            system_instruction=instruction,
            tools=[types.Tool(function_declarations=[
                types.FunctionDeclaration(**d) if d.get("parameters") else
                types.FunctionDeclaration(name=d["name"], description=d["description"])
                for d in declarations()])],
            speech_config=types.SpeechConfig(voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=VOICE))),
            input_audio_transcription=types.AudioTranscriptionConfig(),
            output_audio_transcription=types.AudioTranscriptionConfig(),
            realtime_input_config=types.RealtimeInputConfig(
                automatic_activity_detection=types.AutomaticActivityDetection(
                    start_of_speech_sensitivity=types.StartSensitivity.START_SENSITIVITY_HIGH,
                    end_of_speech_sensitivity=types.EndSensitivity.END_SENSITIVITY_HIGH,
                    prefix_padding_ms=int(os.environ.get("RECOVA_VAD_PREFIX_MS", "120")),
                    silence_duration_ms=int(os.environ.get("RECOVA_VAD_SILENCE_MS", "450")))),
        )
        watchdog = asyncio.create_task(self._watchdog(policy.max_call_minutes))
        try:
            async with client().aio.live.connect(model=LIVE_MODEL, config=config) as session:
                self.session = session
                await session.send_client_content(
                    turns=types.Content(role="user", parts=[types.Part(text=opening)]),
                    turn_complete=True)
                sender = asyncio.create_task(self._sender(session))
                try:
                    await self._receiver(session)
                finally:
                    sender.cancel()
        except asyncio.CancelledError:
            pass
        except Exception:  # noqa: BLE001
            log.exception("call %s: live session error", self.call_id)
        finally:
            watchdog.cancel()
            self.closed.set()
            self._commit("borrower")
            self._commit("agent")
            await sync_to_async(self._finalize)()
            SESSIONS.pop(self.call_id, None)
            try:
                await self.transport.hangup()
            except Exception:  # noqa: BLE001
                pass
            asyncio.get_running_loop().run_in_executor(None, _run_qa, self.call_id)

    async def _sender(self, session):
        while True:
            chunk = await self.audio_in.get()
            if chunk is None:
                return
            try:
                await session.send_realtime_input(
                    audio=types.Blob(data=chunk, mime_type="audio/pcm;rate=16000"))
            except Exception:  # noqa: BLE001
                log.warning("call %s: audio send failed", self.call_id)
                return

    async def _receiver(self, session):
        while not self.closed.is_set():
            got_any = False
            async for msg in session.receive():
                got_any = True
                if self.closed.is_set():
                    return
                if msg.tool_call:
                    await self._handle_tools(session, msg.tool_call.function_calls)
                sc = msg.server_content
                if not sc:
                    continue
                if sc.input_transcription and sc.input_transcription.text:
                    self._append("borrower", sc.input_transcription.text)
                if sc.output_transcription and sc.output_transcription.text:
                    self._commit("borrower")
                    self._append("agent", sc.output_transcription.text)
                if sc.model_turn:
                    for part in sc.model_turn.parts or []:
                        if part.inline_data and part.inline_data.data:
                            await self._play(part.inline_data.data)
                if sc.interrupted:
                    self.interruptions += 1
                    live.publish({"type": "call.interrupted", "call_id": self.call_id,
                                  "t": self._t()})
                    await self.transport.clear()
                    self._commit("agent")
                    self._reset_turn_audio()
                if sc.turn_complete:
                    self._commit("agent")
                    if self.ending:
                        await self._drain_and_close()
                        return
                    self._reset_turn_audio()
            if not got_any:
                return

    async def _handle_tools(self, session, calls):
        self._tools_since_speech = True
        responses = []
        for fc in calls:
            args = dict(fc.args or {})
            if fc.name == "verify_identity" and not self._borrower_gave_date():
                # Hard guard: never let the model guess a date of birth.
                result = {"ok": False, "error": "The borrower has not said a date of birth yet. "
                          "Ask for it, wait for the answer, then pass exactly what they said. "
                          "Never guess. No attempt was used."}
            else:
                result = await sync_to_async(self.tools.run, thread_sensitive=False)(fc.name,
                                                                                    args)
            entry = {"tool": fc.name, "args": args, "result": result,
                     "ok": result.get("ok", True) is not False, "t": self._t()}
            live.publish({"type": "call.tool", "call_id": self.call_id, "entry": entry})
            if fc.name == "end_call" and result.get("ok"):
                self.ending = True
            if fc.name == "verify_identity" and result.get("verified"):
                await sync_to_async(self._publish_status)()
            responses.append(types.FunctionResponse(id=fc.id, name=fc.name, response=result))
        await session.send_tool_response(function_responses=responses)

    async def _play(self, pcm24):
        if self._turn_audio_start is None:
            now = time.monotonic()
            self._turn_audio_start = now
            if self._borrower_spoke and self._last_speech:
                ms = int((now - self._last_speech) * 1000)
                self._borrower_spoke = False
                if 80 < ms < 10000:
                    entry = {"t": self._t(), "ms": ms, "tools": self._tools_since_speech}
                    self.latencies.append(entry)
                    live.publish({"type": "call.latency", "call_id": self.call_id, **entry})
        self._turn_audio_bytes += len(pcm24)
        self._level("agent", pcm24)
        await self.transport.send_audio(pcm24)

    async def _drain_and_close(self):
        if self._turn_audio_start is not None:
            spoken = self._turn_audio_bytes / 48000
            elapsed = time.monotonic() - self._turn_audio_start
            await asyncio.sleep(min(max(spoken - elapsed, 0) + 0.8, 12))
        self.closed.set()

    def _reset_turn_audio(self):
        self._turn_audio_bytes = 0
        self._turn_audio_start = None

    async def _watchdog(self, minutes):
        try:
            await asyncio.sleep(max(minutes * 60 - 30, 30))
            if not self.closed.is_set() and getattr(self, "session", None):
                await self.session.send_client_content(
                    turns=types.Content(role="user", parts=[types.Part(
                        text="(Time limit reached. Wrap up now: confirm the next step, call "
                             "end_call and say goodbye.)")]), turn_complete=True)
            await asyncio.sleep(45)
            if not self.closed.is_set():
                await self.stop("time limit")
        except asyncio.CancelledError:
            pass

    def _borrower_gave_date(self):
        """Did the borrower say something date-like since the agent last spoke?"""
        said = self.buffers["borrower"]
        for e in reversed(self.transcript):
            if e["role"] != "borrower":
                break
            said = e["text"] + " " + said
        return bool(DATE_LIKE.search(said))

    # -- transcript and levels -------------------------------------------
    def _t(self):
        return round(time.monotonic() - self.started, 1)

    def _append(self, role, text):
        self.buffers[role] += text
        live.publish({"type": "call.transcript", "call_id": self.call_id, "role": role,
                      "text": self.buffers[role].strip(), "t": self._t(), "final": False})

    def _commit(self, role):
        text = " ".join(self.buffers[role].split())
        self.buffers[role] = ""
        if not text:
            return
        entry = {"role": role, "text": text, "t": self._t()}
        self.transcript.append(entry)
        live.publish({"type": "call.transcript", "call_id": self.call_id, **entry, "final": True})
        loop = asyncio.get_running_loop()
        loop.run_in_executor(None, self._save_transcript, list(self.transcript))
        if role == "borrower" and not self.closed.is_set():
            loop.run_in_executor(None, _insight, self.call_id, entry, list(self.transcript[-6:]))

    def _level(self, role, pcm):
        now = time.monotonic()
        if now - self._last_level[role] < 0.12:
            return
        self._last_level[role] = now
        live.publish({"type": "call.level", "call_id": self.call_id, "role": role,
                      "level": round(level(pcm), 2)})

    # -- database (run in threads) ---------------------------------------
    def _mark_started(self):
        call = Call.objects.select_related("borrower").get(pk=self.call_id)
        call.status = "in_progress"
        call.started_at = timezone.now()
        call.save(update_fields=["status", "started_at"])
        live.publish_call(call)
        return call

    def _publish_status(self):
        live.publish_call(Call.objects.get(pk=self.call_id))

    def _save_transcript(self, transcript):
        Call.objects.filter(pk=self.call_id).update(transcript=transcript)

    def _finalize(self):
        call = Call.objects.get(pk=self.call_id)
        call.transcript = self.transcript
        call.ended_at = timezone.now()
        call.status = "completed"
        first_agent = next((e["text"].lower() for e in self.transcript
                            if e["role"] == "agent"), "")
        call.ai_disclosed = any(w in f" {first_agent} " for w in AI_WORDS)
        call.latencies = self.latencies
        call.interruptions = self.interruptions
        spoke = any(e["role"] == "borrower" for e in self.transcript)
        if not call.outcome and not spoke:
            call.outcome = "no_answer"
        call.save()
        live.publish_call(call)


def _run_qa(call_id):
    from .qa import run_qa
    try:
        run_qa(call_id)
    except Exception:  # noqa: BLE001
        log.exception("QA failed for call %s", call_id)


INSIGHT_MODEL = os.environ.get("RECOVA_INSIGHT_MODEL", "gemini-3.5-flash-lite")
INTENTS = {
    "confirm_identity": "Confirming identity", "ask_amount": "Asking what is due",
    "question_charge": "Asking about a charge", "dispute_charge": "Disputing a charge",
    "already_paid": "Says already paid", "promise_to_pay": "Committing to pay",
    "request_plan": "Asking for a plan", "hardship": "Reporting hardship",
    "request_callback": "Asking for a callback", "request_human": "Asking for a person",
    "refuse": "Refusing to pay", "complaint": "Complaint", "wrong_person": "Wrong person",
    "small_talk": "Small talk", "other": "Other",
}
INSIGHT_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "intent": {"type": "STRING", "enum": list(INTENTS)},
        "sentiment": {"type": "STRING", "enum": ["positive", "cooperative", "neutral", "anxious",
                                                 "distressed", "frustrated", "hostile"]},
        "language": {"type": "STRING", "description": "e.g. English, Hindi, Hinglish, Tamil, Tanglish"},
        "entities": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "type": {"type": "STRING", "enum": ["amount", "date", "time", "account", "person",
                                               "place", "reason"]},
            "value": {"type": "STRING"}}, "required": ["type", "value"]}},
        "guidance": {"type": "STRING",
                     "description": "One short next-best action for a supervisor watching live."},
    },
    "required": ["intent", "sentiment", "language", "entities", "guidance"],
}


def _insight(call_id, entry, recent):
    """Understand one borrower utterance as it lands: intent, sentiment, language, entities."""
    import json

    from django.db import transaction
    try:
        context = "\n".join(f"{e['role']}: {e['text']}" for e in recent)
        resp = text_client().models.generate_content(
            model=INSIGHT_MODEL,
            contents=f"Debt collection call, recent lines:\n{context}\n\nAnalyse the LAST "
                     f"borrower line: \"{entry['text']}\"",
            config=types.GenerateContentConfig(response_mime_type="application/json",
                                               response_schema=INSIGHT_SCHEMA, temperature=0))
        data = json.loads(resp.text)
    except Exception:  # noqa: BLE001
        log.warning("insight failed for call %s", call_id)
        return
    insight = {"t": entry["t"], "text": entry["text"], **data,
               "intent_label": INTENTS.get(data.get("intent"), "Other")}
    with transaction.atomic():
        call = Call.objects.select_for_update().get(pk=call_id)
        call.insights = call.insights + [insight]
        langs = list(dict.fromkeys(call.languages + [data.get("language", "")]))
        call.languages = [x for x in langs if x]
        call.save(update_fields=["insights", "languages"])
    live.publish({"type": "call.insight", "call_id": call_id, "insight": insight})
