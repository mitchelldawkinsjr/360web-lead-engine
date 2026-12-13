// SQLite persistence for the consented lifecycle events slice
// (docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md, schema_version 1).
//
// Three workspace-scoped, append-only tables:
//
// - `lifecycle_event`            every event record this workspace knows about,
//                                emitted here or received from Launch & Own.
//                                The deterministic `event_id` is the primary
//                                key, so a replay is a no-op by construction.
// - `lifecycle_event_delivery`   one row per outbound attempt, including the
//                                signed envelope. A new attempt is a new row,
//                                never an edit.
// - `lifecycle_delivery_ledger`  the receiver's first-acceptance ledger. One
//                                row per (workspace, event); a retry answers
//                                from it and never appends a second row.
//
// The platform's migration files are owned by the migration stream, so this
// slice provisions its tables idempotently the first time the area is
// registered (the same discipline the notifications, funnel and manual-order
// slices follow). Nothing here is global: every table leads with
// workspace_id and every read filters by it (AGENTS.md).
//
// The triggers abort UPDATE and DELETE outright. The two things that must be
// permanent — an event record and the moment a receiver accepted it — cannot
// be rewritten after the fact.

export const LIFECYCLE_EVENT_TABLE = 'lifecycle_event';
export const LIFECYCLE_DELIVERY_TABLE = 'lifecycle_event_delivery';
export const LIFECYCLE_LEDGER_TABLE = 'lifecycle_delivery_ledger';

export const LIFECYCLE_EVENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS ${LIFECYCLE_EVENT_TABLE} (
  workspace_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  occurred_at_ms INTEGER NOT NULL,
  direction TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('emitted', 'received')),
  record TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, event_id)
);

CREATE INDEX IF NOT EXISTS ${LIFECYCLE_EVENT_TABLE}_claim
  ON ${LIFECYCLE_EVENT_TABLE} (workspace_id, occurred_at_ms, event_id);

CREATE TABLE IF NOT EXISTS ${LIFECYCLE_DELIVERY_TABLE} (
  workspace_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  delivered_at TEXT NOT NULL,
  delivered_at_ms INTEGER NOT NULL,
  signature TEXT NOT NULL,
  envelope TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'duplicate', 'refused')),
  refusal TEXT,
  accepted_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, event_id, attempt)
);

CREATE INDEX IF NOT EXISTS ${LIFECYCLE_DELIVERY_TABLE}_event
  ON ${LIFECYCLE_DELIVERY_TABLE} (workspace_id, event_id, attempt);

CREATE TABLE IF NOT EXISTS ${LIFECYCLE_LEDGER_TABLE} (
  workspace_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  delivered_at TEXT NOT NULL,
  delivered_at_ms INTEGER NOT NULL,
  accepted_at TEXT NOT NULL,
  accepted_at_ms INTEGER NOT NULL,
  signature TEXT NOT NULL,
  envelope TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, event_id)
);

CREATE INDEX IF NOT EXISTS ${LIFECYCLE_LEDGER_TABLE}_type
  ON ${LIFECYCLE_LEDGER_TABLE} (workspace_id, type, accepted_at_ms);

CREATE TRIGGER IF NOT EXISTS ${LIFECYCLE_EVENT_TABLE}_append_only
  BEFORE UPDATE ON ${LIFECYCLE_EVENT_TABLE}
  BEGIN SELECT RAISE(ABORT, 'lifecycle events are append-only'); END;

CREATE TRIGGER IF NOT EXISTS ${LIFECYCLE_EVENT_TABLE}_never_deleted
  BEFORE DELETE ON ${LIFECYCLE_EVENT_TABLE}
  BEGIN SELECT RAISE(ABORT, 'lifecycle events are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS ${LIFECYCLE_DELIVERY_TABLE}_append_only
  BEFORE UPDATE ON ${LIFECYCLE_DELIVERY_TABLE}
  BEGIN SELECT RAISE(ABORT, 'lifecycle delivery attempts are append-only'); END;

CREATE TRIGGER IF NOT EXISTS ${LIFECYCLE_DELIVERY_TABLE}_never_deleted
  BEFORE DELETE ON ${LIFECYCLE_DELIVERY_TABLE}
  BEGIN SELECT RAISE(ABORT, 'lifecycle delivery attempts are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS ${LIFECYCLE_LEDGER_TABLE}_append_only
  BEFORE UPDATE ON ${LIFECYCLE_LEDGER_TABLE}
  BEGIN SELECT RAISE(ABORT, 'lifecycle acceptances are append-only'); END;

CREATE TRIGGER IF NOT EXISTS ${LIFECYCLE_LEDGER_TABLE}_never_deleted
  BEFORE DELETE ON ${LIFECYCLE_LEDGER_TABLE}
  BEGIN SELECT RAISE(ABORT, 'lifecycle acceptances are never deleted'); END;
`;

export function ensureConsentedLifecycleSchema(db) {
  db.exec(LIFECYCLE_EVENT_SCHEMA);
  return db;
}
