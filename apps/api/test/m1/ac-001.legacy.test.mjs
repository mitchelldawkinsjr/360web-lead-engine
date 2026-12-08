// AC-001 acceptance test — "legacy tests still pass" (workstream AZ, M1).
//
// The acceptance line's final clause is a regression tripwire: while the M1
// feature streams land the store, the migration, the ingestion endpoint and
// the operator actions, the V1 contract and every frozen offline check must
// keep passing. AGENTS.md is explicit — "Preserve V1", "`node
// tests/check.mjs` is the V1 contract", "add jobs, do not remove coverage" —
// and the CI validation job keeps running every check on every push.
//
// This test runs LIVE today, not skipped: the legacy suite exists and
// passes — that is exactly the assertion, and it must stay true as each
// skipped suite above is enabled. Each check runs through its public entry
// point — the `node tests/<name>.mjs` CLI the AGENTS.md work loop, the CI
// validation job and .seos/verify.json all use — from the repo root, so a
// failing check is reported with its own output, never swallowed.
//
// Scope note: this is the offline legacy suite only (tests/check.mjs and
// every tests/*-check.mjs). It says nothing about live D1, n8n, HTTP, or any
// external system, and a green run never claims one
// (docs-check.mjs enforces the same honesty for the docs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const testsDir = path.join(root, 'tests');

/** Every legacy check file: tests/check.mjs plus each tests/*-check.mjs. */
function legacyCheckFiles() {
  const names = readdirSync(testsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => name === 'check.mjs' || name.endsWith('-check.mjs'))
    .sort();
  return names.map((name) => path.join(testsDir, name));
}

test('AC-001: the legacy offline checks still pass', () => {
  const checks = legacyCheckFiles();

  // The V1 contract itself must be in the run, and coverage may only grow
  // (AGENTS.md: add jobs, do not remove coverage) — a shrinking suite is a
  // red flag, never a green one.
  assert.ok(
    checks.includes(path.join(testsDir, 'check.mjs')),
    'tests/check.mjs — the V1 contract — must be part of the legacy run',
  );
  assert.ok(checks.length >= 20, `expected the legacy check suite, found only ${checks.length} check files`);

  const failures = [];
  for (const file of checks) {
    const result = spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8' });
    if (result.status !== 0) {
      failures.push(
        `${path.relative(root, file)} exited ${result.status}\n` +
          `stdout: ${String(result.stdout ?? '').slice(0, 2000)}\n` +
          `stderr: ${String(result.stderr ?? '').slice(0, 2000)}`,
      );
    }
  }
  assert.deepEqual(
    failures,
    [],
    'M1 must keep the legacy suite green (AGENTS.md: preserve V1). Failing checks:\n' + failures.join('\n'),
  );
});
