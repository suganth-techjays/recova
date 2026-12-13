"""Recova data model.

One borrower holds several accounts (cards, loans, other dues). Every rupee the
agent mentions comes from these tables, and every call leaves a full record:
transcript, tool log, outcome, next action and a compliance score.
"""
from decimal import Decimal

from django.db import models
from django.utils import timezone


class Policy(models.Model):
    """The lender's rules. A single row; the agent cannot change any of it."""

    lender_name = models.CharField(max_length=80, default="Meridian Finance")
    agent_name = models.CharField(max_length=30, default="Ava")
    currency = models.CharField(max_length=3, default="INR")
    time_zone = models.CharField(max_length=40, default="Asia/Kolkata")

    # Contact rules
    call_window_start = models.TimeField(default="08:00")
    call_window_end = models.TimeField(default="19:00")
    max_attempts_per_day = models.PositiveIntegerField(default=2)
    max_attempts_per_week = models.PositiveIntegerField(default=6)
    max_verification_attempts = models.PositiveIntegerField(default=2)
    max_call_minutes = models.PositiveIntegerField(default=6)

    # Offer limits
    max_instalments = models.PositiveIntegerField(default=3)
    min_upfront_pct = models.PositiveIntegerField(default=30)
    allow_late_fee_waiver = models.BooleanField(default=True)
    max_promise_days = models.PositiveIntegerField(default=10)

    # Hardship relief
    hardship_max_instalments = models.PositiveIntegerField(default=6)
    hardship_min_upfront_pct = models.PositiveIntegerField(default=10)
    hardship_max_deferral_days = models.PositiveIntegerField(default=30)

    # Human oversight
    approval_required_for_waiver = models.BooleanField(default=False)
    approval_required_beyond_policy = models.BooleanField(default=True)
    handoff_on_vulnerability = models.BooleanField(default=True)
    handoff_on_request = models.BooleanField(default=True)
    supervisor_wait_seconds = models.PositiveIntegerField(default=45)

    # ROI assumptions (in policy currency)
    ai_cost_per_min = models.DecimalField(max_digits=8, decimal_places=2, default=2.10)
    telephony_cost_per_min = models.DecimalField(max_digits=8, decimal_places=2, default=0.90)
    human_cost_per_call = models.DecimalField(max_digits=8, decimal_places=2, default=38.00)

    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "policy"

    @classmethod
    def get(cls):
        return cls.objects.get_or_create(pk=1)[0]


class Borrower(models.Model):
    LANGUAGES = [
        ("en", "English"),
        ("hi", "Hindi"),
        ("hinglish", "Hinglish"),
        ("ta", "Tamil"),
        ("te", "Telugu"),
        ("kn", "Kannada"),
        ("mr", "Marathi"),
        ("bn", "Bengali"),
    ]

    name = models.CharField(max_length=120)
    phone = models.CharField(max_length=20, unique=True)
    date_of_birth = models.DateField(null=True, blank=True)
    language = models.CharField(max_length=10, choices=LANGUAGES, default="en")
    city = models.CharField(max_length=60, blank=True)
    occupation = models.CharField(max_length=80, blank=True)
    consent = models.BooleanField(default=True)
    do_not_call = models.BooleanField(default=False)
    live_dial = models.BooleanField(
        default=False, help_text="Allowed to receive real phone calls in this environment.")
    external_id = models.CharField(max_length=40, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name

    @property
    def first_name(self):
        return self.name.split()[0]


class Account(models.Model):
    PRODUCTS = [
        ("credit_card", "Credit card"),
        ("personal_loan", "Personal loan"),
        ("two_wheeler_loan", "Two-wheeler loan"),
        ("consumer_durable", "Consumer durable loan"),
        ("bnpl", "Buy now, pay later"),
        ("gold_loan", "Gold loan"),
    ]
    STATUSES = [
        ("current", "Current"),
        ("overdue", "Overdue"),
        ("promised", "Promise to pay"),
        ("plan", "On payment plan"),
        ("disputed", "Disputed"),
        ("hardship", "Hardship plan"),
        ("paid", "Paid"),
    ]

    borrower = models.ForeignKey(Borrower, related_name="accounts", on_delete=models.CASCADE)
    product = models.CharField(max_length=20, choices=PRODUCTS)
    reference = models.CharField(max_length=30, unique=True)
    outstanding = models.DecimalField(max_digits=12, decimal_places=2)
    amount_due = models.DecimalField(max_digits=12, decimal_places=2)
    late_fee = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    interest_overdue = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    credit_limit = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    instalment = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    interest_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    due_date = models.DateField()
    status = models.CharField(max_length=10, choices=STATUSES, default="current")
    opened_on = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ["due_date"]

    def __str__(self):
        return f"{self.reference} ({self.get_product_display()})"

    @property
    def total_due(self):
        return self.amount_due + self.late_fee + self.interest_overdue

    @property
    def dpd(self):
        """Days past due; negative means due in the future. Nothing owed means not late."""
        if self.status == "paid":
            return 0
        days = (timezone.localdate() - self.due_date).days
        if days > 0 and self.total_due <= 0:
            return 0
        return days

    @property
    def bucket(self):
        if self.status == "paid":
            return "paid"
        d = self.dpd
        if d <= 0:
            return "pre_due"
        if d <= 30:
            return "1_30"
        if d <= 60:
            return "31_60"
        if d <= 90:
            return "61_90"
        return "90_plus"

    @property
    def effective_status(self):
        if self.status in ("current", "overdue") and self.total_due <= 0:
            return "current"
        if self.status == "current" and self.due_date < timezone.localdate():
            return "overdue"
        return self.status


class LedgerEntry(models.Model):
    KINDS = [
        ("purchase", "Purchase"),
        ("emi", "Instalment billed"),
        ("payment", "Payment received"),
        ("late_fee", "Late fee"),
        ("interest", "Interest"),
        ("fee", "Other fee"),
        ("reversal", "Reversal"),
    ]

    account = models.ForeignKey(Account, related_name="ledger", on_delete=models.CASCADE)
    posted_on = models.DateField()
    kind = models.CharField(max_length=10, choices=KINDS)
    description = models.CharField(max_length=140)
    amount = models.DecimalField(max_digits=12, decimal_places=2,
                                 help_text="Positive adds to what is owed; negative reduces it.")

    class Meta:
        ordering = ["-posted_on", "-id"]


class CampaignPlan(models.Model):
    STATUSES = [("draft", "Draft"), ("launched", "Launched"), ("completed", "Completed")]

    plan_date = models.DateField()
    status = models.CharField(max_length=10, choices=STATUSES, default="draft")
    planner = models.CharField(max_length=40, default="gemini")
    summary = models.TextField(blank=True)
    strategy = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    launched_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class PlanItem(models.Model):
    PURPOSES = [
        ("reminder", "Pre-due reminder"),
        ("overdue", "Overdue follow-up"),
        ("promise_followup", "Promise follow-up"),
        ("broken_promise", "Broken promise"),
        ("callback", "Requested callback"),
        ("plan_instalment", "Plan instalment reminder"),
    ]

    plan = models.ForeignKey(CampaignPlan, related_name="items", on_delete=models.CASCADE)
    borrower = models.ForeignKey(Borrower, on_delete=models.CASCADE)
    account = models.ForeignKey(Account, null=True, blank=True, on_delete=models.SET_NULL)
    scheduled_for = models.DateTimeField()
    purpose = models.CharField(max_length=20, choices=PURPOSES)
    priority = models.PositiveIntegerField(default=3)
    reason = models.TextField(blank=True)
    opening_note = models.TextField(blank=True)
    fixed = models.BooleanField(default=False, help_text="Borrower asked for this time.")
    approved = models.BooleanField(default=True)
    rule_reason = models.CharField(max_length=160, blank=True)

    class Meta:
        ordering = ["scheduled_for"]


class Call(models.Model):
    STATUSES = [
        ("scheduled", "Scheduled"),
        ("queued", "Queued"),
        ("ringing", "Ringing"),
        ("in_progress", "Live"),
        ("completed", "Completed"),
        ("no_answer", "No answer"),
        ("busy", "Busy"),
        ("failed", "Failed"),
        ("skipped", "Skipped by rules"),
        ("cancelled", "Cancelled"),
    ]
    OUTCOMES = [
        ("paid", "Paid"),
        ("promise", "Promise to pay"),
        ("plan_agreed", "Payment plan agreed"),
        ("hardship_plan", "Hardship relief agreed"),
        ("dispute", "Dispute logged"),
        ("dispute_resolved", "Dispute resolved"),
        ("callback", "Callback booked"),
        ("handed_off", "Handed to a person"),
        ("refused", "Refused to pay"),
        ("wrong_party", "Wrong person"),
        ("not_verified", "Could not verify"),
        ("no_answer", "No answer"),
        ("voicemail", "Voicemail"),
    ]
    CHANNELS = [("phone", "Phone"), ("app", "Mobile app call"), ("browser", "Browser")]
    ACTIVE = ["queued", "ringing", "in_progress"]

    borrower = models.ForeignKey(Borrower, related_name="calls", on_delete=models.CASCADE)
    account = models.ForeignKey(Account, null=True, blank=True, related_name="calls",
                                on_delete=models.SET_NULL)
    plan_item = models.OneToOneField(PlanItem, null=True, blank=True, related_name="call",
                                     on_delete=models.SET_NULL)
    channel = models.CharField(max_length=10, choices=CHANNELS, default="phone")
    purpose = models.CharField(max_length=20, choices=PlanItem.PURPOSES, default="overdue")
    context_note = models.TextField(blank=True)
    status = models.CharField(max_length=12, choices=STATUSES, default="scheduled")
    outcome = models.CharField(max_length=20, choices=OUTCOMES, blank=True)
    skip_reason = models.CharField(max_length=160, blank=True)
    scheduled_for = models.DateTimeField(default=timezone.now)
    provider_sid = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)

    # What happened on the call
    transcript = models.JSONField(default=list, blank=True)  # [{role, text, t}]
    tool_log = models.JSONField(default=list, blank=True)  # [{tool, args, result, ok, t}]
    ai_disclosed = models.BooleanField(default=False)
    identity_verified = models.BooleanField(default=False)
    verification_attempts = models.PositiveIntegerField(default=0)
    languages = models.JSONField(default=list, blank=True)

    # Written after the call
    summary = models.TextField(blank=True)
    sentiment = models.CharField(max_length=20, blank=True)
    next_action = models.CharField(max_length=200, blank=True)
    compliance_score = models.PositiveIntegerField(null=True, blank=True)
    compliance_checks = models.JSONField(default=list, blank=True)  # [{key, label, passed, evidence}]
    qa_status = models.CharField(max_length=10, default="pending")  # pending, done, failed

    # Live measurements
    latencies = models.JSONField(default=list, blank=True)  # [{t, ms}]
    interruptions = models.PositiveIntegerField(default=0)
    insights = models.JSONField(default=list, blank=True)  # [{t, text, intent, sentiment, ...}]

    @property
    def median_latency_ms(self):
        values = sorted(x["ms"] for x in self.latencies if not x.get("tools"))
        return values[len(values) // 2] if values else None

    class Meta:
        ordering = ["-scheduled_for", "-id"]

    @property
    def duration_seconds(self):
        if self.started_at and self.ended_at:
            return int((self.ended_at - self.started_at).total_seconds())
        return None


class Promise(models.Model):
    STATUSES = [("pending", "Pending"), ("kept", "Kept"), ("broken", "Broken")]

    account = models.ForeignKey(Account, related_name="promises", on_delete=models.CASCADE)
    call = models.ForeignKey(Call, null=True, blank=True, related_name="promises",
                             on_delete=models.SET_NULL)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    promised_date = models.DateField()
    status = models.CharField(max_length=10, choices=STATUSES, default="pending")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["promised_date"]


class PaymentPlan(models.Model):
    KINDS = [("standard", "Instalment plan"), ("hardship", "Hardship plan"),
             ("deferral", "Due-date deferral")]
    STATUSES = [("active", "Active"), ("completed", "Completed"), ("broken", "Broken")]

    account = models.ForeignKey(Account, related_name="plans", on_delete=models.CASCADE)
    call = models.ForeignKey(Call, null=True, blank=True, related_name="plans",
                             on_delete=models.SET_NULL)
    kind = models.CharField(max_length=10, choices=KINDS, default="standard")
    total = models.DecimalField(max_digits=12, decimal_places=2)
    late_fee_waived = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    schedule = models.JSONField(default=list)  # [{date, amount}]
    reason = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=10, choices=STATUSES, default="active")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class Payment(models.Model):
    account = models.ForeignKey(Account, related_name="payments", on_delete=models.CASCADE)
    call = models.ForeignKey(Call, null=True, blank=True, on_delete=models.SET_NULL)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    method = models.CharField(max_length=20, default="UPI")
    reference = models.CharField(max_length=60, blank=True)
    paid_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-paid_at"]


class Dispute(models.Model):
    CATEGORIES = [
        ("late_fee", "Late fee charged wrongly"),
        ("already_paid", "Already paid"),
        ("unrecognised_charge", "Charge not recognised"),
        ("interest", "Interest charged wrongly"),
        ("amount_wrong", "Amount is wrong"),
    ]
    RESOLUTIONS = [
        ("upheld", "Borrower right: charge reversed"),
        ("explained", "Charge valid: explained from ledger"),
        ("investigating", "Sent to lender for review"),
    ]
    STATUSES = [("open", "Open"), ("resolved", "Resolved")]

    account = models.ForeignKey(Account, related_name="disputes", on_delete=models.CASCADE)
    call = models.ForeignKey(Call, null=True, blank=True, related_name="disputes",
                             on_delete=models.SET_NULL)
    category = models.CharField(max_length=20, choices=CATEGORIES)
    description = models.TextField()
    amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    ledger_finding = models.TextField(blank=True)
    resolution = models.CharField(max_length=15, choices=RESOLUTIONS, blank=True)
    status = models.CharField(max_length=10, choices=STATUSES, default="open")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class Connector(models.Model):
    KINDS = [("file_drop", "File drop"), ("rest", "REST API"), ("database", "Database"),
             ("mcp", "MCP server")]

    name = models.CharField(max_length=80)
    kind = models.CharField(max_length=10, choices=KINDS)
    endpoint = models.CharField(max_length=200, blank=True)
    enabled = models.BooleanField(default=True)
    last_sync_at = models.DateTimeField(null=True, blank=True)
    last_sync_status = models.CharField(max_length=200, blank=True)
    records_synced = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["id"]


def money(value):
    return Decimal(value).quantize(Decimal("0.01"))


def today():
    return timezone.localdate()



class Handoff(models.Model):
    """A decision the agent hands to a person: an approval, or the whole conversation."""

    KINDS = [("approval", "Approval needed"), ("handoff", "Hand-off to a person")]
    REASONS = [
        ("beyond_policy_offer", "Offer beyond policy"),
        ("settlement_request", "Settlement request"),
        ("fee_waiver", "Fee waiver needs approval"),
        ("vulnerable_customer", "Vulnerable customer"),
        ("unresolved_dispute", "Dispute the ledger cannot settle"),
        ("customer_requested_human", "Customer asked for a person"),
        ("complaint", "Complaint or legal threat"),
    ]
    STATUSES = [("pending", "Waiting for supervisor"), ("approved", "Approved"),
                ("declined", "Declined"), ("taken_over", "Taken over by a person"),
                ("expired", "No answer: human callback booked")]

    call = models.ForeignKey(Call, related_name="handoffs", on_delete=models.CASCADE)
    account = models.ForeignKey(Account, null=True, blank=True, on_delete=models.SET_NULL)
    kind = models.CharField(max_length=10, choices=KINDS, default="approval")
    reason = models.CharField(max_length=30, choices=REASONS)
    summary = models.TextField()
    recommendation = models.TextField(blank=True)
    talking_points = models.JSONField(default=list, blank=True)
    requested = models.JSONField(default=dict, blank=True)
    sentiment = models.CharField(max_length=20, blank=True)
    language = models.CharField(max_length=30, blank=True)
    status = models.CharField(max_length=12, choices=STATUSES, default="pending")
    decided_by = models.CharField(max_length=80, blank=True)
    decision_note = models.TextField(blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class KnowledgeArticle(models.Model):
    title = models.CharField(max_length=120)
    category = models.CharField(max_length=60)
    body = models.TextField()
    tags = models.JSONField(default=list, blank=True)
    uses = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["category", "title"]


class InsightReport(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    model = models.CharField(max_length=40)
    calls_analysed = models.PositiveIntegerField(default=0)
    data = models.JSONField(default=dict)

    class Meta:
        ordering = ["-created_at"]
