import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore, provisionWorkspace, LIFECYCLE_RULES } from '../../src/store/db.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const fixture = read('../../../../tests/fixtures/lead-store/schema.sql');
const migration = read('../../../../migrations/0001_lead_store.sql');
const WORKSPACE = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41'; // fictional fixture workspace

// `openStore` applies migrations/ in name order and tracks how many it has
// applied in PRAGMA user_version, so the expected version is the number of
// migration files — never a hand-bumped literal that a new migration breaks.
const EXPECTED_USER_VERSION = fs.readdirSync(new URL('../../../../migrations/', import.meta.url))
  .filter((name) => /^\d{4}_.+\.sql$/.test(name)).length;

test('migration 0001 is the frozen fixture DDL, without the fictional seed', () => {
  const ddl = fixture.slice(fixture.indexOf('-- 1. Tenancy.'), fixture.indexOf('-- 8. Seed.'));
  assert.ok(ddl.length > 1000);
  assert.ok(migration.endsWith(ddl), 'blocks 1-7 are byte-identical');
  assert.ok(!/INSERT INTO workspace/.test(migration), 'no seed workspace in a real environment');
});

test('the provisioned rule seed equals the fixture seed row for row', () => {
  const seeded = [...fixture.matchAll(/\('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', '(\w+)', '(\w+)'\)/g)].map(([, a, b]) => [a, b]);
  assert.deepEqual(LIFECYCLE_RULES, seeded);
});

test('migrations and provisioning are idempotent on a real file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-store-'));
  const file = path.join(dir, 'nested', 'store.sqlite');
  try {
    for (let run = 0; run < 2; run += 1) {
      const db = openStore(file);
      provisionWorkspace(db, { workspaceId: WORKSPACE, slug: 'fixture-workspace' });
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, EXPECTED_USER_VERSION);
      assert.equal(db.prepare('SELECT count(*) AS n FROM workspace').get().n, 1);
      assert.equal(db.prepare('SELECT count(*) AS n FROM lead_lifecycle_rule').get().n, LIFECYCLE_RULES.length);
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store triggers stay in force: discovered-only entry, frozen rules, append-only suppression', () => {
  const db = openStore(':memory:');
  provisionWorkspace(db, { workspaceId: WORKSPACE, slug: 'fixture-workspace' });
  assert.throws(() => db.exec(`INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, source_url,
    operating_verified, website_status, contact_verified, opportunity_score, segment, state, created_at, updated_at)
    VALUES ('${WORKSPACE}', 'mi:x:hastings', 'X', 'Hastings', '2026-11-20', 'https://example.invalid', 'yes', 'unknown', 'no', 10, 'no_site', 'sent', 't', 't')`),
  /enters the store as discovered/);
  assert.throws(() => db.exec('DELETE FROM lead_lifecycle_rule'), /frozen/);
  db.exec(`INSERT INTO suppression VALUES ('${WORKSPACE}', 'mi:x:hastings', 'complaint', 't', 'operator:fixture', '')`);
  assert.throws(() => db.exec('DELETE FROM suppression'), /never deleted/);
  db.close();
});
