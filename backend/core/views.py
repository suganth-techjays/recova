import csv
import io
import os
from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Prefetch, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from . import live
from .models import (Account, Borrower, Call, CampaignPlan, Connector, Dispute, Handoff,
                     InsightReport, KnowledgeArticle, LedgerEntry, Payment, PaymentPlan, PlanItem,
                     Policy, Promise)
from .policy import local
from .serializers import (BorrowerDetailSerializer, BorrowerListSerializer, CallDetailSerializer,
                          CallSummarySerializer, ConnectorSerializer, DisputeSerializer,
                          HandoffSerializer, KnowledgeSerializer,
                          PaymentPlanSerializer, PlanDetailSerializer, PlanSummarySerializer,
                          PolicySerializer, PromiseSerializer)

BUCKET_LABELS = {"pre_due": "Pre-due", "1_30": "1-30 DPD", "31_60": "31-60 DPD",
                 "61_90": "61-90 DPD", "90_plus": "90+ DPD"}
CONNECTED = {"completed"}
POSITIVE = {"promise", "plan_agreed", "hardship_plan", "paid", "dispute_resolved"}


def bad(msg, code=400):
    return Response({"detail": msg}, status=code)


def borrowers_qs():
    return Borrower.objects.prefetch_related("accounts", "calls")


def calls_qs():
    return Call.objects.select_related("borrower", "account").prefetch_related("handoffs")


def finished_calls(since=None):
    qs = calls_qs().filter(status__in=["completed", "no_answer", "busy", "failed"])
    if since:
        qs = qs.filter(scheduled_for__gte=since)
    return qs


# -- Overview -------------------------------------------------------------------
@api_view(["GET"])
def overview(request):
    policy = Policy.get()
    now = timezone.now()
    today = local(now, policy).date()
    week_ago = now - timedelta(days=7)
    accounts = list(Account.objects.select_related("borrower"))
    open_accounts = [a for a in accounts if a.status != "paid"]
    overdue = [a for a in open_accounts if a.dpd > 0]

    recent = list(finished_calls(week_ago))
    connected = [c for c in recent if c.status in CONNECTED and c.outcome not in
                 ("no_answer", "voicemail")]
    verified = [c for c in connected if c.identity_verified]
    scored = [c.compliance_score for c in recent if c.compliance_score is not None]
    promises = Promise.objects.all()
    settled = promises.exclude(status="pending")
    payments = Payment.objects.all()

    buckets = defaultdict(lambda: [0, Decimal(0)])
    for a in open_accounts:
        buckets[a.bucket][0] += 1
        buckets[a.bucket][1] += a.total_due
    products = defaultdict(lambda: [0, Decimal(0), ""])
    for a in open_accounts:
        products[a.product][0] += 1
        products[a.product][1] += a.total_due
        products[a.product][2] = a.get_product_display()

    all_finished = list(finished_calls(now - timedelta(days=14)))
    daily = []
    for i in range(13, -1, -1):
        d = today - timedelta(days=i)
        day_calls = [c for c in all_finished if local(c.scheduled_for, policy).date() == d]
        day_scores = [c.compliance_score for c in day_calls if c.compliance_score is not None]
        daily.append({
            "date": d.isoformat(),
            "calls": len(day_calls),
            "connected": sum(1 for c in day_calls if c.status == "completed"
                             and c.outcome not in ("no_answer", "voicemail")),
            "collected": f"{sum((p.amount for p in payments if local(p.paid_at, policy).date() == d), Decimal(0)):.2f}",
            "promised": f"{sum((p.amount for p in promises if local(p.created_at, policy).date() == d), Decimal(0)):.2f}",
            "compliance": round(sum(day_scores) / len(day_scores)) if day_scores else None,
        })

    outcomes = Counter(c.outcome for c in recent if c.outcome)
    disputes = Dispute.objects.all()
    return Response({
        "currency": policy.currency, "lender_name": policy.lender_name,
        "agent_name": policy.agent_name, "time_zone": policy.time_zone,
        "kpis": {
            "total_overdue": f"{sum((a.total_due for a in overdue), Decimal(0)):.2f}",
            "accounts_overdue": len(overdue),
            "borrowers": Borrower.objects.count(),
            "collected_7d": f"{payments.filter(paid_at__gte=week_ago).aggregate(s=Sum('amount'))['s'] or 0:.2f}",
            "collected_today": f"{sum((p.amount for p in payments if local(p.paid_at, policy).date() == today), Decimal(0)):.2f}",
            "promised_amount": f"{promises.filter(status='pending').aggregate(s=Sum('amount'))['s'] or 0:.2f}",
            "promises_pending": promises.filter(status="pending").count(),
            "right_party_rate": pct(len(verified), len(connected)),
            "promise_rate": pct(sum(1 for c in verified if c.outcome in POSITIVE), len(verified)),
            "promise_kept_rate": pct(settled.filter(status="kept").count(), settled.count()),
            "avg_compliance": round(sum(scored) / len(scored)) if scored else None,
            "calls_7d": len(recent),
            "calls_today": sum(1 for c in recent if local(c.scheduled_for, policy).date() == today),
            "disputes_resolved_on_call": disputes.filter(status="resolved").count(),
            "disputes_open": disputes.filter(status="open").count(),
            "handoffs_pending": Handoff.objects.filter(status="pending").count(),
            "handoff_rate": pct(sum(1 for c in connected if c.handoffs.all()), len(connected)),
            "median_latency_ms": median([x["ms"] for c in recent for x in c.latencies
                                         if not x.get("tools")]),
            "first_contact_resolution": first_contact_resolution(),
        },
        "buckets": [{"bucket": k, "label": v, "accounts": buckets[k][0],
                     "amount": f"{buckets[k][1]:.2f}"} for k, v in BUCKET_LABELS.items()],
        "products": [{"product": k, "label": v[2], "accounts": v[0], "amount": f"{v[1]:.2f}"}
                     for k, v in sorted(products.items(), key=lambda kv: -kv[1][1])],
        "outcomes_7d": [{"outcome": k, "label": dict(Call.OUTCOMES)[k], "count": n}
                        for k, n in outcomes.most_common()],
        "daily": daily,
        "live_calls": CallSummarySerializer(calls_qs().filter(status__in=Call.ACTIVE),
                                            many=True).data,
        "upcoming_calls": CallSummarySerializer(
            calls_qs().filter(status="scheduled", scheduled_for__gte=now - timedelta(minutes=5))
            .order_by("scheduled_for")[:8], many=True).data,
        "recent_calls": CallSummarySerializer(
            finished_calls().order_by("-scheduled_for")[:10], many=True).data,
    })


def pct(a, b):
    return round(100 * a / b) if b else None


def median(values, q=0.5):
    values = sorted(values)
    return values[min(int(len(values) * q), len(values) - 1)] if values else None


def first_contact_resolution(days=30):
    """Share of borrowers whose first conversation ended in a resolution."""
    since = timezone.now() - timedelta(days=days)
    first = {}
    for c in Call.objects.filter(status="completed", identity_verified=True,
                                 scheduled_for__gte=since).order_by("scheduled_for"):
        first.setdefault(c.borrower_id, c)
    return pct(sum(1 for c in first.values() if c.outcome in POSITIVE), len(first))


# -- Borrowers ------------------------------------------------------------------
@api_view(["GET", "POST"])
def borrowers(request):
    if request.method == "POST":
        try:
            b = create_borrower(request.data)
        except ValueError as exc:
            return bad(str(exc))
        return Response(BorrowerDetailSerializer(b).data, status=status.HTTP_201_CREATED)
    data = BorrowerListSerializer(borrowers_qs(), many=True).data
    q = (request.query_params.get("q") or "").lower().strip()
    bucket = request.query_params.get("bucket")
    product = request.query_params.get("product")
    st = request.query_params.get("status")
    rows = [r for r in data
            if (not q or q in r["name"].lower() or q in r["phone"] or q in (r["city"] or "").lower())
            and (not bucket or r["bucket"] == bucket)
            and (not product or product in r["products"])
            and (not st or r["status"] == st)]
    rows.sort(key=lambda r: (-r["max_dpd"], r["name"]))
    return Response(rows)


@api_view(["GET", "PATCH"])
def borrower_detail(request, pk):
    b = get_object_or_404(borrowers_qs(), pk=pk)
    if request.method == "PATCH":
        for field in ("consent", "do_not_call", "live_dial"):
            if field in request.data:
                setattr(b, field, bool(request.data[field]))
        if "language" in request.data:
            if request.data["language"] not in dict(Borrower.LANGUAGES):
                return bad("Unknown language.")
            b.language = request.data["language"]
        b.save()
        b = get_object_or_404(borrowers_qs(), pk=pk)
    return Response(BorrowerDetailSerializer(b).data)


def create_borrower(row):
    name = (row.get("name") or "").strip()
    phone = (row.get("phone") or "").strip().replace(" ", "")
    if not name or not phone:
        raise ValueError("name and phone are required")
    if not phone.startswith("+"):
        phone = "+91" + phone.lstrip("0")
    if Borrower.objects.filter(phone=phone).exists():
        raise ValueError(f"phone {phone} already exists")
    try:
        amount_due = Decimal(str(row.get("amount_due") or "").strip())
        late_fee = Decimal(str(row.get("late_fee") or "0").strip() or "0")
        outstanding = Decimal(str(row.get("outstanding") or amount_due).strip())
    except InvalidOperation:
        raise ValueError("amount_due, late_fee and outstanding must be numbers")
    if amount_due <= 0 or late_fee < 0:
        raise ValueError("amount_due must be positive and late_fee cannot be negative")
    try:
        due = date.fromisoformat(str(row.get("due_date") or "").strip())
    except ValueError:
        raise ValueError("due_date must be YYYY-MM-DD")
    dob = None
    if row.get("date_of_birth"):
        try:
            dob = date.fromisoformat(str(row["date_of_birth"]).strip())
        except ValueError:
            raise ValueError("date_of_birth must be YYYY-MM-DD")
    language = (row.get("language") or "en").strip().lower()
    if language not in dict(Borrower.LANGUAGES):
        raise ValueError(f"language must be one of {', '.join(dict(Borrower.LANGUAGES))}")
    product = (row.get("product") or "personal_loan").strip()
    if product not in dict(Account.PRODUCTS):
        raise ValueError(f"product must be one of {', '.join(dict(Account.PRODUCTS))}")
    consent = str(row.get("consent", "true")).strip().lower() not in ("false", "0", "no", "n")
    with transaction.atomic():
        b = Borrower.objects.create(name=name, phone=phone, date_of_birth=dob, language=language,
                                    city=(row.get("city") or "").strip(), consent=consent)
        prefix = {"credit_card": "CC", "personal_loan": "PL", "two_wheeler_loan": "TW",
                  "consumer_durable": "CD", "bnpl": "BN", "gold_loan": "GL"}[product]
        a = Account.objects.create(borrower=b, product=product,
                                   reference=f"{prefix}-{70000 + b.pk}", outstanding=outstanding,
                                   amount_due=amount_due, late_fee=late_fee, due_date=due)
        LedgerEntry.objects.create(account=a, posted_on=due - timedelta(days=20), kind="emi",
                                   description="Amount billed", amount=amount_due)
        if late_fee:
            LedgerEntry.objects.create(account=a, posted_on=due + timedelta(days=1),
                                       kind="late_fee", description="Late payment fee",
                                       amount=late_fee)
    return b


@api_view(["POST"])
def upload_csv(request):
    upload = request.FILES.get("file")
    if not upload:
        return bad("Attach a CSV as 'file'.")
    try:
        text = upload.read().decode("utf-8-sig")
    except UnicodeDecodeError:
        return bad("File must be UTF-8 text.")
    created, errors = 0, []
    for line, row in enumerate(csv.DictReader(io.StringIO(text)), start=2):
        row = {(k or "").strip().lower(): v for k, v in row.items()}
        try:
            create_borrower(row)
            created += 1
        except ValueError as exc:
            errors.append(f"Line {line}: {exc}")
    conn = Connector.objects.filter(kind="file_drop").first()
    if conn:
        conn.last_sync_at = timezone.now()
        conn.records_synced += created
        conn.last_sync_status = f"Imported {created} borrowers from {upload.name}"
        conn.save()
    return Response({"created": created, "errors": errors})


# -- Calls ----------------------------------------------------------------------
@api_view(["GET", "POST"])
def calls(request):
    if request.method == "POST":
        return start_call(request)
    qs = calls_qs()
    p = request.query_params
    if p.get("status"):
        qs = qs.filter(status__in=p["status"].split(","))
    if p.get("outcome"):
        qs = qs.filter(outcome=p["outcome"])
    if p.get("channel"):
        qs = qs.filter(channel=p["channel"])
    if p.get("borrower"):
        qs = qs.filter(borrower_id=p["borrower"])
    limit = int(p.get("limit") or 200)
    return Response(CallSummarySerializer(qs[:limit], many=True).data)


def start_call(request):
    from .dialer import dial
    b = get_object_or_404(Borrower, pk=request.data.get("borrower_id"))
    channel = request.data.get("channel", "phone")
    if channel not in ("phone", "browser", "app"):
        return bad("channel must be phone, app or browser")
    if channel == "phone" and os.environ.get("RECOVA_PHONE_VIA", "app") == "app":
        channel = "app"  # ring the borrower's phone through the Recova mobile app
    if channel in ("phone", "app") and not b.live_dial and \
            os.environ.get("RECOVA_PHONE_VIA", "app") != "app":
        return bad(f"{b.name}'s number is not enabled for real calls in this environment. "
                   "Use 'Talk in browser', or enable live dialling on their profile.")
    if Call.objects.filter(borrower=b, status__in=Call.ACTIVE).exists():
        return bad("A call to this borrower is already in progress.")
    account = None
    if request.data.get("account_id"):
        account = get_object_or_404(Account, pk=request.data["account_id"], borrower=b)
    else:
        account = (b.accounts.exclude(status="paid").order_by("due_date").first())
    purpose = "overdue" if account and account.dpd > 0 else "reminder"
    pending = Call.objects.filter(borrower=b, status="scheduled", purpose="callback").first()
    call = Call.objects.create(borrower=b, account=account, channel=channel,
                               purpose="callback" if pending else purpose,
                               context_note=pending.context_note if pending else "",
                               status="ringing" if channel == "app" else "queued",
                               scheduled_for=timezone.now())
    if pending:
        pending.status, pending.skip_reason = "cancelled", f"Superseded by call #{call.pk}"
        pending.save(update_fields=["status", "skip_reason"])
    if channel == "phone":
        call = dial(call)  # contact rules always apply; the client cannot switch them off
        if call.status in ("skipped", "failed"):
            return Response({"detail": call.skip_reason,
                             "call": CallSummarySerializer(call).data}, status=400)
    live.publish_call(call)
    return Response(CallSummarySerializer(call).data, status=status.HTTP_201_CREATED)


@api_view(["GET"])
def call_detail(request, pk):
    call = get_object_or_404(calls_qs(), pk=pk)
    return Response(CallDetailSerializer(call).data)


@api_view(["POST"])
def call_cancel(request, pk):
    call = get_object_or_404(calls_qs(), pk=pk)
    if call.status not in ("scheduled", "queued"):
        return bad("Only scheduled or queued calls can be cancelled.")
    call.status = "cancelled"
    call.save(update_fields=["status"])
    live.publish_call(call)
    return Response(CallSummarySerializer(call).data)


@api_view(["POST"])
def call_hangup(request, pk):
    from .agent.session import SESSIONS
    from .dialer import hangup
    call = get_object_or_404(calls_qs(), pk=pk)
    session = SESSIONS.get(call.pk)
    if session is not None:
        if live._loop:
            import asyncio
            asyncio.run_coroutine_threadsafe(session.stop("hung up from console"), live._loop)
    hangup(call)
    if call.status in ("queued", "ringing"):
        call.status = "cancelled"
        call.save(update_fields=["status"])
        live.publish_call(call)
    return Response(CallSummarySerializer(call).data)


@api_view(["POST"])
def call_rerun_qa(request, pk):
    from .agent.qa import run_qa
    call = get_object_or_404(calls_qs(), pk=pk)
    run_qa(call.pk)
    return Response(CallDetailSerializer(get_object_or_404(calls_qs(), pk=pk)).data)


# -- Campaign plans --------------------------------------------------------------
def plans_qs():
    return CampaignPlan.objects.prefetch_related(
        Prefetch("items", queryset=PlanItem.objects.select_related("borrower", "account")))


@api_view(["GET", "POST"])
def plans(request):
    if request.method == "POST":
        from .agent.planner import build_plan
        plan = build_plan()
        live.publish({"type": "plan.updated", "plan_id": plan.pk})
        return Response(PlanDetailSerializer(plans_qs().get(pk=plan.pk)).data,
                        status=status.HTTP_201_CREATED)
    return Response(PlanSummarySerializer(plans_qs()[:20], many=True).data)


@api_view(["GET"])
def plan_detail(request, pk):
    return Response(PlanDetailSerializer(get_object_or_404(plans_qs(), pk=pk)).data)


@api_view(["POST"])
def plan_launch(request, pk):
    from .agent.planner import launch
    plan = get_object_or_404(plans_qs(), pk=pk)
    if plan.status != "draft":
        return bad("This plan has already been launched.")
    launch(plan)
    live.publish({"type": "plan.updated", "plan_id": plan.pk})
    return Response(PlanDetailSerializer(plans_qs().get(pk=pk)).data)


# -- Policy, resolutions, compliance, connectors --------------------------------------
@api_view(["GET", "PUT", "PATCH"])
def policy_view(request):
    policy = Policy.get()
    if request.method in ("PUT", "PATCH"):
        s = PolicySerializer(policy, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
    return Response(PolicySerializer(policy).data)


@api_view(["GET"])
def disputes(request):
    return Response(DisputeSerializer(
        Dispute.objects.select_related("account__borrower"), many=True).data)


@api_view(["GET"])
def payment_plans(request):
    return Response(PaymentPlanSerializer(
        PaymentPlan.objects.select_related("account__borrower"), many=True).data)


@api_view(["GET"])
def promises(request):
    return Response(PromiseSerializer(
        Promise.objects.select_related("account__borrower").order_by("-created_at"),
        many=True).data)


@api_view(["GET"])
def compliance(request):
    from .agent.qa import LABELS
    policy = Policy.get()
    now = timezone.now()
    scored = list(calls_qs().filter(compliance_score__isnull=False,
                                    scheduled_for__gte=now - timedelta(days=30)))
    per = defaultdict(lambda: [0, 0])
    for c in scored:
        for chk in c.compliance_checks:
            per[chk["key"]][0] += 1
            per[chk["key"]][1] += 0 if chk["passed"] else 1
    today = local(now, policy).date()
    daily = []
    for i in range(13, -1, -1):
        d = today - timedelta(days=i)
        s = [c.compliance_score for c in scored if local(c.scheduled_for, policy).date() == d]
        daily.append({"date": d.isoformat(), "score": round(sum(s) / len(s)) if s else None,
                      "calls": len(s)})
    flagged = [c for c in scored if any(not k["passed"] for k in c.compliance_checks)]
    blocks = Counter()
    for c in Call.objects.filter(status="skipped"):
        blocks[c.skip_reason.split("(")[0].strip()] += 1
    for item in PlanItem.objects.filter(approved=False):
        blocks[item.rule_reason.split("(")[0].strip()] += 1
    scores = [c.compliance_score for c in scored]
    return Response({
        "avg_score": round(sum(scores) / len(scores)) if scores else None,
        "calls_scored": len(scored),
        "perfect_calls": sum(1 for s in scores if s == 100),
        "checks": [{"key": k, "label": LABELS[k], "pass_rate": pct(per[k][0] - per[k][1], per[k][0]),
                    "failed": per[k][1], "assessed": per[k][0]} for k in LABELS if per[k][0]],
        "daily": daily,
        "flagged": CallSummarySerializer(sorted(flagged, key=lambda c: c.scheduled_for,
                                                reverse=True)[:20], many=True).data,
        "guardrail_blocks": [{"rule": k, "count": n} for k, n in blocks.most_common()],
    })


@api_view(["GET"])
def connectors(request):
    return Response(ConnectorSerializer(Connector.objects.all(), many=True).data)


@api_view(["POST"])
def connector_sync(request, pk):
    from .connectors import sync
    conn = get_object_or_404(Connector, pk=pk)
    sync(conn)
    return Response(ConnectorSerializer(conn).data)


# -- Human oversight ------------------------------------------------------------------
def handoffs_qs():
    return Handoff.objects.select_related("call__borrower", "account")


@api_view(["GET"])
def handoffs(request):
    qs = handoffs_qs()
    if request.query_params.get("status"):
        qs = qs.filter(status=request.query_params["status"])
    return Response(HandoffSerializer(qs[:100], many=True).data)


@api_view(["POST"])
def handoff_decide(request, pk):
    h = get_object_or_404(handoffs_qs(), pk=pk)
    decision = request.data.get("decision")
    mapping = {"approve": "approved", "decline": "declined", "take_over": "taken_over"}
    if decision not in mapping:
        return bad("decision must be approve, decline or take_over")
    if h.status != "pending":
        return bad(f"Already decided: {h.get_status_display()}.")
    h.status = mapping[decision]
    h.decided_by = (request.data.get("decided_by") or "Supervisor").strip()[:80]
    h.decision_note = (request.data.get("note") or "").strip()[:500]
    h.decided_at = timezone.now()
    h.save()
    live.publish_handoff(h, "handoff.updated")
    return Response(HandoffSerializer(h).data)


# -- Knowledge -------------------------------------------------------------------------
@api_view(["GET"])
def knowledge(request):
    from .knowledge import search
    articles = list(KnowledgeArticle.objects.all())
    q = (request.query_params.get("q") or "").strip()
    if not q:
        return Response([{**KnowledgeSerializer(a).data, "score": None} for a in articles])
    return Response([{**KnowledgeSerializer(a).data, "score": score}
                     for a, score in search(q, articles, limit=8)])


# -- Impact / ROI -----------------------------------------------------------------------
@api_view(["GET"])
def impact(request):
    policy = Policy.get()
    since = timezone.now() - timedelta(days=30)
    all_calls = list(calls_qs().filter(scheduled_for__gte=since)
                     .exclude(status__in=["scheduled", "cancelled", "skipped"]))
    connected = [c for c in all_calls if c.status == "completed" and c.started_at
                 and c.outcome not in ("no_answer", "voicemail")]
    seconds = sum((c.duration_seconds or 0) for c in connected) + \
        sum(30 for c in all_calls if c not in connected)
    minutes = Decimal(seconds) / 60
    per_min = policy.ai_cost_per_min + policy.telephony_cost_per_min
    ai_cost = (minutes * per_min).quantize(Decimal("0.01"))
    resolved = [c for c in connected if c.outcome in POSITIVE]
    handed = [c for c in connected if c.handoffs.all()]
    human_per_resolved = (policy.human_cost_per_call * len(all_calls) / len(resolved)
                          if resolved else Decimal(0))
    ai_per_resolved = ai_cost / len(resolved) if resolved else Decimal(0)
    recovered = (Payment.objects.filter(paid_at__gte=since).aggregate(s=Sum("amount"))["s"]
                 or Decimal(0))
    promised = (Promise.objects.filter(created_at__gte=since, status="pending")
                .aggregate(s=Sum("amount"))["s"] or Decimal(0))
    lat = [x["ms"] for c in connected for x in c.latencies if not x.get("tools")]
    langs = Counter(lang for c in connected for lang in (c.languages or
                    [c.borrower.get_language_display()]))
    calls_per_account = Decimal(len(all_calls)) / max(len({c.borrower_id for c in all_calls}), 1)
    scale = []
    for accounts in (10000, 50000, 100000):
        calls_n = calls_per_account * accounts
        ai = calls_n * (ai_cost / len(all_calls) if all_calls else 0)
        human = calls_n * policy.human_cost_per_call
        scale.append({"accounts_per_month": accounts, "calls": int(calls_n),
                      "ai_cost": f"{ai:.0f}", "human_cost": f"{human:.0f}",
                      "savings": f"{human - ai:.0f}"})
    return Response({
        "currency": policy.currency,
        "assumptions": {"ai_cost_per_min": str(policy.ai_cost_per_min),
                        "telephony_cost_per_min": str(policy.telephony_cost_per_min),
                        "human_cost_per_call": str(policy.human_cost_per_call),
                        "human_calls_per_agent_day": 110, "ai_concurrent_lines": 20},
        "metrics": {
            "calls": len(all_calls), "connected": len(connected),
            "minutes": f"{minutes:.1f}",
            "avg_handle_time_s": round(sum((c.duration_seconds or 0) for c in connected)
                                       / len(connected)) if connected else None,
            "ai_cost_total": f"{ai_cost:.2f}",
            "cost_per_call": f"{ai_cost / len(all_calls):.2f}" if all_calls else None,
            "cost_per_resolved": f"{ai_per_resolved:.2f}",
            "human_cost_per_resolved": f"{human_per_resolved:.2f}",
            "savings_pct": (round(100 * (1 - ai_per_resolved / human_per_resolved))
                            if human_per_resolved else None),
            "first_contact_resolution": first_contact_resolution(),
            "promise_rate": pct(len(resolved), len(connected)),
            "recovered_amount": f"{recovered:.2f}",
            "promised_pending": f"{promised:.2f}",
            "roi_multiple": round(recovered / ai_cost) if ai_cost else None,
            "median_latency_ms": median(lat), "p90_latency_ms": median(lat, 0.9),
            "interruptions_handled": sum(c.interruptions for c in connected),
            "handoff_rate": pct(len(handed), len(connected)),
            "resolved_without_human_pct": pct(len([c for c in resolved if c not in handed]),
                                              len(resolved)),
            "languages": [{"language": k, "calls": n} for k, n in langs.most_common()],
        },
        "scale": scale,
    })


# -- Insights (bonus) --------------------------------------------------------------------
@api_view(["GET", "POST"])
def insights(request):
    if request.method == "POST":
        from .agent.insights import generate
        report = generate()
    else:
        report = InsightReport.objects.first()
        if report is None:
            return Response(None)
    return Response({"generated_at": report.created_at, "calls_analysed": report.calls_analysed,
                     "model": report.model, **report.data})


# -- Demo reset ---------------------------------------------------------------------------
@api_view(["POST"])
def demo_reset(request):
    """Restore the demo portfolio so a scripted call can be rehearsed again."""
    from django.core.management import call_command
    if os.environ.get("RECOVA_DEMO_MODE", "1") != "1":
        return bad("Demo reset is disabled outside demo mode.", 403)
    from .models import Call as _Call
    if _Call.objects.filter(status__in=_Call.ACTIVE).exists():
        return bad("A call is in progress. Hang up first.")
    call_command("seed")
    live.publish({"type": "plan.updated", "plan_id": None})
    return Response({"ok": True, "detail": "Demo data restored."})
