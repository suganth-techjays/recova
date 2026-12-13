"""Campaign planner. Gemini proposes the day's calls; the rules approve each one.

Callbacks the borrower asked for are fixed: they go into the plan before Gemini
sees it, and Gemini cannot move them. If Gemini is unavailable, a rule-based
plan is produced instead.
"""
import json
import logging
import os
from collections import Counter
from datetime import datetime, timedelta

from django.db import transaction
from django.utils import timezone
from google.genai import types

from ..models import Borrower, CampaignPlan, Call, PlanItem, Policy
from ..policy import contact_block_reason, local, nearest_allowed_time, parse_local, tz

log = logging.getLogger("recova.planner")
PLAN_MODEL = os.environ.get("RECOVA_PLAN_MODEL", "gemini-3.8-flash")

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "summary": {"type": "STRING", "description": "2-3 sentences on today's approach."},
        "strategy": {"type": "ARRAY", "items": {"type": "STRING"},
                     "description": "3-5 short bullets of strategy."},
        "items": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "borrower_id": {"type": "INTEGER"},
            "account_ref": {"type": "STRING"},
            "time": {"type": "STRING", "description": "HH:MM local time today."},
            "purpose": {"type": "STRING", "enum": [k for k, _ in PlanItem.PURPOSES]},
            "priority": {"type": "INTEGER", "description": "1 highest to 5 lowest."},
            "reason": {"type": "STRING", "description": "One sentence: why this call, why now."},
            "opening_note": {"type": "STRING",
                             "description": "One sentence of context for the agent's call."}},
            "required": ["borrower_id", "account_ref", "time", "purpose", "priority", "reason",
                         "opening_note"]}},
    },
    "required": ["summary", "strategy", "items"],
}


def plan_window(policy, now):
    """Start and end of the calling window the plan covers (today, or tomorrow if over)."""
    loc = local(now, policy)
    start = nearest_allowed_time(now, policy)
    if start.date() != loc.date():
        day = start.date()
    else:
        day = loc.date()
        start = max(start, loc + timedelta(minutes=5))
    end = datetime.combine(day, policy.call_window_end, tzinfo=tz(policy))
    return day, start, end


def candidates(policy, now):
    rows = []
    for b in Borrower.objects.prefetch_related("accounts", "calls").filter(do_not_call=False):
        accounts = [a for a in b.accounts.all() if a.status != "paid"]
        if not accounts:
            continue
        calls = sorted([c for c in b.calls.all() if c.status not in ("scheduled", "cancelled")],
                       key=lambda c: c.scheduled_for, reverse=True)
        connected_hours = Counter(local(c.started_at, policy).hour for c in calls
                                  if c.started_at and c.identity_verified)
        last = calls[0] if calls else None
        promises = [p for a in accounts for p in a.promises.all()]
        rows.append({
            "borrower_id": b.pk,
            "name": b.name,
            "language": b.get_language_display(),
            "occupation": b.occupation,
            "accounts": [{"ref": a.reference, "product": a.get_product_display(),
                          "status": a.status, "dpd": a.dpd, "total_due": str(a.total_due)}
                         for a in accounts],
            "last_call": ({"days_ago": (local(now, policy).date()
                                        - local(last.scheduled_for, policy).date()).days,
                           "status": last.status, "outcome": last.outcome,
                           "summary": last.summary[:160]} if last else None),
            "promises": [{"date": p.promised_date.isoformat(), "status": p.status,
                          "amount": str(p.amount)} for p in promises[-3:]],
            "answers_most_at_hour": (connected_hours.most_common(1)[0][0]
                                     if connected_hours else None),
        })
    return rows


def build_plan():
    policy = Policy.get()
    now = timezone.now()
    day, start, end = plan_window(policy, now)
    rows = candidates(policy, now)
    fixed_calls = list(Call.objects.filter(status="scheduled", purpose="callback",
                                           scheduled_for__date=day).select_related("borrower"))
    fixed_ids = {c.borrower_id for c in fixed_calls}

    proposal, planner = None, PLAN_MODEL
    try:
        proposal = ask_gemini(policy, day, start, end, rows, fixed_calls)
    except Exception:  # noqa: BLE001
        log.exception("Gemini planning failed; using the rule-based plan")
        planner = "rules (fallback)"
    if not proposal:
        proposal = rule_based(rows, start, end)

    with transaction.atomic():
        CampaignPlan.objects.filter(status="draft").delete()
        plan = CampaignPlan.objects.create(plan_date=day, planner=planner,
                                           summary=proposal.get("summary", ""),
                                           strategy=proposal.get("strategy", []))
        for c in fixed_calls:
            PlanItem.objects.create(
                plan=plan, borrower=c.borrower, account=c.account, scheduled_for=c.scheduled_for,
                purpose="callback", priority=1, fixed=True,
                reason="The borrower asked to be called at this time.",
                opening_note=c.context_note[:300], approved=True,
                rule_reason="Fixed: requested by the borrower")
        by_id = {r["borrower_id"]: r for r in rows}
        seen = set(fixed_ids)
        for item in proposal.get("items", []):
            bid = item.get("borrower_id")
            if bid not in by_id or bid in seen:
                continue
            seen.add(bid)
            borrower = Borrower.objects.get(pk=bid)
            account = borrower.accounts.filter(reference=item.get("account_ref")).first()
            try:
                at = parse_local(f"{day.isoformat()}T{item['time'][:5]}", policy)
            except (KeyError, ValueError):
                at = start
            block = contact_block_reason(borrower, at=at, policy=policy)
            PlanItem.objects.create(
                plan=plan, borrower=borrower, account=account, scheduled_for=at,
                purpose=item.get("purpose", "overdue"), priority=item.get("priority", 3),
                reason=item.get("reason", ""), opening_note=item.get("opening_note", ""),
                approved=block is None, rule_reason=block or "")
    return plan


def ask_gemini(policy, day, start, end, rows, fixed_calls):
    from .session import text_client as client

    fixed = [{"borrower_id": c.borrower_id, "time": local(c.scheduled_for, policy).strftime("%H:%M")}
             for c in fixed_calls]
    prompt = f"""You plan today's outbound collection calls for {policy.lender_name}'s AI voice agent.
Date: {day.isoformat()}. Plan calls between {start:%H:%M} and {end:%H:%M} ({policy.time_zone}).
Rules the system will enforce after you (plan within them so nothing is rejected):
calling hours {policy.call_window_start:%H:%M}-{policy.call_window_end:%H:%M}, at most {policy.max_attempts_per_day} attempts per borrower per day and {policy.max_attempts_per_week} per week.

Already fixed (borrower asked for these times; do not plan these borrowers again): {json.dumps(fixed)}

Borrowers with unpaid accounts (dpd = days past due, negative = due in future):
{json.dumps(rows, default=str)}

Plan like an experienced collections manager:
- Prioritise broken promises and promises due today, then early-bucket overdue accounts (1-30 dpd, best recovery odds), then higher amounts; pre-due reminders 1-3 days before the due date.
- Skip borrowers called in the last day unless a promise is due, and skip anyone with an open dispute on their only account.
- Time each call when the borrower has answered before (answers_most_at_hour); salaried people after 6 pm or at lunch, self-employed mid-morning.
- Space calls at least 4 minutes apart. Aim for roughly 12-20 calls.
- One item per borrower; pick the account that matters most.
Return the plan."""
    resp = client().models.generate_content(
        model=PLAN_MODEL, contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json", response_schema=SCHEMA, temperature=0.3,
            thinking_config=types.ThinkingConfig(thinking_level=os.environ.get(
                "RECOVA_PLAN_THINKING", "low"))))
    return json.loads(resp.text)


def rule_based(rows, start, end):
    def score(r):
        broken = any(p["status"] == "broken" for p in r["promises"])
        dpd = max(a["dpd"] for a in r["accounts"])
        return (0 if broken else 1, 0 if 1 <= dpd <= 30 else 1, -dpd)

    items, t = [], start
    for r in sorted(rows, key=score)[:16]:
        if t > end:
            break
        acc = max(r["accounts"], key=lambda a: a["dpd"])
        purpose = "reminder" if acc["dpd"] <= 0 else "overdue"
        items.append({"borrower_id": r["borrower_id"], "account_ref": acc["ref"],
                      "time": t.strftime("%H:%M"), "purpose": purpose, "priority": 3,
                      "reason": f"{acc['product']} {acc['dpd']} days past due.",
                      "opening_note": ""})
        t += timedelta(minutes=6)
    return {"summary": "Rule-based plan: broken promises first, then early-bucket accounts.",
            "strategy": ["Broken promises first", "Then 1-30 DPD", "Then larger amounts"],
            "items": items}


def launch(plan):
    with transaction.atomic():
        for item in plan.items.filter(approved=True):
            if item.fixed or _has_call(item):
                continue
            Call.objects.create(borrower=item.borrower, account=item.account, plan_item=item,
                                purpose=item.purpose, scheduled_for=item.scheduled_for,
                                context_note=item.opening_note, status="scheduled")
        plan.status = "launched"
        plan.launched_at = timezone.now()
        plan.save(update_fields=["status", "launched_at"])
    return plan


def _has_call(item):
    try:
        return item.call is not None
    except Call.DoesNotExist:
        return False
