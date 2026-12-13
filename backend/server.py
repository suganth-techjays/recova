"""Recova server: one process, one port.

  /api, /admin             Django REST API (console data, agent tools' database)
  /twilio/voice, /status   Twilio webhooks
  /twilio/stream           Twilio Media Streams <-> Gemini Live (phone calls)
  /ws/browser-call/{id}    browser microphone <-> Gemini Live (demo without a phone)
  /ws/events               live console events
  /mock-lender/...         simulated lender core banking (REST feed + MCP server)
  /                        built React console (frontend/dist)

Run:  venv/bin/python -m uvicorn server:app --host 0.0.0.0 --port 8000
"""
import asyncio
import base64
import contextlib
import html as html_lib
import json
import re
from datetime import timedelta
import logging
import os
from pathlib import Path

from dotenv import load_dotenv

BASE = Path(__file__).resolve().parent
load_dotenv(BASE / ".env")
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django  # noqa: E402

django.setup()

from asgiref.sync import sync_to_async  # noqa: E402
from django.core.asgi import get_asgi_application  # noqa: E402
from django.utils import timezone  # noqa: E402
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse, Response  # noqa: E402

from core import connectors, dialer, live  # noqa: E402
from core.agent.audio import TwilioCodec  # noqa: E402
from core.agent.session import CallSession, Transport  # noqa: E402
from core.models import Call  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("recova.server")
logging.getLogger("twilio.http_client").setLevel(logging.WARNING)
DIST = BASE.parent / "frontend" / "dist"
django_app = get_asgi_application()


@contextlib.asynccontextmanager
async def lifespan(app):
    live.bind_loop(asyncio.get_running_loop())
    task = asyncio.create_task(scheduler())
    log.info("Recova up. PUBLIC_URL=%s", dialer.public_url() or "(not set)")
    yield
    task.cancel()


api = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None)


# -- Scheduler: dials calls when they fall due --------------------------------------
async def scheduler():
    while True:
        try:
            await sync_to_async(run_due_calls, thread_sensitive=False)()
        except Exception:  # noqa: BLE001
            log.exception("scheduler tick failed")
        await asyncio.sleep(10)


def run_due_calls():
    now = timezone.now()
    # App calls nobody answered within 45 seconds become missed calls.
    for call in Call.objects.filter(channel="app", status="ringing",
                                    scheduled_for__lt=now - timedelta(seconds=45)):
        call.status, call.outcome, call.qa_status = "no_answer", "no_answer", "done"
        call.ended_at = now
        call.summary = "Missed call: not answered in the app."
        call.save()
        live.publish_call(call)
    due = Call.objects.filter(status="scheduled", channel="phone", scheduled_for__lte=now) \
        .select_related("borrower")
    for call in due:
        if call.borrower.live_dial:
            if not Call.objects.filter(status__in=Call.ACTIVE).exists():
                log.info("dialling scheduled call %s", call.pk)
                dialer.dial(call)
        elif (now - call.scheduled_for).total_seconds() > 120:
            call.status = "cancelled"
            call.skip_reason = "Demo environment: only verified numbers are dialled live"
            call.save(update_fields=["status", "skip_reason"])
            live.publish_call(call)


# -- Twilio webhooks -------------------------------------------------------------------
def twilio_signature_ok(request: Request, form):
    token = os.environ.get("TWILIO_AUTH_TOKEN")
    base = dialer.public_url()
    if not token or not base:
        return False  # fail closed: Twilio is not configured
    from twilio.request_validator import RequestValidator
    url = base + request.url.path + (f"?{request.url.query}" if request.url.query else "")
    # Pass the form itself (it has getlist) so repeated parameters are signed correctly.
    ok = RequestValidator(token).validate(url, form, request.headers.get("X-Twilio-Signature", ""))
    if not ok:
        log.warning("Twilio signature mismatch on %s; params=%s", url, sorted(form.keys()))
    return ok


def placed_by_us(call_id, form):
    """True when the request names the Twilio call SID we got back when we dialled this call.
    The SID is issued to us by Twilio's API and never shared, so it proves the origin."""
    sid = form.get("CallSid", "")
    return bool(sid) and Call.objects.filter(pk=call_id, provider_sid=sid).exists()


@api.post("/twilio/voice")
async def twilio_voice(request: Request, call_id: int):
    form = await request.form()
    if not (twilio_signature_ok(request, form)
            or await sync_to_async(placed_by_us)(call_id, form)):
        return Response("forbidden", status_code=403)
    ws_url = dialer.public_url().replace("https://", "wss://").replace("http://", "ws://")
    twiml = (f'<?xml version="1.0" encoding="UTF-8"?><Response><Connect>'
             f'<Stream url="{ws_url}/twilio/stream"><Parameter name="call_id" value="{call_id}"/>'
             f'</Stream></Connect></Response>')
    return Response(twiml, media_type="application/xml")


@api.post("/twilio/status")
async def twilio_status(request: Request, call_id: int):
    form = await request.form()
    if not twilio_signature_ok(request, form):
        return Response("forbidden", status_code=403)
    await sync_to_async(dialer.on_status)(call_id, form.get("CallStatus", ""),
                                          form.get("AnsweredBy", ""))
    return Response("ok")


class TwilioTransport(Transport):
    def __init__(self, ws: WebSocket):
        self.ws = ws
        self.codec = TwilioCodec()
        self.stream_sid = None
        self.call_id = None

    async def send_audio(self, pcm24):
        if not self.stream_sid:
            return
        payload = base64.b64encode(self.codec.to_twilio(pcm24)).decode()
        with contextlib.suppress(Exception):
            await self.ws.send_text(json.dumps({"event": "media", "streamSid": self.stream_sid,
                                                "media": {"payload": payload}}))

    async def clear(self):
        self.codec.reset_output()
        with contextlib.suppress(Exception):
            await self.ws.send_text(json.dumps({"event": "clear", "streamSid": self.stream_sid}))

    async def hangup(self):
        call = await sync_to_async(Call.objects.get)(pk=self.call_id)
        await sync_to_async(dialer.hangup)(call)
        with contextlib.suppress(Exception):
            await self.ws.close()


def stream_allowed(call_id, call_sid):
    return bool(call_sid) and Call.objects.filter(
        pk=call_id, channel="phone", provider_sid=call_sid,
        status__in=["queued", "ringing"]).exists()


@api.websocket("/twilio/stream")
async def twilio_stream(ws: WebSocket):
    await ws.accept()
    transport = TwilioTransport(ws)
    session = None
    try:
        while True:
            msg = json.loads(await ws.receive_text())
            event = msg.get("event")
            if event == "start":
                start = msg["start"]
                call_id = int(start.get("customParameters", {}).get("call_id", 0))
                # Only a stream for a phone call we dialled, naming the SID Twilio gave us.
                if not await sync_to_async(stream_allowed)(call_id, start.get("callSid", "")):
                    log.warning("rejected media stream for call %s", call_id)
                    await ws.close(code=4403)
                    return
                transport.stream_sid = start["streamSid"]
                transport.call_id = call_id
                session = CallSession(call_id, transport)
                session.start()
            elif event == "media" and session:
                session.push_audio(transport.codec.to_gemini(
                    base64.b64decode(msg["media"]["payload"])))
            elif event == "stop":
                break
    except WebSocketDisconnect:
        pass
    finally:
        if session:
            await session.stop("phone line closed")


# -- Browser call ---------------------------------------------------------------------
class BrowserTransport(Transport):
    def __init__(self, ws: WebSocket):
        self.ws = ws

    async def send_audio(self, pcm24):
        with contextlib.suppress(Exception):
            await self.ws.send_bytes(pcm24)

    async def clear(self):
        with contextlib.suppress(Exception):
            await self.ws.send_text('{"type":"clear"}')

    async def hangup(self):
        with contextlib.suppress(Exception):
            await self.ws.send_text('{"type":"ended"}')
            await self.ws.close()


@api.websocket("/ws/browser-call/{call_id}")
async def browser_call(ws: WebSocket, call_id: int):
    await ws.accept()
    call = await sync_to_async(Call.objects.filter(pk=call_id).first)()
    if not call or call.status not in ("queued", "scheduled", "ringing"):
        await ws.send_text(json.dumps({"type": "error", "detail": "Call not available."}))
        await ws.close()
        return
    session = CallSession(call_id, BrowserTransport(ws))
    task = session.start()
    try:
        while not session.closed.is_set():
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            if msg.get("bytes"):
                session.push_audio(msg["bytes"])
            elif msg.get("text") and json.loads(msg["text"]).get("type") == "hangup":
                break
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        await session.stop("browser hung up")
        with contextlib.suppress(Exception):
            await asyncio.wait_for(task, timeout=10)


# -- Live events ----------------------------------------------------------------------
@api.websocket("/ws/events")
async def events(ws: WebSocket):
    await ws.accept()
    q = live.subscribe()
    try:
        while True:
            try:
                msg = await asyncio.wait_for(q.get(), timeout=20)
                await ws.send_text(msg)
            except asyncio.TimeoutError:
                await ws.send_text('{"type":"ping"}')
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        live.unsubscribe(q)


# -- Simulated lender ---------------------------------------------------------------------
@api.get("/mock-lender/api/payments")
async def mock_lender_payments():
    return await sync_to_async(connectors.mock_payments)()


@api.post("/mock-lender/mcp")
async def mock_lender_mcp(request: Request):
    return JSONResponse(await sync_to_async(connectors.mock_mcp)(await request.json()))


# -- Access gate (set RECOVA_ACCESS_KEY to require it) -----------------------------------------
ACCESS_KEY = os.environ.get("RECOVA_ACCESS_KEY", "")
OPEN_PATHS = ("/twilio/", "/login", "/healthz", "/favicon.svg")

LOGIN_HTML = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport"
content="width=device-width,initial-scale=1"><title>Recova</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(1200px 600px at 20% 10%,#12304a55,transparent),#07090d;color:#e6edf5;font-family:Inter,system-ui,sans-serif}
form{width:min(380px,90vw);padding:36px;border:1px solid #ffffff14;border-radius:18px;background:#0d1118cc;box-shadow:0 30px 80px #0008}
h1{margin:0 0 4px;font-size:26px;background:linear-gradient(90deg,#2dd4bf,#6366f1);-webkit-background-clip:text;color:transparent}
p{margin:0 0 22px;color:#8b98a9;font-size:14px}input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid #ffffff1f;background:#05070a;color:#e6edf5;font-size:15px}
button{margin-top:14px;width:100%;padding:12px;border:0;border-radius:10px;font-weight:600;font-size:15px;color:#041014;background:linear-gradient(90deg,#2dd4bf,#6366f1);cursor:pointer}
.err{color:#fb7185;font-size:13px;margin-top:10px}</style></head><body><form method="post" action="/login">
<h1>Recova</h1><p>AI collections agent console. Enter the access key.</p>
<input name="key" type="password" placeholder="Access key" autofocus>__ERR__<button>Enter console</button></form></body></html>"""


def _authorised(scope):
    if not ACCESS_KEY:
        return True
    path = scope.get("path", "")
    if path.startswith(OPEN_PATHS):
        return True
    headers = {k.decode().lower(): v.decode() for k, v in scope.get("headers", [])}
    if headers.get("x-recova-key") == ACCESS_KEY:
        return True
    cookies = dict(part.strip().split("=", 1) for part in headers.get("cookie", "").split(";")
                   if "=" in part)
    return cookies.get("recova_key") == ACCESS_KEY


@api.get("/healthz")
async def healthz():
    return {"ok": True}


_SAFE_NEXT = re.compile(r"^/[A-Za-z0-9/_\-]*$")


def _next(value):
    """Only same-site paths like /m or /studio/12; anything else goes to the console."""
    return value if value and _SAFE_NEXT.match(value) and not value.startswith("//") else "/"


@api.get("/login")
async def login_page(next: str = "/"):
    hidden = f'<input type="hidden" name="next" value="{html_lib.escape(_next(next), quote=True)}">'
    return Response(LOGIN_HTML.replace("__ERR__", hidden), media_type="text/html")


@api.post("/login")
async def login(request: Request):
    form = await request.form()
    if ACCESS_KEY and form.get("key") == ACCESS_KEY:
        resp = Response(status_code=303, headers={"Location": _next(form.get("next"))})
        resp.set_cookie("recova_key", ACCESS_KEY, max_age=14 * 86400, httponly=True,
                        secure=request.url.scheme == "https" or bool(dialer.public_url()),
                        samesite="lax")
        return resp
    return Response(LOGIN_HTML.replace("__ERR__", '<div class="err">Wrong key.</div>'),
                    media_type="text/html", status_code=401)


# -- Console (built frontend) ---------------------------------------------------------------
@api.get("/{path:path}")
async def spa(path: str):
    target = (DIST / path).resolve()
    if path and target.is_file() and DIST in target.parents:
        return FileResponse(target)
    index = DIST / "index.html"
    if index.exists():
        return FileResponse(index)
    return JSONResponse({"detail": "Frontend not built. Run npm run build in frontend/."}, 404)


async def app(scope, receive, send):
    path = scope.get("path", "")
    if scope["type"] in ("http", "websocket") and not _authorised(scope):
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 4401})
            return
        if path.startswith(("/api/", "/mock-lender/", "/admin")):
            resp = JSONResponse({"detail": "Access key required."}, status_code=401)
        else:
            resp = Response(status_code=303, headers={"Location": "/login?next=" + path})
        await resp(scope, receive, send)
        return
    if scope["type"] == "http" and (path.startswith("/api/") or path.startswith("/admin")
                                    or path.startswith("/static/")):
        await django_app(scope, receive, send)
    else:
        await api(scope, receive, send)
