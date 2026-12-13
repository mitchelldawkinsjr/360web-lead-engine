// SQLite schema for the manual order, payment and fulfilment tracks
// (docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §1–§5).
//
// The platform's migration files are owned by the migration stream, so this
// slice provisions its own workspace-scoped tables idempotently the first
// time the area is registered (the same discipline the M5 funnel rehearsal
// uses for its stage tables). Nothing here is global: every table leads with
// workspace_id and every read filters by it (AGENTS.md).
//
// Every record is append-only. A status change is a new row, never an UPDATE;
// the triggers below abort an UPDATE or DELETE outright, so the history a
// paid order and its price row are attributed to cannot be rewritten after
// the fact.

export const MANUAL_ORDER_SCHEMA = `
CREATE TABLE IF NOT EXISTS service_request (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  request_id TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  service TEXT NOT NULL,
  record TEXT NOT NULL,
  PRIMARY KEY (workspace_id, request_id)
);

CREATE TABLE IF NOT EXISTS service_consultation (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  consultation_id TEXT NOT NULL,
  status_at TEXT NOT NULL,
  status TEXT NOT NULL,
  record TEXT NOT NULL,
  PRIMARY KEY (workspace_id, consultation_id, status_at)
);

CREATE TABLE IF NOT EXISTS service_price_history (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  service TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  record TEXT NOT NULL,
  PRIMARY KEY (workspace_id, service, effective_from)
);

CREATE TABLE IF NOT EXISTS service_order (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  order_id TEXT NOT NULL,
  status_changed_at TEXT NOT NULL,
  payment_status TEXT NOT NULL,
  record TEXT NOT NULL,
  PRIMARY KEY (workspace_id, order_id, status_changed_at)
);

CREATE TABLE IF NOT EXISTS service_payment_transaction (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  transaction_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  paid_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  record TEXT NOT NULL,
  PRIMARY KEY (workspace_id, transaction_id)
);

CREATE TRIGGER IF NOT EXISTS service_request_append_only
  BEFORE UPDATE ON service_request
  BEGIN SELECT RAISE(ABORT, 'service requests are append-only'); END;
CREATE TRIGGER IF NOT EXISTS service_request_never_deleted
  BEFORE DELETE ON service_request
  BEGIN SELECT RAISE(ABORT, 'service requests are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS service_consultation_append_only
  BEFORE UPDATE ON service_consultation
  BEGIN SELECT RAISE(ABORT, 'consultation snapshots are append-only'); END;
CREATE TRIGGER IF NOT EXISTS service_consultation_never_deleted
  BEFORE DELETE ON service_consultation
  BEGIN SELECT RAISE(ABORT, 'consultation snapshots are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS service_price_history_append_only
  BEFORE UPDATE ON service_price_history
  BEGIN SELECT RAISE(ABORT, 'price history is append-only'); END;
CREATE TRIGGER IF NOT EXISTS service_price_history_never_deleted
  BEFORE DELETE ON service_price_history
  BEGIN SELECT RAISE(ABORT, 'price history is never deleted'); END;

CREATE TRIGGER IF NOT EXISTS service_order_append_only
  BEFORE UPDATE ON service_order
  BEGIN SELECT RAISE(ABORT, 'order snapshots are append-only'); END;
CREATE TRIGGER IF NOT EXISTS service_order_never_deleted
  BEFORE DELETE ON service_order
  BEGIN SELECT RAISE(ABORT, 'order snapshots are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS service_payment_transaction_append_only
  BEFORE UPDATE ON service_payment_transaction
  BEGIN SELECT RAISE(ABORT, 'payment transactions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS service_payment_transaction_never_deleted
  BEFORE DELETE ON service_payment_transaction
  BEGIN SELECT RAISE(ABORT, 'payment transactions are never deleted'); END;
`;

export function ensureManualOrderSchema(db) {
  db.exec(MANUAL_ORDER_SCHEMA);
  return db;
}
