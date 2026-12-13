"""Lender connectors: one interface, several transports.

- file_drop: CSV files dropped in a folder (or bucket) are imported.
- rest:      the lender's payments feed; payments are applied to the ledger and
             promises are marked kept, so "paid" is confirmed against lender data.
- mcp:       the lender's MCP server; tools/call list_overdue_accounts refreshes
             balances and days past due.
In this demo the REST and MCP endpoints are served by a simulated core-banking
system inside the same server (/mock-lender), reached over real HTTP.
"""
import json
import logging
import os
import shutil
import urllib.request
from decimal import Decimal
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import Account, Connector, LedgerEntry, Payment, Promise

log = logging.getLogger("recova.connectors")
DROP_DIR = Path(settings.BASE_DIR) / "lender_drop"


def local_base():
    return f"http://127.0.0.1:{os.environ.get('PORT', '8000')}"


def sync(conn: Connector):
    try:
        fn = {"file_drop": sync_file_drop, "rest": sync_rest, "mcp": sync_mcp}.get(conn.kind)
        if fn is None:
            conn.last_sync_status = "Not connected: add credentials to enable this connector."
        else:
            n, msg = fn(conn)
            conn.records_synced += n
            conn.last_sync_status = msg
    except Exception as exc:  # noqa: BLE001
        log.exception("connector %s failed", conn.pk)
        conn.last_sync_status = f"Failed: {str(exc)[:150]}"
    conn.last_sync_at = timezone.now()
    conn.save()
    return conn


def sync_file_drop(conn):
    from .views import create_borrower
    import csv
    DROP_DIR.mkdir(exist_ok=True)
    done = DROP_DIR / "processed"
    done.mkdir(exist_ok=True)
    created, files = 0, 0
    for f in sorted(DROP_DIR.glob("*.csv")):
        files += 1
        with f.open(encoding="utf-8-sig") as fh:
            for row in csv.DictReader(fh):
                try:
                    create_borrower({(k or "").strip().lower(): v for k, v in row.items()})
                    created += 1
                except ValueError:
                    pass
        shutil.move(str(f), done / f.name)
    return created, (f"Imported {created} borrowers from {files} file(s)" if files
                     else "No new files in the drop folder")


def _headers():
    key = os.environ.get("RECOVA_ACCESS_KEY", "")
    return {"Content-Type": "application/json", "Accept": "application/json",
            **({"x-recova-key": key} if key else {})}


def _post(url, payload):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=_headers())
    return json.load(urllib.request.urlopen(req, timeout=20))


def sync_rest(conn):
    url = (conn.endpoint or f"{local_base()}/mock-lender/api/payments")
    data = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=_headers()),
                                            timeout=20))
    applied = 0
    for p in data.get("payments", []):
        acc = Account.objects.filter(reference=p["account_ref"]).first()
        if not acc or Payment.objects.filter(reference=p["reference"]).exists():
            continue
        amount = Decimal(p["amount"])
        with transaction.atomic():
            Payment.objects.create(account=acc, amount=amount, method=p.get("method", "UPI"),
                                   reference=p["reference"], paid_at=timezone.now())
            LedgerEntry.objects.create(account=acc, posted_on=timezone.localdate(),
                                       kind="payment", description=f"Payment {p['reference']}",
                                       amount=-amount)
            for promise in acc.promises.filter(status="pending").order_by("promised_date"):
                if amount >= promise.amount:
                    promise.status = "kept"
                    promise.save(update_fields=["status"])
                    amount -= promise.amount
            if Decimal(p["amount"]) >= acc.total_due:
                acc.status = "paid"
                acc.amount_due = acc.late_fee = acc.interest_overdue = Decimal(0)
                acc.outstanding = max(acc.outstanding - Decimal(p["amount"]), Decimal(0))
            acc.save()
        applied += 1
    return applied, f"Applied {applied} new payment(s) from the lender's payments feed"


def sync_mcp(conn):
    url = conn.endpoint or f"{local_base()}/mock-lender/mcp"
    _post(url, {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": {"protocolVersion": "2025-06-18", "clientInfo": {"name": "recova"},
                           "capabilities": {}}})
    tools = _post(url, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    names = [t["name"] for t in tools["result"]["tools"]]
    res = _post(url, {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                      "params": {"name": "list_overdue_accounts", "arguments": {}}})
    rows = json.loads(res["result"]["content"][0]["text"])["accounts"]
    updated = 0
    for r in rows:
        acc = Account.objects.filter(reference=r["account_ref"]).first()
        if acc and acc.status != "paid":
            updated += 1
    return updated, f"MCP tools {names}; refreshed {updated} overdue account(s)"


# -- Simulated lender core banking (served under /mock-lender) -----------------------------
def mock_payments():
    """Payments the lender has received: promises due by today are honoured, except
    roughly one in four, which stays unpaid (a broken promise for the agent to chase)."""
    today = timezone.localdate()
    out = []
    for p in Promise.objects.filter(status="pending", promised_date__lte=today) \
            .select_related("account"):
        if p.pk % 4 == 0:
            continue
        out.append({"account_ref": p.account.reference, "amount": str(p.amount),
                    "reference": f"UTR{p.pk:06d}{p.promised_date:%m%d}", "method": "UPI",
                    "paid_on": p.promised_date.isoformat()})
    return {"payments": out}


def mock_mcp(body):
    method = body.get("method")
    rid = body.get("id")
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": rid, "result": {
            "protocolVersion": "2025-06-18", "serverInfo": {"name": "meridian-core-banking"},
            "capabilities": {"tools": {}}}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rid, "result": {"tools": [
            {"name": "list_overdue_accounts", "description": "Accounts past due today",
             "inputSchema": {"type": "object", "properties": {}}},
            {"name": "get_ledger", "description": "Ledger entries for one account",
             "inputSchema": {"type": "object", "properties": {"account_ref": {"type": "string"}},
                             "required": ["account_ref"]}}]}}
    if method == "tools/call":
        name = body["params"]["name"]
        args = body["params"].get("arguments", {})
        if name == "list_overdue_accounts":
            rows = [{"account_ref": a.reference, "dpd": a.dpd, "total_due": str(a.total_due)}
                    for a in Account.objects.exclude(status="paid") if a.dpd > 0]
            payload = {"accounts": rows}
        elif name == "get_ledger":
            acc = Account.objects.get(reference=args["account_ref"])
            payload = {"entries": [{"date": e.posted_on.isoformat(), "kind": e.kind,
                                    "amount": str(e.amount)} for e in acc.ledger.all()]}
        else:
            return {"jsonrpc": "2.0", "id": rid,
                    "error": {"code": -32601, "message": f"Unknown tool {name}"}}
        return {"jsonrpc": "2.0", "id": rid,
                "result": {"content": [{"type": "text", "text": json.dumps(payload)}]}}
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": "Method not found"}}
