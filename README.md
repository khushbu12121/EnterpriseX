# EnterpriseX — Integrated Enterprise Resource Planning System

![EnterpriseX](https://img.shields.io/badge/EnterpriseX-ERP-blue)
![Next.js](https://img.shields.io/badge/Frontend-Next.js-black)
![Node.js](https://img.shields.io/badge/Backend-Node.js-green)
![FastAPI](https://img.shields.io/badge/Analytics-FastAPI-teal)
![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL-blue)
![Docker](https://img.shields.io/badge/DevOps-Docker-2496ED)
![CI](https://img.shields.io/badge/GitHub%20Actions-CI%20Passing-brightgreen)

**EnterpriseX** is a full-stack Enterprise Resource Planning (ERP) application that integrates procurement, inventory, sales, invoicing, payments, finance, approvals, reporting, and audit management into one centralized platform.

The primary objective is to maintain consistency across business operations. Every important transaction follows defined business rules, database constraints, and transaction boundaries to ensure reliable financial and inventory records.

> **Project type:** Educational technical assessment<br>
> **Data:** Synthetic demonstration data only<br>
> **Deployment:** Local Docker-based environment; no public cloud deployment<br>
> **Repository:** https://github.com/khushbu12121/EnterpriseX

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Key Features](#2-key-features)
3. [System Architecture](#3-system-architecture)
4. [Technology Stack](#4-technology-stack)
5. [Project Structure](#5-project-structure)
6. [Prerequisites](#6-prerequisites)
7. [Getting Started](#7-getting-started)
8. [Environment Configuration](#8-environment-configuration)
9. [Demo Accounts](#9-demo-accounts)
10. [Application URLs](#10-application-urls)
11. [Database Design](#11-database-design)
12. [Business Workflows](#12-business-workflows)
13. [API Documentation](#13-api-documentation)
14. [Testing and Quality Assurance](#14-testing-and-quality-assurance)
15. [GitHub Actions CI](#15-github-actions-ci)
16. [Security](#16-security)
17. [Integrations](#17-integrations)
18. [Incident Simulation](#18-incident-simulation)
19. [Documentation and Evidence](#19-documentation-and-evidence)
20. [Known Limitations](#20-known-limitations)
21. [Future Improvements](#21-future-improvements)

---

## 1. Project Overview

EnterpriseX provides a centralized ERP platform for organizations that need to manage their daily operational and financial activities.

It supports six user categories:

- ERP Administrator
- Procurement Officer
- Department Manager
- Warehouse Operator
- Sales User
- Finance Officer

The system is designed around a modular architecture, where the frontend communicates with a primary Express API and a separate FastAPI analytics service.

PostgreSQL acts as the system of record, while Redis and a background worker support asynchronous notification processing.

### Main Business Modules

| Module | Responsibility |
|---|---|
| Dashboard | Business KPIs and operational summaries |
| Vendors | Vendor management |
| Customers | Customer management |
| Products | Product catalogue and categories |
| Procurement | Purchase orders and approvals |
| Inventory | Stock management and stock ledger |
| Goods Receipts | Receiving and recording goods |
| Sales | Sales orders and fulfilment |
| Invoices | Vendor and customer invoices |
| Payments | Payment recording and settlement |
| Finance | Chart of accounts and journal entries |
| Reports | Financial and operational reporting |
| Audit | Business activity and audit history |
| Incident Lab | Data-integrity diagnostics and recovery |

---

## 2. Key Features

### Executive Dashboard
- Revenue and purchase summaries.
- Inventory valuation.
- Accounts receivable and payable.
- Pending approvals.
- Outstanding and overdue invoices.
- Low-stock alerts.
- Six-month sales and procurement trends.
- Recent transactions and audit activities.

### Vendor and Customer Management
- Create, update, search and filter records.
- Activate or deactivate vendors.
- View purchase history and outstanding balances.

### Product and Inventory Management
- Product catalogue and category management.
- Warehouse-wise inventory.
- Available, reserved and on-hand stock.
- Low-stock monitoring.
- Append-only stock ledger.
- Stock adjustments with mandatory reasons.
- CSV product import.

### Procurement and Purchase Orders
- Purchase order creation and editing.
- Approval submission.
- Vendor communication through a simulated API.
- Purchase order lifecycle management.
- Approval history and status tracking.

### Approval and Role-Based Access Control
- Role-based permissions.
- Department-level approval restrictions.
- Approval limits for managers.
- Prevention of self-approval.
- Auditable approval and rejection history.

### Goods Receipt
- Partial goods receipts.
- Damaged quantity recording.
- Prevention of over-receiving.
- Idempotent receipt processing.
- Atomic stock, ledger and accounting updates.

### Sales Management
- Stock availability validation.
- Stock reservation during order confirmation.
- Sales order fulfilment.
- Inventory deduction and cost-of-goods-sold journal posting.
- Cancellation and reservation release.

### Invoicing and Payments
- Sales invoice generation.
- Vendor invoice matching.
- Duplicate vendor invoice prevention.
- Partial and full payments.
- Outstanding balance validation.
- Automatic journal posting.

### Financial Management
- Chart of accounts.
- Financial periods.
- Manual and automatic journal entries.
- Journal reversals.
- Trial balance.
- Accounting CSV export.
- Database-enforced debit-credit balancing.

### Reporting and Analytics
- Profit and loss reporting.
- Balance sheet.
- Tax calculations.
- Bank reconciliation.
- Inventory reconciliation.
- Procurement and sales analytics.
- Vendor performance reports.
- CSV exports.

---

## 3. System Architecture

EnterpriseX follows a modular, service-oriented architecture.

### Architecture Diagram

```mermaid
flowchart TD
    USER[ERP Users]
    WEB[Next.js Frontend]
    API[Express ERP API]
    FA[FastAPI Analytics Service]
    DB[(PostgreSQL)]
    REDIS[(Redis)]
    WORKER[Background Worker]
    VENDOR[Vendor API Mock]
    EMAIL[Simulated Email Log]
    DOCS[Document Storage]

    USER --> WEB
    WEB -->|REST + JWT| API
    WEB -->|REST + JWT| FA

    API -->|Business Transactions| DB
    FA -->|Read Only Queries| DB

    API -->|Notifications| REDIS
    REDIS --> WORKER
    WORKER --> DB
    WORKER --> EMAIL

    API --> VENDOR
    API --> DOCS
```

### Service Responsibilities

**Frontend — Next.js**

Provides the user interface, role-aware navigation, dashboards, forms, tables, and business workflows.

**Backend — Express**

Acts as the primary business API. It handles authentication, authorization, validation, procurement, inventory, sales, invoicing, payments, and accounting operations.

**Analytics — FastAPI**

Handles financial processing, tax calculations, reconciliation, and operational reporting. It accesses authoritative business data through read-only database transactions.

**Database — PostgreSQL**

Stores users, permissions, products, vendors, customers, inventory, business documents, financial entries, payments, and audit records.

**Redis and Worker**

Support background notification jobs and retry handling.

More detailed architecture and entity relationships are documented in:

- `docs/architecture.md`
- `docs/workflows.md`

---

## 4. Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js, React, TypeScript |
| Styling | Tailwind CSS |
| Data Fetching | TanStack Query |
| Forms and Validation | React Hook Form, Zod |
| Backend | Node.js, Express.js, TypeScript |
| API Validation | Zod |
| Python Service | FastAPI, Pydantic |
| Database | PostgreSQL 16 |
| Query Layer | PostgreSQL using node-postgres |
| Authentication | JWT, bcryptjs |
| Background Jobs | Redis, BullMQ |
| Testing | Vitest, Supertest, pytest, Playwright |
| API Documentation | OpenAPI, Swagger, Postman |
| DevOps | Docker, Docker Compose |
| CI | GitHub Actions |

---

## 5. Project Structure

```text
EnterpriseX/
│
├── .github/
│   ├── workflows/
│   │   └── ci.yml
│   ├── CODEOWNERS
│   └── pull_request_template.md
│
├── apps/
│   ├── api/
│   │   ├── migrations/
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   ├── middleware/
│   │   │   ├── lib/
│   │   │   ├── app.ts
│   │   │   ├── server.ts
│   │   │   ├── seed.ts
│   │   │   └── worker.ts
│   │   ├── tests/
│   │   ├── Dockerfile
│   │   └── openapi.yaml
│   │
│   └── web/
│       ├── src/
│       │   ├── app/
│       │   ├── components/
│       │   └── lib/
│       ├── tests/
│       └── Dockerfile
│
├── services/
│   └── finance/
│       ├── app/
│       ├── tests/
│       ├── bench.py
│       ├── requirements.txt
│       └── Dockerfile
│
├── e2e/
│   ├── tests/
│   └── playwright.config.ts
│
├── docs/
│   ├── architecture.md
│   ├── workflows.md
│   ├── security.md
│   ├── testing.md
│   ├── deployment.md
│   ├── git-governance.md
│   ├── incident-runbook.md
│   └── known-limitations.md
│
├── evidence/
│   ├── screenshots/
│   └── test-results/
│
├── postman/
│   └── EnterpriseX.postman_collection.json
│
├── scripts/
│   ├── backup.sh
│   └── restore.sh
│
├── docker-compose.yml
├── .env.example
├── .gitignore
├── assessment-mapping.md
└── README.md
```

---

## 6. Prerequisites

Before running the application, install:

- Node.js 22 or later.
- npm.
- Python 3.12 or compatible version.
- Docker Desktop.
- Docker Compose V2.
- Git.

Verify installations:

```bash
node --version
npm --version
python --version
docker --version
docker compose version
git --version
```

---

## 7. Getting Started

The recommended way to run EnterpriseX is through Docker Compose.

### Step 1 — Clone the repository

```bash
git clone https://github.com/khushbu12121/EnterpriseX.git

cd EnterpriseX
```

### Step 2 — Configure environment variables

Copy the example environment file:

```powershell
Copy-Item .env.example .env
```

Open `.env` and replace the placeholder database password and JWT secret with secure local values.

Generate a random JWT secret using:

```bash
openssl rand -hex 32
```

Never upload the real `.env` file to GitHub.

### Step 3 — Build and start the services

```bash
docker compose up --build -d
```

### Step 4 — Verify the containers

```bash
docker compose ps
```

Check application logs:

```bash
docker compose logs -f api
```

### Step 5 — Open the application

Use the local URLs configured in the Docker Compose and environment files. In the current development setup:

- Web: `http://localhost:3102`
- Express API: `http://localhost:4102`
- FastAPI: `http://localhost:8202`

The API runs database migrations and initializes synthetic demo data according to its startup configuration.

---

## 8. Environment Configuration

The project uses environment variables for database credentials, authentication, service URLs and application configuration.

| Variable | Purpose |
|---|---|
| `POSTGRES_USER` | PostgreSQL username |
| `POSTGRES_PASSWORD` | PostgreSQL password |
| `POSTGRES_DB` | Database name |
| `JWT_SECRET` | JWT signing secret |
| `ACCESS_TOKEN_TTL` | Access token validity |
| `CORS_ORIGINS` | Allowed frontend origins |
| `PUBLIC_API_URL` | Public-facing Express API URL |
| `PUBLIC_ANALYTICS_URL` | Public-facing analytics URL |
| `ENABLE_INCIDENT_LAB` | Enables or disables incident simulation |
| `STORAGE_DIR` | Document storage location |
| `REDIS_URL` | Redis connection URL |

Refer to `.env.example` for the complete list and default development configuration.

Only placeholder configuration belongs in version control. Actual passwords, tokens and secrets must remain private.

---

## 9. Demo Accounts

EnterpriseX includes synthetic demonstration users for role-based access testing.

**Demo password:** `Password@123`

| Role | Email |
|---|---|
| ERP Administrator | `admin@enterprisex.local` |
| Procurement Officer | `procurement@enterprisex.local` |
| Operations Manager | `manager@enterprisex.local` |
| IT Manager | `manager.it@enterprisex.local` |
| Warehouse Operator — Mumbai | `warehouse@enterprisex.local` |
| Warehouse Operator — Delhi | `warehouse.delhi@enterprisex.local` |
| Sales User | `sales@enterprisex.local` |
| Finance Officer | `finance@enterprisex.local` |

These credentials are for synthetic demo data only. They must never be reused for real accounts.

---

## 10. Application URLs

| Service | Local URL |
|---|---|
| EnterpriseX Web | `http://localhost:3102` |
| Express API | `http://localhost:4102` |
| Express API Base | `http://localhost:4102/api/v1` |
| Express Swagger | `http://localhost:4102/api/docs` |
| Express Readiness | `http://localhost:4102/ready` |
| FastAPI | `http://localhost:8202` |
| FastAPI Swagger | `http://localhost:8202/docs` |
| FastAPI ReDoc | `http://localhost:8202/redoc` |

The actual ports depend on the local Docker Compose port mappings and environment configuration.

---

## 11. Database Design

PostgreSQL is the primary system of record.

The database contains entities for:

- Users, roles and permissions.
- Vendors and customers.
- Products and categories.
- Warehouses and inventory.
- Stock movements.
- Purchase orders and purchase order items.
- Approvals and goods receipts.
- Sales orders and sales order items.
- Invoices and payments.
- Chart of accounts and journal entries.
- Audit logs and notifications.

### Data Integrity

The application uses:

- Foreign key constraints.
- CHECK constraints.
- Unique and partial unique indexes.
- Database transactions.
- PostgreSQL row-level locking through `SELECT FOR UPDATE`.
- Idempotency keys.
- Deferred journal-balance validation.
- Append-only controls for important ledgers.

**Important accounting rule:** Every posted journal entry must satisfy:

`Total Debit = Total Credit`

The database also enforces this rule through a deferred constraint trigger.

Database design and entity relationships are documented in `docs/architecture.md`.

---

## 12. Business Workflows

EnterpriseX implements two major end-to-end business workflows.

### Purchase-to-Pay

```mermaid
flowchart TD
    A[Create Purchase Order] --> B[Submit for Approval]
    B --> C{Manager Decision}
    C -->|Rejected| D[Rejected]
    C -->|Approved| E[Send to Vendor]
    E --> F[Receive Goods]
    F --> G[Update Inventory and Stock Ledger]
    G --> H[Post Inventory Journal]
    H --> I[Record Vendor Invoice]
    I --> J[Three-Way Matching]
    J --> K[Record Vendor Payment]
    K --> L[Update Payable and Journal]
    L --> M[Close Purchase Order]
```

### Order-to-Cash

```mermaid
flowchart TD
    A[Create Sales Order] --> B[Check Stock Availability]
    B --> C[Confirm Order and Reserve Stock]
    C --> D[Fulfil Order]
    D --> E[Deduct Inventory]
    E --> F[Post COGS Journal]
    F --> G[Generate Sales Invoice]
    G --> H[Record Customer Payment]
    H --> I[Update Receivables and Journal]
    I --> J[Close Sales Order]
```

Both workflows enforce backend validation, transaction boundaries, state transitions and accounting consistency.

Detailed sequence diagrams and failure handling are available in `docs/workflows.md`.

---

## 13. API Documentation

EnterpriseX provides API specifications for its business and analytics services.

### Express API

OpenAPI specification:

`apps/api/openapi.yaml`

Swagger UI:

`http://localhost:4102/api/docs`

### FastAPI

Interactive documentation:

`http://localhost:8202/docs`

ReDoc:

`http://localhost:8202/redoc`

### Postman Collection

The repository includes:

`postman/EnterpriseX.postman_collection.json`

The collection contains authentication, procurement, sales, finance, negative cases and analytics requests.

---

## 14. Testing and Quality Assurance

The project uses multiple testing tools to validate business functionality and technical reliability.

| Area | Testing tools |
|---|---|
| Express API | Vitest and Supertest |
| Frontend | Vitest and React Testing Library |
| Finance Service | pytest and HTTPX |
| Browser Testing | Playwright |
| Python Quality | Ruff |
| Type Safety | TypeScript |
| Build Verification | Production builds |
| Infrastructure | Docker Compose validation |

### Run API Tests

```bash
cd apps/api
npm ci
npm test
```

API tests require an appropriately configured isolated test database.

### Run Finance Tests

```bash
cd services/finance
pip install -r requirements-dev.txt
ruff check .
pytest
```

### Run Finance Benchmark

```bash
cd services/finance
python bench.py --db
```

### Run Frontend Tests

```bash
cd apps/web
npm ci
npm test
```

### Run Frontend Quality Checks

```bash
npm run lint
npm run typecheck
npm run build
```

### Run End-to-End Tests

```bash
cd e2e
npm ci
npx playwright test
```

**Important:** Playwright business workflow tests can modify application data. Run them only against a disposable, seeded test environment—not against a database containing important demo data.

Captured test outputs are available in `evidence/test-results/`.

---

## 15. GitHub Actions CI

EnterpriseX uses GitHub Actions for automated quality checks whenever code is pushed to the `main` branch or a pull request is opened.

Workflow file:

`.github/workflows/ci.yml`

### CI Pipeline

| Job | Checks |
|---|---|
| API | Lint, typecheck, migrations, tests and production build |
| Finance | Ruff, pytest and database benchmark |
| Web | Lint, typecheck, unit tests and production build |
| Containers | Docker Compose validation and Docker image builds |

The container build job runs after the API, Finance and Web jobs complete successfully.

<details>
<summary>CI pipeline overview</summary>

```mermaid
flowchart TD
    A[GitHub Push / Pull Request] --> B[API Quality Checks]
    A --> C[Finance Quality Checks]
    A --> D[Frontend Quality Checks]
    B --> E[Docker Validation and Build]
    C --> E
    D --> E
    E --> F[CI Result]
```

</details>

**CI status:** The GitHub Actions workflow has successfully completed all four jobs in the verified run.

This repository currently implements CI quality gates only. It does not contain an automated deployment job.

---

## 16. Security

Security has been considered throughout the application architecture.

Implemented controls include:

- JWT-based authentication.
- Password hashing using bcrypt.
- Refresh token rotation and revocation.
- Server-side role-based authorization.
- Department and warehouse resource restrictions.
- Manager approval limits.
- Segregation of duties.
- Zod input validation.
- Parameterized SQL queries.
- Helmet security headers.
- Login failure throttling.
- Consistent and safe API error responses.
- Audit logging with sensitive-value scrubbing.
- Upload type validation.
- CSV formula-injection safeguards.
- Database constraints for financial and inventory integrity.

Real credentials and sensitive records must never be committed to the repository.

---

## 17. Integrations

The application demonstrates integration patterns through simulated and local adapters.

| Integration | Implementation |
|---|---|
| Email | Transactional outbox and background worker |
| Vendor API | Simulated vendor API with timeout, retries and idempotency |
| Document Storage | Local file storage adapter with SHA-256 deduplication |
| Payments | Internal payment recording; no live payment gateway |
| Accounting Export | CSV-based accounting export |
| Background Jobs | Redis and BullMQ |

These components demonstrate integration architecture, but they should not be represented as live third-party production integrations.

---

## 18. Incident Simulation

EnterpriseX includes an Incident Lab for demonstrating controlled data-integrity failures and recovery procedures.

Implemented scenarios include:

1. Ledger imbalance.
2. Duplicate vendor invoice.
3. Stock and inventory ledger mismatch.
4. Failed goods receipt with transaction rollback.
5. Purchase order and goods receipt quantity mismatch.

The Incident Lab supports:

- Fault injection.
- Diagnostics.
- Root-cause identification.
- Controlled recovery.
- Post-recovery verification.
- Audit logging.

A cross-module health check also verifies invoice, payment, inventory, journal and receipt consistency.

Detailed instructions are available in `docs/incident-runbook.md`.

---

## 19. Documentation and Evidence

The following documentation files are included:

| File | Description |
|---|---|
| `docs/architecture.md` | System architecture, database ER diagram and data ownership |
| `docs/workflows.md` | Purchase-to-Pay and Order-to-Cash sequence diagrams |
| `docs/security.md` | Security implementation |
| `docs/testing.md` | Testing methodology |
| `docs/deployment.md` | Deployment configuration notes |
| `docs/git-governance.md` | Git and repository governance |
| `docs/incident-runbook.md` | Incident investigation and recovery |
| `docs/known-limitations.md` | Known project limitations |
| `assessment-mapping.md` | Mapping of all 15 assessments to project implementation |

The `evidence/` directory contains captured application screenshots and test execution results.

---

## 20. Known Limitations

EnterpriseX is an educational assessment implementation, not a production-certified ERP.

Known limitations include:

- The application is not deployed to a public cloud environment.
- HTTPS, production DNS and cloud monitoring are not configured.
- Email and vendor API integrations are simulated.
- No live payment gateway is integrated.
- Inventory valuation uses standard cost rather than FIFO or weighted average.
- The accounting model uses simplified GST handling.
- The application supports INR rather than multiple currencies.
- Sales fulfilment currently uses full-order fulfilment rather than partial shipment.
- Access tokens are stored in browser local storage; HttpOnly cookies would provide a stronger security boundary.
- Login throttling is in-memory and applies per API instance.

See `docs/known-limitations.md` for additional details.

---

## 21. Future Improvements

Possible future improvements include:

- Cloud deployment with HTTPS and secure reverse-proxy configuration.
- Production email and vendor integrations.
- External payment gateway with verified webhooks.
- Stronger session security using HttpOnly cookies.
- Advanced inventory valuation methods.
- Multi-company and multi-currency accounting.
- Enhanced monitoring and automated alerting.
- Expanded browser and contract test coverage.
- Branch protection, reviewed migrations and release automation.

---

## Conclusion

EnterpriseX demonstrates how multiple ERP modules can work together through a centralized, transaction-oriented architecture.

The project emphasizes business workflow correctness, database integrity, role-based authorization, auditability, financial consistency, automated testing and continuous integration.

It brings procurement, inventory, sales and finance operations into one integrated system while documenting the architecture, trade-offs, limitations and recovery mechanisms.

---

**Developed as part of the Technical Skills Evaluation Cohort — Project 08.**

**GitHub Repository:** https://github.com/khushbu12121/EnterpriseX

**Project:** EnterpriseX — Integrated Enterprise Resource Planning System