"""Read-only analytics over the shared PostgreSQL database. Every query is set-based
(GROUP BY in SQL, no N+1) and returns rows in a deterministic ORDER BY."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import time
from datetime import date, datetime, timezone
from decimal import Decimal

from .db import fetch_all


def _jsonable(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (date, datetime)):
        return v.isoformat()
    return v


def run(name: str, sql: str, params: dict | None = None) -> dict:
    started = time.perf_counter()
    rows = [{k: _jsonable(v) for k, v in r.items()} for r in fetch_all(sql, params)]
    elapsed = round((time.perf_counter() - started) * 1000, 2)
    checksum = hashlib.sha256(json.dumps(rows, sort_keys=True, default=str).encode()).hexdigest()[:16]
    return {"report": name, "rows": rows, "meta": {"row_count": len(rows), "query_ms": elapsed, "checksum": checksum,
                                                   "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "params": params or {}}}


def to_csv(rows: list[dict]) -> str:
    if not rows:
        return ""
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
    w.writeheader()
    for r in rows:
        w.writerow({k: (f"'{v}" if isinstance(v, str) and v[:1] in "=+-@" else v) for k, v in r.items()})
    return buf.getvalue()


SALES_GROUPS = {
    "day": ("i.invoice_date::text", "period"),
    "month": ("to_char(i.invoice_date, 'YYYY-MM')", "period"),
    "product": ("p.sku || ' — ' || p.name", "product"),
    "customer": ("c.name", "customer"),
}


def sales(date_from: date, date_to: date, group_by: str) -> dict:
    expr, label = SALES_GROUPS[group_by]
    join_items = group_by == "product"
    amount = "ii.line_subtotal" if join_items else "i.subtotal"
    tax = "ii.line_tax" if join_items else "i.tax_total"
    sql = f"""
      SELECT {expr} AS {label}, COUNT(DISTINCT i.id) AS invoices, {"SUM(ii.quantity)" if join_items else "NULL::bigint"} AS units,
             ROUND(SUM({amount}), 2) AS revenue, ROUND(SUM({tax}), 2) AS tax
      FROM invoices i JOIN customers c ON c.id = i.customer_id
      {"JOIN invoice_items ii ON ii.invoice_id = i.id JOIN products p ON p.id = ii.product_id" if join_items else ""}
      WHERE i.invoice_type = 'SALES' AND i.status <> 'CANCELLED' AND i.invoice_date BETWEEN %(f)s AND %(t)s
      GROUP BY 1 ORDER BY {"revenue DESC, 1" if group_by in ("product", "customer") else "1"}"""
    return run(f"sales_by_{group_by}", sql, {"f": date_from, "t": date_to})


PURCHASE_GROUPS = {"month": "to_char(po.order_date, 'YYYY-MM')", "vendor": "v.name", "product": "p.sku || ' — ' || p.name"}


def purchases(date_from: date, date_to: date, group_by: str) -> dict:
    expr = PURCHASE_GROUPS[group_by]
    by_product = group_by == "product"
    sql = f"""
      SELECT {expr} AS {group_by}, COUNT(DISTINCT po.id) AS orders,
             {"SUM(poi.quantity)" if by_product else "NULL::bigint"} AS units,
             ROUND(SUM({"poi.line_subtotal" if by_product else "po.subtotal"}), 2) AS subtotal,
             ROUND(SUM({"poi.line_total" if by_product else "po.total"}), 2) AS total
      FROM purchase_orders po JOIN vendors v ON v.id = po.vendor_id
      {"JOIN purchase_order_items poi ON poi.po_id = po.id JOIN products p ON p.id = poi.product_id" if by_product else ""}
      WHERE po.status NOT IN ('DRAFT','REJECTED','CANCELLED','PENDING_APPROVAL') AND po.order_date BETWEEN %(f)s AND %(t)s
      GROUP BY 1 ORDER BY {"total DESC, 1" if group_by != "month" else "1"}"""
    return run(f"purchases_by_{group_by}", sql, {"f": date_from, "t": date_to})


def inventory_valuation(warehouse: str | None) -> dict:
    sql = """
      SELECT p.sku, p.name, c.name AS category, w.code AS warehouse, i.quantity, i.reserved, p.purchase_price AS unit_cost,
             ROUND(i.quantity * p.purchase_price, 2) AS value, p.reorder_level, (i.quantity <= p.reorder_level) AS below_reorder
      FROM inventory i JOIN products p ON p.id = i.product_id JOIN categories c ON c.id = p.category_id JOIN warehouses w ON w.id = i.warehouse_id
      WHERE (%(w)s::text IS NULL OR w.code = %(w)s) ORDER BY value DESC, p.sku, w.code"""
    out = run("inventory_valuation", sql, {"w": warehouse})
    out["totals"] = {"units": sum(r["quantity"] for r in out["rows"]), "value": round(sum(r["value"] for r in out["rows"]), 2)}
    return out


def stock_movements(date_from: date, date_to: date) -> dict:
    sql = """
      SELECT p.sku, p.name, w.code AS warehouse,
             SUM(m.qty_in) FILTER (WHERE m.movement_type IN ('PURCHASE_RECEIPT','OPENING')) AS received,
             SUM(m.qty_out) FILTER (WHERE m.movement_type = 'SALES_SHIPMENT') AS shipped,
             COALESCE(SUM(m.qty_in) FILTER (WHERE m.movement_type = 'ADJUSTMENT'),0) - COALESCE(SUM(m.qty_out) FILTER (WHERE m.movement_type = 'ADJUSTMENT'),0) AS net_adjustment,
             SUM(m.qty_in) - SUM(m.qty_out) AS net_change, COUNT(*) AS movements
      FROM stock_movements m JOIN products p ON p.id = m.product_id JOIN warehouses w ON w.id = m.warehouse_id
      WHERE m.created_at::date BETWEEN %(f)s AND %(t)s GROUP BY p.sku, p.name, w.code ORDER BY movements DESC, p.sku, w.code"""
    return run("stock_movement_analysis", sql, {"f": date_from, "t": date_to})


def _aging(kind: str, as_of: date) -> dict:
    party = "c.name" if kind == "SALES" else "v.name"
    join = "JOIN customers c ON c.id = i.customer_id" if kind == "SALES" else "JOIN vendors v ON v.id = i.vendor_id"
    sql = f"""
      WITH open AS (
        SELECT {party} AS party, (i.total - i.amount_paid) AS outstanding, (%(d)s::date - i.due_date) AS days_overdue
        FROM invoices i {join}
        WHERE i.invoice_type = %(k)s AND i.status IN ('ISSUED','PARTIALLY_PAID') AND i.invoice_date <= %(d)s)
      SELECT party,
        ROUND(SUM(outstanding) FILTER (WHERE days_overdue <= 0), 2) AS current,
        ROUND(SUM(outstanding) FILTER (WHERE days_overdue BETWEEN 1 AND 30), 2) AS d1_30,
        ROUND(SUM(outstanding) FILTER (WHERE days_overdue BETWEEN 31 AND 60), 2) AS d31_60,
        ROUND(SUM(outstanding) FILTER (WHERE days_overdue BETWEEN 61 AND 90), 2) AS d61_90,
        ROUND(SUM(outstanding) FILTER (WHERE days_overdue > 90), 2) AS d90_plus,
        ROUND(SUM(outstanding), 2) AS total
      FROM open GROUP BY party ORDER BY total DESC, party"""
    out = run("receivables_aging" if kind == "SALES" else "payables_aging", sql, {"k": kind, "d": as_of})
    for r in out["rows"]:
        for k in ("current", "d1_30", "d31_60", "d61_90", "d90_plus"):
            r[k] = r[k] or 0.0
    out["totals"] = {k: round(sum(r[k] for r in out["rows"]), 2) for k in ("current", "d1_30", "d31_60", "d61_90", "d90_plus", "total")}
    return out


def receivables(as_of: date) -> dict:
    return _aging("SALES", as_of)


def payables(as_of: date) -> dict:
    return _aging("PURCHASE", as_of)


def vendor_performance() -> dict:
    sql = """
      WITH po AS (
        SELECT po.vendor_id, COUNT(*) AS orders, SUM(po.total) AS spend,
               AVG(EXTRACT(EPOCH FROM (po.approved_at - po.submitted_at)) / 3600) FILTER (WHERE po.approved_at IS NOT NULL) AS avg_approval_hours
        FROM purchase_orders po WHERE po.status NOT IN ('DRAFT','CANCELLED') GROUP BY po.vendor_id),
      rcv AS (
        SELECT po.vendor_id, SUM(gi.received_qty) AS received, SUM(gi.damaged_qty) AS damaged,
               COUNT(DISTINCT g.id) AS receipts,
               COUNT(DISTINCT g.id) FILTER (WHERE po.expected_date IS NULL OR g.received_at::date <= po.expected_date) AS on_time_receipts
        FROM goods_receipts g JOIN purchase_orders po ON po.id = g.po_id JOIN goods_receipt_items gi ON gi.receipt_id = g.id GROUP BY po.vendor_id),
      fill AS (
        SELECT po.vendor_id, SUM(poi.received_qty)::numeric / NULLIF(SUM(poi.quantity), 0) AS fill_rate
        FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.po_id
        WHERE po.status IN ('APPROVED','ORDERED','PARTIALLY_RECEIVED','RECEIVED','CLOSED') GROUP BY po.vendor_id)
      SELECT v.code, v.name, v.status, COALESCE(po.orders, 0) AS orders, ROUND(COALESCE(po.spend, 0), 2) AS spend,
             ROUND(po.avg_approval_hours::numeric, 1) AS avg_approval_hours,
             COALESCE(rcv.receipts, 0) AS receipts,
             ROUND(100.0 * rcv.on_time_receipts / NULLIF(rcv.receipts, 0), 1) AS on_time_pct,
             ROUND(100.0 * rcv.damaged / NULLIF(rcv.received, 0), 2) AS damage_rate_pct,
             ROUND(100 * fill.fill_rate, 1) AS fill_rate_pct,
             ROUND(COALESCE((SELECT SUM(i.total - i.amount_paid) FROM invoices i WHERE i.vendor_id = v.id AND i.status IN ('ISSUED','PARTIALLY_PAID')), 0), 2) AS outstanding
      FROM vendors v LEFT JOIN po ON po.vendor_id = v.id LEFT JOIN rcv ON rcv.vendor_id = v.id LEFT JOIN fill ON fill.vendor_id = v.id
      ORDER BY spend DESC, v.code"""
    return run("vendor_performance", sql)


def low_stock() -> dict:
    sql = """
      SELECT p.sku, p.name, c.name AS category, COALESCE(SUM(i.quantity), 0) AS on_hand, COALESCE(SUM(i.reserved), 0) AS reserved,
             p.reorder_level, GREATEST(p.reorder_level * 2 - COALESCE(SUM(i.quantity), 0), 0) AS suggested_order_qty
      FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN inventory i ON i.product_id = p.id
      WHERE p.is_active GROUP BY p.id, c.name HAVING COALESCE(SUM(i.quantity), 0) <= p.reorder_level ORDER BY (COALESCE(SUM(i.quantity),0) - p.reorder_level), p.sku"""
    return run("low_stock", sql)


def trial_balance(date_from: date | None, date_to: date | None) -> dict:
    sql = """
      SELECT a.code, a.name, a.type, ROUND(COALESCE(SUM(l.debit), 0), 2) AS debit, ROUND(COALESCE(SUM(l.credit), 0), 2) AS credit
      FROM accounts a LEFT JOIN journal_lines l ON l.account_id = a.id
        AND l.entry_id IN (SELECT id FROM journal_entries WHERE (%(f)s::date IS NULL OR entry_date >= %(f)s) AND (%(t)s::date IS NULL OR entry_date <= %(t)s))
      GROUP BY a.id HAVING COALESCE(SUM(l.debit), 0) + COALESCE(SUM(l.credit), 0) > 0 ORDER BY a.code"""
    out = run("trial_balance", sql, {"f": date_from, "t": date_to})
    d = round(sum(r["debit"] for r in out["rows"]), 2)
    c = round(sum(r["credit"] for r in out["rows"]), 2)
    out["totals"] = {"debit": d, "credit": c, "balanced": abs(d - c) < 0.005}
    return out


def financial_summary(date_from: date | None, date_to: date | None) -> dict:
    tb = trial_balance(date_from, date_to)
    by = {"ASSET": 0.0, "LIABILITY": 0.0, "EQUITY": 0.0, "REVENUE": 0.0, "EXPENSE": 0.0}
    acct = {r["code"]: r for r in tb["rows"]}
    for r in tb["rows"]:
        bal = r["debit"] - r["credit"] if r["type"] in ("ASSET", "EXPENSE") else r["credit"] - r["debit"]
        by[r["type"]] += bal
    revenue = by["REVENUE"]
    cogs = (acct.get("5000", {}).get("debit", 0) - acct.get("5000", {}).get("credit", 0)) if "5000" in acct else 0.0
    expenses = by["EXPENSE"]
    net = revenue - expenses
    return {
        "report": "financial_summary",
        "profit_and_loss": {"revenue": round(revenue, 2), "cost_of_goods_sold": round(cogs, 2), "gross_profit": round(revenue - cogs, 2),
                            "operating_expenses": round(expenses - cogs, 2), "net_profit": round(net, 2),
                            "gross_margin_pct": round(100 * (revenue - cogs) / revenue, 2) if revenue else None},
        "balance_sheet": {"assets": round(by["ASSET"], 2), "liabilities": round(by["LIABILITY"], 2), "equity": round(by["EQUITY"], 2),
                          "current_period_profit": round(net, 2),
                          "check": round(by["ASSET"] - by["LIABILITY"] - by["EQUITY"] - net, 2)},
        "trial_balance_balanced": tb["totals"]["balanced"],
        "meta": tb["meta"],
    }


def business_summary() -> dict:
    sql = """
      SELECT
        (SELECT ROUND(COALESCE(SUM(subtotal),0),2) FROM invoices WHERE invoice_type='SALES' AND status <> 'CANCELLED') AS revenue,
        (SELECT ROUND(COALESCE(SUM(total),0),2) FROM purchase_orders WHERE status NOT IN ('DRAFT','REJECTED','CANCELLED','PENDING_APPROVAL')) AS committed_purchases,
        (SELECT ROUND(COALESCE(SUM(i.quantity*p.purchase_price),0),2) FROM inventory i JOIN products p ON p.id=i.product_id) AS inventory_value,
        (SELECT ROUND(COALESCE(SUM(total-amount_paid),0),2) FROM invoices WHERE invoice_type='SALES' AND status IN ('ISSUED','PARTIALLY_PAID')) AS receivables,
        (SELECT ROUND(COALESCE(SUM(total-amount_paid),0),2) FROM invoices WHERE invoice_type='PURCHASE' AND status IN ('ISSUED','PARTIALLY_PAID')) AS payables,
        (SELECT ROUND(COALESCE(SUM(amount),0),2) FROM payments WHERE direction='INCOMING') AS cash_collected,
        (SELECT ROUND(COALESCE(SUM(amount),0),2) FROM payments WHERE direction='OUTGOING') AS cash_paid,
        (SELECT COUNT(*) FROM sales_orders WHERE status IN ('CONFIRMED','PROCESSING')) AS open_sales_orders,
        (SELECT COUNT(*) FROM purchase_orders WHERE status IN ('APPROVED','ORDERED','PARTIALLY_RECEIVED')) AS open_purchase_orders"""
    out = run("business_summary", sql)
    out["summary"] = out["rows"][0] if out["rows"] else {}
    return out


def inventory_reconciliation() -> dict:
    sql = """
      WITH ledger AS (SELECT product_id, warehouse_id, SUM(qty_in - qty_out) AS qty, SUM((qty_in - qty_out) * unit_cost) AS value
                      FROM stock_movements GROUP BY product_id, warehouse_id)
      SELECT p.sku, w.code AS warehouse, i.quantity AS inventory_qty, COALESCE(l.qty, 0) AS ledger_qty,
             i.quantity - COALESCE(l.qty, 0) AS qty_difference
      FROM inventory i JOIN products p ON p.id = i.product_id JOIN warehouses w ON w.id = i.warehouse_id
      LEFT JOIN ledger l ON l.product_id = i.product_id AND l.warehouse_id = i.warehouse_id
      WHERE i.quantity <> COALESCE(l.qty, 0) ORDER BY p.sku, w.code"""
    out = run("inventory_reconciliation", sql)
    gl = fetch_all("""SELECT ROUND(COALESCE(SUM((m.qty_in - m.qty_out) * m.unit_cost),0),2) AS ledger_value,
                        (SELECT ROUND(COALESCE(SUM(l.debit - l.credit),0),2) FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE a.code='1300') AS gl_inventory
                      FROM stock_movements m""")[0]
    lv, gv = float(gl["ledger_value"]), float(gl["gl_inventory"])
    out["valuation"] = {"stock_ledger_value": lv, "gl_inventory_balance": gv, "difference": round(lv - gv, 2), "reconciled": abs(lv - gv) < 0.005}
    out["status"] = "RECONCILED" if not out["rows"] and out["valuation"]["reconciled"] else "EXCEPTIONS"
    return out


def subledger_reconciliation() -> dict:
    sql = """
      SELECT 'Accounts Receivable' AS control_account, '1200' AS code,
        (SELECT ROUND(COALESCE(SUM(debit-credit),0),2) FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE a.code='1200') AS gl_balance,
        (SELECT ROUND(COALESCE(SUM(total-amount_paid),0),2) FROM invoices WHERE invoice_type='SALES' AND status <> 'CANCELLED') AS subledger_balance
      UNION ALL
      SELECT 'Accounts Payable', '2000',
        (SELECT ROUND(COALESCE(SUM(credit-debit),0),2) FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE a.code='2000'),
        (SELECT ROUND(COALESCE(SUM(total-amount_paid),0),2) FROM invoices WHERE invoice_type='PURCHASE' AND status <> 'CANCELLED')
      UNION ALL
      SELECT 'Goods Received Not Invoiced', '2100',
        (SELECT ROUND(COALESCE(SUM(credit-debit),0),2) FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE a.code='2100'),
        (SELECT ROUND(COALESCE(SUM((poi.received_qty - poi.invoiced_qty) * poi.unit_price),0),2) FROM purchase_order_items poi)"""
    out = run("subledger_reconciliation", sql)
    for r in out["rows"]:
        r["difference"] = round(r["gl_balance"] - r["subledger_balance"], 2)
        r["reconciled"] = abs(r["difference"]) < 0.005
    out["status"] = "RECONCILED" if all(r["reconciled"] for r in out["rows"]) else "EXCEPTIONS"
    return out
