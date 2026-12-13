// Read-only access to the workspace's own claim log.
//
// The direct download adds no second record shape (DIRECT-ZIP-DOWNLOAD-AND-
// RIGHTS §1): the claim record written by the owner-verification/claim-binding
// stream is read here, scoped by workspace and claim id. Every query is scoped
// by `workspace_id`; a record from another workspace is not a match at all.
//
// The active table is discovered instead of assumed so this slice keeps
// working as the claim store lands. Only three fixed candidate names are
// considered, and only a table carrying the frozen claim fields is used; a
// missing or differently shaped table answers "no claim" (fail closed), never
// an empty grant.
//
// The routing stream may inject its own resolver through
// `registerDirectDownloadRoutes({ claims })`; when it does, this module is not
// consulted.

export const CLAIM_TABLE_CANDIDATES = Object.freeze(['claim_record', 'claims', 'claim']);

// Fields the direct-download gate reads. `iat`/`exp` belong to other
// consumers and are carried through only when the table has them.
export const CLAIM_RECORD_FIELDS = Object.freeze([
  'claim_id', 'workspace_id', 'lead_ref', 'owner_ref',
  'artifact_id', 'bundle_sha256', 'state',
]);

function tableColumns(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
}

/** The frozen claim table present in this store, or null when none matches. */
export function resolveClaimTable(db) {
  for (const table of CLAIM_TABLE_CANDIDATES) {
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    if (!row) continue;
    const columns = tableColumns(db, table);
    if (CLAIM_RECORD_FIELDS.every((field) => columns.has(field))) return table;
  }
  return null;
}

function toClaim(row) {
  const claim = {};
  for (const field of CLAIM_RECORD_FIELDS) claim[field] = row[field];
  if (row.iat !== undefined) claim.iat = row.iat;
  if (row.exp !== undefined) claim.exp = row.exp;
  return claim;
}

/**
 * The workspace's claim records for one claim id, or [] when the store has no
 * claim log yet. The caller (the pure gate) decides; this reader never does.
 */
export function readClaims(db, workspaceId, claimId) {
  const table = resolveClaimTable(db);
  if (!table) return [];
  return db.prepare(`SELECT * FROM ${table} WHERE workspace_id = ? AND claim_id = ?`)
    .all(workspaceId, claimId)
    .map(toClaim);
}

/** A resolver with the same shape as an injected `claims(workspaceId, claimId)`. */
export function createClaimReader(db) {
  return (workspaceId, claimId) => readClaims(db, workspaceId, claimId);
}
