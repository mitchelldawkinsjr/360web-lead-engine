-- 360web-lead-engine migration 0002: owner verification and claim binding
-- (M4, docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md §1-§4 over
-- docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md §3).
--
-- Three workspace-scoped tables:
--
-- 1. owner_verification_record is the contract's durable verification record
--    (§1). It is append-only: the triggers below abort UPDATE and DELETE, so a
--    correction is a new row, never an edit. The record carries the channel
--    KIND, never the address, message body, challenge code, link token,
--    session or IP (§1 allowlist). The primary key is the record's own
--    (workspace, owner_ref, lead_ref) triple: a replay returns the stored row.
--
-- 2. owner_verification_challenge is the email-challenge mechanics the
--    contract leaves to the platform workstream (open point 1): one single-use
--    code, stored only as a SHA-256 digest, with an expiry and a bounded
--    attempt count. The clear code exists only in the prepared message the
--    operator sends manually (ADR 0004); nothing here can send it.
--
-- 3. claim_record is the frozen exchange-facing claim shape (records §3):
--    claim_id, workspace, lead, owner_ref, tier, immutable artifact version,
--    iat/exp and state. It carries no price, payment, checkout, contact or
--    provider field. State deliberately has no CHECK: the handoff contract's
--    nine states are the read gate's partition (§5), and an out-of-vocabulary
--    state must be storable by an adversarial rehearsal and refused by the
--    gate, not rejected by the store.
--
-- Idempotent by construction (IF NOT EXISTS): the runtime also ensures this
-- schema when apps/api/src/implement-owner registers, and another M4 stream may
-- provision the shared claim table first. Forward-only: applied in name order
-- and tracked by PRAGMA user_version.

CREATE TABLE IF NOT EXISTS owner_verification_record (
  workspace_id TEXT NOT NULL,
  owner_ref TEXT NOT NULL,
  lead_ref TEXT NOT NULL,
  method TEXT NOT NULL,
  channel_kind TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  reviewed_by TEXT,
  actor TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, owner_ref, lead_ref)
);

CREATE TRIGGER IF NOT EXISTS owner_verification_record_append_only_update
  BEFORE UPDATE ON owner_verification_record
  BEGIN SELECT RAISE(ABORT, 'owner verification records are append-only; a correction is a new record'); END;

CREATE TRIGGER IF NOT EXISTS owner_verification_record_append_only_delete
  BEFORE DELETE ON owner_verification_record
  BEGIN SELECT RAISE(ABORT, 'owner verification records are never deleted'); END;

CREATE TABLE IF NOT EXISTS owner_verification_challenge (
  workspace_id TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  owner_ref TEXT NOT NULL,
  lead_ref TEXT NOT NULL,
  channel_kind TEXT NOT NULL,
  code_sha256 TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  issued_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  attempts_allowed INTEGER NOT NULL,
  attempts_used INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL,
  completed_at TEXT,
  actor TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, challenge_id)
);

CREATE INDEX IF NOT EXISTS owner_verification_challenge_claimant
  ON owner_verification_challenge (workspace_id, owner_ref);

CREATE TABLE IF NOT EXISTS claim_record (
  workspace_id TEXT NOT NULL,
  claim_id TEXT NOT NULL,
  lead_ref TEXT NOT NULL,
  owner_ref TEXT NOT NULL,
  tier TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  bundle_sha256 TEXT NOT NULL,
  iat INTEGER NOT NULL,
  exp INTEGER NOT NULL,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, claim_id)
);

CREATE INDEX IF NOT EXISTS claim_record_artifact
  ON claim_record (workspace_id, artifact_id);

CREATE INDEX IF NOT EXISTS claim_record_claimant
  ON claim_record (workspace_id, owner_ref);
