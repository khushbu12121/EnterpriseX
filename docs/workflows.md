# Integrated business workflows

## Workflow 1 — Purchase-to-Pay

```mermaid
sequenceDiagram
  autonumber
  actor P as Procurement
  actor M as Manager
  actor W as Warehouse
  actor F as Finance
  participant API as Express API
  participant DB as PostgreSQL
  participant V as Vendor API (mock)
  P->>API: POST /purchase-orders (DRAFT)
  API->>DB: insert PO + lines (server-computed tax/totals), audit
  P->>API: POST /{id}/submit
  API->>DB: lock PO, DRAFT→PENDING_APPROVAL, approvals(SUBMITTED), outbox email to dept managers
  M->>API: POST /{id}/approve
  API->>DB: lock PO, check dept, limit, not creator → APPROVED, approvals(APPROVED), audit, email
  P->>API: POST /{id}/send
  API->>V: POST /orders (timeout 2s, ≤3 attempts, Idempotency-Key=PO no.)
  V-->>API: ack ref
  API->>DB: APPROVED→ORDERED (conditional update)
  W->>API: POST /{id}/receipts + Idempotency-Key
  Note over API,DB: ONE transaction
  API->>DB: lock PO+lines, validate, insert GRN, +received_qty
  API->>DB: inventory += accepted, stock_movements PURCHASE_RECEIPT
  API->>DB: journal Dr 1300 Inventory / Cr 2100 GRNI
  API->>DB: PO → PARTIALLY_RECEIVED / RECEIVED, audit
  F->>API: POST /invoices/purchase (vendor invoice no.)
  API->>DB: 3-way match quantity against receipts and PO price, then update invoiced quantity
  API->>DB: journal Dr 2100 GRNI, Dr 1400 Input GST / Cr 2000 AP
  F->>API: POST /payments + Idempotency-Key
  API->>DB: lock invoice, amount ≤ outstanding, insert payment, update status
  API->>DB: journal Dr 2000 AP / Cr 1100 Bank, then if fully settled → PO CLOSED
```

| Step | Status change | Stock | Journal |
|---|---|---|---|
| Create | → DRAFT | – | – |
| Submit | → PENDING_APPROVAL | – | – |
| Approve / Reject | → APPROVED / REJECTED (reason required) | – | – |
| Send | → ORDERED | – | – |
| Receipt | → PARTIALLY_RECEIVED / RECEIVED | +accepted (damaged recorded, not stocked) | Dr Inventory / Cr GRNI |
| Vendor invoice | invoice ISSUED, match MATCHED | – | Dr GRNI + Input GST / Cr AP |
| Payment | invoice PARTIALLY_PAID / PAID → PO CLOSED | – | Dr AP / Cr Bank |

## Workflow 2 — Order-to-Cash

```mermaid
sequenceDiagram
  autonumber
  actor S as Sales
  actor W as Warehouse
  actor F as Finance
  participant API as Express API
  participant DB as PostgreSQL
  S->>API: POST /sales-orders
  API->>DB: validate available = on hand − reserved per line (422 with shortages)
  S->>API: POST /{id}/confirm
  API->>DB: lock SO + inventory rows (ordered), re-check, reserved += qty → CONFIRMED
  W->>API: POST /{id}/fulfil
  API->>DB: lock SO (state check ⇒ exactly once), qty −= n & reserved −= n, SALES_SHIPMENT ledger rows
  API->>DB: journal Dr 5000 COGS / Cr 1300 Inventory → FULFILLED
  S->>API: POST /invoices/sales
  API->>DB: create one invoice per sales order, calculate due date, post AR, revenue and GST journals, mark order invoiced
  F->>API: POST /payments + Idempotency-Key
  API->>DB: record payment, post bank and receivable entries, close invoice and sales order when fully paid
```

## Failure handling & compensation

* **Atomic commit or rollback.** Receipt, fulfilment, invoice and payment each run in one DB transaction, so a failure in any step (including journal posting) leaves *no* partial state. This is proven by fault-injection tests (`tests/workflows.test.ts`) and the `failed-receipt` incident scenario.
* **Safe retries.** Receipts and payments carry an Idempotency-Key. A client retry after a timeout returns the original result (`replayed: true`). The same key with a different payload returns 409.
* **External call failure.** If the vendor API is down after the retries, the PO simply stays `APPROVED` (503 returned). Nothing needs compensating because no state was changed.
* **Accounting corrections** never delete. Manual journals are reversed with a mirror entry, and data drift found by diagnostics is corrected through the incident lab with an audited fix (suspense posting, re-sync to ledger, recompute from receipts).
* **Cancellation** is allowed only before goods are received (PO) or before shipment (SO, where it releases the reservation).
