-- 002: outbound integration call log (vendor API mock) — added as a separate, sequenced migration
CREATE TABLE integration_logs (
  id              BIGSERIAL PRIMARY KEY,
  integration     TEXT NOT NULL,              -- VENDOR_API, EMAIL, STORAGE
  operation       TEXT NOT NULL,
  reference_type  TEXT,
  reference_id    INTEGER,
  idempotency_key TEXT,
  attempt         INTEGER NOT NULL DEFAULT 1,
  status          TEXT NOT NULL CHECK (status IN ('SUCCESS','RETRY','FAILED')),
  http_status     INTEGER,
  duration_ms     INTEGER,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_integration_logs_ref ON integration_logs(reference_type, reference_id);
CREATE INDEX idx_integration_logs_created ON integration_logs(created_at DESC);
