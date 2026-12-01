# Evidence

## Included
* `screenshots/`: 26 screenshots captured automatically by the Playwright suite against the seeded stack (`cd e2e && npx playwright test`; set `SCREENSHOT_DIR` to change the location).
* `test-results/`: captured runs of every suite (API, FastAPI, benchmark, web, Playwright, lint/build).

| File | Shows | Assessment |
|---|---|---|
| 01-login | Branded login with demo accounts | 01 |
| 02-dashboard-admin | Executive KPIs, trends, low stock, audit | 01, 06 |
| 03-rbac-warehouse-nav | Role-aware navigation (warehouse operator) | 01, 04 |
| 04-po-create | PO form with server-recomputed totals | 07 |
| 05-approvals-queue | Pending approvals with limit indicator | 04, 07 |
| 06-goods-receipt-modal | Receipt with damaged qty + idempotency key | 07 |
| 07-po-received | Lifecycle, receipts, approval history | 07 |
| 08-payment-modal / 09-invoice-paid-with-journals | Payment, invoice status, generated journals | 07, 12 |
| 10-so-insufficient-stock / 11-so-confirmed | Stock validation & reservation | 07 |
| 12–17 | Vendors, inventory, stock ledger, invoices, journals, chart of accounts | 01, 03 |
| 18–20 | FastAPI financial summary, reconciliation, vendor performance | 05, 06 |
| 21-audit-trail | Audit log | 04 |
| 22-integrations-email-outbox | Email outbox incl. FAILED + retry | 08 |
| 23-users-roles | Roles & permission sets | 04 |
| 24–26 | Incident lab: overview, injected, recovered | 15 |

## Still to capture manually (needs your machine)
1. `docker compose ps` showing all services **healthy** → `docker-compose-healthy.png` (A09)
2. Swagger UI at `http://localhost:4000/api/docs` and FastAPI `http://localhost:8000/docs` → `swagger-express.png`, `swagger-fastapi.png` (A13)
3. Postman collection runner, all folders → `postman-run.png` (A13)
4. `./scripts/backup.sh` + `./scripts/restore.sh …` terminal output → `backup-restore.png` (A14)
5. GitHub Actions run once pushed (your decision) → `ci-run.png` (A11)
6. `docker compose logs api | grep <request-id>` correlating one request → `logs-request-id.png` (A14/A15)
7. A short screen recording of the P2P flow across the four roles (A07/A12)
