import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// The live SQLite store (ADR 0006). Migrations are forward-only SQL files in
// the repo's migrations/ directory, applied in name order and tracked in
// PRAGMA user_version, so opening the same file twice never re-applies one.

const MIGRATIONS_DIR = new URL('../../../../migrations/', import.meta.url);

// The frozen lifecycle rule seed (lead store contract §4): the lifecycle
// table plus the hold rule completion. apps/api/test/store asserts it equals
// the fixture's seed block row for row.
export const LIFECYCLE_RULES = [
  ['discovered', 'intake'], ['intake', 'researched'], ['researched', 'needs_review'],
  ['needs_review', 'review'], ['needs_review', 'hold'], ['needs_review', 'suppressed'],
  ['hold', 'needs_review'], ['hold', 'review'],
  ['review', 'site_approved'], ['review', 'hold'], ['review', 'suppressed'],
  ['site_approved', 'outreach_ready'],
  ['outreach_ready', 'approved'], ['outreach_ready', 'hold'],
  ['approved', 'sent'], ['approved', 'hold'], ['approved', 'suppressed'],
  ['sent', 'engaged'], ['sent', 'converted'], ['sent', 'opted_out'],
  ['engaged', 'claim'], ['engaged', 'converted'], ['engaged', 'opted_out'],
  ['claim', 'launched'], ['claim', 'declined'],
  ['launched', 'service'], ['launched', 'closed'],
  ['converted', 'service'], ['converted', 'closed'],
];

export function openStore(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function migrate(db) {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
  const current = db.prepare('PRAGMA user_version').get().user_version;
  files.slice(current).forEach((name, offset) => {
    transaction(db, () => {
      db.exec(fs.readFileSync(new URL(name, MIGRATIONS_DIR), 'utf8'));
      db.exec(`PRAGMA user_version = ${current + offset + 1}`);
    });
  });
}

// Idempotent provisioning (contract §4: INSERT OR IGNORE at provisioning).
export function provisionWorkspace(db, { workspaceId, slug, now = new Date().toISOString() }) {
  transaction(db, () => {
    db.prepare('INSERT OR IGNORE INTO workspace (workspace_id, slug, created_at) VALUES (?, ?, ?)')
      .run(workspaceId, slug, now);
    const seed = db.prepare('INSERT OR IGNORE INTO lead_lifecycle_rule (workspace_id, from_state, to_state) VALUES (?, ?, ?)');
    for (const [from, to] of LIFECYCLE_RULES) seed.run(workspaceId, from, to);
  });
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
