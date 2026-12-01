# Deployment (Assessment 14) — local production-like simulation

**Nothing has been deployed.** Per the project brief, this repository stays local. This document describes how the stack is built to be deployable and how each Assessment 14 element is simulated locally.

| Requirement | Local implementation | Production equivalent (not done) |
|---|---|---|
| Private networking | Compose networks: `backend` (postgres, redis, api, worker, finance) and `frontend` (web, api, finance). Postgres and Redis have **no published ports**. | VPC / private subnets, security groups |
| Environment-specific config | All configuration via env vars. `.env.example` provides placeholders. `NODE_ENV=production` requires `JWT_SECRET`. `ENABLE_INCIDENT_LAB=false` for prod-like runs. | Secrets manager, per-env config |
| Controlled migrations | Numbered SQL files, advisory lock, transaction per file, checksum verification. Run once by the api container at start-up before the server listens. Idempotent (CI applies them twice). | Run as a one-shot release job before rollout |
| Backups | `scripts/backup.sh` (pg_dump custom format) | Managed snapshots + PITR |
| Restore validation | `scripts/restore.sh` restores into a scratch DB and checks ledger balance and migration count | Scheduled restore drills |
| Monitoring | `/health`, `/ready`, `/metrics`, Docker HEALTHCHECKs, structured JSON logs with request IDs, integration call log, email outbox status, incident-lab integrity check | Prometheus/Grafana, log aggregation, alerts |
| HTTPS / DNS / reverse proxy | Not applicable locally | TLS terminated at Nginx/Caddy/ALB; `NEXT_PUBLIC_*` set to HTTPS origins |
| Graceful shutdown | API and worker handle SIGTERM (drain server, close queue and pool) | Rolling deploys |

### Production-like local run
```bash
cp .env.example .env      # set strong POSTGRES_PASSWORD, JWT_SECRET; ENABLE_INCIDENT_LAB=false
docker compose up --build -d
docker compose ps         # all services healthy
./scripts/backup.sh && ./scripts/restore.sh backups/<latest>.dump
```
