// Schema proof for the owner-verification and claim-binding slice (M4).
//
// The migration is applied by the same `openStore` the live API uses, the
// runtime's idempotent ensure is a no-op on top of it, the append-only trigger
// is real, and the tables accept the shared M4 acceptance helper's own insert
// shapes (including a refusing `link_visit` record and an out-of-vocabulary
// claim state) without a store-level CHECK deciding the gate.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { openStore } from '../../src/store/db.mjs';
import {
  CHALLENGE_TABLE,
  CLAIM_TABLE,
  VERIFICATION_TABLE,
  ensureOwnerClaimSchema,
} from '../../src/implement-owner/schema.mjs';
import {
  getClaimRecord,
  listClaimRecords,
} from '../../src/implement-owner/owner-verification.mjs';
import {
  OWNER_CLAIM_PATHS,
  OWNER_CLAIM_ROUTES,
  registerOwnerClaimRoutes,
} from '../../src/implement-owner/routes.mjs';
import { buildClaimRecord, buildLinkVisitVerification } from './support.mjs';
import { WORKSPACE_A } from '../../../../tests/helpers/m4-fixture.mjs';

const tableNames = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);

test('openStore applies migration 0002 and the three workspace-scoped tables exist', () => {
  const db = openStore(':memory:');
  try {
    const names = tableNames(db);
    for (const table of [VERIFICATION_TABLE, CHALLENGE_TABLE, CLAIM_TABLE]) {
      assert.ok(names.includes(table), `${table} is provisioned by the migration`);
    }
    assert.ok(db.prepare('PRAGMA user_version').get().user_version >= 2, 'the forward migration is tracked');
    for (const table of [VERIFICATION_TABLE, CHALLENGE_TABLE, CLAIM_TABLE]) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
      assert.equal(columns[0], 'workspace_id', `${table} leads with the tenant key`);
    }
  } finally {
    db.close();
  }
});

test('the runtime ensure is idempotent and the verification record is append-only', () => {
  const db = openStore(':memory:');
  try {
    ensureOwnerClaimSchema(db);
    ensureOwnerClaimSchema(db);

    const record = buildLinkVisitVerification();
    db.prepare(`
      INSERT INTO ${VERIFICATION_TABLE}
        (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at, reviewed_by, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, 'fixture', ?)
    `).run(WORKSPACE_A, record.owner_ref, record.lead_ref, record.method, record.channel_kind, record.completed_at, record.completed_at);

    assert.throws(() => db.prepare(`UPDATE ${VERIFICATION_TABLE} SET method = 'manual_review'`).run(), /append-only/);
    assert.throws(() => db.prepare(`DELETE FROM ${VERIFICATION_TABLE}`).run(), /never deleted/);

    // The acceptance harness seeds with INSERT OR REPLACE; recursive triggers
    // are off, so the delete trigger does not fire and the rehearsal can seed.
    db.prepare(`
      INSERT OR REPLACE INTO ${VERIFICATION_TABLE}
        (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at, reviewed_by, created_at)
      VALUES (?, ?, ?, 'email_challenge', 'public_email', ?, NULL, ?)
    `).run(WORKSPACE_A, record.owner_ref, record.lead_ref, record.completed_at, record.completed_at);
    assert.equal(db.prepare(`SELECT method FROM ${VERIFICATION_TABLE}`).get().method, 'email_challenge');
  } finally {
    db.close();
  }
});

test('the claim table accepts the shared acceptance helper shape and every frozen state', () => {
  const db = openStore(':memory:');
  try {
    const canonical = buildClaimRecord();
    db.prepare(`
      INSERT OR REPLACE INTO ${CLAIM_TABLE}
        (workspace_id, claim_id, lead_ref, owner_ref, tier, artifact_id,
         bundle_sha256, iat, exp, state, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      canonical.workspace_id, canonical.claim_id, canonical.lead_ref, canonical.owner_ref,
      canonical.tier, canonical.artifact_id, canonical.bundle_sha256, canonical.iat,
      canonical.exp, canonical.state, '2026-12-02T12:00:00.000Z',
    );

    const projected = getClaimRecord(db, canonical.workspace_id, canonical.claim_id);
    assert.equal(projected.claim_id, canonical.claim_id);
    assert.equal(projected.tier, 'free');
    assert.equal(projected.state, 'minted');
    assert.deepEqual(listClaimRecords(db, canonical.workspace_id), [projected]);
    assert.deepEqual(Object.keys(projected).sort(), [
      'artifact_id', 'bundle_sha256', 'claim_id', 'exp', 'iat', 'lead_ref',
      'owner_ref', 'state', 'tier', 'v', 'workspace_id',
    ]);

    // An invented state must be storable so the *read* gate can refuse it; the
    // store deliberately has no state CHECK.
    db.prepare(`
      INSERT OR REPLACE INTO ${CLAIM_TABLE}
        (workspace_id, claim_id, lead_ref, owner_ref, tier, artifact_id,
         bundle_sha256, iat, exp, state, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'shared_with_partner', ?)
    `).run(
      canonical.workspace_id, canonical.claim_id, canonical.lead_ref, canonical.owner_ref,
      canonical.tier, canonical.artifact_id, canonical.bundle_sha256, canonical.iat,
      canonical.exp, '2026-12-02T12:00:00.000Z',
    );
    assert.equal(getClaimRecord(db, canonical.workspace_id, canonical.claim_id).state, 'shared_with_partner');
  } finally {
    db.close();
  }
});

test('the challenge table stores a digest only, never a clear code column', () => {
  const db = openStore(':memory:');
  try {
    const columns = db.prepare(`PRAGMA table_info(${CHALLENGE_TABLE})`).all().map((column) => column.name);
    assert.ok(columns.includes('code_sha256'));
    assert.ok(!columns.includes('code'));
    assert.ok(!columns.some((name) => /plain|clear|secret/i.test(name)));
  } finally {
    db.close();
  }
});

test('the slice has no send, fetch, network or charge path', async () => {
  const { readFileSync } = await import('node:fs');
  for (const file of ['owner-verification.mjs', 'routes.mjs', 'schema.mjs', 'tables.mjs']) {
    const source = readFileSync(new URL(`../../src/implement-owner/${file}`, import.meta.url), 'utf8');
    assert.ok(!/from ['"]node:(http|https|net|tls|dns|dgram)['"]/.test(source), `${file}: no network module`);
    assert.ok(!/\bfetch\s*\(/.test(source), `${file}: no fetch call`);
    assert.ok(!/nodemailer|sendMail|smtp|stripe|paypal|checkout\s*\(/i.test(source), `${file}: no send or charge path`);
  }
});

test('the wiring seam is one guard-checked call and declares exactly four admin routes', () => {
  assert.throws(() => registerOwnerClaimRoutes({}), /needs the scaffold edge/);
  assert.deepEqual(OWNER_CLAIM_ROUTES.map((route) => `${route.method} ${route.path}`), [
    `POST ${OWNER_CLAIM_PATHS.verifications}`,
    `POST ${OWNER_CLAIM_PATHS.authorizeClaim}`,
    `POST ${OWNER_CLAIM_PATHS.challenges}`,
    `POST ${OWNER_CLAIM_PATHS.completeChallenge}`,
  ]);
  assert.ok(OWNER_CLAIM_ROUTES.every((route) => route.body === true));
  assert.deepEqual(Object.values(OWNER_CLAIM_PATHS), [
    '/v1/claims/verifications',
    '/v1/claims/authorize',
    '/v1/claims/challenges',
    '/v1/claims/challenges/complete',
  ]);
});
