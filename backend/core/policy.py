"""Lender rules, enforced in code so the agent cannot talk its way past them.

Everything here is deterministic. The model proposes; these functions decide.
"""
from datetime import datetime, timedelta
from decimal import ROUND_UP, Decimal
from zoneinfo import ZoneInfo

from django.utils import timezone

from .models import Call, Policy

ATTEMPT_STATUSES = ["queued", "ringing", "in_progress", "completed", "no_answer", "busy", "failed"]
CENT = Decimal("0.01")


def tz(policy=None):
    return ZoneInfo((policy or Policy.get()).time_zone)


def local(dt, policy=None):
    return timezone.localtime(dt, tz(policy))


def in_window(dt, policy):
    t = local(dt, policy).time()
    return policy.call_window_start <= t <= policy.call_window_end


def nearest_allowed_time(dt, policy=None):
    """The earliest moment at or after dt that falls inside the calling window."""
    policy = policy or Policy.get()
    loc = local(dt, policy)
    start = loc.replace(hour=policy.call_window_start.hour,
                        minute=policy.call_window_start.minute, second=0, microsecond=0)
    end = loc.replace(hour=policy.call_window_end.hour,
                      minute=policy.call_window_end.minute, second=0, microsecond=0)
    if loc < start:
        return start
    if loc > end:
        return start + timedelta(days=1)
    return loc


def contact_block_reason(borrower, at=None, policy=None, exclude_call_id=None):
    """Why this borrower must not be called at `at` (default now), or None if allowed."""
    policy = policy or Policy.get()
    at = at or timezone.now()
    if borrower.do_not_call:
        return "Borrower asked not to be called"
    if not borrower.consent:
        return "No consent to contact on record"
    accounts = list(borrower.accounts.all())
    if accounts and all(a.status == "paid" for a in accounts):
        return "All accounts are paid"
    if not in_window(at, policy):
        return (f"Outside calling hours ({policy.call_window_start:%H:%M}"
                f"-{policy.call_window_end:%H:%M} {policy.time_zone})")

    day = local(at, policy).date()
    calls = Call.objects.filter(borrower=borrower, status__in=ATTEMPT_STATUSES)
    if exclude_call_id:
        calls = calls.exclude(pk=exclude_call_id)
    day_attempts = sum(1 for c in calls if local(c.scheduled_for, policy).date() == day)
    if day_attempts >= policy.max_attempts_per_day:
        return f"Daily attempt cap reached ({policy.max_attempts_per_day} a day)"
    week_attempts = sum(1 for c in calls
                        if 0 <= (day - local(c.scheduled_for, policy).date()).days < 7)
    if week_attempts >= policy.max_attempts_per_week:
        return f"Weekly attempt cap reached ({policy.max_attempts_per_week} a week)"
    live = Call.objects.filter(borrower=borrower, status__in=Call.ACTIVE)
    if exclude_call_id:
        live = live.exclude(pk=exclude_call_id)
    if live.exists() and abs((at - timezone.now()).total_seconds()) < 900:
        return "Another call to this borrower is in progress"
    return None


def check_offer(account, instalments, upfront_amount, waive_late_fee=False,
                hardship=False, policy=None):
    """Test a repayment offer against the lender's limits.

    Returns `allowed`, the `reasons` it fails, and the limits the agent can use
    to make a counter-offer that will pass.
    """
    policy = policy or Policy.get()
    reasons = []
    upfront = Decimal(str(upfront_amount)).quantize(CENT)

    if waive_late_fee and not policy.allow_late_fee_waiver:
        reasons.append("Late fee waivers are not allowed by the lender.")
        waive_late_fee = False
    if waive_late_fee and account.plans.filter(late_fee_waived__gt=0).exists():
        reasons.append("A late fee has already been waived on this account once.")
        waive_late_fee = False

    total = account.total_due - (account.late_fee if waive_late_fee else Decimal("0"))
    max_inst = policy.hardship_max_instalments if hardship else policy.max_instalments
    pct = policy.hardship_min_upfront_pct if hardship else policy.min_upfront_pct
    min_upfront = (total * pct / Decimal("100")).quantize(Decimal("1"), rounding=ROUND_UP)

    if instalments < 1 or instalments > max_inst:
        reasons.append(f"Instalments must be between 1 and {max_inst}.")
    if instalments == 1 and upfront < total:
        reasons.append(f"A single payment must cover the full {total}.")
    if instalments > 1 and upfront < min_upfront:
        reasons.append(f"The first payment must be at least {pct}% ({min_upfront}).")
    if upfront > total:
        reasons.append(f"The first payment cannot exceed the total due ({total}).")

    return {
        "allowed": not reasons,
        "reasons": reasons,
        "total_due": str(total),
        "late_fee_waived": str(account.late_fee if waive_late_fee else Decimal("0")),
        "min_first_payment": str(min_upfront),
        "max_instalments": max_inst,
        "plan_type": "hardship" if hardship else "standard",
    }


def plan_schedule(total, upfront, instalments, start):
    """Split `total` into a first payment and equal monthly instalments."""
    total = Decimal(total)
    upfront = Decimal(upfront)
    rows = [{"date": start.isoformat(), "amount": str(upfront.quantize(CENT))}]
    if instalments > 1:
        rest = total - upfront
        each = (rest / (instalments - 1)).quantize(CENT)
        for i in range(1, instalments):
            amount = each if i < instalments - 1 else rest - each * (instalments - 2)
            rows.append({"date": (start + timedelta(days=30 * i)).isoformat(),
                         "amount": str(amount.quantize(CENT))})
    return rows


def parse_local(value, policy=None):
    """Parse an ISO date-time from the agent, read in the lender's time zone."""
    dt = datetime.fromisoformat(value)
    if timezone.is_naive(dt):
        dt = dt.replace(tzinfo=tz(policy))
    return dt
