// AC-001.1 acceptance tests — reproducible fixture migration (workstream AZ, M1).
//
// Acceptance line (milestone M1): "reproducible fixture migration". The
// migration is the one-time, reviewed Sheets → store copy defined by the
// epic and the lead store contract
// (docs/contracts/LEAD-STORE-AND-LIFECYCLE.md §3: the V1 column and state
// map, §2: the one documented exception to the discovered entry state, §4:
// audit completeness). This suite proves it through its public entry point
// once workstream AU ships it, over the committed fictional fixture
// tests/fixtures/m1-acceptance/v1-leads-sheet.json.
//
// SKIPPED until the enabling stream lands. Awaiting: workstream AU
// (workspace-scoped D1 schema, authenticated admin dashboard/API, and the
// V1 fixture migration). Nothing here runs today — remove each test's
// `skip` option when the migration exists, not before.
//
// Declared expectation pending AU's contract (adjust here + test/m1/README.md
// when the contract lands, then enable): a migration CLI at
//   node migrations/migrate-v1-leads.mjs --db <sqlite-file> --fixture <json>
// that provisions the frozen store schema into an empty SQLite (D1
// dialect) database, loads the fixture rows per the contracted map,
// records one creation audit row per lead, and re-creates the
// discovered-only entry trigger. Idempotent by requirement.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WORKSPACE_A,
  V1_STATUS_TO_STATE,
} from '../../../../tests/helpers/m1-fixture.mjs';
import {
  applySql,
  assertSqliteAvailable,
  createTempStoreDir,
  diffLogicalDumps,
  dumpLogical,
  queryRows,
  queryScalar,
  removeTempStoreDir,
} from '../../../../tests/helpers/sqlite-store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'm1-acceptance', 'v1-leads-sheet.json');
const migrationCli = path.join(root, 'migrations', 'migrate-v1-leads.mjs');

const STORE_TABLES = ['workspace', 'lead', 'suppression', 'lead_evidence', 'lead_lifecycle', 'lead_lifecycle_rule'];

function fixtureRows() {
  return JSON.parse(readFileSync(fixturePath, 'utf8')).rows;
}

const SKIP_AU_MIGRATION =
  'AC-001.1 awaiting workstream AU: the V1 fixture migration does not exist yet. ' +
  'Enable by removing this skip option once migrations/migrate-v1-leads.mjs lands; ' +
  'adjust the declared CLI surface here first if AU\'s contract differs (see test/m1/README.md).';

/** Run the migration CLI once; asserts a zero exit and a migrated store. */
function runMigration(dbPath) {
  const result = spawnSync(process.execPath, [migrationCli, '--db', dbPath, '--fixture', fixturePath], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(
    result.status,
    0,
    `migration exited ${result.status}\nstdout: ${result.stdout ?? ''}\nstderr: ${result.stderr ?? ''}`,
  );
  // The migration provisions the schema itself (declared expectation):
  // all six contracted tables must exist afterwards.
  const tables = queryRows(
    dbPath,
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;",
  ).map((row) => row.name);
  assert.deepEqual(tables, [...STORE_TABLES].sort(), 'the migrated store must carry the six contracted tables');
  return result;
}

test('AC-001.1: the fixture migration is reproducible — two fresh stores migrate identically', { skip: SKIP_AU_MIGRATION }, () => {
  assertSqliteAvailable();
  const dir = createTempStoreDir('ac-001-migration-repro-');
  try {
    const first = path.join(dir, 'store-a.db');
    const second = path.join(dir, 'store-b.db');
    runMigration(first);
    runMigration(second);
    const differences = diffLogicalDumps(dumpLogical(first, STORE_TABLES), dumpLogical(second, STORE_TABLES));
    assert.deepEqual(differences, [], 'two fresh runs over the same fixture must produce identical stores');
  } finally {
    removeTempStoreDir(dir);
  }
});

test('AC-001.1: re-running the migration on a migrated store is a no-op', { skip: SKIP_AU_MIGRATION }, () => {
  assertSqliteAvailable();
  const dir = createTempStoreDir('ac-001-migration-idempotent-');
  try {
    const db = path.join(dir, 'store.db');
    runMigration(db);
    const before = dumpLogical(db, STORE_TABLES);
    runMigration(db); // the same fixture, again: idempotent by requirement
    const after = dumpLogical(db, STORE_TABLES);
    assert.deepEqual(diffLogicalDumps(before, after), [], 'a re-run must not add, change or remove any row');
  } finally {
    removeTempStoreDir(dir);
  }
});

test('AC-001.1: the contracted V1 column and state map holds for every fixture row — complete key set, exact scores', { skip: SKIP_AU_MIGRATION }, () => {
  assertSqliteAvailable();
  const dir = createTempStoreDir('ac-001-migration-map-');
  try {
    const db = path.join(dir, 'store.db');
    runMigration(db);

    // The comparison is driven by the FIXTURE, not by whatever the
    // migration happened to return (review BH: iterating only the
    // store's rows lets a migration that drops fixture rows pass):
    // every fixture row must land, nothing else may, all under the one
    // fixture workspace.
    const rows = fixtureRows();
    const leads = queryRows(db, `SELECT * FROM lead WHERE workspace_id = '${WORKSPACE_A}' ORDER BY rowid;`);
    assert.equal(
      leads.length,
      rows.length,
      `every fixture row must migrate: expected ${rows.length} leads, found ${leads.length}`,
    );
    assert.deepEqual(
      [...new Set(leads.map((lead) => lead.workspace_id))].sort(),
      [WORKSPACE_A],
      'the migrated lead table carries exactly one workspace: the fixture workspace',
    );
    const byKey = new Map(leads.map((lead) => [lead.lead_id, lead]));
    const byName = new Map(leads.map((lead) => [lead.business_name, lead]));

    for (const row of rows) {
      const lead = byKey.get(row.lead_id);
      assert.ok(lead, `fixture row ${row.business_name} (${row.lead_id}) must migrate as a lead`);

      // Every V1 status lands at its contracted state — except
      // approved/drafted, which can never invent a gate pass: without
      // site approval evidence they land hold (LEAD-STORE §3).
      if (row.status === 'approved' || row.status === 'drafted') {
        assert.equal(
          lead.state,
          'hold',
          `${row.business_name} (${row.status}) must land hold, never the gate-passed ${V1_STATUS_TO_STATE[row.status]}`,
        );
      } else {
        assert.equal(lead.state, V1_STATUS_TO_STATE[row.status], `${row.business_name} (${row.status}) state map`);
      }

      // score is renamed opportunity_score and carries the EXACT recorded
      // source score — never re-derived, defaulted, zeroed or clipped
      // (review BH: a range check lets a migration rewrite every score).
      assert.ok(
        Number.isInteger(lead.opportunity_score),
        `${row.business_name}: opportunity_score stays an integer, got ${JSON.stringify(lead.opportunity_score)}`,
      );
      assert.equal(
        lead.opportunity_score,
        row.score,
        `${row.business_name}: opportunity_score must be the exact fixture score ${row.score}`,
      );
    }

    // The fixture exercises the whole contracted map: every V1 status
    // value appears at least once, so the per-row assertions above are
    // coverage-complete, not a sample.
    assert.deepEqual(
      [...new Set(rows.map((row) => row.status))].sort(),
      Object.keys(V1_STATUS_TO_STATE).sort(),
      'the fixture must cover every contracted V1 status value',
    );

    // do_not_contact is never a lead fact again: exactly one suppression
    // row per yes value (LEAD-STORE §3), and opted_out adds reply_opt_out.
    const suppression = queryRows(db, `SELECT * FROM suppression WHERE workspace_id = '${WORKSPACE_A}' ORDER BY rowid;`);
    const roofing = byName.get('Northline Roofing');
    assert.ok(roofing, 'the do_not_contact fixture row migrates as a lead');
    const roofingSuppressions = suppression.filter((row) => row.lead_id === roofing.lead_id);
    assert.equal(roofingSuppressions.length, 1);
    assert.equal(roofingSuppressions[0].reason, 'intake_do_not_contact');

    const barber = byName.get('Riverside Barber Co');
    assert.ok(barber);
    assert.equal(barber.state, 'opted_out');
    const barberSuppressions = suppression.filter((row) => row.lead_id === barber.lead_id);
    assert.ok(
      barberSuppressions.some((row) => row.reason === 'reply_opt_out'),
      'an opted_out row must also carry a reply_opt_out suppression row',
    );

    // An existing site never claims no-site eligibility (LEAD-STORE §2).
    const cleaning = byName.get('Corner Cafe Cleaning');
    assert.ok(cleaning);
    assert.equal(cleaning.website_status, 'existing');
    assert.notEqual(cleaning.segment, 'no_site');
  } finally {
    removeTempStoreDir(dir);
  }
});

test('AC-001.1: the migration is workspace-scoped and audit-complete', { skip: SKIP_AU_MIGRATION }, () => {
  assertSqliteAvailable();
  const dir = createTempStoreDir('ac-001-migration-scope-');
  try {
    const db = path.join(dir, 'store.db');
    runMigration(db);

    // Every migrated row carries the fixture workspace; no global rows.
    for (const table of ['lead', 'suppression', 'lead_evidence', 'lead_lifecycle']) {
      const other = queryScalar(db, `SELECT COUNT(*) FROM ${table} WHERE workspace_id <> '${WORKSPACE_A}';`);
      assert.equal(other, '0', `${table} must stay scoped to the fixture workspace`);
    }

    // One creation audit row (from_state NULL) per lead, with actor and
    // reason (LEAD-STORE §4: audit completeness).
    const leads = queryScalar(db, `SELECT COUNT(*) FROM lead WHERE workspace_id = '${WORKSPACE_A}';`);
    const creations = queryScalar(
      db,
      `SELECT COUNT(*) FROM lead_lifecycle WHERE workspace_id = '${WORKSPACE_A}' AND from_state IS NULL;`,
    );
    assert.equal(creations, leads, 'every migrated lead carries a creation audit row');
    const emptyActors = queryScalar(
      db,
      `SELECT COUNT(*) FROM lead_lifecycle WHERE workspace_id = '${WORKSPACE_A}' AND (actor = '' OR reason = '');`,
    );
    assert.equal(emptyActors, '0', 'audit rows must carry a non-empty actor and reason');

    // research_links become evidence rows; the comma-joined strings are
    // not carried over (LEAD-STORE §3).
    const demoEvidence = queryScalar(
      db,
      `SELECT COUNT(*) FROM lead_evidence WHERE workspace_id = '${WORKSPACE_A}' AND kind = 'research_link'
         AND lead_id = 'mi:demo lawn care:caledonia';`,
    );
    assert.ok(Number(demoEvidence) >= 2, 'the two fixture research links must land as evidence rows');
  } finally {
    removeTempStoreDir(dir);
  }
});

test('AC-001.1: after migration the store refuses non-discovered entry again', { skip: SKIP_AU_MIGRATION }, () => {
  assertSqliteAvailable();
  const dir = createTempStoreDir('ac-001-migration-trigger-');
  try {
    const db = path.join(dir, 'store.db');
    runMigration(db);

    // The one-time migration may drop the entry trigger to load mapped
    // rows, but it must re-create it: a new lead may only enter as
    // discovered (LEAD-STORE §2, §4 — the cutover checklist verifies the
    // trigger is in place before the store accepts new writes).
    let aborted = false;
    try {
      applySql(
        db,
        `INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, industry, source_url,
           operating_verified, website_status, website_url, public_email, contact_url, contact_verified,
           opportunity_score, segment, state, research_status, ai_note, offer, draft_subject, draft_body,
           draft_id, created_at, updated_at)
         VALUES ('${WORKSPACE_A}', 'mi:trigger probe:caledonia', 'Trigger Probe', 'Caledonia', '2026-11-20', '',
           'https://example.invalid/sources/trigger-probe', 'no', 'unknown', '', '', '', 'no',
           5, 'hold', 'approved', '', '', '', '', '', '', '2026-12-02T12:00:00.000Z', '2026-12-02T12:00:00.000Z');`,
      );
    } catch {
      aborted = true;
    }
    assert.ok(aborted, 'inserting a lead directly at state approved must abort after migration');
  } finally {
    removeTempStoreDir(dir);
  }
});
