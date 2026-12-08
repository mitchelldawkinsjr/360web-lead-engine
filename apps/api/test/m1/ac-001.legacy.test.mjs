// AC-001 acceptance test — "legacy tests still pass" (workstream AZ, M1).
//
// The acceptance line's final clause is a regression tripwire: while the M1
// feature streams land the store, the migration, the ingestion endpoint and
// the operator actions, the V1 contract and every frozen offline check must
// keep passing. AGENTS.md is explicit — "Preserve V1", "`node
// tests/check.mjs` is the V1 contract", "add jobs, do not remove coverage" —
// and the CI validation job keeps running every check on every push.
//
// Born SKIPPED, like every new AC test in this suite (review BH: the AZ
// verification-first protocol — each AC test is written ahead of the
// feature stream that must satisfy it, lands in a skipped state, and
// the implementing stream turns it on).
// The clause itself is proven continuously in the meantime through the
// established entry point — `node tests/check.mjs` plus every
// `tests/*-check.mjs`, exactly as the AGENTS.md work loop and the CI
// validation job already run them. This in-suite mirror re-proves the
// same thing inside the AC suite's own run; it is enabled together with
// the rest of the suite, never deleted. Each check runs through its
// public entry point — the `node tests/<name>.mjs` CLI — from the repo
// root, so a failing check is reported with its own output, never
// swallowed.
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

const SKIP_AC_LEGACY =
  'AC-001 (legacy clause) is born skipped per the AZ verification-first protocol: new AC tests arrive skipped/todo ' +
  'so the repo checks stay green, and the enabling streams turn each one on. The clause itself keeps being proven ' +
  'meanwhile through the legacy checks\' established entry point — node tests/check.mjs and every tests/*-check.mjs, ' +
  'as the AGENTS.md work loop and the CI validation job already run them. Enable this in-suite mirror together with ' +
  'the rest of the AC suite when the M1 feature streams land; never delete it.';

/** Every legacy check file: tests/check.mjs plus each tests/*-check.mjs. */
function legacyCheckFiles() {
  const names = readdirSync(testsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => name === 'check.mjs' || name.endsWith('-check.mjs'))
    .sort();
  return names.map((name) => path.join(testsDir, name));
}

test('AC-001: the legacy offline checks still pass', { skip: SKIP_AC_LEGACY }, () => {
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
