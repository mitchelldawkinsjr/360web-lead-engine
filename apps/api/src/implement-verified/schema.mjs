// SQLite schema for verified business facts and licensed assets (M2,
// docs/contracts/BUSINESS-FACTS-AND-ASSETS.md §1-§5).
//
// The authoritative DDL is migration
// migrations/0004_business_facts_and_assets.sql; `openStore` applies it in
// name order before any route registers, and this module re-executes the very
// same file idempotently when the slice registers. One source of truth: the
// migration's statements, never a hand-copied second schema.
//
// Every table is workspace-scoped and leads with workspace_id (AGENTS.md).
// The brief carries a foreign key to the lead it is filed under, so facts can
// never be attached to a lead that does not exist in the same workspace. The
// tables are append-only through the migration's triggers: a regeneration
// writes a new brief.

import fs from 'node:fs';

export const BRIEF_TABLE = 'business_brief';
export const FACT_TABLE = 'business_fact';
export const ASSET_TABLE = 'business_asset';

export const BUSINESS_FACTS_MIGRATION = new URL(
  '../../../../migrations/0004_business_facts_and_assets.sql',
  import.meta.url,
);

export const BUSINESS_FACTS_SCHEMA_SQL = fs.readFileSync(BUSINESS_FACTS_MIGRATION, 'utf8');

// Columns each table must carry. A store provisioned by an unmerged revision
// of this slice is refused loudly rather than kept in an old shape.
const REQUIRED_COLUMNS = Object.freeze({
  [BRIEF_TABLE]: ['workspace_id', 'brief_id', 'lead_id', 'schema_version', 'recorded_at', 'recorded_by'],
  [FACT_TABLE]: [
    'workspace_id', 'brief_id', 'ordinal', 'kind', 'decision', 'decision_reason',
    'value_json', 'source_kind', 'source_url', 'observed_at', 'verified',
  ],
  [ASSET_TABLE]: [
    'workspace_id', 'brief_id', 'ordinal', 'path', 'kind', 'license', 'source_url',
    'observed_at', 'verified', 'attribution', 'proof', 'decision', 'decision_reason',
  ],
});

export function ensureVerifiedFactsSchema(db) {
  db.exec(BUSINESS_FACTS_SCHEMA_SQL);
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const info = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!Array.isArray(info) || info.length === 0) {
      throw new Error(`${table} was not provisioned by ${BUSINESS_FACTS_MIGRATION.pathname}`);
    }
    const present = new Set(info.map((column) => column.name));
    const missing = columns.filter((column) => !present.has(column));
    if (missing.length > 0) {
      throw new Error(`${table} predates the verified-facts schema (missing ${missing.join(', ')}); provision a fresh store`);
    }
  }
  return db;
}
