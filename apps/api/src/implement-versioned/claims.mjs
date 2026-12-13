// Read-only access to the workspace's own claim log.
//
// The exchange adds no second claim record shape
// (docs/contracts/VERSIONED-CLAIM-EXCHANGE.md §1): the record written by the
// owner-verification/claim-binding stream is read at both counters, scoped by
// workspace and claim id. A record from another workspace is not a match at
// all. The pure gate in src/claim/claim-exchange-rules.mjs makes every
// decision; this reader only answers what the store knows.
//
// The table is discovered instead of assumed: three fixed candidate names are
// considered and only a table carrying the frozen claim fields is used. A
// missing or differently shaped table answers "no claim" (fail closed), never
// an empty grant. The wiring stream may inject the claim store's own resolver
// through `registerVersionedClaimExchangeRoutes({ claims })`; when it does,
// this module is not consulted.

export const CLAIM_TABLE_CANDIDATES = Object.freeze(['claim_record', 'claims', 'claim']);

// Fields the exchange gate reads. `iat`/`exp` are copied through when present
// (the pre-exchange live states need `exp`).
export const CLAIM_RECORD_FIELDS = Object.freeze([
  'claim_id', 'workspace_id', 'owner_ref',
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
  const claim = { ...row };
  if (row.iat !== undefined) claim.iat = row.iat;
  if (row.exp !== undefined) claim.exp = row.exp;
  return claim;
}

/**
 * The workspace's claim records for one claim id, or [] when the store has no
 * claim log yet. Never scoped by any input except the two identifiers passed
 * in by the caller; a foreign workspace is simply not found.
 */
export function readClaims(db, workspaceId, claimId) {
  const table = resolveClaimTable(db);
  if (!table) return [];
  if (typeof workspaceId !== 'string' || typeof claimId !== 'string') return [];
  return db.prepare(`SELECT * FROM ${table} WHERE workspace_id = ? AND claim_id = ?`)
    .all(workspaceId, claimId)
    .map(toClaim);
}

/** A resolver with the shape `(workspaceId, claimId) => claim[]`. */
export function createClaimReader(db) {
  return (workspaceId, claimId) => readClaims(db, workspaceId, claimId);
}
