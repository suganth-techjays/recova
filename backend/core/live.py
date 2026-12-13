"""In-process pub/sub for live console events (transcripts, tool calls, status).

`publish` is safe to call from any thread; subscribers are asyncio queues owned
by the event loop that serves the /ws/events WebSocket.
"""
import asyncio
import json

_loop = None
_subscribers = set()


def bind_loop(loop):
    global _loop
    _loop = loop


def subscribe():
    q = asyncio.Queue(maxsize=500)
    _subscribers.add(q)
    return q


def unsubscribe(q):
    _subscribers.discard(q)


def _fanout(message):
    for q in list(_subscribers):
        try:
            q.put_nowait(message)
        except asyncio.QueueFull:
            pass


def publish(event):
    if _loop is None:
        return
    message = json.dumps(event, default=str)
    try:
        running = asyncio.get_running_loop()
    except RuntimeError:
        running = None
    if running is _loop:
        _fanout(message)
    else:
        _loop.call_soon_threadsafe(_fanout, message)


def publish_call(call):
    """Push a call's current summary to every console."""
    from .serializers import CallSummarySerializer
    publish({"type": "call.status", "call": CallSummarySerializer(call).data})


def publish_handoff(handoff, event="handoff.updated"):
    from .serializers import HandoffSerializer
    publish({"type": event, "handoff": HandoffSerializer(handoff).data})
