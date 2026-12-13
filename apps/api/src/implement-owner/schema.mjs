// SQLite schema for owner verification and claim binding (M4,
// docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md §1-§4).
//
// The authoritative DDL is migration
// migrations/0002_owner_verification_claim_binding.sql; `openStore` applies it
// in name order before the app registers an area, and this module re-executes
// the very same file idempotently when the area registers. One source of truth:
// the migration's own statements, not a hand-copied second schema.
//
// Every table is workspace-scoped and leads with workspace_id (AGENTS.md).
// Deliberately no foreign key to `workspace`: the adversarial rehearsals insert
// a well-formed record for a foreign workspace to prove the lookup never
// crosses tenants, and the runtime refuses a body workspace that is not the
// bearer token's before any write.
//
// The verification record is append-only through the migration's triggers; the
// claim record is mutable because the handoff lifecycle (its frozen §5 table)
// owns later states. The challenge table is the platform mechanics the
// contract leaves open (open point 1) — a hashed, single-use, expiring,
// attempt-capped code, never a send path.

import fs from 'node:fs';

import {
  CLAIM_TABLE,
  CHALLENGE_TABLE,
  VERIFICATION_TABLE,
} from './tables.mjs';

export { CLAIM_TABLE, CHALLENGE_TABLE, VERIFICATION_TABLE };

export const OWNER_CLAIM_MIGRATION = new URL(
  '../../../../migrations/0002_owner_verification_claim_binding.sql',
  import.meta.url,
);

export const OWNER_CLAIM_SCHEMA_SQL = fs.readFileSync(OWNER_CLAIM_MIGRATION, 'utf8');

// Columns each table must carry. A store provisioned by an earlier, unmerged
// revision of this slice is refused loudly: CREATE TABLE IF NOT EXISTS would
// otherwise keep an old shape silently.
const REQUIRED_COLUMNS = Object.freeze({
  [VERIFICATION_TABLE]: [
    'workspace_id', 'owner_ref', 'lead_ref', 'method', 'channel_kind',
    'completed_at', 'reviewed_by', 'actor', 'created_at',
  ],
  [CHALLENGE_TABLE]: [
    'workspace_id', 'challenge_id', 'owner_ref', 'lead_ref', 'channel_kind',
    'code_sha256', 'issued_at', 'issued_at_ms', 'expires_at_ms',
    'attempts_allowed', 'attempts_used', 'state', 'completed_at', 'actor',
  ],
  [CLAIM_TABLE]: [
    'workspace_id', 'claim_id', 'lead_ref', 'owner_ref', 'tier', 'artifact_id',
    'bundle_sha256', 'iat', 'exp', 'state', 'created_at',
  ],
});

export function ensureOwnerClaimSchema(db) {
  db.exec(OWNER_CLAIM_SCHEMA_SQL);
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const info = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!Array.isArray(info) || info.length === 0) {
      throw new Error(`${table} was not provisioned by ${OWNER_CLAIM_MIGRATION.pathname}`);
    }
    const present = new Set(info.map((column) => column.name));
    const missing = columns.filter((column) => !present.has(column));
    if (missing.length > 0) {
      throw new Error(`${table} predates the owner-verification schema (missing ${missing.join(', ')}); provision a fresh store`);
    }
  }
  return db;
}
