"""Small performance + correctness benchmark for the finance service.

Run:  python bench.py            (pure computations)
      python bench.py --db       (also times report queries against the database)
"""
import hashlib
import json
import sys
import time
from decimal import Decimal

from app.finance import JournalValidationRequest, TaxRequest, calculate_tax, validate_journal


def timed(label, fn, n=1):
    t = time.perf_counter()
    for _ in range(n):
        out = fn()
    ms = (time.perf_counter() - t) * 1000
    print(f"{label:<45} {ms / n:9.2f} ms/op  ({n} runs)")
    return out


lines = [{"description": f"Item {i}", "quantity": (i % 9) + 1, "unit_price": f"{(i * 37) % 5000 + 0.99:.2f}", "tax_rate": [0, 5, 12, 18, 28][i % 5]} for i in range(1000)]
tax_req = TaxRequest(supply_type="INTRA_STATE", lines=lines)
res = timed("GST calculation, 1,000-line invoice", lambda: calculate_tax(tax_req), 20)
# correctness: line taxes sum to invoice tax; CGST+SGST == tax on every line
assert sum((ln.total_tax for ln in res.lines), Decimal(0)) == res.tax_total
assert all(ln.cgst + ln.sgst == ln.total_tax for ln in res.lines)
digest = hashlib.sha256(json.dumps(res.model_dump(mode="json"), sort_keys=True).encode()).hexdigest()[:16]
print(f"  deterministic digest: {digest}  tax_total={res.tax_total}")

jl = [{"account_code": "1100", "debit": "10.01"} for _ in range(250)] + [{"account_code": "2000", "credit": "10.01"} for _ in range(250)]
jr = JournalValidationRequest(lines=jl)
v = timed("Journal validation, 500 lines", lambda: validate_journal(jr), 20)
assert v.valid and v.total_debit == Decimal("2502.50")
print("Correctness checks passed.")

if "--db" in sys.argv:
    from datetime import date

    from app import reports
    timed("Report: sales by product (1y)", lambda: reports.sales(date(2025, 12, 1), date.today(), "product"), 10)
    timed("Report: inventory valuation", lambda: reports.inventory_valuation(None), 10)
    timed("Report: vendor performance", reports.vendor_performance, 10)
    timed("Report: receivables aging", lambda: reports.receivables(date.today()), 10)
    timed("Reconciliation: subledgers", reports.subledger_reconciliation, 10)
    from app.db import close_pool
    close_pool()
