// Offline SQLite store helper for M1 acceptance tests (workstream AZ).
//
// Wraps the `sqlite3` CLI the same way `tests/lead-store-check.mjs` does:
// D1's dialect is SQLite, the checks run offline against a throwaway
// database file, and no npm dependency is needed. The M1 feature streams
// (AU migration and store, AW ingestion) can reuse this helper to rehearse
// their code against the frozen schema fixture without any new tooling.
//
// A green run of anything built on this helper says nothing about live D1,
// wrangler, or production: it is an offline rehearsal against a local
// SQLite file only.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Throws with a clear message when the sqlite3 CLI is unavailable. */
export function assertSqliteAvailable() {
  try {
    execFileSync('sqlite3', ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error('sqlite3 CLI not found — the offline store rehearsal cannot run');
  }
}

/** A throwaway directory for one test's store files. Remove with `remove()`. */
export function createTempStoreDir(prefix = 'm1-acceptance-') {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTempStoreDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort: temp dirs are cleaned by the OS */
  }
}

// sqlite3 CLI conventions, identical to tests/lead-store-check.mjs: every
// invocation reads a script from stdin, starts with .bail on (stop and
// exit non-zero at the first error) and PRAGMA foreign_keys = ON (D1
// enforces foreign keys; the CLI default is off, so the pragma rehearses
// D1 semantics).
const SCRIPT_PREFIX = '.bail on\nPRAGMA foreign_keys = ON;\n';

/** Apply a SQL script (schema fixture or statements) to a database file. */
export function applySql(dbPath, sql) {
  execFileSync('sqlite3', [dbPath, '-noheader', '-list'], {
    input: SCRIPT_PREFIX + sql,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Run one SQL statement; returns rows as objects (via `sqlite3 -json`). */
export function queryRows(dbPath, sql) {
  const out = execFileSync('sqlite3', [dbPath, '-json', sql], {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const text = String(out).trim();
  return text ? JSON.parse(text) : [];
}

/** The first row of a query, or null when the result is empty. */
export function queryRow(dbPath, sql) {
  return queryRows(dbPath, sql)[0] ?? null;
}

/** A scalar value (COUNT(*), MAX(...), ...) as a plain string/number. */
export function queryScalar(dbPath, sql) {
  const out = execFileSync('sqlite3', [dbPath, '-noheader', '-list', sql], {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return String(out).trim();
}

/**
 * A deterministic logical dump of the given tables: every row, as JSON,
 * in insertion (rowid) order. Two stores that received the same
 * reproducible operations must dump identically — the observable behind
 * "reproducible fixture migration". Ordering by rowid is stable for
 * identical operation sequences; content-derived ids must be deterministic
 * for the dump to match, which is exactly the acceptance requirement.
 */
export function dumpLogical(dbPath, tables) {
  const dump = {};
  for (const table of tables) {
    const out = execFileSync('sqlite3', [dbPath, '-json', `SELECT * FROM ${table} ORDER BY rowid;`], {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const text = String(out).trim();
    dump[table] = text ? JSON.parse(text) : [];
  }
  return dump;
}

/** Compares two logical dumps table by table; returns a list of differences. */
export function diffLogicalDumps(left, right) {
  const differences = [];
  const tables = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const table of tables) {
    const leftRows = JSON.stringify(left[table] ?? null);
    const rightRows = JSON.stringify(right[table] ?? null);
    if (leftRows !== rightRows) differences.push(`table ${table} differs`);
  }
  return differences;
}

export default {
  assertSqliteAvailable,
  createTempStoreDir,
  removeTempStoreDir,
  applySql,
  queryRows,
  queryRow,
  queryScalar,
  dumpLogical,
  diffLogicalDumps,
};
