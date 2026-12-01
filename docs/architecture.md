# Architecture

## System context

```mermaid
flowchart TB
  user([ERP users · 6 roles]) --> web[Next.js web app]
  web -->|JWT REST /api/v1| api[Express ERP API<br/>modular monolith]
  web -->|same JWT| fa[FastAPI finance & analytics]
  api --> pg[(PostgreSQL<br/>system of record)]
  fa -->|read-only| pg
  api -->|outbox jobs| redis[(Redis / BullMQ)]
  worker[Email worker] --> redis
  worker --> pg
  worker --> mail[[Simulated SMTP log]]
  api --> vendor[[Vendor API mock]]
  api --> files[[Document storage adapter]]
```

## Service boundaries & data ownership

| Data | Owner (writes) | Readers |
|---|---|---|
| Users, roles, permissions, refresh tokens | API · auth module | API |
| Vendors, customers, products, categories, warehouses | API · master-data modules | API, FastAPI |
| Inventory, stock_movements | API · `inventory/stock.ts` (`postStockMovement` only) | API, FastAPI |
| Purchase orders, items, approvals, goods receipts | API · procurement module | API, FastAPI |
| Sales orders, items | API · sales module | API, FastAPI |
| Invoices, invoice items, payments | API · invoices / payments modules | API, FastAPI |
| Accounts, periods, journal entries/lines | API · `finance/posting.ts` (`postJournal` only) | API, FastAPI |
| Audit logs | API · `lib/audit.ts` (append-only) | API |
| Notifications (outbox) | API inserts; worker updates status | API |
| Reports, reconciliations, tax computations | FastAPI (computed, never stored) | Web |

FastAPI opens every transaction with `SET TRANSACTION READ ONLY` and a statement timeout, so it cannot modify authoritative data.

## API module structure (`apps/api/src`)

```
app.ts            middleware chain: helmet → cors → json → requestId/logging → /health,/ready,/metrics → /api/docs → /api/v1 (auth → authenticate → domain routers) → 404 → error handler
config.ts db.ts   configuration, pg pool, withTransaction()
lib/              errors, http helpers (Zod parse, pagination, WHERE builder), audit, money (paise math), numbering, csv, scope (resource-level authz), faults (test fault injection)
middleware/       auth (JWT + DB-backed permissions), requestId (+metrics), errorHandler (pg error → safe API error)
modules/
  auth/           login, refresh rotation, logout, me, rbac.ts (role→permission source)
  vendors/ customers/ products/ inventory/ procurement/ sales/ invoices/ payments/ finance/
  dashboard/ audit/ users/ integrations/ (notifications, vendorApi, documents) incidents/ (scenarios, diagnostics)
migrate.ts seed.ts server.ts worker.ts
```

## Transaction & concurrency design

* Every multi-record business operation runs in `withTransaction()` (BEGIN … COMMIT/ROLLBACK).
* **Pessimistic row locks** (`SELECT … FOR UPDATE`) on the document being changed (PO, SO, invoice) and on inventory rows. This serialises concurrent approvals, receipts, fulfilments and payments. Lines are locked in a consistent order to avoid deadlocks.
* **State checks happen after the lock** (for example, a second fulfil sees `FULFILLED` and gets 409).
* **Idempotency keys** (unique columns) on goods receipts and payments. The key is checked before the transaction and **re-checked under the lock**, and a unique-violation race is converted into a replay.
* **Defence in depth in the database:** CHECK constraints (no negative stock, reserved ≤ on hand, received ≤ ordered, invoiced ≤ received, paid ≤ total, one-sided journal lines). A deferred constraint trigger checks Σdebit = Σcredit per entry at COMMIT. Partial unique indexes prevent duplicate vendor invoices, duplicate sales invoices per order and duplicate automatic journals per source document. Append-only triggers protect the stock ledger and audit log.
* Outbound HTTP (vendor API) is **never** performed inside a DB transaction. The state change afterwards is a conditional `UPDATE … WHERE status='APPROVED'`.

## Database ER diagram

```mermaid
erDiagram
  roles ||--o{ role_permissions : grants
  permissions ||--o{ role_permissions : ""
  roles ||--o{ users : has
  departments ||--o{ users : ""
  warehouses ||--o{ users : "scopes"
  users ||--o{ refresh_tokens : ""
  categories ||--o{ products : ""
  products ||--o{ inventory : ""
  warehouses ||--o{ inventory : ""
  products ||--o{ stock_movements : ""
  warehouses ||--o{ stock_movements : ""
  vendors ||--o{ purchase_orders : ""
  departments ||--o{ purchase_orders : "approver dept"
  warehouses ||--o{ purchase_orders : "deliver to"
  purchase_orders ||--|{ purchase_order_items : ""
  purchase_orders ||--o{ approvals : "history"
  purchase_orders ||--o{ goods_receipts : ""
  goods_receipts ||--|{ goods_receipt_items : ""
  purchase_order_items ||--o{ goods_receipt_items : ""
  customers ||--o{ sales_orders : ""
  sales_orders ||--|{ sales_order_items : ""
  sales_orders ||--o| invoices : "sales invoice"
  purchase_orders ||--o{ invoices : "vendor invoices"
  vendors ||--o{ invoices : ""
  customers ||--o{ invoices : ""
  invoices ||--|{ invoice_items : ""
  invoices ||--o{ payments : ""
  financial_periods ||--o{ journal_entries : ""
  journal_entries ||--|{ journal_lines : "Σdr = Σcr"
  accounts ||--o{ journal_lines : ""
  users ||--o{ audit_logs : ""
  inventory {
    int product_id PK
    int warehouse_id PK
    int quantity
    int reserved
  }

  stock_movements {
    bigint id PK
    text movement_type
    int qty_in
    int qty_out
    int balance_after
    text reference_type
    int reference_id
  }

  purchase_orders {
    int id PK
    text po_number UK
    text status
    numeric total
    int approved_by
  }

  purchase_order_items {
    int id PK
    int quantity
    int received_qty
    int invoiced_qty
  }

  goods_receipts {
    int id PK
    text grn_number UK
    text idempotency_key UK
  }

  invoices {
    int id PK
    text invoice_number UK
    text invoice_type
    text vendor_invoice_no
    numeric total
    numeric amount_paid
  }

  payments {
    int id PK
    numeric amount
    text idempotency_key UK
  }

  journal_entries {
    int id PK
    text entry_no UK
    text source_type
    int source_id
  }

  journal_lines {
    int id PK
    numeric debit
    numeric credit
  }
```

Supporting tables: `notifications` (email outbox, `dedupe_key` UK), `documents`, `integration_logs`, `schema_migrations`.

## Key indexes
Status and date indexes on POs, SOs and invoices (list filters and dashboard). `stock_movements(product_id, warehouse_id, id)` for ledger balance and history. `stock_movements(reference_type, reference_id)`. `journal_lines(account_id)` for trial balance. `audit_logs(created_at DESC)` and `(entity_type, entity_id)`. Lower-case name indexes for vendor/product search.

## Observability
Structured JSON logs (one line per request with request ID, user, status, duration). `x-request-id` is propagated and echoed in error bodies. `/health` (liveness), `/ready` (DB check), `/metrics` (request and 5xx counters, DB pool stats, memory). The API and worker shut down gracefully on SIGTERM. The integration call log records each vendor API attempt.
