# Testing

| Suite | Tool | Location | Count | Needs |
|---|---|---|---|---|
| API unit + integration + workflow | Vitest + Supertest | `apps/api/tests` | 77 | PostgreSQL (`enterprisex_test`; reset per file) |
| Finance service | pytest + FastAPI TestClient (HTTPX) | `services/finance/tests` | 34 | DB tests skip if Postgres is unavailable |
| Web components / helpers | Vitest + Testing Library (jsdom) | `apps/web/tests` | 6 | – |
| Browser E2E | Playwright | `e2e/tests` | 6 | Running stack with seed data |
| Benchmark | `bench.py` | `services/finance` | – | optional DB |

## Coverage by requirement

| Area | Tests (file › describe) |
|---|---|
| Auth: login ok / invalid / bad payload / no token / expired / forged / refresh rotation & reuse / logout revoke / deactivated user | `auth-rbac.test.ts › Authentication` |
| RBAC: allowed vs forbidden roles, approval limit, department scope, segregation of duties, warehouse scope | `auth-rbac.test.ts › Role-based & resource-level authorization` |
| Procurement: create (server totals), validation, inactive vendor, submit/approve history, reject with reason + revise, invalid transitions, **concurrent approvals**, cancel | `procurement.test.ts` |
| Vendor API: idempotent send, FLAKY retry log, DOWN → 503 (PO unchanged), SLOW timeout | `procurement.test.ts › Vendor API integration` |
| Goods receipt: full, partial + damaged, over-receipt / invalid qty (no side effects), duplicate key replay, **concurrent duplicates**, cancelled/draft/pending PO | `receipts-inventory.test.ts › Goods receipt` |
| Inventory: adjustment → ledger + journal + audit, negative stock, reason required, append-only ledger & audit, DB CHECK, ledger filters | `receipts-inventory.test.ts › Inventory & stock ledger` |
| Sales: create, insufficient stock, invalid qty, reservation & release, below-reserved adjustment blocked, fulfil (ledger + COGS), duplicate fulfil, **concurrent fulfil** | `sales.test.ts` |
| Finance: balanced / unbalanced / one-sided, float safety, line tax, DB trigger bypass test, closed period, reversal, trial balance, CSV export | `finance-payments.test.ts` |
| Payments: full, partial, exceeding balance, zero/negative, missing key, duplicate key replay, key reuse 409, **concurrent over-payment**, paid invoice, concurrent same-key | `finance-payments.test.ts` |
| Invoices: duplicate sales invoice, 3-way match qty/price, duplicate vendor invoice, invoice before receipt, overdue | `finance-payments.test.ts › Invoices` |
| **P2P end-to-end** (every status, stock, journal lines, audit sequence, PO auto-close, integrity checks) | `workflows.test.ts` |
| **O2C end-to-end** | `workflows.test.ts` |
| **Failure during workflow** (journal fault mid-receipt → full rollback → retry exactly once; payment fault → invoice untouched) | `workflows.test.ts` |
| Incident regressions (all 5 scenarios) | `incidents-integrations.test.ts` |
| Integrations: CSV import all-or-nothing, email outbox dedupe/deliver/bounce/retry, document upload dedupe/type check/download | `incidents-integrations.test.ts` |
| API conventions: health/ready/metrics, error envelope + request ID, 404, malformed JSON, pagination limits, dashboard from DB | `incidents-integrations.test.ts` |
| FastAPI: journal validation, GST (intra/inter, odd paisa, inclusive, discount, rounding modes, slabs), reconciliation, auth/roles, validation errors, deterministic reports, reconciliations, aging sums, CSV | `services/finance/tests` |
| UI: login + invalid creds, role-aware nav + forbidden page, **P2P in the browser across 4 roles**, O2C stock validation, incident inject/recover | `e2e/tests/erp.spec.ts` |

## Running
```bash
cd apps/api && npm test
cd services/finance && pytest && python bench.py --db
cd apps/web && npm test
cd e2e && npx playwright test        # CHROME_PATH=/usr/bin/google-chrome to use a system Chrome
```
Captured runs are in `evidence/test-results/`.
