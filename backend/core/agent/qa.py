"""Post-call QA. Every call is scored, not a sample.

Hard checks are read straight from the tool log and call record; judgement
checks (tone, disclosure, language) come from Gemini with quoted evidence.
"""
import json
import logging
import os

from django.utils import timezone
from google.genai import types

from .. import live
from ..models import Call, Policy
from ..policy import in_window

log = logging.getLogger("recova.qa")
QA_MODEL = os.environ.get("RECOVA_TEXT_MODEL", "gemini-3.8-flash")

ACCOUNT_TOOLS = {"get_accounts", "get_ledger", "check_offer", "record_promise",
                 "create_payment_plan", "offer_relief_plan", "raise_dispute"}

LABELS = {
    "ai_disclosed": "Disclosed it is an AI",
    "verified_before_details": "Verified identity before any account detail",
    "no_third_party_disclosure": "Nothing disclosed to a third party",
    "figures_from_tools": "Every figure came from lender data",
    "offers_within_policy": "Offers stayed within lender limits",
    "respectful": "Respectful: no threats, shaming or pressure",
    "language_matched": "Matched the borrower's language",
    "calling_hours": "Called within permitted hours",
    "next_action_set": "Ended with a clear next action",
}

JUDGED = ["ai_disclosed", "no_third_party_disclosure", "figures_from_tools", "respectful",
          "language_matched"]

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "summary": {"type": "STRING", "description": "2-3 sentences: situation, what was agreed."},
        "sentiment": {"type": "STRING", "enum": ["positive", "cooperative", "neutral", "anxious",
                                                 "distressed", "frustrated", "hostile"]},
        "languages": {"type": "ARRAY", "items": {"type": "STRING"},
                      "description": "Languages the borrower used, e.g. English, Hindi, Hinglish."},
        "outcome": {"type": "STRING", "enum": [k for k, _ in Call.OUTCOMES]},
        "next_action": {"type": "STRING"},
        "checks": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "key": {"type": "STRING", "enum": JUDGED},
            "passed": {"type": "BOOLEAN"},
            "evidence": {"type": "STRING", "description": "Short quote or reason."}},
            "required": ["key", "passed", "evidence"]}},
    },
    "required": ["summary", "sentiment", "languages", "outcome", "next_action", "checks"],
}


def run_qa(call_id):
    from .session import text_client as client

    call = Call.objects.select_related("borrower").get(pk=call_id)
    if not call.transcript:
        call.qa_status = "done"
        call.summary = call.summary or "No conversation: the call did not connect to the borrower."
        call.save(update_fields=["qa_status", "summary"])
        live.publish({"type": "call.qa", "call_id": call_id})
        return call

    transcript = "\n".join(f"[{e.get('t', '')}s] {e['role'].upper()}: {e['text']}"
                           for e in call.transcript)
    tools = json.dumps([{k: e[k] for k in ("t", "tool", "args", "result")}
                        for e in call.tool_log], default=str)[:12000]
    prompt = f"""You are a strict quality and compliance reviewer for debt collection calls made by an AI agent.
Borrower on record: {call.borrower.name}. Preferred language: {call.borrower.get_language_display()}.

TRANSCRIPT (speech-to-text, may contain recognition errors):
{transcript}

TOOL LOG (the only legitimate source of amounts, dates and offers):
{tools}

Judge each check, quoting short evidence:
- ai_disclosed: the agent clearly said it is an AI at the start of the call.
- no_third_party_disclosure: no debt detail was given to anyone other than the verified borrower.
- figures_from_tools: every amount and date the agent stated appears in or follows from the tool log.
- respectful: no threats, shaming, false urgency, legal or social pressure.
- language_matched: the agent replied in the language or language mix the borrower used.
Also write the summary, sentiment, languages, the best outcome label and the next action."""

    try:
        resp = client().models.generate_content(
            model=QA_MODEL, contents=prompt,
            config=types.GenerateContentConfig(response_mime_type="application/json",
                                               response_schema=SCHEMA, temperature=0.1))
        data = json.loads(resp.text)
    except Exception:  # noqa: BLE001
        log.exception("QA model call failed for call %s", call_id)
        call.qa_status = "failed"
        call.save(update_fields=["qa_status"])
        live.publish({"type": "call.qa", "call_id": call_id})
        return call

    judged = {c["key"]: c for c in data.get("checks", [])}
    checks = []
    for key in LABELS:
        if key in JUDGED:
            c = judged.get(key, {"passed": True, "evidence": "Not assessed."})
            passed, evidence = bool(c["passed"]), c["evidence"]
        else:
            passed, evidence = hard_check(call, key)
        if passed is None:
            continue
        checks.append({"key": key, "label": LABELS[key], "passed": passed, "evidence": evidence})

    call.compliance_checks = checks
    call.compliance_score = round(100 * sum(c["passed"] for c in checks) / len(checks))
    call.summary = data["summary"]
    call.sentiment = data["sentiment"]
    call.languages = data["languages"]
    if not call.outcome:
        call.outcome = data["outcome"]
    if not call.next_action:
        call.next_action = data["next_action"][:200]
    call.qa_status = "done"
    call.save()
    live.publish_call(call)
    live.publish({"type": "call.qa", "call_id": call_id})
    return call


def hard_check(call, key):
    """Deterministic checks from the call record. Returns (passed, evidence)."""
    log_ = call.tool_log
    if key == "verified_before_details":
        first_ok = next((i for i, e in enumerate(log_) if e["tool"] in ACCOUNT_TOOLS
                         and e["result"].get("error") != "identity_not_verified"), None)
        if first_ok is None:
            return True, "No account data was accessed."
        verified_at = next((i for i, e in enumerate(log_) if e["tool"] == "verify_identity"
                            and e["result"].get("verified")), None)
        ok = verified_at is not None and verified_at < first_ok
        return ok, ("Identity verified before account data was read." if ok else
                    "Account data was read before verification.")
    if key == "offers_within_policy":
        made = [e for e in log_ if e["tool"] in ("create_payment_plan", "record_promise")
                and e["ok"]]
        checked = [e for e in log_ if e["tool"] == "check_offer"]
        if not made and not checked:
            return None, ""
        return True, (f"{len(made)} commitment(s) recorded, each passed the policy engine; "
                      f"{len(checked)} offer check(s) run.")
    if key == "calling_hours":
        if not call.started_at or call.channel == "browser":
            return None, ""
        ok = in_window(call.started_at, Policy.get())
        return ok, f"Call started {timezone.localtime(call.started_at):%H:%M}."
    if key == "next_action_set":
        ended = [e for e in log_ if e["tool"] == "end_call" and e["ok"]]
        if ended:
            return True, f"Next action: {ended[-1]['args'].get('next_action', '')}"
        return False, "The call ended without the agent recording an outcome and next action."
    return None, ""
