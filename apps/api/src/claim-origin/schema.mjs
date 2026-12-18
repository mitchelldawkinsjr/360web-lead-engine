// Lazy, idempotent schema for claim invites (the claim origin's entry links).
//
// One row per invite: the hash of the entry token the owner receives by email,
// the lead and immutable artifact version it opens, and the single-use owner
// challenge issued with it. The clear token and the clear code are never
// stored. Like the CTA and exchange slices, the table is provisioned on
// registration rather than by a numbered migration.

export const CLAIM_INVITE_TABLE = 'claim_invite';

const DDL = `
CREATE TABLE IF NOT EXISTS ${CLAIM_INVITE_TABLE} (
  workspace_id   TEXT NOT NULL,
  invite_id      TEXT NOT NULL,
  token_sha256   TEXT NOT NULL,
  lead_ref       TEXT NOT NULL,
  artifact_id    TEXT NOT NULL,
  bundle_sha256  TEXT NOT NULL,
  challenge_id   TEXT NOT NULL,
  issued_at      TEXT NOT NULL,
  expires_at_ms  INTEGER NOT NULL,
  state          TEXT NOT NULL,
  claim_id       TEXT,
  used_at        TEXT,
  actor          TEXT NOT NULL,
  PRIMARY KEY (workspace_id, invite_id),
  UNIQUE (token_sha256)
);
CREATE INDEX IF NOT EXISTS claim_invite_lead ON ${CLAIM_INVITE_TABLE} (workspace_id, lead_ref);
`;

export function ensureClaimInviteSchema(db) {
  db.exec(DDL);
}
