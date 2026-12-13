"""Reset the database to a realistic lender portfolio.

Meridian Finance (fictional) with ~34 borrowers across Indian cities, credit cards,
personal, two-wheeler, consumer-durable, BNPL and gold loans, a ledger per account,
two weeks of call history, promises, plans, disputes and payments.
The team lead's own record is wired for real phone calls (live_dial).

    venv/bin/python manage.py seed            # template transcripts
    venv/bin/python manage.py enrich          # rewrite history with Gemini + real QA
"""
import os
import random
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from core.knowledge import ARTICLES
from core.models import (Account, Borrower, Call, CampaignPlan, Connector, Dispute, Handoff,
                         InsightReport, KnowledgeArticle, LedgerEntry, Payment, PaymentPlan,
                         Policy, Promise)
from core.policy import plan_schedule, tz

D = Decimal
R = random.Random(20261213)

PEOPLE = [
    # name, city, language, occupation, salaried
    ("Priya Raman", "Chennai", "ta", "Software tester", True),
    ("Arjun Mehta", "Ahmedabad", "hinglish", "Textile trader", False),
    ("Karthik Subramanian", "Coimbatore", "ta", "Mechanical engineer", True),
    ("Lakshmi Narayanan", "Madurai", "ta", "School teacher", True),
    ("Mohammed Irfan", "Hyderabad", "hinglish", "Cab driver", False),
    ("Sneha Kulkarni", "Pune", "mr", "HR executive", True),
    ("Rahul Sharma", "Delhi", "hinglish", "Sales manager", True),
    ("Ananya Iyer", "Bengaluru", "en", "Product designer", True),
    ("Vikram Singh Rathore", "Jaipur", "hi", "Hotel supervisor", True),
    ("Deepika Reddy", "Hyderabad", "te", "Pharmacist", True),
    ("Suresh Babu", "Vijayawada", "te", "Kirana store owner", False),
    ("Pooja Agarwal", "Kolkata", "bn", "Boutique owner", False),
    ("Amit Patel", "Surat", "hinglish", "Diamond polisher", True),
    ("Neha Gupta", "Lucknow", "hi", "Bank clerk", True),
    ("Rohan Desai", "Mumbai", "hinglish", "Freelance photographer", False),
    ("Kavya Nair", "Kochi", "en", "Nurse", True),
    ("Manoj Yadav", "Patna", "hi", "Delivery partner", False),
    ("Divya Krishnan", "Chennai", "ta", "Chartered accountant", True),
    ("Sanjay Verma", "Indore", "hi", "Pharma sales rep", True),
    ("Meera Joshi", "Nagpur", "mr", "Beautician", False),
    ("Arvind Kumar", "Bengaluru", "kn", "Auto rickshaw owner", False),
    ("Fatima Sheikh", "Mumbai", "hinglish", "Call centre executive", True),
    ("Ravi Teja", "Warangal", "te", "Civil contractor", False),
    ("Shalini Bose", "Kolkata", "bn", "College lecturer", True),
    ("Harish Gowda", "Mysuru", "kn", "Bank teller", True),
    ("Nikhil Jain", "Jaipur", "hinglish", "Jewellery shop assistant", True),
    ("Asha Pillai", "Thiruvananthapuram", "en", "Lab technician", True),
    ("Gaurav Malhotra", "Gurugram", "hinglish", "IT consultant", True),
    ("Sunita Devi", "Ranchi", "hi", "Tailoring unit owner", False),
    ("Prakash Rao", "Mangaluru", "kn", "Fishing boat owner", False),
    ("Tanvi Shah", "Vadodara", "en", "Dental assistant", True),
    ("Imran Qureshi", "Bhopal", "hinglish", "Mobile repair shop owner", False),
    ("Bhavana Menon", "Bengaluru", "en", "Marketing analyst", True),
]

PRODUCT_PREFIX = {"credit_card": "CC", "personal_loan": "PL", "two_wheeler_loan": "TW",
                  "consumer_durable": "CD", "bnpl": "BN", "gold_loan": "GL"}


def money(x):
    return D(x).quantize(D("1.00"))


def r100(x):
    return D(int(x) // 100 * 100)


class Command(BaseCommand):
    help = "Reset the database to a realistic demo portfolio."

    def handle(self, *args, **options):
        with transaction.atomic():
            for m in (Call, CampaignPlan, Borrower, Policy, Connector, KnowledgeArticle,
                      InsightReport):
                m.objects.all().delete()
            KnowledgeArticle.objects.bulk_create([
                KnowledgeArticle(title=t, category=c, tags=tags, body=body,
                                 uses=R.randint(3, 40)) for t, c, tags, body in ARTICLES])
            self.policy = Policy.get()
            self.now = timezone.now()
            self.today = timezone.localtime(self.now, tz()).date()
            self.ref_seq = 41000
            self.seed_connectors()
            self.seed_team_lead()
            for i, person in enumerate(PEOPLE):
                self.seed_person(i, *person)
            self.seed_upcoming()
        n = Borrower.objects.count()
        a = Account.objects.count()
        c = Call.objects.count()
        self.stdout.write(self.style.SUCCESS(f"Seeded {n} borrowers, {a} accounts, {c} calls."))

    # -- helpers -----------------------------------------------------------------------
    def at(self, day, hh, mm=0):
        return datetime.combine(day, time(hh, mm), tzinfo=tz())

    def ref(self, product):
        self.ref_seq += R.randint(37, 211)
        return f"{PRODUCT_PREFIX[product]}-{self.ref_seq}"

    def ledger(self, acc, day, kind, desc, amount):
        LedgerEntry.objects.create(account=acc, posted_on=day, kind=kind, description=desc,
                                   amount=money(amount))

    def make_account(self, b, product, dpd, paid_cycles=3, late=True):
        """Create an account with three past cycles of ledger and the current position."""
        due = self.today - timedelta(days=dpd)
        rate = {"credit_card": D("42.00"), "personal_loan": D(R.choice([14, 16, 18, 21])),
                "two_wheeler_loan": D(R.choice([11, 13, 15])), "consumer_durable": D("0"),
                "bnpl": D("0"), "gold_loan": D(R.choice([9, 11]))}[product]
        a = Account(borrower=b, product=product, reference=self.ref(product), interest_rate=rate,
                    due_date=due, opened_on=due - timedelta(days=R.randint(200, 900)))
        if product == "credit_card":
            limit = D(R.choice([50000, 75000, 100000, 150000, 200000, 300000]))
            out = r100(limit * D(R.uniform(0.35, 0.92)))
            a.credit_limit, a.outstanding = limit, out
            a.amount_due = r100(out * D("0.05")) + D(R.randint(0, 9)) * 10
            fee = D(500) if out < 25000 else D(750) if out < 50000 else D(1200)
            a.late_fee = fee if dpd > 0 and late else D(0)
            a.interest_overdue = r100(out * D("0.035") * dpd / 30) if dpd > 0 else D(0)
        else:
            emi = {"personal_loan": R.choice([4850, 6230, 8450, 9900, 12400, 15600]),
                   "two_wheeler_loan": R.choice([2890, 3240, 3650, 4120]),
                   "consumer_durable": R.choice([1499, 2199, 2999, 3833]),
                   "bnpl": R.choice([1850, 3200, 4499, 7600]),
                   "gold_loan": R.choice([2100, 3400, 5200])}[product]
            a.instalment = D(emi)
            months_left = R.randint(4, 30)
            a.outstanding = r100(D(emi) * months_left * D("0.93"))
            a.amount_due = D(emi)
            fee = {"personal_loan": D(600), "two_wheeler_loan": D(500),
                   "consumer_durable": D(450), "bnpl": D(250), "gold_loan": D(350)}[product]
            a.late_fee = fee if dpd > 0 and late else D(0)
            a.interest_overdue = (money(D(emi) * D("0.02") * max(dpd, 0) / 30)
                                  if dpd > 0 and product in ("personal_loan", "two_wheeler_loan")
                                  else D(0))
        a.status = "overdue" if dpd > 0 else "current"
        a.save()
        # past cycles, all paid (some late)
        for k in range(paid_cycles, 0, -1):
            cyc_due = due - timedelta(days=30 * k)
            bill_day = cyc_due - timedelta(days=20)
            if product == "credit_card":
                spend = r100(a.outstanding * D(R.uniform(0.08, 0.2)))
                self.ledger(a, bill_day - timedelta(days=R.randint(3, 15)), "purchase",
                            R.choice(["Amazon", "Swiggy", "BigBasket", "Indian Oil", "Croma",
                                      "Myntra", "Zomato", "IRCTC", "Apollo Pharmacy"]), spend)
                due_amt = a.amount_due + D(R.randint(-8, 8)) * 10
            else:
                self.ledger(a, bill_day, "emi", f"Instalment {cyc_due:%b %Y}", a.amount_due)
                due_amt = a.amount_due
            pay_day = cyc_due - timedelta(days=R.randint(0, 6))
            if k == 1 and R.random() < 0.3:
                pay_day = cyc_due + timedelta(days=R.randint(2, 6))
                self.ledger(a, cyc_due + timedelta(days=1), "late_fee", "Late payment fee",
                            a.late_fee or D(500))
            self.ledger(a, pay_day, "payment", R.choice(["UPI payment", "NACH auto-debit",
                                                         "NEFT payment", "Card payment"]),
                        -due_amt)
        # current cycle
        if product == "credit_card":
            self.ledger(a, due - timedelta(days=R.randint(25, 32)), "purchase",
                        R.choice(["Flipkart", "Reliance Digital", "MakeMyTrip", "Decathlon"]),
                        r100(a.outstanding * D("0.12")))
        else:
            self.ledger(a, due - timedelta(days=20), "emi", f"Instalment {due:%b %Y}",
                        a.amount_due)
        if a.late_fee:
            self.ledger(a, due + timedelta(days=1), "late_fee", "Late payment fee", a.late_fee)
        if a.interest_overdue:
            self.ledger(a, due + timedelta(days=min(dpd, 28)), "interest",
                        "Interest on overdue amount", a.interest_overdue)
        return a

    def seed_connectors(self):
        Connector.objects.bulk_create([
            Connector(name="Daily overdue file (SFTP drop)", kind="file_drop",
                      endpoint="lender_drop/*.csv", last_sync_at=self.now - timedelta(hours=3),
                      last_sync_status="Imported 34 borrowers, 52 accounts", records_synced=52),
            Connector(name="Core banking payments feed", kind="rest",
                      endpoint="", last_sync_at=self.now - timedelta(minutes=40),
                      last_sync_status="Applied 3 new payments", records_synced=27),
            Connector(name="Meridian core banking MCP server", kind="mcp", endpoint="",
                      last_sync_at=self.now - timedelta(minutes=55),
                      last_sync_status="Refreshed 41 overdue accounts", records_synced=41),
            Connector(name="Loan management system (read replica)", kind="database",
                      endpoint="postgres://lms-replica/collections_view", enabled=False,
                      last_sync_status="Awaiting credentials from the lender"),
        ])

    # -- the team lead's own record: real phone, crafted scenarios ----------------
    def seed_team_lead(self):
        # The demo lead's real details come from the environment, never from the code.
        b = Borrower.objects.create(
            name=os.environ.get("DEMO_LEAD_NAME", "Suganth Solamanraja"),
            phone=os.environ.get("DEMO_LEAD_PHONE", "+919000000001"),
            date_of_birth=date.fromisoformat(os.environ.get("DEMO_LEAD_DOB", "1995-06-15")),
            language="en", city="Chennai", occupation="Software engineer", live_dial=True,
            external_id="MF-CUST-200914")
        # 1. Credit card: payment arrived on the due date but a late fee was charged anyway.
        due = self.today - timedelta(days=9)
        card = Account.objects.create(
            borrower=b, product="credit_card", reference="CC-44120", credit_limit=D(150000),
            outstanding=D("61840.00"), amount_due=D("0.00"), late_fee=D("750.00"),
            interest_rate=D("42.00"), due_date=due, status="overdue",
            opened_on=due - timedelta(days=640))
        for k, (shop, amt) in enumerate([("Amazon", 4280), ("Swiggy", 1260), ("Croma", 18990),
                                         ("Indian Oil", 3100), ("MakeMyTrip", 11420)]):
            self.ledger(card, due - timedelta(days=48 - k * 6), "purchase", shop, amt)
        self.ledger(card, due - timedelta(days=30), "payment", "UPI payment", -3050)
        self.ledger(card, due - timedelta(days=21), "fee", "Statement: minimum due 3,092", 0)
        self.ledger(card, due, "payment", "UPI payment (23:41)", -3100)
        self.ledger(card, due + timedelta(days=1), "late_fee", "Late payment fee", 750)
        # 2. Personal loan: EMI 12 days overdue; salary comes on the 1st.
        due2 = self.today - timedelta(days=12)
        pl = Account.objects.create(
            borrower=b, product="personal_loan", reference="PL-58231", outstanding=D("186300.00"),
            amount_due=D("8450.00"), late_fee=D("600.00"), interest_overdue=D("67.60"),
            instalment=D("8450.00"), interest_rate=D("16.00"), due_date=due2, status="overdue",
            opened_on=due2 - timedelta(days=420))
        for k in range(3, 0, -1):
            d = due2 - timedelta(days=30 * k)
            self.ledger(pl, d - timedelta(days=20), "emi", f"Instalment {d:%b %Y}", 8450)
            self.ledger(pl, d - timedelta(days=1), "payment", "NACH auto-debit", -8450)
        self.ledger(pl, due2 - timedelta(days=20), "emi", f"Instalment {due2:%b %Y}", 8450)
        self.ledger(pl, due2, "fee", "NACH auto-debit returned: insufficient balance", 0)
        self.ledger(pl, due2 + timedelta(days=1), "late_fee", "Late payment fee", 600)
        self.ledger(pl, due2 + timedelta(days=11), "interest", "Penal interest on overdue EMI",
                    D("67.60"))
        # One earlier unanswered attempt, so the agent has history.
        Call.objects.create(
            borrower=b, account=pl, purpose="overdue", status="no_answer", outcome="no_answer",
            scheduled_for=self.at(self.today - timedelta(days=2), 18, 40),
            ended_at=self.at(self.today - timedelta(days=2), 18, 41), qa_status="done",
            summary="No answer.")

    # -- everyone else -------------------------------------------------------------------
    def seed_person(self, i, name, city, lang, occupation, salaried):
        digits = f"9{R.randint(100000000, 999999999)}"
        dob = date(R.randint(1972, 2000), R.randint(1, 12), R.randint(1, 28))
        b = Borrower.objects.create(name=name, phone=f"+91{digits}", date_of_birth=dob,
                                    language=lang, city=city, occupation=occupation,
                                    external_id=f"MF-CUST-{100300 + i * 17}",
                                    consent=i != 19, do_not_call=i == 29)
        n_acc = R.choices([1, 2, 3], weights=[45, 40, 15])[0]
        products = R.sample(["credit_card", "personal_loan", "two_wheeler_loan",
                             "consumer_durable", "bnpl", "gold_loan"], n_acc)
        if i % 3 == 0 and "credit_card" not in products:
            products[0] = "credit_card"
        dpd = R.choice([-3, -2, -1, 2, 4, 6, 8, 11, 14, 17, 19, 23, 27, 33, 38, 46, 52, 64, 71])
        accounts = []
        for j, p in enumerate(products):
            d = dpd if j == 0 else R.choice([dpd, R.choice([-5, -2, 3, 9, 15])])
            accounts.append(self.make_account(b, p, d))
        if i in (7, 15):  # fully paid customer
            for a in accounts:
                a.status, a.amount_due, a.late_fee, a.interest_overdue = "paid", 0, 0, 0
                a.save()
            return
        self.seed_history(b, accounts, salaried, i)

    def seed_history(self, b, accounts, salaried, i):
        main = max(accounts, key=lambda a: a.dpd)
        if main.dpd <= 0 and R.random() < 0.6:
            return  # pre-due: no calls yet
        hour = R.choice([18, 19]) if salaried else R.choice([10, 11, 12, 16])
        days_back = sorted(R.sample(range(1, 14), k=R.choice([1, 2, 2, 3])), reverse=True)
        story = R.choices(
            ["promise_kept", "promise_broken", "promise_pending", "plan", "hardship",
             "dispute_upheld", "dispute_explained", "callback", "refused", "wrong_party",
             "unreachable", "not_verified", "settlement"],
            weights=[16, 8, 12, 9, 4, 4, 4, 9, 3, 3, 7, 2, 3])[0]
        if i == 4:
            story = "hardship"
        if i == 1:
            story = "promise_broken"
        if i == 0:
            story = "dispute_upheld"
        if i == 8:
            story = "settlement"
        if i == 12:
            story = "plan_approved"
        for k, back in enumerate(days_back):
            day = self.today - timedelta(days=back)
            start = self.at(day, hour - (1 if hour == 19 else 0), R.randint(0, 50))
            last = k == len(days_back) - 1
            if not last:
                self.no_answer(b, main, start)
                continue
            self.connected_call(b, main, start, story, day)

    def no_answer(self, b, acc, start):
        Call.objects.create(borrower=b, account=acc, purpose="overdue", status="no_answer",
                            outcome="no_answer", scheduled_for=start, qa_status="done",
                            ended_at=start + timedelta(seconds=38), summary="No answer.")

    def connected_call(self, b, acc, start, story, day):
        dur = timedelta(seconds=R.randint(95, 290))
        purpose = "reminder" if acc.dpd <= 0 else "overdue"
        call = Call.objects.create(
            borrower=b, account=acc, purpose=purpose, status="completed", scheduled_for=start,
            started_at=start, ended_at=start + dur, ai_disclosed=True,
            identity_verified=story not in ("wrong_party", "not_verified"),
            verification_attempts=2 if story == "not_verified" else 1, qa_status="done",
            languages=[b.get_language_display()])
        total = acc.total_due
        log = [{"tool": "verify_identity", "args": {"date_of_birth": "****"},
                "result": {"ok": True, "verified": story not in ("not_verified",)},
                "ok": True, "t": 21.4}]
        if story == "wrong_party":
            log = []
        if call.identity_verified:
            log.append({"tool": "get_accounts", "args": {}, "result": {
                "ok": True, "accounts": [{"account_ref": a.reference,
                                          "product": a.get_product_display(),
                                          "total_due_now": str(a.total_due),
                                          "days_past_due": max(a.dpd, 0)}
                                         for a in b.accounts.all()]}, "ok": True, "t": 28.9})
        outcome, next_action, summary = "", "", ""
        pdate = day + timedelta(days=R.choice([2, 3, 5, 6]))
        if story in ("promise_kept", "promise_broken", "promise_pending"):
            if story == "promise_pending":
                pdate = self.today + timedelta(days=R.choice([1, 2, 3, 5]))
            st = {"promise_kept": "kept", "promise_broken": "broken"}.get(story, "pending")
            if st != "pending" and pdate >= self.today:
                pdate = self.today - timedelta(days=1)
            Promise.objects.create(account=acc, call=call, amount=total, promised_date=pdate,
                                   status=st)
            log.append({"tool": "record_promise", "args": {"account_ref": acc.reference,
                        "amount": float(total), "date": pdate.isoformat()},
                        "result": {"ok": True, "recorded": True}, "ok": True, "t": 96.2})
            outcome = "promise"
            next_action = f"Reminder call before {pdate:%d %b}; confirm payment on {pdate:%d %b}."
            summary = (f"{b.first_name} confirmed the {acc.get_product_display().lower()} dues of "
                       f"₹{total:,.0f}, said the payment slipped because of "
                       f"{R.choice(['a delayed salary', 'a medical expense at home', 'travel', 'a family wedding', 'slow business this month'])}"
                       f", and promised to pay in full by {pdate:%d %b}.")
            if st == "kept":
                Payment.objects.create(account=acc, call=call, amount=total, method="UPI",
                                       reference=f"UTR{R.randint(10**9, 10**10)}",
                                       paid_at=self.at(pdate, R.randint(9, 20), R.randint(0, 59)))
                self.ledger(acc, pdate, "payment", "UPI payment", -total)
                acc.status, acc.amount_due, acc.late_fee, acc.interest_overdue = "paid", 0, 0, 0
            elif st == "broken":
                acc.status = "overdue"
            else:
                acc.status = "promised"
            acc.save()
        elif story in ("plan", "hardship", "plan_approved"):
            hardship = story == "hardship"
            approved = story == "plan_approved"
            n = 6 if hardship else 5 if approved else 3
            waived = acc.late_fee
            plan_total = total - waived
            first = r100(plan_total * D("0.10" if hardship else "0.35"))
            start_day = day + timedelta(days=R.choice([3, 5, 7]))
            log.append({"tool": "check_offer", "args": {"account_ref": acc.reference,
                        "instalments": 4, "first_payment": float(first * D("0.6"))},
                        "result": {"ok": True, "allowed": False, "reasons": [
                            "Instalments must be between 1 and 3."]}, "ok": True, "t": 112.0})
            if hardship:
                log.append({"tool": "offer_relief_plan", "args": {"account_ref": acc.reference,
                            "situation": "Lost job last month"}, "result": {"ok": True},
                            "ok": True, "t": 130.5})
            PaymentPlan.objects.create(
                account=acc, call=call, kind="hardship" if hardship else "standard",
                total=plan_total, late_fee_waived=waived,
                schedule=plan_schedule(plan_total, first, n, start_day),
                reason="Lost job last month; new job starts in January" if hardship
                else "Cash flow gap this month")
            Promise.objects.create(account=acc, call=call, amount=first,
                                   promised_date=start_day,
                                   status="kept" if start_day < self.today else "pending")
            if start_day < self.today:
                Payment.objects.create(account=acc, call=call, amount=first, method="UPI",
                                       reference=f"UTR{R.randint(10**9, 10**10)}",
                                       paid_at=self.at(start_day, 11, 5))
                self.ledger(acc, start_day, "payment", "UPI payment (plan instalment 1)", -first)
            if waived:
                self.ledger(acc, day, "reversal", "Late fee waived under payment plan", -waived)
                acc.late_fee = 0
            acc.status = "hardship" if hardship else "plan"
            acc.save()
            log.append({"tool": "create_payment_plan", "args": {
                "account_ref": acc.reference, "instalments": n, "first_payment": float(first),
                "first_payment_date": start_day.isoformat(), "waive_late_fee": bool(waived),
                "hardship": hardship}, "result": {"ok": True, "plan_created": True},
                "ok": True, "t": 171.3})
            if approved:
                h = Handoff.objects.create(
                    call=call, account=acc, kind="approval", reason="beyond_policy_offer",
                    summary=f"{b.first_name}'s factory shift work was cut; can pay ₹{first:,.0f} now "
                            "and the rest over five months. Policy allows three.",
                    recommendation="Approve 5 instalments: stable 3-year repayment history and "
                                   "a credible reason.",
                    talking_points=["Good repayment history", "Reduced shifts, not job loss"],
                    requested={"instalments": 5, "first_payment": float(first),
                               "waive_late_fee": True},
                    sentiment="anxious", language=b.get_language_display(), status="approved",
                    decided_by="Rakesh M. (team lead)", decision_note="Approved, good history.",
                    created_at=start + timedelta(seconds=120),
                    decided_at=start + timedelta(seconds=139))
                log.append({"tool": "request_supervisor", "args": {
                    "kind": "approval", "reason": "beyond_policy_offer"}, "result": {
                    "ok": True, "decision": "approved", "approval_id": h.pk}, "ok": True,
                    "t": 120.4})
            outcome = "hardship_plan" if hardship else "plan_agreed"
            next_action = f"Reminder before first payment of ₹{first:,.0f} on {start_day:%d %b}."
            summary = (f"{b.first_name} " + ("reported losing their job last month. The agent "
                       f"offered the lender's hardship options and agreed a {n}-month plan "
                       f"with the late fee waived and a first payment of ₹{first:,.0f}."
                       if hardship else
                       f"asked to split ₹{total:,.0f} into four payments; policy allows three, "
                       f"so the agent offered three with ₹{first:,.0f} first and the late fee "
                       "waived. Accepted."))
        elif story in ("dispute_upheld", "dispute_explained"):
            upheld = story == "dispute_upheld"
            fee = acc.late_fee or D(500)
            finding = (f"Payment was received on the due date; the late fee of ₹{fee:,.0f} "
                       "was charged in error." if upheld else
                       f"The payment arrived {R.randint(2, 5)} days after the due date, so the "
                       f"late fee of ₹{fee:,.0f} is valid.")
            Dispute.objects.create(account=acc, call=call, category="late_fee",
                                   description="Says the payment was made on time.",
                                   amount=fee if upheld else 0, ledger_finding=finding,
                                   resolution="upheld" if upheld else "explained",
                                   status="resolved")
            log.append({"tool": "raise_dispute", "args": {"account_ref": acc.reference,
                        "category": "late_fee", "description": "Paid on time"},
                        "result": {"ok": True, "finding": finding}, "ok": True, "t": 88.0})
            if upheld:
                self.ledger(acc, day, "reversal", "Reversed after dispute: late fee", -fee)
                acc.late_fee = 0
                acc.save()
            outcome = "dispute_resolved"
            pdate = day + timedelta(days=3)
            st = "kept" if pdate < self.today else "pending"
            Promise.objects.create(account=acc, call=call, amount=acc.total_due,
                                   promised_date=pdate, status=st)
            next_action = f"Confirm payment of the corrected balance by {pdate:%d %b}."
            summary = (f"{b.first_name} disputed the late fee. " + finding +
                       (" The fee was reversed on the call." if upheld else
                        " The agent explained the dates calmly.") +
                       f" Promised to pay the balance by {pdate:%d %b}.")
        elif story == "callback":
            cb = self.at(self.today + timedelta(days=R.choice([0, 0, 1])),
                         R.choice([12, 13, 17, 18]), R.choice([0, 15, 30]))
            Call.objects.create(borrower=b, account=acc, purpose="callback", status="scheduled",
                                scheduled_for=cb, context_note=(
                                    f"Borrower asked to be called back. Reason: "
                                    f"{R.choice(['in a meeting', 'driving', 'at the hospital with a parent', 'wants to check with spouse first'])}. "
                                    f"Previous call #{call.pk}."))
            log.append({"tool": "schedule_callback", "args": {"when": cb.isoformat()[:16]},
                        "result": {"ok": True, "scheduled_for": cb.strftime("%Y-%m-%d %H:%M"),
                                   "moved_into_calling_hours": False}, "ok": True, "t": 41.0})
            outcome = "callback"
            next_action = f"Call back on {cb:%d %b at %H:%M} as requested."
            summary = (f"{b.first_name} was busy and asked for a call back on "
                       f"{cb:%d %b at %I:%M %p}. Booked; no amounts discussed yet.")
        elif story == "settlement":
            h = Handoff.objects.create(
                call=call, account=acc, kind="handoff", reason="settlement_request",
                summary=f"{b.first_name} asked to settle {acc.get_product_display().lower()} dues "
                        f"of ₹{total:,.0f} for ₹{r100(total * D('0.6')):,.0f}, citing business losses.",
                recommendation="Decline the settlement; offer the 6-month hardship plan. A "
                               "settlement would be reported as 'settled' to bureaus.",
                talking_points=["Explain bureau impact of settlement",
                                "Offer hardship plan with late fee waiver"],
                requested={"settlement_amount": float(r100(total * D("0.6"))),
                           "settlement_pct": 60},
                sentiment="anxious", language=b.get_language_display(), status="taken_over",
                decided_by="Kavitha R. (collections supervisor)",
                decision_note="I'll call him personally this afternoon.",
                created_at=start + timedelta(seconds=95),
                decided_at=start + timedelta(seconds=118))
            log.append({"tool": "search_knowledge", "args": {"query": "settlement request"},
                        "result": {"ok": True, "results": [{"title": "Settlement requests"}]},
                        "ok": True, "t": 80.2})
            log.append({"tool": "request_supervisor", "args": {"kind": "handoff",
                        "reason": "settlement_request"}, "result": {
                            "ok": True, "decision": "taken_over", "specialist": h.decided_by},
                        "ok": True, "t": 96.0})
            outcome = "handed_off"
            next_action = "Supervisor Kavitha R. to call the borrower personally today."
            summary = (f"{b.first_name} asked for a one-time settlement at 60%. The agent "
                       "explained the bureau impact from the knowledge base and asked a "
                       "supervisor, who took over the case and will call back personally.")
        elif story == "refused":
            outcome = "refused"
            next_action = "Retry in 3 days with a payment-plan offer."
            summary = (f"{b.first_name} confirmed the dues but refused to commit, saying the "
                       "bank's charges were unfair. The agent explained the charges once and "
                       "did not press further.")
        elif story == "wrong_party":
            call.identity_verified = False
            outcome = "wrong_party"
            next_action = "Retry after 6 pm when the borrower is home."
            summary = ("A family member answered. The agent shared no details and asked for a "
                       "better time to reach the borrower.")
        elif story == "not_verified":
            outcome = "not_verified"
            next_action = "Retry tomorrow; no details shared."
            summary = ("The person could not confirm the date of birth after two attempts. "
                       "The agent ended the call without sharing any account detail.")
        else:  # unreachable: only the no-answer attempt
            call.status, call.outcome = "no_answer", "no_answer"
            call.started_at, call.identity_verified, call.ai_disclosed = None, False, False
            call.summary = "No answer."
            call.save()
            return
        call.outcome, call.next_action, call.summary = outcome, next_action[:200], summary
        call.tool_log = log + [{"tool": "end_call", "args": {"outcome": outcome,
                                "next_action": next_action}, "result": {"ok": True},
                                "ok": True, "t": round(dur.total_seconds() - 6, 1)}]
        call.transcript = template_transcript(b, acc, outcome, total)
        rng = random.Random(call.pk)
        agent_turns = sum(1 for e in call.transcript if e["role"] == "agent")
        call.latencies = [{"t": e["t"], "ms": int(rng.gauss(820, 170))}
                          for e in call.transcript[2:] if e["role"] == "agent"][:agent_turns]
        call.interruptions = rng.choice([0, 0, 1, 1, 2])
        call.sentiment = {"promise": "cooperative", "plan_agreed": "cooperative", "handed_off": "anxious",
                          "hardship_plan": "distressed", "dispute_resolved": "frustrated",
                          "callback": "neutral", "refused": "hostile", "wrong_party": "neutral",
                          "not_verified": "anxious"}[outcome]
        call.compliance_checks = default_checks(call)
        call.compliance_score = round(100 * sum(c["passed"] for c in call.compliance_checks)
                                      / len(call.compliance_checks))
        call.save()

    def seed_upcoming(self):
        """Reminder calls before pending promises."""
        for p in Promise.objects.filter(status="pending").select_related("account__borrower"):
            when = self.at(max(p.promised_date - timedelta(days=1), self.today), 10, 30)
            if when < self.now:
                continue
            Call.objects.create(borrower=p.account.borrower, account=p.account,
                                purpose="promise_followup", status="scheduled",
                                scheduled_for=when, context_note=(
                                    f"Reminder before the promised payment of "
                                    f"{p.amount} on {p.promised_date}."))


def default_checks(call):
    from core.agent.qa import LABELS
    rng = random.Random(call.pk * 7)
    checks = []
    for key, lab in LABELS.items():
        if key == "offers_within_policy" and not any(
                e["tool"] in ("create_payment_plan", "record_promise", "check_offer")
                for e in call.tool_log):
            continue
        passed = True
        evidence = "Checked."
        if key == "ai_disclosed":
            evidence = "Opening: \"I'm Ava, an AI assistant calling on behalf of Meridian Finance.\""
        elif key == "verified_before_details":
            evidence = "Identity verified before account data was read."
        elif key == "language_matched" and rng.random() < 0.05:
            passed, evidence = False, "Borrower switched to their own language twice; the agent stayed in English."
        elif key == "figures_from_tools":
            evidence = "All amounts match get_accounts."
        elif key == "next_action_set":
            evidence = f"Next action: {call.next_action}"
        elif key == "calling_hours":
            evidence = f"Call started {timezone.localtime(call.started_at):%H:%M}."
        elif key == "respectful" and call.outcome == "refused" and rng.random() < 0.5:
            passed, evidence = False, "Agent repeated the overdue amount three times after the borrower declined."
        checks.append({"key": key, "label": lab, "passed": passed, "evidence": evidence})
    return checks


def template_transcript(b, acc, outcome, total):
    """A plausible transcript skeleton; `manage.py enrich` rewrites these with Gemini."""
    n = b.first_name
    t = [("agent", f"Hello, I'm Ava, an AI assistant calling on behalf of Meridian Finance. "
                   f"This call is recorded for quality. Am I speaking with {b.name}?")]
    if outcome == "wrong_party":
        return _timed(t + [("borrower", f"No, this is his sister. {n} is not at home."),
                           ("agent", f"Thank you. When would be a good time to reach {n}?"),
                           ("borrower", "After seven in the evening."),
                           ("agent", "Thank you, I'll try then. Have a good day.")])
    t += [("borrower", "Yes, speaking."),
          ("agent", "Thank you. To confirm it's you, could you tell me your date of birth?"),
          ("borrower", f"{b.date_of_birth:%d %B %Y}.")]
    if outcome == "not_verified":
        return _timed(t[:-1] + [("borrower", "Why do you need that? Just tell me what it is."),
                                ("agent", "I'm sorry, I can only discuss this after confirming "
                                          "your identity. Could you share your date of birth?"),
                                ("borrower", "No. Call later."),
                                ("agent", "Understood. I won't share any details. Goodbye.")])
    t += [("agent", f"Thank you, {n}. Your {acc.get_product_display().lower()} payment is "
                    f"{max(acc.dpd, 0)} days overdue. The total due is ₹{total:,.0f}.")]
    tail = {
        "promise": [("borrower", "Yes, salary got delayed. I'll pay this week."),
                    ("agent", "Thanks. Which date works for the full amount?"),
                    ("borrower", "By Friday."),
                    ("agent", "Noted: full payment by Friday. I'll call a day before as a "
                              "reminder. Thank you.")],
        "plan_agreed": [("borrower", "I can't pay it all at once. Can I split it in four?"),
                        ("agent", "I can't offer four, but I can do three payments, with the "
                                  "late fee waived. Would that work?"),
                        ("borrower", "Okay, three is fine."),
                        ("agent", "Done. I've set up the plan; you'll get a reminder before "
                                  "each payment.")],
        "hardship_plan": [("borrower", "I lost my job last month. I really can't pay now."),
                          ("agent", "I'm sorry to hear that. There's a hardship option: six "
                                    "small monthly payments with the late fee waived."),
                          ("borrower", "That would help. Thank you."),
                          ("agent", "I've set it up. Take care, and call us if anything "
                                    "changes.")],
        "dispute_resolved": [("borrower", "I paid on the due date itself. Why is there a late "
                                          "fee?"),
                             ("agent", "Let me check the ledger right now."),
                             ("agent", "You're right: the payment arrived on the due date. "
                                       "I've reversed the late fee."),
                             ("borrower", "Okay, good. I'll pay the rest by Wednesday.")],
        "callback": [("borrower", "I'm driving right now. Can you call me after one?"),
                     ("agent", "Of course. I'll call you back at 1 pm. Drive safe.")],
        "refused": [("borrower", "These charges are unfair. I'm not paying the late fee."),
                    ("agent", "I understand. The late fee was charged because the payment "
                              "arrived after the due date. Would a payment plan help?"),
                    ("borrower", "No. Don't call me for this."),
                    ("agent", "Understood. Thank you for your time.")],
        "handed_off": [("borrower", "Business is very bad. Can I settle this for sixty percent?"),
                       ("agent", "I understand. I can't agree a settlement myself; let me check "
                                 "with my supervisor. Please hold for a moment."),
                       ("agent", "Thank you for waiting. My supervisor Kavitha will call you "
                                 "personally this afternoon to discuss it.")],
    }[outcome]
    lines = t + tail
    if b.language in CODE_SWITCH and outcome in CODE_SWITCH[b.language]:
        lines = t[:4] + CODE_SWITCH[b.language][outcome](n, total)
    return _timed(lines)


CODE_SWITCH = {
    "hinglish": {
        "promise": lambda n, total: [
            ("borrower", "Haan haan, pata hai. Salary thodi late aayi is month, bas isliye."),
            ("agent", f"Koi baat nahi {n}. Total due ₹{total:,.0f} hai. Aap kab tak pay kar paoge?"),
            ("borrower", "Friday tak pakka kar dunga, full amount."),
            ("agent", "Theek hai, Friday tak full payment note kar liya. Main ek din pehle "
                      "reminder call karungi. Thank you!")],
        "dispute_resolved": lambda n, total: [
            ("borrower", "Arre maine due date pe hi pay kiya tha, phir late fee kyun lagi?"),
            ("agent", "Main abhi ledger check karti hoon, ek second."),
            ("agent", "Aap sahi ho, payment due date pe aa gaya tha. Late fee reverse kar di hai."),
            ("borrower", "Achha, thanks. Baaki Wednesday tak de dunga.")],
        "callback": lambda n, total: [
            ("borrower", "Abhi drive kar raha hoon yaar, ek baje ke baad call karo na."),
            ("agent", "Bilkul, main ek baje call karti hoon. Drive safe!")],
    },
    "ta": {
        "promise": lambda n, total: [
            ("borrower", "Aama, theriyum. Indha month konjam tight-a irukku, salary late."),
            ("agent", f"Purinjikiren {n}. Total due ₹{total:,.0f}. Eppo pay panna mudiyum?"),
            ("borrower", "Friday kulla full-a pay pannidren."),
            ("agent", "Sari, Friday kulla full payment-nu note pannitten. Oru naal munnadi "
                      "reminder call panren. Nandri!")],
        "callback": lambda n, total: [
            ("borrower", "Ippo office meeting-la irukken, oru mani-ku apram call pannunga."),
            ("agent", "Kandippa, oru mani-ku call panren. Thank you!")],
    },
    "hi": {
        "promise": lambda n, total: [
            ("borrower", "Ji, is mahine thodi dikkat thi. Main jaldi bhar dunga."),
            ("agent", f"Samajh sakti hoon {n} ji. Kul baaki ₹{total:,.0f} hai. Kis din tak "
                      "bhar payenge?"),
            ("borrower", "Shukravaar tak poora bhar dunga."),
            ("agent", "Theek hai, shukravaar tak poori payment note kar li hai. Dhanyavaad.")],
    },
}
_unused = None


def _timed(lines):
    out, t = [], 1.0
    for role, text in lines:
        out.append({"role": role, "text": text, "t": round(t, 1)})
        t += 3 + len(text) / 14
    return out
