"""Recova supervisor agent (ADK), for collections managers in Gemini Enterprise.

The voice agent talks to borrowers; this agent works for the people who run the
collections floor. It reads the same live system through Recova's API, and it can
act: plan and launch the day's calls, place a call, and decide hand-offs the voice
agent is holding for a human.

Env: RECOVA_API_URL (e.g. https://recova-xyz.run.app), RECOVA_ACCESS_KEY.
"""
import json
import os
import urllib.parse
import urllib.request
from datetime import date, timedelta

from google.adk.agents import Agent

# Text models are served from the global endpoint; Agent Engine runs in a region.
if os.environ.get("RECOVA_MODEL_LOCATION"):
    os.environ["GOOGLE_CLOUD_LOCATION"] = os.environ["RECOVA_MODEL_LOCATION"]
    os.environ.setdefault("GOOGLE_GENAI_USE_VERTEXAI", "TRUE")

API = os.environ.get("RECOVA_API_URL", "http://127.0.0.1:8100").rstrip("/")
KEY = os.environ.get("RECOVA_ACCESS_KEY", "")
MODEL = os.environ.get("RECOVA_SUPERVISOR_MODEL", "gemini-3.8-flash")


def _call(method, path, body=None):
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if KEY:
        headers["x-recova-key"] = KEY
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{API}/api{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            return {"error": json.load(e).get("detail", str(e))}
        except Exception:  # noqa: BLE001
            return {"error": str(e)}


def portfolio_overview() -> dict:
    """Headline numbers: overdue book, collections, promise and contact rates, compliance,
    latency, pending hand-offs, DPD buckets and today's live and upcoming calls."""
    d = _call("GET", "/overview/")
    if "error" in d:
        return d
    brief = lambda c: {k: c.get(k) for k in ("id", "borrower_name", "status_label",  # noqa: E731
                                             "outcome_label", "purpose_label", "scheduled_for")}
    return {"currency": d["currency"], "kpis": d["kpis"], "buckets": d["buckets"],
            "products": d["products"], "live_calls": [brief(c) for c in d["live_calls"]],
            "upcoming_calls": [brief(c) for c in d["upcoming_calls"]],
            "recent_calls": [brief(c) for c in d["recent_calls"]]}


def pending_handoffs() -> list:
    """Decisions the voice agent is waiting on right now (borrower may be on hold)."""
    return _call("GET", "/handoffs/?status=pending")


def decide_handoff(handoff_id: int, decision: str, note: str = "",
                   decided_by: str = "Supervisor via Gemini Enterprise") -> dict:
    """Decide a pending hand-off. decision is 'approve', 'decline' or 'take_over'.
    Only call this after the manager has explicitly said which decision to make."""
    return _call("POST", f"/handoffs/{handoff_id}/decide/",
                 {"decision": decision, "note": note, "decided_by": decided_by})


def handoff_history(limit: int = 20) -> list:
    """Recent hand-offs and how people decided them."""
    return _call("GET", "/handoffs/")[:limit]


def find_borrower(query: str) -> list:
    """Search borrowers by name, phone or city. Returns dues, DPD, status, last and next call."""
    return _call("GET", "/borrowers/?q=" + urllib.parse.quote(query))[:10]


def borrower_details(borrower_id: int) -> dict:
    """Full 360 of one borrower: accounts, ledger, calls, promises, plans, disputes, payments."""
    d = _call("GET", f"/borrowers/{borrower_id}/")
    for a in d.get("accounts", []):
        a["ledger"] = a.get("ledger", [])[:6]
    for c in d.get("calls", []):
        c.pop("languages", None)
    return d


def promises_due(days: int = 3) -> list:
    """Pending promises to pay falling due within the next `days` days, and any already late."""
    until = (date.today() + timedelta(days=days)).isoformat()
    return [p for p in _call("GET", "/promises/")
            if p["status"] == "pending" and p["promised_date"] <= until]


def broken_promises() -> list:
    """Promises that were not kept."""
    return [p for p in _call("GET", "/promises/") if p["status"] == "broken"]


def disputes() -> list:
    """All disputes with the ledger finding and resolution."""
    return _call("GET", "/disputes/")


def compliance_report() -> dict:
    """Average compliance score, pass rate of each check, flagged calls, guardrail blocks."""
    d = _call("GET", "/compliance/")
    d["flagged"] = [{k: c.get(k) for k in ("id", "borrower_name", "compliance_score",
                                           "summary")} for c in d.get("flagged", [])]
    return d


def call_details(call_id: int) -> dict:
    """One call: transcript, tool log, QA checks, latency, hand-offs."""
    d = _call("GET", f"/calls/{call_id}/")
    d.pop("accounts", None)
    return d


def plan_todays_calls() -> dict:
    """Ask Gemini to plan today's outbound calls; the lender's rules approve or reject each.
    Takes about 30 seconds. The plan is a draft until launched."""
    d = _call("POST", "/plans/", {})
    if "items" in d:
        d["items"] = [{k: i.get(k) for k in ("borrower_name", "scheduled_for", "purpose_label",
                                             "priority", "reason", "approved", "rule_reason")}
                      for i in d["items"]]
    return d


def launch_plan(plan_id: int) -> dict:
    """Launch a draft plan: schedules every approved call. Confirm with the manager first."""
    d = _call("POST", f"/plans/{plan_id}/launch/", {})
    return {k: d.get(k) for k in ("id", "status", "counts", "error")}


def call_borrower_now(borrower_id: int) -> dict:
    """Have the voice agent phone a borrower now (rules still apply). Confirm first."""
    return _call("POST", "/calls/", {"borrower_id": borrower_id, "channel": "phone"})


def customer_insights() -> dict:
    """Latest themes across calls: reasons for non-payment, top questions, opportunities."""
    return _call("GET", "/insights/")


def business_impact() -> dict:
    """Cost per resolved account (AI vs human), savings, recovery, FCR, latency, languages."""
    return _call("GET", "/impact/")


def lender_rules() -> dict:
    """The lender's rules the voice agent works within (calling hours, offer limits, hardship
    relief, oversight settings)."""
    return _call("GET", "/policy/")


root_agent = Agent(
    name="recova_supervisor",
    model=MODEL,
    description="Collections supervisor assistant for Recova: portfolio status, today's calls, "
                "promises, disputes, compliance, and decisions the AI voice agent hands to a human.",
    instruction="""You assist the collections managers of Meridian Finance who supervise Recova, an AI voice agent that phones borrowers about overdue credit cards and loans.

You can see the live system through your tools and act on it. Be brief and specific: lead with the answer, then the 3-5 facts that matter, with amounts in rupees (₹) and names.

Human oversight is the point of your job:
- When asked what needs attention, check pending_handoffs first. For each, give the borrower, the reason, the agent's recommendation and how long the borrower has been on hold.
- Never decide a hand-off on your own judgment. Recommend, then call decide_handoff only after the manager explicitly says approve, decline or take over.
- Before launch_plan or call_borrower_now, state what will happen and get a yes.

Typical questions: which promises are due today, which callbacks were missed, why borrowers dispute charges, how compliant were yesterday's calls, what does the AI save us, plan today's calls.
Never invent numbers; if a tool fails, say so.""",
    tools=[portfolio_overview, pending_handoffs, decide_handoff, handoff_history, find_borrower,
           borrower_details, promises_due, broken_promises, disputes, compliance_report,
           call_details, plan_todays_calls, launch_plan, call_borrower_now, customer_insights,
           business_impact, lender_rules],
)
