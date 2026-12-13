// Persistence for preview activity events (M3, docs/contracts/PREVIEW-ACTIVITY-EVENTS.md,
// schema_version 1).
//
// Three workspace-scoped, append-only tables; a correction is a new row, never
// an edit (contract §2). The event table is keyed on the deterministic
// `event_id`, so ingestion dedupes a replay by construction — the primary key
// is the dedupe.
//
// The link table is the attribution input: one row per (workspace, token hash)
// naming the prospect the token was issued to. Only the SHA-256 persists; the
// cleartext token exists in the issued URL and never here (preview links
// contract §1). The preview-links issuance records its link through the store's
// `bindLink` seam; nothing else may write it, and no UPDATE or DELETE is
// possible once written.
//
// The request table is the classifier's input: each link's served, non-bot GETs
// as instant and path only (no user agent, no clear token). Events are derived
// by replaying a link's whole history, so how the origin's log was windowed or
// chunked cannot change them.
// shortcut: history grows for as long as a link is served and every ingest
// replays it; add retention or a session checkpoint when links outlive that.
//
// DDL is created idempotently so the slice runs on a fresh store; a later
// migration may replace it with the same shape (the funnel and manual-order
// slices follow the same convention).

export const PREVIEW_LINK_TABLE = 'preview_activity_link';
export const PREVIEW_EVENT_TABLE = 'preview_activity_event';
export const PREVIEW_REQUEST_TABLE = 'preview_activity_request';
// The preview-links issuance record and its separate append-only revocation
// ledger. The activity link table above remains the attribution input; this
// pair is the durable record the preview contract §2 requires (expiry,
// supersession and revocation), kept beside it so neither role is overloaded.
export const PREVIEW_LINK_RECORD_TABLE = 'preview_link_record';
export const PREVIEW_LINK_REVOCATION_TABLE = 'preview_link_revocation';

export function ensurePreviewActivitySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${PREVIEW_LINK_TABLE} (
      workspace_id TEXT NOT NULL,
      token_sha256 TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      bound_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, token_sha256)
    );

    CREATE INDEX IF NOT EXISTS ${PREVIEW_LINK_TABLE}_lead
      ON ${PREVIEW_LINK_TABLE} (workspace_id, lead_ref);

    CREATE TABLE IF NOT EXISTS ${PREVIEW_EVENT_TABLE} (
      workspace_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      event_type TEXT NOT NULL,
      source TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      token_sha256 TEXT,
      visit_number INTEGER,
      path TEXT,
      channel_kind TEXT,
      recorded_by TEXT,
      claim_ref TEXT,
      PRIMARY KEY (workspace_id, event_id)
    );

    CREATE INDEX IF NOT EXISTS ${PREVIEW_EVENT_TABLE}_lead
      ON ${PREVIEW_EVENT_TABLE} (workspace_id, lead_ref, occurred_at);

    CREATE TABLE IF NOT EXISTS ${PREVIEW_REQUEST_TABLE} (
      workspace_id TEXT NOT NULL,
      token_sha256 TEXT NOT NULL,
      at TEXT NOT NULL,
      at_ms INTEGER NOT NULL,
      path TEXT NOT NULL,
      PRIMARY KEY (workspace_id, token_sha256, at, path)
    );

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_REQUEST_TABLE}_frozen_update
      BEFORE UPDATE ON ${PREVIEW_REQUEST_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_REQUEST_TABLE}_frozen_delete
      BEFORE DELETE ON ${PREVIEW_REQUEST_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_LINK_TABLE}_frozen_update
      BEFORE UPDATE ON ${PREVIEW_LINK_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_LINK_TABLE}_frozen_delete
      BEFORE DELETE ON ${PREVIEW_LINK_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_EVENT_TABLE}_frozen_update
      BEFORE UPDATE ON ${PREVIEW_EVENT_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_EVENT_TABLE}_frozen_delete
      BEFORE DELETE ON ${PREVIEW_EVENT_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TABLE IF NOT EXISTS ${PREVIEW_LINK_RECORD_TABLE} (
      workspace_id TEXT NOT NULL,
      token_sha256 TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      supersedes TEXT,
      PRIMARY KEY (workspace_id, token_sha256)
    );

    CREATE INDEX IF NOT EXISTS ${PREVIEW_LINK_RECORD_TABLE}_lead
      ON ${PREVIEW_LINK_RECORD_TABLE} (workspace_id, lead_ref, issued_at);

    CREATE TABLE IF NOT EXISTS ${PREVIEW_LINK_REVOCATION_TABLE} (
      workspace_id TEXT NOT NULL,
      token_sha256 TEXT NOT NULL,
      revoked_at TEXT NOT NULL,
      revoked_by TEXT NOT NULL,
      revoke_reason TEXT NOT NULL,
      PRIMARY KEY (workspace_id, token_sha256)
    );

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_LINK_RECORD_TABLE}_frozen_update
      BEFORE UPDATE ON ${PREVIEW_LINK_RECORD_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_LINK_RECORD_TABLE}_frozen_delete
      BEFORE DELETE ON ${PREVIEW_LINK_RECORD_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_LINK_REVOCATION_TABLE}_frozen_update
      BEFORE UPDATE ON ${PREVIEW_LINK_REVOCATION_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;

    CREATE TRIGGER IF NOT EXISTS ${PREVIEW_LINK_REVOCATION_TABLE}_frozen_delete
      BEFORE DELETE ON ${PREVIEW_LINK_REVOCATION_TABLE}
      BEGIN SELECT RAISE(ABORT, 'append_only'); END;
  `);
}
