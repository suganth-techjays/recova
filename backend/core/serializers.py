from rest_framework import serializers

from .models import (Account, Borrower, Call, CampaignPlan, Connector, Dispute, Handoff,
                     KnowledgeArticle, LedgerEntry, Payment, PaymentPlan, PlanItem, Policy,
                     Promise)

M = dict(max_digits=12, decimal_places=2)


def label(field):
    return serializers.CharField(source=f"get_{field}_display", read_only=True)


class LedgerSerializer(serializers.ModelSerializer):
    kind_label = label("kind")

    class Meta:
        model = LedgerEntry
        fields = ["id", "posted_on", "kind", "kind_label", "description", "amount"]


class AccountSerializer(serializers.ModelSerializer):
    product_label = label("product")
    status = serializers.CharField(source="effective_status", read_only=True)
    status_label = serializers.SerializerMethodField()
    total_due = serializers.DecimalField(read_only=True, **M)
    dpd = serializers.IntegerField(read_only=True)
    bucket = serializers.CharField(read_only=True)
    ledger = LedgerSerializer(many=True, read_only=True)

    class Meta:
        model = Account
        fields = ["id", "reference", "product", "product_label", "outstanding", "amount_due",
                  "late_fee", "interest_overdue", "total_due", "credit_limit", "instalment",
                  "interest_rate", "due_date", "dpd", "bucket", "status", "status_label",
                  "opened_on", "ledger"]

    def get_status_label(self, obj):
        return dict(Account.STATUSES).get(obj.effective_status, obj.effective_status)


class CallSummarySerializer(serializers.ModelSerializer):
    borrower_name = serializers.CharField(source="borrower.name", read_only=True)
    phone = serializers.CharField(source="borrower.phone", read_only=True)
    language = serializers.CharField(source="borrower.language", read_only=True)
    account_ref = serializers.CharField(source="account.reference", default=None, read_only=True)
    product_label = serializers.CharField(source="account.get_product_display", default=None,
                                          read_only=True)
    purpose_label = label("purpose")
    status_label = label("status")
    outcome_label = label("outcome")
    channel_label = label("channel")
    duration_seconds = serializers.IntegerField(read_only=True)
    median_latency_ms = serializers.IntegerField(read_only=True)
    handoff_status = serializers.SerializerMethodField()

    class Meta:
        model = Call
        fields = ["id", "borrower_id", "borrower_name", "phone", "language", "account_ref",
                  "product_label", "channel", "channel_label", "purpose", "purpose_label",
                  "status", "status_label", "outcome", "outcome_label", "scheduled_for",
                  "started_at", "ended_at", "duration_seconds", "compliance_score", "sentiment",
                  "summary", "next_action", "skip_reason", "identity_verified", "ai_disclosed",
                  "languages", "qa_status", "median_latency_ms", "interruptions",
                  "handoff_status"]

    def get_handoff_status(self, obj):
        h = max(obj.handoffs.all(), key=lambda h: h.created_at, default=None)
        return h.status if h else None


class PromiseSerializer(serializers.ModelSerializer):
    account_ref = serializers.CharField(source="account.reference", read_only=True)
    borrower_id = serializers.IntegerField(source="account.borrower_id", read_only=True)
    borrower_name = serializers.CharField(source="account.borrower.name", read_only=True)
    status_label = label("status")

    class Meta:
        model = Promise
        fields = ["id", "account_ref", "borrower_id", "borrower_name", "amount", "promised_date",
                  "status", "status_label", "call", "created_at"]


class PaymentPlanSerializer(serializers.ModelSerializer):
    account_ref = serializers.CharField(source="account.reference", read_only=True)
    borrower_id = serializers.IntegerField(source="account.borrower_id", read_only=True)
    borrower_name = serializers.CharField(source="account.borrower.name", read_only=True)
    kind_label = label("kind")
    status_label = label("status")

    class Meta:
        model = PaymentPlan
        fields = ["id", "account_ref", "borrower_id", "borrower_name", "kind", "kind_label",
                  "total", "late_fee_waived", "schedule", "reason", "status", "status_label",
                  "call", "created_at"]


class DisputeSerializer(serializers.ModelSerializer):
    account_ref = serializers.CharField(source="account.reference", read_only=True)
    borrower_id = serializers.IntegerField(source="account.borrower_id", read_only=True)
    borrower_name = serializers.CharField(source="account.borrower.name", read_only=True)
    category_label = label("category")
    resolution_label = label("resolution")
    status_label = label("status")

    class Meta:
        model = Dispute
        fields = ["id", "account_ref", "borrower_id", "borrower_name", "category",
                  "category_label", "description", "amount", "ledger_finding", "resolution",
                  "resolution_label", "status", "status_label", "call", "created_at"]


class PaymentSerializer(serializers.ModelSerializer):
    account_ref = serializers.CharField(source="account.reference", read_only=True)

    class Meta:
        model = Payment
        fields = ["id", "account_ref", "amount", "method", "reference", "paid_at"]


class HandoffSerializer(serializers.ModelSerializer):
    call_id = serializers.IntegerField(read_only=True)
    borrower_id = serializers.IntegerField(source="call.borrower_id", read_only=True)
    borrower_name = serializers.CharField(source="call.borrower.name", read_only=True)
    account_ref = serializers.CharField(source="account.reference", default=None, read_only=True)
    kind_label = label("kind")
    reason_label = label("reason")
    status_label = label("status")
    wait_seconds = serializers.SerializerMethodField()
    live = serializers.SerializerMethodField()

    class Meta:
        model = Handoff
        fields = ["id", "call_id", "borrower_id", "borrower_name", "account_ref", "kind",
                  "kind_label", "reason", "reason_label", "summary", "recommendation",
                  "talking_points", "requested", "sentiment", "language", "status",
                  "status_label", "decided_by", "decision_note", "created_at", "decided_at",
                  "wait_seconds", "live"]

    def get_wait_seconds(self, obj):
        from django.utils import timezone
        end = obj.decided_at or timezone.now()
        return int((end - obj.created_at).total_seconds())

    def get_live(self, obj):
        return obj.call.status in Call.ACTIVE


class KnowledgeSerializer(serializers.ModelSerializer):
    class Meta:
        model = KnowledgeArticle
        fields = ["id", "title", "category", "body", "tags", "uses"]


class CallDetailSerializer(CallSummarySerializer):
    promises = PromiseSerializer(many=True, read_only=True)
    plans = PaymentPlanSerializer(many=True, read_only=True)
    disputes = DisputeSerializer(many=True, read_only=True)
    accounts = AccountSerializer(source="borrower.accounts", many=True, read_only=True)
    handoffs = HandoffSerializer(many=True, read_only=True)

    class Meta(CallSummarySerializer.Meta):
        fields = CallSummarySerializer.Meta.fields + [
            "transcript", "tool_log", "compliance_checks", "context_note", "promises", "plans",
            "disputes", "accounts", "handoffs", "latencies", "insights"]


class BorrowerListSerializer(serializers.ModelSerializer):
    language_label = label("language")
    accounts_count = serializers.SerializerMethodField()
    products = serializers.SerializerMethodField()
    product_labels = serializers.SerializerMethodField()
    total_due = serializers.SerializerMethodField()
    max_dpd = serializers.SerializerMethodField()
    bucket = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    last_call = serializers.SerializerMethodField()
    next_call = serializers.SerializerMethodField()

    class Meta:
        model = Borrower
        fields = ["id", "name", "phone", "city", "language", "language_label", "occupation",
                  "consent", "do_not_call", "live_dial", "accounts_count", "products",
                  "product_labels", "total_due", "max_dpd", "bucket", "status", "last_call",
                  "next_call"]

    def _open(self, obj):
        return [a for a in obj.accounts.all() if a.status != "paid"]

    def get_accounts_count(self, obj):
        return len(obj.accounts.all())

    def get_products(self, obj):
        return sorted({a.product for a in obj.accounts.all()})

    def get_product_labels(self, obj):
        return sorted({a.get_product_display() for a in obj.accounts.all()})

    def get_total_due(self, obj):
        return f"{sum((a.total_due for a in self._open(obj)), 0):.2f}"

    def get_max_dpd(self, obj):
        return max((a.dpd for a in self._open(obj)), default=0)

    def get_bucket(self, obj):
        opens = self._open(obj)
        if not opens:
            return "paid"
        return max(opens, key=lambda a: a.dpd).bucket

    def get_status(self, obj):
        order = ["disputed", "overdue", "promised", "hardship", "plan", "current", "paid"]
        statuses = {a.effective_status for a in obj.accounts.all()} or {"current"}
        return next(s for s in order if s in statuses or s == "paid")

    def get_last_call(self, obj):
        done = [c for c in obj.calls.all() if c.status not in ("scheduled", "cancelled", "skipped")]
        if not done:
            return None
        c = max(done, key=lambda c: c.scheduled_for)
        return {"id": c.pk, "status": c.status, "outcome": c.outcome,
                "outcome_label": c.get_outcome_display() or c.get_status_display(),
                "ended_at": c.ended_at or c.scheduled_for}

    def get_next_call(self, obj):
        upcoming = [c for c in obj.calls.all() if c.status == "scheduled"]
        if not upcoming:
            return None
        c = min(upcoming, key=lambda c: c.scheduled_for)
        return {"id": c.pk, "scheduled_for": c.scheduled_for,
                "purpose_label": c.get_purpose_display()}


class BorrowerDetailSerializer(BorrowerListSerializer):
    accounts = AccountSerializer(many=True, read_only=True)
    calls = CallSummarySerializer(many=True, read_only=True)
    promises = serializers.SerializerMethodField()
    plans = serializers.SerializerMethodField()
    disputes = serializers.SerializerMethodField()
    payments = serializers.SerializerMethodField()

    class Meta(BorrowerListSerializer.Meta):
        fields = BorrowerListSerializer.Meta.fields + [
            "date_of_birth", "external_id", "accounts", "calls", "promises", "plans",
            "disputes", "payments"]

    def get_promises(self, obj):
        return PromiseSerializer(Promise.objects.filter(account__borrower=obj)
                                 .select_related("account__borrower"), many=True).data

    def get_plans(self, obj):
        return PaymentPlanSerializer(PaymentPlan.objects.filter(account__borrower=obj)
                                     .select_related("account__borrower"), many=True).data

    def get_disputes(self, obj):
        return DisputeSerializer(Dispute.objects.filter(account__borrower=obj)
                                 .select_related("account__borrower"), many=True).data

    def get_payments(self, obj):
        return PaymentSerializer(Payment.objects.filter(account__borrower=obj)
                                 .select_related("account"), many=True).data


class PlanItemSerializer(serializers.ModelSerializer):
    borrower_name = serializers.CharField(source="borrower.name", read_only=True)
    language_label = serializers.CharField(source="borrower.get_language_display", read_only=True)
    account_ref = serializers.CharField(source="account.reference", default=None, read_only=True)
    product_label = serializers.CharField(source="account.get_product_display", default=None,
                                          read_only=True)
    total_due = serializers.SerializerMethodField()
    dpd = serializers.SerializerMethodField()
    purpose_label = label("purpose")
    call = serializers.SerializerMethodField()

    class Meta:
        model = PlanItem
        fields = ["id", "borrower_id", "borrower_name", "language_label", "account_ref",
                  "product_label", "total_due", "dpd", "scheduled_for", "purpose",
                  "purpose_label", "priority", "reason", "opening_note", "fixed", "approved",
                  "rule_reason", "call"]

    def get_total_due(self, obj):
        return f"{obj.account.total_due:.2f}" if obj.account else None

    def get_dpd(self, obj):
        return obj.account.dpd if obj.account else None

    def get_call(self, obj):
        try:
            c = obj.call
        except Call.DoesNotExist:
            return None
        if c is None:
            return None
        return {"id": c.pk, "status": c.status, "status_label": c.get_status_display(),
                "outcome": c.outcome, "outcome_label": c.get_outcome_display()}


class PlanSummarySerializer(serializers.ModelSerializer):
    counts = serializers.SerializerMethodField()

    class Meta:
        model = CampaignPlan
        fields = ["id", "plan_date", "status", "planner", "summary", "strategy", "created_at",
                  "launched_at", "counts"]

    def get_counts(self, obj):
        items = list(obj.items.all())
        done = Call.objects.filter(plan_item__plan=obj, status="completed").count()
        return {"items": len(items), "approved": sum(i.approved for i in items),
                "rejected": sum(not i.approved for i in items),
                "fixed": sum(i.fixed for i in items), "calls_done": done}


class PlanDetailSerializer(PlanSummarySerializer):
    items = PlanItemSerializer(many=True, read_only=True)

    class Meta(PlanSummarySerializer.Meta):
        fields = PlanSummarySerializer.Meta.fields + ["items"]


class PolicySerializer(serializers.ModelSerializer):
    class Meta:
        model = Policy
        exclude = ["id"]

    def validate(self, data):
        start = data.get("call_window_start", getattr(self.instance, "call_window_start", None))
        end = data.get("call_window_end", getattr(self.instance, "call_window_end", None))
        if start and end and start >= end:
            raise serializers.ValidationError({"detail": "Calling hours must start before they end."})
        for key in ("min_upfront_pct", "hardship_min_upfront_pct"):
            if data.get(key, 0) > 100:
                raise serializers.ValidationError({"detail": "A percentage cannot exceed 100."})
        for key in ("max_instalments", "hardship_max_instalments", "max_attempts_per_day"):
            if key in data and data[key] < 1:
                raise serializers.ValidationError({"detail": f"{key} must be at least 1."})
        return data


class ConnectorSerializer(serializers.ModelSerializer):
    kind_label = label("kind")

    class Meta:
        model = Connector
        fields = ["id", "name", "kind", "kind_label", "endpoint", "enabled", "last_sync_at",
                  "last_sync_status", "records_synced"]
