"""Integration tests against the seeded PostgreSQL database (skipped when it is unreachable)."""
import pytest

from tests.conftest import db_available

pytestmark = pytest.mark.skipif(not db_available(), reason="PostgreSQL with seeded EnterpriseX data not available")


def test_ready(client):
    assert client.get("/ready").json()["database"] == "up"


def test_inventory_valuation_totals_match_rows(client, auth):
    d = client.get("/reports/inventory-valuation", headers=auth()).json()["data"]
    assert d["meta"]["row_count"] == len(d["rows"]) > 0
    assert round(sum(r["value"] for r in d["rows"]), 2) == d["totals"]["value"]
    assert all(abs(r["value"] - r["quantity"] * r["unit_cost"]) < 0.01 for r in d["rows"])


def test_reports_are_deterministic(client, auth):
    a = client.get("/reports/sales?group_by=product&from=2025-01-01&to=2026-12-31", headers=auth()).json()["data"]
    b = client.get("/reports/sales?group_by=product&from=2025-01-01&to=2026-12-31", headers=auth()).json()["data"]
    assert a["rows"] == b["rows"] and a["meta"]["checksum"] == b["meta"]["checksum"]


def test_ledger_and_subledgers_reconcile(client, auth):
    inv = client.get("/finance/reconciliation/inventory", headers=auth()).json()["data"]
    assert inv["status"] == "RECONCILED", inv
    sub = client.get("/finance/reconciliation/subledgers", headers=auth()).json()["data"]
    assert sub["status"] == "RECONCILED", sub


def test_trial_balance_and_balance_sheet_check(client, auth):
    s = client.get("/finance/summary", headers=auth()).json()["data"]
    assert s["trial_balance_balanced"] is True
    assert abs(s["balance_sheet"]["check"]) < 0.01


def test_aging_buckets_sum_to_total(client, auth):
    for path in ("/reports/receivables", "/reports/payables"):
        d = client.get(path, headers=auth()).json()["data"]
        for r in d["rows"]:
            assert abs(r["current"] + r["d1_30"] + r["d31_60"] + r["d61_90"] + r["d90_plus"] - r["total"]) < 0.01


def test_csv_export(client, auth):
    r = client.get("/reports/vendor-performance?format=csv", headers=auth())
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.text.splitlines()[0].startswith("code,name,status,orders,spend")


def test_report_roles(client, auth):
    assert client.get("/reports/summary", headers=auth("WAREHOUSE_OPERATOR")).status_code == 403
    assert client.get("/finance/summary", headers=auth("SALES_USER")).status_code == 403
