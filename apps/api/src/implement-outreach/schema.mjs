// Persistence for outreach and follow-up drafts (M3, outreach drafts and
// compliance contract, schema_version 1).
//
// The pure verdicts live in src/outreach/outreach-rules.mjs and are pinned by
// tests/outreach-check.mjs. This module owns only the runtime half the
// contract leaves to the platform: workspace-scoped, append-only storage of
// each draft snapshot.
//
// Why snapshots instead of an UPDATE: the contract says a draft is a durable,
// append-only record and that the words a human approved are the words that
// exist. Preparation writes the `prepared` snapshot; G4 appends the
// `approved` snapshot with the same content plus who/when; a follow-up
// appends a `superseded` snapshot that keeps the record and its G4 fields.
// The triggers below abort every UPDATE and DELETE, so no path can rewrite an
// approved draft, its recipient, its sender, its subject, its body, or its G4
// record after the fact.
//
// Every table leads with workspace_id and every read filters by it. The
// platform migrations directory is owned by the migration stream, so this
// slice provisions its own tables idempotently when the area is registered
// (the same convention the preview, notification, funnel and manual-order
// slices follow).

export const OUTREACH_DRAFT_TABLE = 'outreach_draft';

export const OUTREACH_SCHEMA = `
CREATE TABLE IF NOT EXISTS ${OUTREACH_DRAFT_TABLE} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  lead_ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('prepared', 'approved', 'superseded')),
  status_at TEXT NOT NULL,
  record TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) > 0)
);

CREATE INDEX IF NOT EXISTS ${OUTREACH_DRAFT_TABLE}_lead
  ON ${OUTREACH_DRAFT_TABLE} (workspace_id, lead_ref, id);

CREATE INDEX IF NOT EXISTS ${OUTREACH_DRAFT_TABLE}_draft
  ON ${OUTREACH_DRAFT_TABLE} (workspace_id, draft_id, id);

CREATE TRIGGER IF NOT EXISTS ${OUTREACH_DRAFT_TABLE}_append_only
  BEFORE UPDATE ON ${OUTREACH_DRAFT_TABLE}
  BEGIN SELECT RAISE(ABORT, 'outreach drafts are append-only'); END;

CREATE TRIGGER IF NOT EXISTS ${OUTREACH_DRAFT_TABLE}_never_deleted
  BEFORE DELETE ON ${OUTREACH_DRAFT_TABLE}
  BEGIN SELECT RAISE(ABORT, 'outreach drafts are never deleted'); END;
`;

export function ensureOutreachSchema(db) {
  db.exec(OUTREACH_SCHEMA);
  return db;
}
