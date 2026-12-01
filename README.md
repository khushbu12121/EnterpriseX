# EnterpriseX — Integrated Enterprise Resource Planning System

An assessment-focused ERP MVP that connects **procurement, goods receipt, inventory, sales, invoicing, payments, finance, approvals, reporting and audit** in one consistent ledger.

The focus is that the modules really work together: a goods receipt updates stock, the stock ledger and the general ledger in one database transaction. A payment can never exceed what is owed. Every journal entry balances, and the database enforces that too.

> Educational assessment build. Synthetic data only. This is **not** a legally compliant accounting system. All integrations are sandbox mocks (see [Mock integrations](#mock-integrations)).

---

## Contents
1. [Features](#features) · 2. [Architecture](#architecture) · 3. [Tech stack](#technology-stack) · 4. [Quick start (Docker)](#quick-start-docker) ·
5. [Local development](#local-development-without-docker) · 6. [Environment variables](#environment-variables) · 7. [Migrations & seed](#database-migrations--seed-data) ·
8. [Demo accounts](#demo-accounts) · 9. [URLs](#urls) · 10. [Testing](#testing) · 11. [API docs](#api-documentation) · 12. [Workflows](#business-workflows) ·
13. [Security](#security-notes) · 14. [Mock integrations](#mock-integrations) · 15. [Known limitations](#known-limitations) · 16. [Assessment mapping](#assessment-mapping)

---

## Features

| Area | What works |
|---|---|
| **Executive dashboard** | Revenue, purchases, inventory value, receivables/payables, outstanding & overdue invoices, pending approvals, low stock, 6-month sales vs procurement trend, inventory by category, PO status, recent transactions, recent audit. All computed from the database. |
| **Vendors / customers** | CRUD, search, filter, activate/deactivate (inactive vendors are blocked on new POs), purchase history, outstanding balances. |
| **Products & inventory** | Catalogue, categories, stock per warehouse (on hand / reserved / available), low-stock alerts, **append-only stock ledger**, adjustments with mandatory reason, CSV import. Stock can only change through ledger movements. |
| **Procurement** | Purchase orders with an explicit state machine (`DRAFT → PENDING_APPROVAL → APPROVED → ORDERED → PARTIALLY_RECEIVED → RECEIVED → CLOSED`, plus `REJECTED`/`CANCELLED`), edit/revise, submit, send to the vendor API mock. |
| **Approvals** | Pending queue, approve/reject with reason, history (approver, timestamp, comment). Configurable **approval limit** per manager, **department scoping**, **segregation of duties** (no self-approval). |
| **Goods receipt** | Partial receipts, damaged quantities, over-receipt blocked, **Idempotency-Key** (duplicate submissions replay rather than double-stock). Stock, ledger, GRNI journal and PO status are updated in one transaction. |
| **Sales** | Stock validation, confirm (reserves stock), process, fulfil (exactly once: deducts stock and posts COGS), cancel (releases reservation). |
| **Invoices** | Sales invoice from fulfilled order (one per order). Vendor invoice with **three-way match** (PO ↔ receipt ↔ invoice, quantity & price). Duplicate vendor invoice numbers rejected. Overdue status derived. |
| **Payments** | Partial / full payments, cannot exceed outstanding (row lock + DB CHECK), idempotent, journal posting, auto-closes the SO / PO when settled. |
| **Finance** | Chart of accounts, financial periods (closed periods reject postings), automatic journals for every business event, manual journals, reversals, trial balance, CSV accounting export. **Σdebit = Σcredit enforced by a deferred constraint trigger.** |
| **FastAPI service** | Journal validation, configurable GST (CGST/SGST vs IGST, inclusive/exclusive, line/invoice rounding, rate slabs), bank reconciliation, inventory & sub-ledger reconciliation, P&L / balance sheet, sales/purchase/inventory/aging/vendor-performance reports with CSV export and checksums. |
| **Audit trail** | Logins (incl. failures), every business action with metadata. Append-only by trigger. Secrets are scrubbed. |
| **Integrations (mock)** | Email outbox, delivered by a BullMQ/Redis worker with retries and a failed-job recovery path. Vendor API with timeout, retries and idempotency. Document storage (local adapter, SHA-256 dedupe). CSV import/export. |
| **Incident lab** | Inject → diagnose → recover for ledger imbalance, duplicate invoice, stock/valuation mismatch, partially failed workflow, and PO-receipt mismatch, plus a cross-module integrity health check. |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js App Router<br/>React · TS · Tailwind · TanStack Query]
  end
  subgraph frontend-net
    WEB[web :3000]
  end
  subgraph backend-net [backend network — not exposed]
    API[Express API :4000<br/>modular monolith<br/>auth · RBAC · workflows]
    W[BullMQ worker<br/>email delivery]
    FA[FastAPI :8000<br/>finance & analytics<br/>READ-ONLY]
    PG[(PostgreSQL 16<br/>system of record)]
    R[(Redis<br/>job queue)]
  end
  UI -->|REST + JWT| API
  UI -->|REST + same JWT| FA
  WEB -. serves .-> UI
  API -->|transactions| PG
  API -->|enqueue| R
  W -->|consume| R
  W -->|status| PG
  FA -->|SET TRANSACTION READ ONLY| PG
  API -->|timeout + retry + idempotency| VM[Vendor API mock]
```

* **Express** is the only writer of business data. Modules live under `apps/api/src/modules/<domain>` (procurement, inventory, sales, invoices, payments, finance, …) and share two posting services. `postStockMovement()` is the *only* code path that changes stock, and `postJournal()` is the only path that creates journals.
* **FastAPI** owns no business tables. It reads the same database inside read-only transactions with a statement timeout, so authoritative data is never duplicated across services.
* **Redis** is used for one thing: the email job queue (transactional outbox → BullMQ). If Redis is down, notifications stay `QUEUED` and a sweeper re-enqueues them.

More detail, the ER diagram and service/data ownership are in [`docs/architecture.md`](docs/architecture.md).

## Technology stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form + Zod, Recharts, lucide icons | Required stack; client components with a typed API layer |
| API | Node 22, Express 4, TypeScript, Zod, `pg` (node-postgres), jsonwebtoken, bcryptjs, helmet | **Query layer: plain SQL via `pg`.** It gives explicit control of transactions, `SELECT … FOR UPDATE` locking and constraint errors, which this domain depends on. Migrations are numbered SQL files with checksums. |
| Python | FastAPI, Pydantic v2, psycopg 3 + pool, PyJWT, pytest, ruff | Bounded finance/analytics service |
| Data | PostgreSQL 16 (FKs, CHECK, partial UNIQUE, triggers, indexes), Redis 7 + BullMQ | |
| Testing | Vitest + Supertest (API), Vitest + Testing Library (web), pytest + HTTPX TestClient, Playwright | |
| DevOps | Docker, Docker Compose, GitHub Actions (CI only, no deploy) | |

## Quick start (Docker)

Prerequisites: Docker Desktop (or Docker Engine with Compose v2).

```bash
cp .env.example .env          # then edit POSTGRES_PASSWORD and JWT_SECRET (openssl rand -hex 32)
docker compose up --build
```

The first start runs migrations and seeds synthetic data automatically (`api` container: `migrate → seed (only if empty) → server`). It is ready when `docker compose ps` shows `api`, `finance` and `web` as **healthy**. Then open <http://localhost:3000>.

Useful commands:

```bash
docker compose logs -f api worker          # structured JSON logs with request IDs
docker compose exec api node dist/seed.js --reset   # wipe & re-seed demo data
./scripts/backup.sh                        # pg_dump to ./backups
./scripts/restore.sh backups/<file>.dump   # restore into a scratch DB and verify ledger balance
docker compose down        # stop (data kept in the pgdata volume)
docker compose down -v     # stop and delete all data
```

PostgreSQL and Redis are **not** published to the host. They are only reachable on the internal `backend` network.

## Local development (without Docker)

Requires Node 22+, Python 3.11+, PostgreSQL 16 and Redis (Redis is optional; without it emails are delivered inline).

```bash
# 1. Databases
createdb enterprisex && createdb enterprisex_test

# 2. API
cd apps/api && npm install
export DATABASE_URL=postgres://postgres@localhost:5432/enterprisex
npm run db:seed          # runs migrations, then seeds through the real API
npm run dev              # http://localhost:4000  (REDIS_URL=redis://localhost:6379 to use the queue)
npm run build && REDIS_URL=redis://localhost:6379 npm run worker   # optional email worker

# 3. FastAPI
cd services/finance && pip install -r requirements-dev.txt
DATABASE_URL=postgresql://postgres@localhost:5432/enterprisex uvicorn app.main:app --reload --port 8000

# 4. Web
cd apps/web && npm install && npm run dev   # http://localhost:3000
```

## Environment variables

| Variable | Used by | Default (dev) | Notes |
|---|---|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | compose | — | **Required** in `.env` |
| `DATABASE_URL` | api, worker, finance | `postgres://postgres@localhost:5432/enterprisex` | Tests use `enterprisex_test` |
| `JWT_SECRET` | api, finance | dev-only fallback | **Required when `NODE_ENV=production`.** Shared HS256 secret. |
| `ACCESS_TOKEN_TTL` | api | `15m` | Refresh tokens: `REFRESH_TOKEN_DAYS` (7) |
| `REDIS_URL` | api, worker | empty → inline delivery | |
| `CORS_ORIGINS` | api, finance | `http://localhost:3000` | Comma separated |
| `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_ANALYTICS_URL` | web (build time) | `http://localhost:4000` / `:8000` | Compose: `PUBLIC_API_URL`, `PUBLIC_ANALYTICS_URL` |
| `VENDOR_API_URL`, `VENDOR_API_TIMEOUT_MS` | api | in-process mock, `2000` | |
| `INVOICE_PRICE_TOLERANCE_PCT` | api | `0` | 3-way-match price tolerance |
| `ENABLE_INCIDENT_LAB` | api | `true` | Set `false` outside demos |
| `STORAGE_DIR`, `EMAIL_LOG_FILE` | api, worker | `./storage` | Documents and simulated emails |

Only `.env.example` (placeholders) is committed. `.env` is git-ignored.

## Database, migrations & seed data

* Migrations: `apps/api/migrations/NNN_name.sql`, applied in order by `src/migrate.ts`. Each file runs inside a transaction, under a Postgres advisory lock, and is recorded in `schema_migrations` with a SHA-256 checksum. Editing an applied migration fails fast, so a new migration must be written instead.
* `npm run db:migrate` applies migrations. `npm run db:seed` migrates and seeds if empty. `npm run db:reset` truncates and re-seeds.
* **Seed:** 8 users (one per role, plus a second warehouse and an IT manager), 2 warehouses, 5 departments, 8 vendors (including a "flaky" sandbox vendor and an inactive one), 6 customers (one with a bouncing email), 18 products, opening stock (with opening-balance journals), 19 monthly periods (oldest one closed), then **13 purchase orders and 13 sales orders driven through the real API** in every lifecycle stage, with receipts, damaged goods, vendor invoices, partial and full payments, overdue invoices, a manual journal and an adjustment. Historical dates are back-filled for trend charts.

## Demo accounts

All passwords: **`Password@123`** (synthetic users only).

| Role | Email | Scope |
|---|---|---|
| ERP Administrator | `admin@enterprisex.local` | Everything, incl. incident lab and users |
| Procurement Officer | `procurement@enterprisex.local` | Vendors, products, POs (create/submit/send) |
| Department Manager (Operations) | `manager@enterprisex.local` | Approves Operations POs up to ₹5,00,000 |
| Department Manager (IT) | `manager.it@enterprisex.local` | Approves IT POs up to ₹2,00,000 |
| Warehouse Operator (Mumbai) | `warehouse@enterprisex.local` | Receipts, adjustments, shipments (WH-MUM only) |
| Warehouse Operator (Delhi) | `warehouse.delhi@enterprisex.local` | Same, WH-DEL only |
| Sales User | `sales@enterprisex.local` | Customers, sales orders, sales invoices |
| Finance Officer | `finance@enterprisex.local` | Vendor invoices, payments, journals, periods, reports, audit |

## URLs

| Service | URL |
|---|---|
| Web app | <http://localhost:3000> |
| ERP API | <http://localhost:4000/api/v1> |
| Swagger UI (Express) | <http://localhost:4000/api/docs> (raw spec: `/api/openapi.json`) |
| API health / readiness / metrics | `/health`, `/ready`, `/metrics` on :4000 |
| FastAPI service | <http://localhost:8000> |
| FastAPI Swagger / ReDoc | <http://localhost:8000/docs> · <http://localhost:8000/redoc> |

## Testing

```bash
cd apps/api && npm test                 # 77 tests: Vitest + Supertest against a real Postgres (enterprisex_test)
cd services/finance && pytest            # 34 tests (DB tests auto-skip if Postgres is unreachable)
cd services/finance && python bench.py --db   # performance + correctness benchmark
cd apps/web && npm test                  # 6 component/helper tests (Testing Library)
cd e2e && npm install && npx playwright test  # 6 browser tests (needs the stack running + seeded)
```

Highlights: complete **purchase-to-pay** and **order-to-cash** tests asserting every stock movement, journal line and audit event. Fault-injection tests prove that a failure mid-workflow rolls back stock, ledger, PO and journals, and that the retry with the same key succeeds exactly once. Concurrency tests cover duplicate receipts, payments, approvals and fulfilments. Incident regression tests are included. See [`docs/testing.md`](docs/testing.md) and the captured results in [`evidence/test-results/`](evidence/test-results/).

## API documentation

* OpenAPI 3 spec: [`apps/api/openapi.yaml`](apps/api/openapi.yaml), served at `/api/docs`. It includes the PO/SO/invoice **state machines** and the **cross-module posting table**.
* FastAPI auto-generated OpenAPI at `:8000/docs`.
* Postman: [`postman/EnterpriseX.postman_collection.json`](postman/EnterpriseX.postman_collection.json). Its folders run auth → P2P → O2C → finance → negative/security cases → analytics, and collection variables chain the IDs.

## Business workflows

See [`docs/workflows.md`](docs/workflows.md) for sequence diagrams of **purchase-to-pay** and **order-to-cash**, the journal produced at each step, and the failure/compensation behaviour.

## Security notes

Server-side RBAC (permissions stored in DB tables) plus resource-level checks (warehouse, department, approval limit, segregation of duties). bcrypt password hashing, 15-minute JWTs with rotating, revocable refresh tokens, login throttling, helmet headers, Zod validation on every input, parameterised SQL only, safe error envelopes (no stack traces or SQL), and secret scrubbing in audit metadata. CSV formula-injection guard on exports and an upload MIME allow-list. Details and trade-offs: [`docs/security.md`](docs/security.md).

## Mock integrations

| Integration | Implementation | Real-world replacement |
|---|---|---|
| Email | Transactional outbox → BullMQ worker → **appends to `storage/email-outbox.log`**. `@bounce.example` addresses fail on purpose (3 attempts, then `FAILED`, then retry from the UI). | SMTP / SES provider |
| Vendor API | In-process Express router at `/mock/vendor-api` (API-key header, payload validation, idempotency store). Vendor codes containing `FLAKY` / `SLOW` / `DOWN` simulate transient errors, timeouts and outages. | Supplier EDI / REST API |
| Document storage | Local filesystem adapter under `STORAGE_DIR/documents`, metadata in the `documents` table | S3-compatible object storage |
| Payments | Payment records only. **No gateway.** | Bank / payment gateway with webhook verification |
| Accounting export | CSV journal export | ERP / accounting package import |

## Known limitations

See [`docs/known-limitations.md`](docs/known-limitations.md). In short:
* **Not deployed** (Assessment 14 is documented as a local, production-like simulation). No HTTPS, DNS or cloud monitoring.
* Inventory valuation uses **standard cost** (product purchase price), not FIFO/weighted average. Price variances are prevented by a 0% three-way-match tolerance.
* Single currency (INR), simplified GST, no multi-company. Sales orders fulfil in full (no partial shipments). Returns are a ledger movement type only.
* Access tokens are kept in `localStorage` (httpOnly cookies would be safer). Login throttling is per process.
* Docker images were written and the compose file validated (`docker compose config`), but the images were not built in the authoring environment (it had no Docker daemon). Everything else was run natively: Postgres 16, Redis 7, API, worker, FastAPI, the Next.js production build and Playwright.

## Assessment mapping

[`assessment-mapping.md`](assessment-mapping.md) maps all 15 assessments to their implementation, files, tests, documentation, status and limitations. Screenshot instructions are in [`evidence/README.md`](evidence/README.md).

## Repository layout

```
apps/api/            Express API (src/modules/<domain>), migrations/, openapi.yaml, tests/
apps/web/            Next.js frontend (src/app/(app)/… pages, src/components, src/lib)
services/finance/    FastAPI service (app/finance.py, app/reports.py), tests/, bench.py
e2e/                 Playwright browser tests
docs/                Architecture, workflows, security, testing, deployment, incident runbook, governance
postman/             Postman collection
evidence/            Screenshots + captured test runs
scripts/             backup.sh / restore.sh
.github/             CI workflow (no deploy), CODEOWNERS, PR template
```
