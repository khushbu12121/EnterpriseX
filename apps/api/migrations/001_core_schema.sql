-- EnterpriseX core schema
-- Conventions: money = NUMERIC(14,2), quantities = INTEGER (units), all timestamps TIMESTAMPTZ.

-- ───────────── Organisation & access ─────────────
CREATE TABLE roles (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE permissions (
  code        TEXT PRIMARY KEY,           -- e.g. 'po:approve'
  module      TEXT NOT NULL,
  description TEXT
);

CREATE TABLE role_permissions (
  role_code       TEXT NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
  permission_code TEXT NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE departments (
  id   SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE warehouses (
  id       SERIAL PRIMARY KEY,
  code     TEXT NOT NULL UNIQUE,
  name     TEXT NOT NULL,
  location TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE users (
  id             SERIAL PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  role_code      TEXT NOT NULL REFERENCES roles(code),
  department_id  INTEGER REFERENCES departments(id),
  warehouse_id   INTEGER REFERENCES warehouses(id),
  approval_limit NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (approval_limit >= 0),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (email = lower(email))
);

CREATE TABLE refresh_tokens (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id);

-- ───────────── Master data ─────────────
CREATE TABLE vendors (
  id                 SERIAL PRIMARY KEY,
  code               TEXT NOT NULL UNIQUE,
  name               TEXT NOT NULL,
  contact_person     TEXT,
  email              TEXT,
  phone              TEXT,
  address            TEXT,
  tax_id             TEXT,
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days BETWEEN 0 AND 365),
  status             TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_vendors_status ON vendors(status);
CREATE INDEX idx_vendors_name ON vendors(lower(name));

CREATE TABLE customers (
  id                 SERIAL PRIMARY KEY,
  code               TEXT NOT NULL UNIQUE,
  name               TEXT NOT NULL,
  email              TEXT,
  phone              TEXT,
  address            TEXT,
  tax_id             TEXT,
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days BETWEEN 0 AND 365),
  status             TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE categories (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE products (
  id             SERIAL PRIMARY KEY,
  sku            TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  description    TEXT,
  category_id    INTEGER NOT NULL REFERENCES categories(id),
  unit           TEXT NOT NULL DEFAULT 'EA',
  purchase_price NUMERIC(14,2) NOT NULL CHECK (purchase_price >= 0),
  selling_price  NUMERIC(14,2) NOT NULL CHECK (selling_price >= 0),
  tax_rate       NUMERIC(5,2)  NOT NULL DEFAULT 18 CHECK (tax_rate BETWEEN 0 AND 100),
  reorder_level  INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_products_category ON products(category_id);
CREATE INDEX idx_products_name ON products(lower(name));

-- Current stock per product/warehouse. Only changed via stock_movements (service layer).
CREATE TABLE inventory (
  product_id   INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  quantity     INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),        -- no negative stock policy
  reserved     INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, warehouse_id),
  CHECK (reserved <= quantity)
);

-- Append-only, auditable stock ledger
CREATE TABLE stock_movements (
  id             BIGSERIAL PRIMARY KEY,
  product_id     INTEGER NOT NULL REFERENCES products(id),
  warehouse_id   INTEGER NOT NULL REFERENCES warehouses(id),
  movement_type  TEXT NOT NULL CHECK (movement_type IN ('OPENING','PURCHASE_RECEIPT','SALES_SHIPMENT','ADJUSTMENT','RETURN')),
  qty_in         INTEGER NOT NULL DEFAULT 0 CHECK (qty_in >= 0),
  qty_out        INTEGER NOT NULL DEFAULT 0 CHECK (qty_out >= 0),
  balance_after  INTEGER NOT NULL CHECK (balance_after >= 0),
  unit_cost      NUMERIC(14,2) NOT NULL DEFAULT 0,
  reference_type TEXT,
  reference_id   INTEGER,
  reference_no   TEXT,
  reason         TEXT,
  created_by     INTEGER REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((qty_in > 0 AND qty_out = 0) OR (qty_out > 0 AND qty_in = 0))
);
CREATE INDEX idx_stock_mv_product ON stock_movements(product_id, warehouse_id, id);
CREATE INDEX idx_stock_mv_created ON stock_movements(created_at);
CREATE INDEX idx_stock_mv_ref ON stock_movements(reference_type, reference_id);

-- ───────────── Finance ─────────────
CREATE TABLE financial_periods (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  start_date DATE NOT NULL,
  end_date   DATE NOT NULL,
  status     TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  CHECK (end_date >= start_date)
);

CREATE TABLE accounts (
  id         SERIAL PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),
  is_system  BOOLEAN NOT NULL DEFAULT FALSE,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE journal_entries (
  id           SERIAL PRIMARY KEY,
  entry_no     TEXT NOT NULL UNIQUE,
  entry_date   DATE NOT NULL,
  period_id    INTEGER NOT NULL REFERENCES financial_periods(id),
  description  TEXT NOT NULL,
  source_type  TEXT,               -- GOODS_RECEIPT, PURCHASE_INVOICE, SALES_SHIPMENT, SALES_INVOICE, PAYMENT, MANUAL, ADJUSTMENT
  source_id    INTEGER,
  status       TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED','REVERSED')),
  reversal_of  INTEGER REFERENCES journal_entries(id),
  created_by   INTEGER REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One automatic posting per business document (prevents duplicate journal posting)
CREATE UNIQUE INDEX uq_journal_source ON journal_entries(source_type, source_id)
  WHERE source_type IS NOT NULL AND source_type NOT IN ('MANUAL','REVERSAL','INCIDENT_FIX');
CREATE INDEX idx_journal_date ON journal_entries(entry_date);

CREATE TABLE journal_lines (
  id         SERIAL PRIMARY KEY,
  entry_id   INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  debit      NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  memo       TEXT,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX idx_journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX idx_journal_lines_account ON journal_lines(account_id);

-- DB-level guarantee: every journal entry balances at COMMIT time.
CREATE OR REPLACE FUNCTION fn_check_journal_balance() RETURNS TRIGGER AS $$
DECLARE
  v_entry INTEGER;
  v_debit NUMERIC; v_credit NUMERIC; v_count INTEGER;
BEGIN
  v_entry := COALESCE(NEW.entry_id, OLD.entry_id);
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0), COUNT(*)
    INTO v_debit, v_credit, v_count FROM journal_lines WHERE entry_id = v_entry;
  IF v_count > 0 AND (v_debit <> v_credit OR v_count < 2) THEN
    RAISE EXCEPTION 'Journal entry % is unbalanced (debit %, credit %)', v_entry, v_debit, v_credit
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_journal_balance
  AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fn_check_journal_balance();

-- ───────────── Procurement ─────────────
CREATE TABLE purchase_orders (
  id               SERIAL PRIMARY KEY,
  po_number        TEXT NOT NULL UNIQUE,
  vendor_id        INTEGER NOT NULL REFERENCES vendors(id),
  warehouse_id     INTEGER NOT NULL REFERENCES warehouses(id),
  department_id    INTEGER NOT NULL REFERENCES departments(id),
  status           TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN
                    ('DRAFT','PENDING_APPROVAL','APPROVED','REJECTED','ORDERED','PARTIALLY_RECEIVED','RECEIVED','CLOSED','CANCELLED')),
  order_date       DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_date    DATE,
  subtotal         NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  tax_total        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total            NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  notes            TEXT,
  created_by       INTEGER NOT NULL REFERENCES users(id),
  submitted_at     TIMESTAMPTZ,
  approved_by      INTEGER REFERENCES users(id),
  approved_at      TIMESTAMPTZ,
  rejection_reason TEXT,
  vendor_ack_ref   TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL)
);
CREATE INDEX idx_po_status ON purchase_orders(status);
CREATE INDEX idx_po_vendor ON purchase_orders(vendor_id);
CREATE INDEX idx_po_dates ON purchase_orders(order_date);

CREATE TABLE purchase_order_items (
  id            SERIAL PRIMARY KEY,
  po_id         INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id    INTEGER NOT NULL REFERENCES products(id),
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_price    NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate      NUMERIC(5,2) NOT NULL CHECK (tax_rate BETWEEN 0 AND 100),
  line_subtotal NUMERIC(14,2) NOT NULL,
  line_tax      NUMERIC(14,2) NOT NULL,
  line_total    NUMERIC(14,2) NOT NULL,
  received_qty  INTEGER NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  damaged_qty   INTEGER NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  invoiced_qty  INTEGER NOT NULL DEFAULT 0 CHECK (invoiced_qty >= 0),
  CHECK (received_qty <= quantity),
  CHECK (invoiced_qty <= received_qty),
  UNIQUE (po_id, product_id)
);

CREATE TABLE approvals (
  id          SERIAL PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('PURCHASE_ORDER')),
  entity_id   INTEGER NOT NULL,
  action      TEXT NOT NULL CHECK (action IN ('SUBMITTED','APPROVED','REJECTED')),
  actor_id    INTEGER NOT NULL REFERENCES users(id),
  amount      NUMERIC(14,2),
  comment     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_approvals_entity ON approvals(entity_type, entity_id);

CREATE TABLE goods_receipts (
  id              SERIAL PRIMARY KEY,
  grn_number      TEXT NOT NULL UNIQUE,
  po_id           INTEGER NOT NULL REFERENCES purchase_orders(id),
  warehouse_id    INTEGER NOT NULL REFERENCES warehouses(id),
  received_by     INTEGER NOT NULL REFERENCES users(id),
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  idempotency_key TEXT NOT NULL UNIQUE,
  total_value     NUMERIC(14,2) NOT NULL DEFAULT 0,
  notes           TEXT
);
CREATE INDEX idx_grn_po ON goods_receipts(po_id);

CREATE TABLE goods_receipt_items (
  id           SERIAL PRIMARY KEY,
  receipt_id   INTEGER NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
  po_item_id   INTEGER NOT NULL REFERENCES purchase_order_items(id),
  product_id   INTEGER NOT NULL REFERENCES products(id),
  received_qty INTEGER NOT NULL CHECK (received_qty >= 0),
  damaged_qty  INTEGER NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  accepted_qty INTEGER GENERATED ALWAYS AS (received_qty - damaged_qty) STORED,
  unit_cost    NUMERIC(14,2) NOT NULL,
  CHECK (damaged_qty <= received_qty)
);

-- ───────────── Sales ─────────────
CREATE TABLE sales_orders (
  id           SERIAL PRIMARY KEY,
  so_number    TEXT NOT NULL UNIQUE,
  customer_id  INTEGER NOT NULL REFERENCES customers(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  status       TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN
                ('DRAFT','CONFIRMED','PROCESSING','FULFILLED','INVOICED','CLOSED','CANCELLED')),
  order_date   DATE NOT NULL DEFAULT CURRENT_DATE,
  subtotal     NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_total    NUMERIC(14,2) NOT NULL DEFAULT 0,
  total        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  notes        TEXT,
  created_by   INTEGER NOT NULL REFERENCES users(id),
  confirmed_at TIMESTAMPTZ,
  fulfilled_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_so_status ON sales_orders(status);
CREATE INDEX idx_so_customer ON sales_orders(customer_id);
CREATE INDEX idx_so_date ON sales_orders(order_date);

CREATE TABLE sales_order_items (
  id            SERIAL PRIMARY KEY,
  so_id         INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  product_id    INTEGER NOT NULL REFERENCES products(id),
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_price    NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate      NUMERIC(5,2) NOT NULL,
  line_subtotal NUMERIC(14,2) NOT NULL,
  line_tax      NUMERIC(14,2) NOT NULL,
  line_total    NUMERIC(14,2) NOT NULL,
  fulfilled_qty INTEGER NOT NULL DEFAULT 0 CHECK (fulfilled_qty >= 0),
  CHECK (fulfilled_qty <= quantity),
  UNIQUE (so_id, product_id)
);

-- ───────────── Invoices & payments ─────────────
CREATE TABLE invoices (
  id                SERIAL PRIMARY KEY,
  invoice_number    TEXT NOT NULL UNIQUE,
  invoice_type      TEXT NOT NULL CHECK (invoice_type IN ('SALES','PURCHASE')),
  customer_id       INTEGER REFERENCES customers(id),
  vendor_id         INTEGER REFERENCES vendors(id),
  sales_order_id    INTEGER REFERENCES sales_orders(id),
  purchase_order_id INTEGER REFERENCES purchase_orders(id),
  vendor_invoice_no TEXT,
  invoice_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date          DATE NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('DRAFT','ISSUED','PARTIALLY_PAID','PAID','CANCELLED')),
  subtotal          NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0),
  tax_total         NUMERIC(14,2) NOT NULL CHECK (tax_total >= 0),
  total             NUMERIC(14,2) NOT NULL CHECK (total >= 0),
  amount_paid       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  match_status      TEXT CHECK (match_status IN ('MATCHED','NOT_APPLICABLE')),
  created_by        INTEGER NOT NULL REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (amount_paid <= total),
  CHECK (due_date >= invoice_date),
  CHECK ((invoice_type = 'SALES' AND customer_id IS NOT NULL AND sales_order_id IS NOT NULL AND vendor_id IS NULL)
      OR (invoice_type = 'PURCHASE' AND vendor_id IS NOT NULL AND purchase_order_id IS NOT NULL AND vendor_invoice_no IS NOT NULL AND customer_id IS NULL))
);
-- Duplicate invoice protection
CREATE UNIQUE INDEX uq_vendor_invoice_no ON invoices(vendor_id, vendor_invoice_no) WHERE invoice_type = 'PURCHASE';
CREATE UNIQUE INDEX uq_sales_invoice_per_order ON invoices(sales_order_id) WHERE invoice_type = 'SALES' AND status <> 'CANCELLED';
CREATE INDEX idx_invoices_status ON invoices(invoice_type, status);
CREATE INDEX idx_invoices_due ON invoices(due_date);

CREATE TABLE invoice_items (
  id            SERIAL PRIMARY KEY,
  invoice_id    INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id    INTEGER NOT NULL REFERENCES products(id),
  po_item_id    INTEGER REFERENCES purchase_order_items(id),
  description   TEXT,
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_price    NUMERIC(14,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate      NUMERIC(5,2) NOT NULL,
  line_subtotal NUMERIC(14,2) NOT NULL,
  line_tax      NUMERIC(14,2) NOT NULL,
  line_total    NUMERIC(14,2) NOT NULL
);
CREATE INDEX idx_invoice_items_invoice ON invoice_items(invoice_id);

CREATE TABLE payments (
  id              SERIAL PRIMARY KEY,
  payment_number  TEXT NOT NULL UNIQUE,
  invoice_id      INTEGER NOT NULL REFERENCES invoices(id),
  direction       TEXT NOT NULL CHECK (direction IN ('INCOMING','OUTGOING')),
  amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  method          TEXT NOT NULL CHECK (method IN ('BANK_TRANSFER','CHEQUE','CASH','UPI','CARD')),
  reference_no    TEXT,
  status          TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED')),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by      INTEGER NOT NULL REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_payments_invoice ON payments(invoice_id);

-- ───────────── Audit, notifications, documents ─────────────
CREATE TABLE audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id),
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT,
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  request_id  TEXT,
  ip_address  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);

CREATE OR REPLACE FUNCTION fn_append_only() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION fn_append_only();
CREATE TRIGGER trg_stock_ledger_append_only BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION fn_append_only();

-- Email outbox (processed by the BullMQ worker; simulated delivery)
CREATE TABLE notifications (
  id          SERIAL PRIMARY KEY,
  event_type  TEXT NOT NULL,
  recipient   TEXT NOT NULL,
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','SENT','FAILED')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  dedupe_key  TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
CREATE INDEX idx_notifications_status ON notifications(status);

-- Document storage metadata (files stored by local storage adapter)
CREATE TABLE documents (
  id           SERIAL PRIMARY KEY,
  entity_type  TEXT NOT NULL,
  entity_id    INTEGER NOT NULL,
  file_name    TEXT NOT NULL,
  mime_type    TEXT NOT NULL,
  size_bytes   INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256       TEXT NOT NULL,
  storage_key  TEXT NOT NULL UNIQUE,
  uploaded_by  INTEGER NOT NULL REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (entity_type, entity_id, sha256)
);

-- Document number sequences
CREATE SEQUENCE seq_po START 1001;
CREATE SEQUENCE seq_grn START 1001;
CREATE SEQUENCE seq_so START 1001;
CREATE SEQUENCE seq_inv_sales START 1001;
CREATE SEQUENCE seq_inv_purchase START 1001;
CREATE SEQUENCE seq_payment START 1001;
CREATE SEQUENCE seq_journal START 1001;
