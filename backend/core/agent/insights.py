"""Customer insights across calls (bonus): recurring themes, reasons, questions, and
what the lender should change. Gemini reads the summaries and borrower lines."""
import json
import os
from collections import Counter
from datetime import timedelta

from django.utils import timezone
from google.genai import types

from ..models import Call, InsightReport

MODEL = os.environ.get("RECOVA_TEXT_MODEL", "gemini-3.8-flash")

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "headline": {"type": "STRING"},
        "themes": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "theme": {"type": "STRING"}, "share_pct": {"type": "INTEGER"},
            "calls": {"type": "INTEGER"}, "example_quote": {"type": "STRING"},
            "recommendation": {"type": "STRING"}},
            "required": ["theme", "share_pct", "calls", "example_quote", "recommendation"]}},
        "non_payment_reasons": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "reason": {"type": "STRING"}, "count": {"type": "INTEGER"}},
            "required": ["reason", "count"]}},
        "top_questions": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "question": {"type": "STRING"}, "count": {"type": "INTEGER"}},
            "required": ["question", "count"]}},
        "opportunities": {"type": "ARRAY", "items": {"type": "STRING"}},
    },
    "required": ["headline", "themes", "non_payment_reasons", "top_questions", "opportunities"],
}


def generate(days=30):
    from .session import text_client
    calls = list(Call.objects.filter(status="completed", scheduled_for__gte=timezone.now()
                                     - timedelta(days=days)).exclude(summary="")
                 .exclude(outcome="no_answer").select_related("borrower", "account"))
    rows = []
    for c in calls:
        said = " | ".join(e["text"] for e in c.transcript if e["role"] == "borrower")[:400]
        rows.append({"id": c.pk, "outcome": c.outcome, "sentiment": c.sentiment,
                     "language": c.borrower.get_language_display(),
                     "product": c.account.get_product_display() if c.account else "",
                     "summary": c.summary[:300], "borrower_said": said})
    prompt = (f"You analyse {len(rows)} debt-collection calls made by an AI agent for a lender. "
              "Find recurring themes in why borrowers miss payments, what they ask, and what "
              "the lender should change in products, processes or communication. Be specific "
              "and quantitative (counts and shares from the data). Quotes must be real "
              "borrower words from the data.\n\n" + json.dumps(rows, default=str))
    resp = text_client().models.generate_content(
        model=MODEL, contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json",
                                           response_schema=SCHEMA, temperature=0.2,
                                           thinking_config=types.ThinkingConfig(
                                               thinking_level="low")))
    data = json.loads(resp.text)
    data["sentiment_mix"] = [{"sentiment": k, "count": n} for k, n in
                             Counter(c.sentiment for c in calls if c.sentiment).most_common()]
    langs = Counter(lang for c in calls for lang in (c.languages or
                    [c.borrower.get_language_display()]))
    data["language_mix"] = [{"language": k, "count": n} for k, n in langs.most_common()]
    return InsightReport.objects.create(model=MODEL, calls_analysed=len(calls), data=data)
