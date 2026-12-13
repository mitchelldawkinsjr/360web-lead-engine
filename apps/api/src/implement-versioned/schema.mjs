// Persistence for the versioned claim exchange (M4, fourth bullet).
//
// docs/contracts/VERSIONED-CLAIM-EXCHANGE.md §6: consumption is recorded
// exactly once, before any byte moves, under a unique constraint; an exchange
// record stays for audit after the token's window closes. The table is
// workspace-scoped (AGENTS.md) and append-only — a retry reads it, nothing
// ever updates or deletes a row.
//
// The platform's migration index is owned by the migration stream, so this
// slice provisions its own table idempotently the first time the area is
// registered (the same discipline the preview, notification and manual-order
// slices follow). Nothing here is global: the primary key leads with
// workspace_id and every read filters by it.

export const CLAIM_EXCHANGE_TABLE = 'claim_exchange';
export const CLAIM_EXCHANGE_SCHEMA_VERSION = 1;

export const CLAIM_EXCHANGE_SCHEMA = `
CREATE TABLE IF NOT EXISTS claim_exchange (
  workspace_id TEXT NOT NULL,
  exchange_id TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  bundle_sha256 TEXT NOT NULL,
  iat INTEGER NOT NULL,
  exp INTEGER NOT NULL,
  redeemed_at INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, exchange_id)
);

CREATE INDEX IF NOT EXISTS claim_exchange_by_claim
  ON claim_exchange (workspace_id, claim_id);

CREATE TRIGGER IF NOT EXISTS claim_exchange_append_only
  BEFORE UPDATE ON claim_exchange
  BEGIN SELECT RAISE(ABORT, 'claim exchange records are append-only'); END;
CREATE TRIGGER IF NOT EXISTS claim_exchange_never_deleted
  BEFORE DELETE ON claim_exchange
  BEGIN SELECT RAISE(ABORT, 'claim exchange records are never deleted'); END;
`;

export function ensureVersionedExchangeSchema(db) {
  db.exec(CLAIM_EXCHANGE_SCHEMA);
  return db;
}
