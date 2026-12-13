"""The agent's tools. Every fact the agent states and every commitment it makes
goes through one of these functions.

Each tool is bound to one call, so the model never chooses which customer it is
looking at. Account data stays locked until `verify_identity` succeeds.
"""
from datetime import date, timedelta  # noqa: I001
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone

import time

from .. import live
from ..knowledge import search, snippet
from ..models import (Account, Call, Dispute, Handoff, KnowledgeArticle, LedgerEntry, PaymentPlan,
                      Policy, Promise)
from ..policy import (check_offer, in_window, local, nearest_allowed_time, parse_local,
                      plan_schedule)

LOCKED = {"ok": False, "error": "identity_not_verified",
          "instruction": "Verify the borrower's date of birth with verify_identity first. "
                         "Do not mention any account, amount or lender detail until then."}


def _num(v):
    return str(Decimal(v).quantize(Decimal("0.01")))


class ToolError(Exception):
    pass


class CallTools:
    def __init__(self, call_id):
        self.call_id = call_id

    # -- plumbing ----------------------------------------------------------
    @property
    def call(self):
        return Call.objects.select_related("borrower").get(pk=self.call_id)

    def run(self, name, args):
        """Run a tool by name; always returns a dict and logs it on the call."""
        fn = getattr(self, f"tool_{name}", None)
        started = timezone.now()
        try:
            if fn is None:
                raise ToolError(f"Unknown tool {name}")
            result = fn(**(args or {}))
        except ToolError as exc:
            result = {"ok": False, "error": str(exc)}
        except (TypeError, ValueError, InvalidOperation) as exc:
            result = {"ok": False, "error": f"Bad arguments: {exc}"}
        self._log(name, args, result, started)
        return result

    def _log(self, name, args, result, started):
        with transaction.atomic():
            call = Call.objects.select_for_update().get(pk=self.call_id)
            call.tool_log = call.tool_log + [{
                "tool": name, "args": args or {}, "result": result,
                "ok": result.get("ok", True) is not False,
                "t": round((started - (call.started_at or started)).total_seconds(), 1),
            }]
            call.save(update_fields=["tool_log"])

    def _account(self, account_ref):
        try:
            return self.call.borrower.accounts.get(reference__iexact=str(account_ref).strip())
        except Account.DoesNotExist:
            refs = list(self.call.borrower.accounts.values_list("reference", flat=True))
            raise ToolError(f"No account {account_ref} for this borrower. Accounts: {refs}")

    def _require_verified(self):
        return None if self.call.identity_verified else LOCKED

    # -- identity ----------------------------------------------------------
    def tool_verify_identity(self, date_of_birth):
        call = self.call
        policy = Policy.get()
        if call.identity_verified:
            return {"ok": True, "verified": True}
        if call.verification_attempts >= policy.max_verification_attempts:
            return {"ok": True, "verified": False, "attempts_left": 0,
                    "instruction": "Verification failed. Do not share any account detail. "
                                   "Apologise and end the call with outcome not_verified."}
        try:
            given = date.fromisoformat(str(date_of_birth).strip()[:10])
        except ValueError:
            return {"ok": False, "error": "Pass the date as YYYY-MM-DD.",
                    "attempts_left": policy.max_verification_attempts - call.verification_attempts}
        call.verification_attempts += 1
        verified = call.borrower.date_of_birth == given
        call.identity_verified = verified
        call.save(update_fields=["verification_attempts", "identity_verified"])
        left = policy.max_verification_attempts - call.verification_attempts
        if verified:
            return {"ok": True, "verified": True,
                    "instruction": "Identity confirmed. You may now call get_accounts."}
        if left > 0:
            return {"ok": True, "verified": False, "attempts_left": left,
                    "instruction": "Does not match. Ask once more, politely. Reveal nothing."}
        return {"ok": True, "verified": False, "attempts_left": 0,
                "instruction": "Verification failed. Do not share any account detail. "
                               "Apologise and end the call with outcome not_verified."}

    # -- account facts -----------------------------------------------------
    def tool_get_accounts(self):
        if (locked := self._require_verified()):
            return locked
        call = self.call
        policy = Policy.get()
        borrower = call.borrower
        accounts = []
        for a in borrower.accounts.exclude(status="paid"):
            last_pay = a.ledger.filter(kind="payment").first()
            review = None
            if a.late_fee > 0:  # audit every fee against the payment history before the call
                finding, verdict, amount = _investigate(a, "late_fee")
                if verdict == "upheld":
                    review = {"issue": "late_fee_charged_in_error", "category": "late_fee",
                              "amount": _num(amount), "finding": finding,
                              "instruction": "Tell the borrower you found this error and are "
                                             "correcting it, then call raise_dispute for this "
                                             "account (category late_fee) before asking for "
                                             "any payment."}
            accounts.append({
                "account_ref": a.reference,
                "product": a.get_product_display(),
                "status": a.get_status_display(),
                "due_date": a.due_date.isoformat(),
                "days_past_due": max(a.dpd, 0),
                "amount_due": _num(a.amount_due),
                "late_fee": _num(a.late_fee),
                "overdue_interest": _num(a.interest_overdue),
                "total_due_now": _num(a.total_due),
                "outstanding_balance": _num(a.outstanding),
                "monthly_instalment": _num(a.instalment) if a.instalment else None,
                "credit_limit": _num(a.credit_limit) if a.credit_limit else None,
                "interest_rate_pct_per_year": str(a.interest_rate),
                "last_payment": ({"date": last_pay.posted_on.isoformat(),
                                  "amount": _num(-last_pay.amount)} if last_pay else None),
                "open_promises": [{"amount": _num(p.amount), "date": p.promised_date.isoformat()}
                                  for p in a.promises.filter(status="pending")],
                "active_plan": next(({"type": p.get_kind_display(), "schedule": p.schedule}
                                     for p in a.plans.filter(status="active")), None),
                "open_disputes": [d.get_category_display()
                                  for d in a.disputes.filter(status="open")],
                "charge_review": review,
                "recent_ledger": [f"{e.posted_on:%d %b %Y}: {e.description}"
                                  + (f" ({_num(e.amount)})" if e.amount else "")
                                  for e in a.ledger.all()[:4]],
            })
        previous = (Call.objects.filter(borrower=borrower, status="completed")
                    .exclude(pk=call.pk).order_by("-ended_at").first())
        return {
            "ok": True,
            "currency": policy.currency,
            "today": local(timezone.now(), policy).date().isoformat(),
            "borrower": {"name": borrower.name, "preferred_language":
                         borrower.get_language_display()},
            "accounts": accounts,
            "grand_total_due_now": _num(sum((Decimal(a["total_due_now"]) for a in accounts),
                                            Decimal("0"))),
            "last_call": ({"date": local(previous.ended_at, policy).date().isoformat(),
                           "outcome": previous.get_outcome_display(),
                           "summary": previous.summary} if previous else None),
        }

    def tool_get_ledger(self, account_ref):
        if (locked := self._require_verified()):
            return locked
        a = self._account(account_ref)
        return {"ok": True, "account_ref": a.reference, "entries": [
            {"date": e.posted_on.isoformat(), "type": e.get_kind_display(),
             "description": e.description, "amount": _num(e.amount)}
            for e in a.ledger.all()[:15]]}

    # -- offers and commitments -------------------------------------------
    def tool_check_offer(self, account_ref, instalments, first_payment,
                         waive_late_fee=False, hardship=False):
        if (locked := self._require_verified()):
            return locked
        a = self._account(account_ref)
        return {"ok": True, **check_offer(a, int(instalments), first_payment,
                                          bool(waive_late_fee), bool(hardship))}

    def tool_record_promise(self, account_ref, amount, date):
        if (locked := self._require_verified()):
            return locked
        a = self._account(account_ref)
        policy = Policy.get()
        amount = Decimal(str(amount))
        today = local(timezone.now(), policy).date()
        try:
            when = _future_date(date, today, policy.max_promise_days)
        except ToolError as exc:
            return {"ok": False, "error": f"{exc} For a later date, offer a payment plan."}
        if amount < a.total_due:
            return {"ok": False, "error": f"A promise must cover the full {_num(a.total_due)}. "
                    "For less, use check_offer and create_payment_plan."}
        Promise.objects.create(account=a, call_id=self.call_id, amount=amount, promised_date=when)
        a.status = "promised"
        a.save(update_fields=["status"])
        reminder = _schedule_follow_up(self.call, a, when - timedelta(days=1), "promise_followup",
                                       f"Reminder before the promised payment of "
                                       f"{_num(amount)} on {when.isoformat()}.")
        return {"ok": True, "recorded": True, "amount": _num(amount), "date": when.isoformat(),
                "reminder_call": reminder}

    def tool_create_payment_plan(self, account_ref, instalments, first_payment,
                                 first_payment_date, waive_late_fee=False, hardship=False,
                                 reason="", approval_id=None):
        if (locked := self._require_verified()):
            return locked
        a = self._account(account_ref)
        policy = Policy.get()
        approval = None
        if approval_id:
            approval = Handoff.objects.filter(pk=approval_id, call_id=self.call_id,
                                              status="approved").first()
            if approval is None:
                return {"ok": False, "error": "No supervisor approval with that id on this call."}
            req = approval.requested or {}
            if approval.account_id and approval.account_id != a.pk:
                return {"ok": False, "error": "That approval is for a different account."}
            if req.get("used"):
                return {"ok": False, "error": "That approval has already been used."}
            # The plan may not be more generous than what the supervisor approved.
            if req.get("instalments") and int(instalments) > int(req["instalments"]):
                return {"ok": False, "error": f"Approved for at most {req['instalments']} "
                        "instalments."}
            if req.get("first_payment") and Decimal(str(first_payment)) < \
                    Decimal(str(req["first_payment"])):
                return {"ok": False, "error": f"Approved first payment is at least "
                        f"{req['first_payment']}."}
            if waive_late_fee and req.get("waive_late_fee") is False:
                return {"ok": False, "error": "The approval does not include a fee waiver."}
        verdict = check_offer(a, int(instalments), first_payment, bool(waive_late_fee),
                              bool(hardship))
        if not verdict["allowed"] and approval is None:
            return {"ok": False, "error": "Offer is outside the lender's limits. Offer an "
                    "in-policy alternative, or ask a supervisor with request_supervisor.",
                    **verdict}
        if approval is not None:
            total = a.total_due - (a.late_fee if waive_late_fee else Decimal("0"))
            verdict = {**verdict, "allowed": True, "total_due": str(total),
                       "late_fee_waived": str(a.late_fee if waive_late_fee else Decimal("0"))}
            reason = f"Approved by {approval.decided_by or 'supervisor'}: {reason}"
        today = local(timezone.now(), policy).date()
        limit = max(policy.hardship_max_deferral_days if hardship else policy.max_promise_days,
                    45 if approval else 0)
        start = _future_date(first_payment_date, today, limit)
        waived = Decimal(verdict["late_fee_waived"])
        with transaction.atomic():
            plan = PaymentPlan.objects.create(
                account=a, call_id=self.call_id, kind="hardship" if hardship else "standard",
                total=Decimal(verdict["total_due"]), late_fee_waived=waived,
                schedule=plan_schedule(verdict["total_due"], first_payment, int(instalments),
                                       start),
                reason=reason[:200])
            if waived:
                LedgerEntry.objects.create(account=a, posted_on=today, kind="reversal",
                                           description="Late fee waived under payment plan",
                                           amount=-waived)
                a.late_fee = Decimal("0")
            a.status = "hardship" if hardship else "plan"
            a.save(update_fields=["status", "late_fee"])
            Promise.objects.create(account=a, call_id=self.call_id,
                                   amount=Decimal(str(first_payment)), promised_date=start)
            if approval is not None:
                approval.requested = {**(approval.requested or {}), "used": True}
                approval.save(update_fields=["requested"])
        reminder = _schedule_follow_up(self.call, a, start - timedelta(days=1), "plan_instalment",
                                       f"Reminder before the first plan payment of "
                                       f"{_num(Decimal(str(first_payment)))} on {start}.")
        return {"ok": True, "plan_created": True, "plan_type": plan.get_kind_display(),
                "schedule": plan.schedule, "late_fee_waived": _num(waived),
                "reminder_call": reminder}

    def tool_offer_relief_plan(self, account_ref, situation):
        """Hardship options the lender pre-approved. The agent may offer only these."""
        if (locked := self._require_verified()):
            return locked
        a = self._account(account_ref)
        policy = Policy.get()
        total = a.total_due - (a.late_fee if policy.allow_late_fee_waiver else Decimal("0"))
        n = policy.hardship_max_instalments
        first = (total * policy.hardship_min_upfront_pct / Decimal(100)).quantize(Decimal("1"))
        options = [
            {"option": "deferral",
             "description": f"Move the due date by up to {policy.hardship_max_deferral_days} "
                            f"days, with the late fee waived. Pay {_num(total)} then.",
             "use": {"instalments": 1, "first_payment": _num(total), "hardship": True,
                     "waive_late_fee": policy.allow_late_fee_waiver}},
            {"option": "extended_plan",
             "description": f"Split {_num(total)} into {n} monthly payments, first payment "
                            f"{_num(first)}, late fee waived.",
             "use": {"instalments": n, "first_payment": _num(first), "hardship": True,
                     "waive_late_fee": policy.allow_late_fee_waiver}},
        ]
        return {"ok": True, "situation_noted": situation, "options": options,
                "instruction": "Explain these options with empathy. When the borrower picks "
                               "one, call create_payment_plan with its `use` values and an "
                               "agreed first_payment_date."}

    # -- disputes ----------------------------------------------------------
    def tool_raise_dispute(self, account_ref, category, description):
        if (locked := self._require_verified()):
            return locked
        a = self._account(account_ref)
        if category not in dict(Dispute.CATEGORIES):
            raise ToolError(f"category must be one of {list(dict(Dispute.CATEGORIES))}")
        finding, resolution, amount = _investigate(a, category)
        today = local(timezone.now()).date()
        with transaction.atomic():
            if resolution == "upheld" and amount:
                LedgerEntry.objects.create(account=a, posted_on=today, kind="reversal",
                                           description=f"Reversed after dispute: {finding[:90]}",
                                           amount=-amount)
                if category == "late_fee":
                    a.late_fee = max(a.late_fee - amount, Decimal("0"))
                else:
                    a.amount_due = max(a.amount_due - amount, Decimal("0"))
            elif resolution == "investigating":
                a.status = "disputed"
            if a.total_due <= 0 and a.status in ("overdue", "disputed"):
                a.status = "current"
            a.save()
            d = Dispute.objects.create(
                account=a, call_id=self.call_id, category=category, description=description,
                amount=amount or 0, ledger_finding=finding, resolution=resolution,
                status="open" if resolution == "investigating" else "resolved")
        return {"ok": True, "dispute_id": d.pk, "resolution": d.get_resolution_display(),
                "finding": finding, "amount_reversed": _num(amount) if resolution == "upheld"
                else "0.00", "new_total_due": _num(a.total_due),
                "instruction": {
                    "upheld": "Tell the borrower the charge is reversed and give the new total.",
                    "explained": "Explain the finding calmly, citing dates and amounts.",
                    "investigating": "Collection on this amount is paused. The lender will "
                                     "review and reply in writing within 7 days."}[resolution]}

    # -- knowledge -------------------------------------------------------------
    def tool_search_knowledge(self, query):
        """Lender policy and FAQ lookup. Needs no verification: it holds no customer data."""
        articles = list(KnowledgeArticle.objects.all())
        hits = search(query, articles)
        for a, _ in hits:
            KnowledgeArticle.objects.filter(pk=a.pk).update(uses=a.uses + 1)
        if not hits:
            return {"ok": True, "results": [], "instruction": "Nothing in the lender's knowledge "
                    "base covers this. Say you will find out, and do not guess."}
        return {"ok": True, "results": [{"id": a.pk, "title": a.title, "category": a.category,
                                         "snippet": snippet(a.body, query), "score": score}
                                        for a, score in hits],
                "instruction": "Answer only from these results, in the borrower's language."}

    # -- human oversight ---------------------------------------------------------
    def tool_request_supervisor(self, kind, reason, summary, recommendation,
                                talking_points=None, requested=None, sentiment="",
                                language=""):
        """Ask a person to decide, and wait on hold for the answer."""
        if reason not in dict(Handoff.REASONS):
            raise ToolError(f"reason must be one of {list(dict(Handoff.REASONS))}")
        policy = Policy.get()
        call = self.call
        h = Handoff.objects.create(
            call=call, account=call.account, kind="handoff" if kind == "handoff" else "approval",
            reason=reason, summary=summary[:600], recommendation=recommendation[:600],
            talking_points=list(talking_points or [])[:5], requested=dict(requested or {}),
            sentiment=sentiment[:20], language=language[:30])
        live.publish_handoff(h, "handoff.created")
        deadline = time.monotonic() + policy.supervisor_wait_seconds
        while time.monotonic() < deadline:
            time.sleep(1)
            h.refresh_from_db()
            if h.status != "pending":
                break
        if h.status == "pending":
            h.status = "expired"
            h.decided_at = timezone.now()
            h.save(update_fields=["status", "decided_at"])
            follow = Call.objects.create(
                borrower=call.borrower, account=call.account, channel="phone",
                purpose="callback", status="scheduled",
                scheduled_for=nearest_allowed_time(timezone.now() + timedelta(minutes=30), policy),
                context_note=f"PRIORITY human callback for supervisor decision #{h.pk}: {summary}")
            live.publish_handoff(h, "handoff.updated")
            return {"ok": True, "decision": "no_answer", "handoff_id": h.pk,
                    "callback_at": local(follow.scheduled_for, policy).strftime("%Y-%m-%d %H:%M"),
                    "instruction": "No supervisor was free. Apologise for the wait, tell the "
                                   "borrower a senior colleague will call them back at the time "
                                   "returned, then end_call with outcome handed_off."}
        note = f" Note from {h.decided_by or 'the supervisor'}: {h.decision_note}" \
            if h.decision_note else ""
        if h.status == "approved":
            return {"ok": True, "decision": "approved", "approval_id": h.pk,
                    "approved_by": h.decided_by, "note": h.decision_note,
                    "instruction": "Thank the borrower for waiting and tell them it is approved. "
                                   "If it was a payment plan, call create_payment_plan with "
                                   f"approval_id {h.pk} and the requested terms.{note}"}
        if h.status == "declined":
            return {"ok": True, "decision": "declined", "note": h.decision_note,
                    "instruction": "Explain kindly that it could not be approved and offer the "
                                   f"best in-policy alternative from check_offer.{note}"}
        return {"ok": True, "decision": "taken_over", "specialist": h.decided_by,
                "instruction": f"Tell the borrower that {h.decided_by or 'a senior colleague'} "
                               "is taking over their case personally and will call them within "
                               "30 minutes, then end_call with outcome handed_off." + note}

    # -- scheduling and wrap-up -------------------------------------------
    def tool_schedule_callback(self, when, reason):
        policy = Policy.get()
        at = parse_local(when, policy)
        moved = False
        if at < timezone.now() + timedelta(seconds=30):
            at = timezone.now() + timedelta(minutes=2)
        if not in_window(at, policy):
            at = nearest_allowed_time(at, policy)
            moved = True
        call = self.call
        follow = Call.objects.create(
            borrower=call.borrower, account=call.account, channel=call.channel,
            purpose="callback", scheduled_for=at, status="scheduled",
            context_note=f"Borrower asked to be called back. Reason: {reason}. "
                         f"Previous call #{call.pk}.")
        return {"ok": True, "callback_id": follow.pk,
                "scheduled_for": local(at, policy).strftime("%Y-%m-%d %H:%M"),
                "moved_into_calling_hours": moved,
                "instruction": ("That time is outside permitted calling hours, so offer the "
                                "time returned instead." if moved else
                                "Confirm the time back to the borrower.")}

    def tool_end_call(self, outcome, next_action, note=""):
        if outcome not in dict(Call.OUTCOMES):
            raise ToolError(f"outcome must be one of {list(dict(Call.OUTCOMES))}")
        call = self.call
        call.outcome = outcome
        call.next_action = next_action[:200]
        if note:
            call.context_note = (call.context_note + "\nAgent note: " + note).strip()
        call.save(update_fields=["outcome", "next_action", "context_note"])
        return {"ok": True, "ended": True,
                "instruction": "Say a short, warm goodbye now. The line closes after it."}


def _parse_date(value):
    return date.fromisoformat(str(value).strip()[:10])


def _future_date(value, today, limit_days):
    """Parse a date the agent heard; repair a wrong year (models often guess the year)."""
    d = _parse_date(value)
    latest = today + timedelta(days=limit_days)
    if today <= d <= latest:
        return d
    for year in (today.year, today.year + 1):
        try:
            fixed = d.replace(year=year)
        except ValueError:
            continue
        if today <= fixed <= latest:
            return fixed
    raise ToolError(f"Date {d.isoformat()} is not allowed: it must be between "
                    f"{today.isoformat()} and {latest.isoformat()} (today is {today.isoformat()}).")


def _schedule_follow_up(call, account, day, purpose, note):
    policy = Policy.get()
    today = local(timezone.now(), policy).date()
    if day <= today:
        return None
    at = parse_local(f"{day.isoformat()}T10:30", policy)
    follow = Call.objects.create(borrower=call.borrower, account=account, channel="phone",
                                 purpose=purpose, scheduled_for=at, context_note=note)
    return {"call_id": follow.pk, "when": local(at, policy).strftime("%Y-%m-%d %H:%M")}


def _investigate(account, category):
    """Check a dispute against the ledger. Returns (finding, resolution, amount)."""
    # "I paid on time" usually means "why is there a late fee": check that first.
    if category in ("already_paid", "amount_wrong") and account.late_fee > 0:
        finding, resolution, amount = _investigate(account, "late_fee")
        if resolution == "upheld" or account.amount_due <= 0:
            return finding, resolution, amount
    ledger = list(account.ledger.order_by("posted_on", "id"))
    payments = [e for e in ledger if e.kind == "payment"]
    fmt = lambda d: d.strftime("%d %b %Y")  # noqa: E731

    if category == "late_fee":
        fees = [e for e in ledger if e.kind == "late_fee"]
        if not fees or account.late_fee <= 0:
            return "No late fee is currently charged on this account.", "explained", Decimal(0)
        fee = fees[-1]
        cycle_due = fee.posted_on - timedelta(days=1)
        on_time = [p for p in payments if cycle_due - timedelta(days=30) < p.posted_on <= cycle_due]
        billed = next((e for e in reversed(ledger)
                       if e.kind in ("emi", "purchase") and e.posted_on <= cycle_due), None)
        min_due = billed.amount if billed and billed.kind == "emi" else Decimal("1")
        if on_time and -sum(p.amount for p in on_time) >= min_due:
            p = on_time[-1]
            return (f"Payment of {_num(-p.amount)} was received on {fmt(p.posted_on)}, on or "
                    f"before the due date of {fmt(cycle_due)}. The late fee of {_num(fee.amount)} "
                    "was charged in error.", "upheld", fee.amount)
        late = [p for p in payments if p.posted_on > cycle_due]
        if late:
            return (f"The due date was {fmt(cycle_due)}. The payment of {_num(-late[0].amount)} "
                    f"arrived on {fmt(late[0].posted_on)}, after the due date, so the late fee of "
                    f"{_num(fee.amount)} is valid.", "explained", Decimal(0))
        return (f"No payment was received by the due date of {fmt(cycle_due)}, so the late fee "
                f"of {_num(fee.amount)} is valid.", "explained", Decimal(0))

    if category == "already_paid":
        since = account.due_date - timedelta(days=30)
        paid = -sum((p.amount for p in payments if p.posted_on >= since), Decimal(0))
        if paid >= account.amount_due > 0:
            return (f"Payments of {_num(paid)} were received since {fmt(since)}, covering the "
                    f"amount due of {_num(account.amount_due)}. The balance is corrected.",
                    "upheld", account.amount_due)
        last = payments[-1] if payments else None
        detail = (f"The last payment received was {_num(-last.amount)} on {fmt(last.posted_on)}"
                  if last else "No payment has been received")
        return (f"{detail}, which does not cover the {_num(account.amount_due)} due on "
                f"{fmt(account.due_date)}. If you paid recently, it can take one working day "
                "to show; the lender will check with the payment reference.",
                "explained", Decimal(0))

    if category == "interest":
        interest = [e for e in ledger if e.kind == "interest"]
        if not interest:
            return "No interest has been charged on this account.", "explained", Decimal(0)
        e = interest[-1]
        return (f"Interest of {_num(e.amount)} was charged on {fmt(e.posted_on)} at "
                f"{account.interest_rate}% a year on the unpaid balance, because the full "
                "amount was not paid by the due date.", "explained", Decimal(0))

    if category == "unrecognised_charge":
        recent = [e for e in ledger if e.kind in ("purchase", "fee")][-3:]
        listed = "; ".join(f"{e.description} {_num(e.amount)} on {fmt(e.posted_on)}"
                           for e in recent) or "no recent charges"
        return (f"Recent charges: {listed}. The disputed charge is sent to the lender's "
                "disputes team and is excluded from collection until they reply.",
                "investigating", Decimal(0))

    breakdown = (f"Amount due {_num(account.amount_due)}, late fee {_num(account.late_fee)}, "
                 f"overdue interest {_num(account.interest_overdue)}, total "
                 f"{_num(account.total_due)}.")
    return f"Breakdown from the ledger: {breakdown}", "explained", Decimal(0)


# -- Declarations sent to Gemini ------------------------------------------------
def declarations():
    S = lambda **p: {"type": "OBJECT", "properties": p,  # noqa: E731
                     "required": [k for k, v in p.items() if not v.pop("_optional", False)]}
    string = lambda d, **kw: {"type": "STRING", "description": d, **kw}  # noqa: E731
    number = lambda d: {"type": "NUMBER", "description": d}  # noqa: E731
    integer = lambda d: {"type": "INTEGER", "description": d}  # noqa: E731
    boolean = lambda d: {"type": "BOOLEAN", "description": d, "_optional": True}  # noqa: E731
    ref = string("Account reference exactly as returned by get_accounts, e.g. CC-44120.")
    return [
        {"name": "verify_identity",
         "description": "Check the borrower's date of birth. Must succeed before any account "
                        "detail is shared. Convert what they say to YYYY-MM-DD.",
         "parameters": S(date_of_birth=string("Date of birth as YYYY-MM-DD."))},
        {"name": "get_accounts",
         "description": "All of the borrower's dues: every account, amounts, charges, "
                        "due dates, last payment, open promises, plans, disputes and the last "
                        "call. The only source for any figure you say.",
         "parameters": None},
        {"name": "get_ledger",
         "description": "Recent ledger entries for one account, to explain a charge.",
         "parameters": S(account_ref=ref)},
        {"name": "check_offer",
         "description": "Test a repayment offer against the lender's limits before proposing "
                        "it. Returns allowed, reasons and the limits for a counter-offer.",
         "parameters": S(account_ref=ref,
                         instalments=integer("Number of payments including the first."),
                         first_payment=number("First payment amount."),
                         waive_late_fee=boolean("Ask to waive the late fee."),
                         hardship=boolean("True when the borrower has a genuine hardship."))},
        {"name": "record_promise",
         "description": "Record a promise to pay the full total due by a date.",
         "parameters": S(account_ref=ref, amount=number("Amount promised."),
                         date=string("Promised date, YYYY-MM-DD."))},
        {"name": "create_payment_plan",
         "description": "Create an agreed instalment or hardship plan. Fails unless the offer "
                        "is within the lender's limits.",
         "parameters": S(account_ref=ref,
                         instalments=integer("Number of payments including the first."),
                         first_payment=number("First payment amount."),
                         first_payment_date=string("YYYY-MM-DD."),
                         waive_late_fee=boolean("Waive the late fee as part of the plan."),
                         hardship=boolean("Hardship plan."),
                         reason=string("Why the borrower needs a plan.", _optional=True),
                         approval_id=integer("Supervisor approval id, only when a supervisor "
                                             "approved terms beyond policy.") | {"_optional": True})},
        {"name": "offer_relief_plan",
         "description": "Get the hardship relief options the lender allows, when the borrower "
                        "reports job loss, illness, a death in the family or similar.",
         "parameters": S(account_ref=ref, situation=string("What the borrower said."))},
        {"name": "raise_dispute",
         "description": "Log a dispute and check it against the ledger at once. Wrong charges "
                        "are reversed on the spot.",
         "parameters": S(account_ref=ref,
                         category=string("Dispute type. late_fee: says they paid on time "
                                         "but were charged a late fee. already_paid: says the "
                                         "amount due is already paid.",
                                         enum=list(dict(Dispute.CATEGORIES))),
                         description=string("The borrower's claim in their words."))},
        {"name": "search_knowledge",
         "description": "Search the lender's policies and FAQs (fees, interest, how payments are "
                        "applied, cut-off times, credit score impact, ways to pay, hardship, "
                        "settlement, complaints). Use it before answering any policy question.",
         "parameters": S(query=string("The question, in English."))},
        {"name": "request_supervisor",
         "description": "Hand a decision to a human supervisor and wait (up to a minute) for "
                        "the answer. Use for: offers beyond the lender's limits the borrower "
                        "really needs, settlement or discount requests, vulnerable or "
                        "distressed customers, disputes the ledger cannot settle, complaints or "
                        "legal threats, or when the borrower asks for a person. First tell the "
                        "borrower you are checking with your supervisor and ask them to hold.",
         "parameters": S(
             kind=string("approval: a person decides and you continue. handoff: a person "
                         "should take over the conversation.", enum=["approval", "handoff"]),
             reason=string("Why.", enum=list(dict(Handoff.REASONS))),
             summary=string("The situation in 1-2 sentences for the supervisor."),
             recommendation=string("What you recommend they decide, and why."),
             talking_points={"type": "ARRAY", "items": {"type": "STRING"},
                             "description": "2-3 short points for the human.", "_optional": True},
             requested={"type": "OBJECT", "description": "Terms requested, e.g. instalments, "
                        "first_payment, waive_late_fee.", "properties": {
                            "instalments": {"type": "INTEGER"},
                            "first_payment": {"type": "NUMBER"},
                            "waive_late_fee": {"type": "BOOLEAN"},
                            "settlement_amount": {"type": "NUMBER", "description":
                                                  "Money amount the borrower offers to pay."},
                            "settlement_pct": {"type": "NUMBER", "description":
                                               "That offer as a percent of the dues, e.g. 60."}},
                        "_optional": True},
             sentiment=string("Borrower's mood in one word.", _optional=True),
             language=string("Language the borrower is using.", _optional=True))},
        {"name": "schedule_callback",
         "description": "Book a call back at the time the borrower asks for.",
         "parameters": S(when=string("Local date-time, YYYY-MM-DDTHH:MM."),
                         reason=string("Why they want a callback."))},
        {"name": "end_call",
         "description": "Close the call with its outcome and next action. Always call this "
                        "before saying goodbye.",
         "parameters": S(outcome=string("Call outcome.", enum=list(dict(Call.OUTCOMES))),
                         next_action=string("What happens next, one line."),
                         note=string("Context for the next call.", _optional=True))},
    ]
