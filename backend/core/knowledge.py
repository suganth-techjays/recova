"""Organisational knowledge the agent is grounded in: the lender's policies and FAQs.

Search is a small, fast lexical ranker (title and tag boosts, synonyms) so it adds
no network round-trip in the middle of a live call.
"""
import math
import re
from collections import Counter

ARTICLES = [
    ("Late payment fee schedule", "Fees & charges", ["late fee", "charges", "credit card", "loan"],
     "A late payment fee is charged the day after the due date if the minimum amount due (cards) or the instalment (loans) is not received in full by the due date.\n"
     "Credit cards, by statement balance: below 25,000: 500; 25,000 to 50,000: 750; above 50,000: 1,200.\n"
     "Personal loan: 600. Two-wheeler loan: 500. Consumer durable loan: 450. Buy now, pay later: 250. Gold loan: 350.\n"
     "The fee is charged once per missed due date. It is reversed in full if the payment was in fact received on or before the due date."),
    ("Payment posting and cut-off times", "Payments", ["posting", "cut-off", "paid on time", "due date", "upi", "neft"],
     "Payments made by UPI, debit card or the app up to 11:59 pm on the due date are treated as on time, even if they appear in the ledger the next morning.\n"
     "NEFT and IMPS received after 6 pm post on the next working day but are back-dated to the day the bank received them.\n"
     "Cheques are credited on clearance. If a payment made on the due date attracted a late fee, the fee is reversed on request after the ledger check."),
    ("How payments are applied", "Payments", ["allocation", "apply", "order", "partial payment"],
     "Each payment is applied in this order: fees and charges, then overdue interest, then the overdue instalment or minimum due, then the current balance.\n"
     "A partial payment reduces the overdue amount but does not stop the account being reported as overdue until the full overdue amount is paid."),
    ("Credit card minimum amount due", "Credit cards", ["minimum due", "credit card", "statement"],
     "The minimum amount due is 5% of the statement balance plus any fees, overdue amount and card EMIs.\n"
     "Paying only the minimum avoids a late fee but interest is charged on the remaining balance from the transaction date."),
    ("Credit card interest", "Credit cards", ["interest", "finance charge", "apr", "credit card"],
     "Interest is 3.5% a month (42% a year) on any balance not paid in full by the due date, charged from the date of each transaction.\n"
     "The interest-free period applies only when the previous statement was paid in full."),
    ("Penal interest on overdue loan instalments", "Loans", ["penal interest", "overdue interest", "loan", "emi", "instalment"],
     "Overdue loan instalments attract penal interest of 2% a month on the overdue instalment only, calculated daily, until it is paid."),
    ("Credit bureau reporting", "Credit score", ["credit score", "cibil", "bureau", "report", "credit report"],
     "Account status is reported to credit bureaus once a month, including days past due.\n"
     "Paying the full overdue amount brings the account to current from the next monthly report. Past late payments stay in the history; they are not deleted.\n"
     "An agreed payment plan that is kept is reported as current; a settled account is reported as 'settled', which lowers the score more than paying in full."),
    ("Ways to pay", "Payments", ["pay", "upi", "app", "netbanking", "payment link", "how to pay"],
     "Borrowers can pay by UPI to meridianfinance@upi using the account reference as the note, through the Meridian app, by netbanking, or at any branch.\n"
     "Payments by UPI and the app reflect within minutes. Auto-debit (NACH) can be re-presented on a date the borrower chooses within 5 days."),
    ("Auto-debit (NACH) returns", "Payments", ["nach", "auto debit", "bounce", "ecs", "mandate"],
     "If an auto-debit is returned for insufficient balance, the instalment becomes overdue and a late fee applies.\n"
     "The borrower can ask for the debit to be re-presented on a chosen date within 5 days, or pay directly. There is no separate bounce charge."),
    ("Hardship assistance programme", "Hardship", ["hardship", "job loss", "medical", "illness", "death", "relief"],
     "Borrowers facing job loss, a medical emergency, a death in the family or a natural disaster can get relief without documents for the first 30 days:\n"
     "1) defer the due date by up to 30 days with the late fee waived, or 2) a plan of up to 6 monthly payments with 10% first and the late fee waived.\n"
     "Relief beyond these options, a settlement, or relief for someone who sounds at risk must be approved by a supervisor."),
    ("Standard payment plans", "Payment plans", ["plan", "instalments", "split", "emi plan"],
     "Overdue amounts can be split into up to 3 payments, with at least 30% paid first and the rest monthly.\n"
     "A one-time late fee waiver is allowed per account with a plan. Plans beyond these limits need supervisor approval."),
    ("Promises to pay", "Payment plans", ["promise", "commitment", "pay later", "date"],
     "A promise to pay must cover the full amount due and fall within 10 days. A reminder call is made the day before.\n"
     "If the payment does not arrive, the promise is marked broken and the borrower is called again."),
    ("Disputes and charge reversals", "Disputes", ["dispute", "wrong charge", "reversal", "already paid", "not mine"],
     "Disputes are checked against the ledger during the call. A fee charged in error is reversed immediately.\n"
     "If a charge cannot be verified (for example an unrecognised card transaction), it goes to the disputes team, collection on that amount is paused, and the borrower gets a written reply within 7 working days."),
    ("Settlement requests", "Hardship", ["settlement", "settle", "one time settlement", "ots", "discount"],
     "The agent cannot offer settlements or discounts on the amount owed. Any settlement request goes to a supervisor, who decides on the call or arranges a callback.\n"
     "Borrowers should know a settled account is reported to credit bureaus as 'settled'."),
    ("Fair collection conduct", "Conduct", ["calling hours", "conduct", "harassment", "privacy", "third party"],
     "Collection calls are made only between 8 am and 7 pm local time, at most twice a day.\n"
     "Account details are shared only with the verified borrower. No threats, shaming or contact with family, employer or neighbours.\n"
     "Automated agents identify themselves as AI at the start of every call. Every call is recorded and reviewed."),
    ("Complaints and grievance redressal", "Conduct", ["complaint", "grievance", "escalate", "ombudsman", "manager"],
     "Borrowers can raise a complaint on the app, by email to grievance@meridianfinance.example or by calling the helpline. Complaints are acknowledged within 1 working day and resolved within 30 days.\n"
     "If unresolved, the borrower can approach the financial ombudsman. A borrower who asks for a person is transferred to a supervisor."),
    ("Loan foreclosure and prepayment", "Loans", ["foreclosure", "prepay", "close loan", "part payment"],
     "Personal loans can be closed early after 6 instalments with a 3% charge on the principal outstanding. Part-prepayments of up to 25% a year are free."),
]

SYNONYMS = {
    "emi": "instalment", "installment": "instalment", "cibil": "credit score",
    "score": "credit score", "fine": "fee", "penalty": "fee", "charged": "charge",
    "settle": "settlement", "bounce": "nach", "autodebit": "nach", "late": "late fee",
    "salary": "date", "lost": "job loss", "hospital": "medical", "sick": "illness",
}

_TOKEN = re.compile(r"[a-z0-9]+")


def _tokens(text):
    words = _TOKEN.findall(text.lower())
    out = []
    for w in words:
        out.append(w)
        if w in SYNONYMS:
            out.extend(_TOKEN.findall(SYNONYMS[w]))
    return out


def search(query, articles, limit=3):
    """Rank articles for a query. `articles` is a list of objects with title/body/tags."""
    q = Counter(_tokens(query))
    if not q:
        return []
    docs = [(a, _tokens(a.title) * 3 + _tokens(" ".join(a.tags)) * 2 + _tokens(a.body))
            for a in articles]
    n = len(docs)
    df = Counter(t for _, toks in docs for t in set(toks))
    scored = []
    for a, toks in docs:
        tf = Counter(toks)
        score = sum((1 + math.log(tf[t])) * math.log(1 + n / df[t]) * w
                    for t, w in q.items() if tf[t])
        if score > 0:
            scored.append((score, a))
    scored.sort(key=lambda x: -x[0])
    top = scored[0][0] if scored else 1
    return [(a, round(s / top, 2)) for s, a in scored[:limit]]


def snippet(body, query, size=320):
    words = set(_tokens(query))
    lines = [ln for ln in body.split("\n") if ln.strip()]
    best = max(lines, key=lambda ln: len(words & set(_tokens(ln))))
    rest = [ln for ln in lines if ln is not best]
    text = " ".join([best] + rest)
    return text[:size] + ("..." if len(text) > size else "")
