"""Outbound dialling through Twilio Programmable Voice.

When the borrower answers, Twilio fetches /twilio/voice, which connects the call
audio to our Media Streams WebSocket and the Gemini Live agent.
"""
import logging
import os

from django.utils import timezone

from . import live
from .models import Call
from .policy import contact_block_reason

log = logging.getLogger("recova.dialer")


def public_url():
    return os.environ.get("PUBLIC_URL", "").rstrip("/")


def twilio_client():
    from twilio.rest import Client
    return Client(os.environ["ACCOUNT_SID"], os.environ["TWILIO_AUTH_TOKEN"])


def dial(call: Call, enforce_rules=True):
    """Place the call. Returns the call; on failure its status says why."""
    borrower = call.borrower
    if enforce_rules:
        block = contact_block_reason(borrower, exclude_call_id=call.pk)
        if block:
            call.status, call.skip_reason = "skipped", block
            call.save(update_fields=["status", "skip_reason"])
            live.publish_call(call)
            return call
    base = public_url()
    if not base:
        call.status, call.skip_reason = "failed", "PUBLIC_URL is not set; Twilio cannot reach us."
        call.save(update_fields=["status", "skip_reason"])
        live.publish_call(call)
        return call
    core = dict(to=borrower.phone, from_=os.environ["TWILIO_PHONE_NUMBER"],
                url=f"{base}/twilio/voice?call_id={call.pk}")
    status = dict(status_callback=f"{base}/twilio/status?call_id={call.pk}")
    # Trial accounts refuse some optional parameters, so fall back to fewer.
    attempts = [{**core, **status, "time_limit": 600,
                 "status_callback_event": ["initiated", "ringing", "answered", "completed"]},
                {**core, **status}, core]
    tw, exc = None, None
    for params in attempts:
        try:
            tw = twilio_client().calls.create(**params)
            break
        except Exception as e:  # noqa: BLE001
            exc = e
            if "disallowed parameters" not in str(e).lower():
                break
    try:
        if tw is None:
            raise exc
    except Exception as exc:  # noqa: BLE001
        log.exception("Twilio dial failed for call %s", call.pk)
        call.status, call.skip_reason = "failed", f"Twilio: {str(exc)[:150]}"
        call.save(update_fields=["status", "skip_reason"])
        live.publish_call(call)
        return call
    call.provider_sid = tw.sid
    call.status = "queued"
    call.scheduled_for = timezone.now()
    call.save(update_fields=["provider_sid", "status", "scheduled_for"])
    live.publish_call(call)
    return call


def hangup(call: Call):
    if call.provider_sid and call.channel == "phone":
        try:
            twilio_client().calls(call.provider_sid).update(status="completed")
        except Exception:  # noqa: BLE001
            log.warning("Twilio hang-up failed for %s", call.provider_sid)


TWILIO_STATUS = {"queued": "queued", "initiated": "queued", "ringing": "ringing",
                 "in-progress": "in_progress", "busy": "busy", "no-answer": "no_answer",
                 "failed": "failed", "canceled": "cancelled"}


def on_status(call_id, twilio_status, answered_by=""):
    call = Call.objects.filter(pk=call_id).first()
    if not call:
        return
    if twilio_status == "completed":
        if call.status in ("queued", "ringing"):
            call.status = "no_answer"
            call.outcome = call.outcome or "no_answer"
            call.ended_at = timezone.now()
            call.qa_status = "done"
            call.save()
            live.publish_call(call)
        return
    new = TWILIO_STATUS.get(twilio_status)
    if new in ("busy", "no_answer", "failed", "cancelled"):
        call.status = new
        call.outcome = call.outcome or ("no_answer" if new != "failed" else "")
        call.ended_at = timezone.now()
        call.qa_status = "done"
        call.save()
        live.publish_call(call)
    elif new and call.status in ("queued", "ringing", "scheduled") and new != "in_progress":
        call.status = new
        call.save(update_fields=["status"])
        live.publish_call(call)
