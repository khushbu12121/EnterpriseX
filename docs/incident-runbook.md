# Incident runbook (Assessment 15)

Open **Administration → Incident Lab** (admin only), or call `POST /api/v1/incidents/{key}/{inject|diagnose|recover}`. The header card runs the **integrity health check** (`GET /api/v1/incidents/health-check`): unbalanced journals, stock ≠ ledger, PO received ≠ receipts, duplicate vendor invoices, invoice paid ≠ payments, inventory ledger value ≠ GL 1300. FastAPI's `/finance/reconciliation/*` endpoints provide the same view from the finance side.

| Scenario | Symptom | Diagnose | Root cause | Recovery | Prevention | Regression test |
|---|---|---|---|---|---|---|
| `ledger-imbalance` | Trial balance not balanced | `unbalancedJournals` lists the entry and its difference | Bulk script wrote lines with the balance trigger disabled | Post balancing line to **9999 Suspense** (re-validated by the trigger) and investigate | Deferred trigger, single posting service, app DB role must not own tables | `incidents-integrations.test.ts` |
| `duplicate-invoice` | Same vendor invoice twice | `duplicateVendorInvoices` (expected 0) | Retry or re-keying | None needed: blocked by `uq_vendor_invoice_no` | Unique index + service check + `uq_journal_source` | same + `finance-payments.test.ts` |
| `stock-mismatch` | Stock/valuation wrong | `stockLedgerMismatch` shows qty difference | Manual UPDATE bypassing the ledger | Re-sync `inventory.quantity` to the ledger balance (ledger is the source of truth), audited | Only `postStockMovement` changes stock; append-only ledger; reconciliation | same |
| `failed-receipt` | Receipt failed mid-way | Before/after snapshot of PO, stock, receipts, journals | Downstream journal posting failure | Clear the fault, retry with the **same Idempotency-Key**: exactly one GRN | One transaction + idempotency | same + `workflows.test.ts` |
| `po-receipt-mismatch` | PO shows wrong received qty | `poReceiptMismatch` compares with Σ accepted receipt qty | Denormalised counter edited directly | Recompute from receipts (source documents) and fix PO status | Counter changed only in the receipt transaction | same |

**Evaluator-introduced failure procedure:** reproduce (inject or replay the request using the `x-request-id`), inspect `docker compose logs api` (filter by request ID), the audit trail and the integrity check. Identify the root cause, fix, add a regression test in `apps/api/tests`, and document prevention here.
