// AC-001.3 acceptance tests — suppression persists (workstream AZ, M1).
//
// Acceptance line (milestone M1): "suppression persists". Proven through
// the contracted ingestion endpoint and the operator read surfaces:
//   - docs/contracts/N8N-INGESTION-AND-CUTOVER.md §3.3: suppression is
//     keyed by the provisional lead_id BEFORE any write — no lead row, no
//     evidence, no lifecycle; insert-once, never edited or deleted; an
//     already-suppressed key replays as already_present with the existing
//     row's reason; §5: dry-run runs the identical decision table and
//     persists nothing.
//   - docs/contracts/LEAD-STORE-AND-LIFECYCLE.md §2: suppression has no
//     foreign key to lead, deliberately — an opt-out must survive
//     re-ingestion and apply even before a lead row exists.
//   - docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md §5:
//     opt-out records are never deleted or edited; ingestion checks
//     suppression by key, so it survives spelling and punctuation
//     differences.
//
// SKIPPED until the enabling streams land. Awaiting: workstream AW (the
// ingestion endpoint) and AU (the admin API read surface). Nothing here
// runs today — remove each test's `skip` option when they exist.
//
// Declared expectations pending contracts (adjust here + test/m1/README.md
// when the owning contract lands, then enable):
//   - `loadConfig` env knobs: DB_PATH, INGEST_TOKENS, OPERATOR_TOKENS
//     (same as the replay suite).
//   - Read surfaces: GET /v1/queues/suppressed — the lead query contract
//     §3 `suppressed` view, listing every suppression row in the workspace
//     joined to its lead when one exists — and GET /v1/leads/{leadId}
//     (§4) whose 404 stands in for "no lead row exists for this key".

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import {
  INGEST_TOKEN_A,
  OPERATOR_TOKEN_A,
  WORKSPACE_A,
  buildIngestionItem,
  buildIngestionRequest,
  buildIntakeRow,
} from '../../../../tests/helpers/m1-fixture.mjs';
import { createTempStoreDir, removeTempStoreDir } from '../../../../tests/helpers/sqlite-store.mjs';
import { jsonFetch, withHttpApp } from '../../../../tests/helpers/http-app.mjs';

const SKIP_AW_SUPPRESSION =
  'AC-001.3 awaiting workstream AW (idempotent ingestion endpoint) and AU (admin API reads): ' +
  'the suppression path is not implemented yet. Enable by removing this skip option once they land; ' +
  'adjust the declared read surfaces here first if the admin-API contract differs (see test/m1/README.md).';

const DEMO_LEAD_ID = 'mi:demo lawn care:caledonia';

async function withApiApp(run) {
  const dir = createTempStoreDir('ac-001-suppression-');
  try {
    const app = createApp(
      loadConfig({
        PORT: '0',
        DB_PATH: `${dir}/store.db`,
        INGEST_TOKENS: JSON.stringify({ [INGEST_TOKEN_A]: WORKSPACE_A }),
        OPERATOR_TOKENS: JSON.stringify({ [OPERATOR_TOKEN_A]: WORKSPACE_A }),
      }),
    );
    return await withHttpApp(app, (base) => run(base, dir));
  } finally {
    removeTempStoreDir(dir);
  }
}

async function postIngest(base, body) {
  return jsonFetch(base, '/v1/ingest/leads', {
    method: 'POST',
    headers: { authorization: `Bearer ${INGEST_TOKEN_A}` },
    body,
  });
}

async function getSuppressedQueue(base) {
  return jsonFetch(base, '/v1/queues/suppressed', { headers: { authorization: `Bearer ${OPERATOR_TOKEN_A}` } });
}

async function getLeadDetail(base, leadId) {
  return jsonFetch(base, `/v1/leads/${encodeURIComponent(leadId)}`, {
    headers: { authorization: `Bearer ${OPERATOR_TOKEN_A}` },
  });
}

function suppressedItem({ name = 'Demo Lawn Care', city = 'Caledonia' } = {}) {
  return buildIngestionItem({
    intake: buildIntakeRow({ business_name: name, city, do_not_contact: 'yes' }),
  });
}

test('AC-001.3: a do_not_contact item records suppression before any lead row exists', { skip: SKIP_AW_SUPPRESSION }, async () => {
  await withApiApp(async (base) => {
    const first = await postIngest(base, buildIngestionRequest([suppressedItem()]));
    assert.equal(first.status, 200);
    const result = first.json.results[0];
    assert.equal(result.outcome, 'suppressed');
    assert.equal(result.lead_id, DEMO_LEAD_ID);
    assert.equal(result.suppression.action, 'recorded');
    assert.equal(result.suppression.reason, 'intake_do_not_contact');

    // No lead row, no evidence, no lifecycle: the detail read 404s and the
    // suppressed view lists the key with no lead attached.
    const detail = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(detail.status, 404, 'a suppressed key has no lead row');

    const queue = await getSuppressedQueue(base);
    assert.equal(queue.status, 200);
    const rows = queue.json.results ?? queue.json.rows ?? queue.json.items;
    assert.ok(Array.isArray(rows), 'the suppressed view lists rows');
    const mine = rows.filter((row) => row.lead_id === DEMO_LEAD_ID);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].reason, 'intake_do_not_contact');
  });
});

test('AC-001.3: a replay never duplicates or rewrites the suppression row', { skip: SKIP_AW_SUPPRESSION }, async () => {
  await withApiApp(async (base) => {
    const request = buildIngestionRequest([suppressedItem()]);
    await postIngest(base, request);

    const replay = await postIngest(base, request);
    assert.equal(replay.status, 200);
    const result = replay.json.results[0];
    assert.equal(result.outcome, 'suppressed');
    assert.equal(result.suppression.action, 'already_present');
    assert.equal(result.suppression.reason, 'intake_do_not_contact', 'the existing row\'s reason is reported');

    const queue = await getSuppressedQueue(base);
    const rows = queue.json.results ?? queue.json.rows ?? queue.json.items;
    assert.equal(rows.filter((row) => row.lead_id === DEMO_LEAD_ID).length, 1, 'still exactly one row for the key');
  });
});

test('AC-001.3: suppression survives cosmetic spelling differences and applies before the lead exists', { skip: SKIP_AW_SUPPRESSION }, async () => {
  await withApiApp(async (base) => {
    // The opt-out first.
    await postIngest(base, buildIngestionRequest([suppressedItem()]));

    // The same business, spelled differently, offered as a fresh lead:
    // the key match suppresses it — no lead row is created.
    const noisyItem = buildIngestionItem({
      intake: buildIntakeRow({ business_name: ' Demo-Lawn  CARE ', city: 'Caledonia', do_not_contact: 'no' }),
    });
    const response = await postIngest(base, buildIngestionRequest([noisyItem]));
    assert.equal(response.status, 200);
    const result = response.json.results[0];
    assert.equal(result.outcome, 'suppressed');
    assert.equal(result.lead_id, DEMO_LEAD_ID);
    assert.equal(result.suppression.action, 'already_present');

    const detail = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(detail.status, 404, 'suppression still applies before a lead row exists');
  });
});

test('AC-001.3: dry-run consults the persisted row and never writes one', { skip: SKIP_AW_SUPPRESSION }, async () => {
  await withApiApp(async (base) => {
    const freshKey = { name: 'Dry Run Diner', city: 'Ada' };

    // Dry-run on a fresh suppressed key: the decision table says
    // suppressed/recorded, but nothing persists.
    const dryFirst = await postIngest(base, buildIngestionRequest([suppressedItem(freshKey)], { dryRun: true }));
    assert.equal(dryFirst.status, 200);
    assert.equal(dryFirst.json.dry_run, true);
    assert.equal(dryFirst.json.results[0].outcome, 'suppressed');
    assert.equal(dryFirst.json.results[0].suppression.action, 'recorded');

    let queue = await getSuppressedQueue(base);
    let rows = queue.json.results ?? queue.json.rows ?? queue.json.items;
    assert.equal(rows.filter((row) => row.lead_id === 'mi:dry run diner:ada').length, 0, 'dry-run persists nothing');

    // The live post persists the row; the dry-run replay then proves the
    // persisted row is consulted, not recreated.
    const live = await postIngest(base, buildIngestionRequest([suppressedItem(freshKey)]));
    assert.equal(live.json.results[0].suppression.action, 'recorded');

    const dryReplay = await postIngest(base, buildIngestionRequest([suppressedItem(freshKey)], { dryRun: true }));
    assert.equal(dryReplay.json.results[0].suppression.action, 'already_present');

    queue = await getSuppressedQueue(base);
    rows = queue.json.results ?? queue.json.rows ?? queue.json.items;
    assert.equal(rows.filter((row) => row.lead_id === 'mi:dry run diner:ada').length, 1, 'still exactly one row');
  });
});

test('AC-001.3: no public surface edits or deletes a suppression row', { skip: SKIP_AW_SUPPRESSION }, async () => {
  await withApiApp(async (base) => {
    await postIngest(base, buildIngestionRequest([suppressedItem()]));

    // Deletion and editing attempts against the public surfaces are
    // refused (LEAD-STORE §2: rows are never edited or deleted — triggers
    // abort both; no route may exist that would try).
    for (const attempt of [
      { method: 'DELETE', path: '/v1/queues/suppressed' },
      { method: 'DELETE', path: `/v1/leads/${encodeURIComponent(DEMO_LEAD_ID)}/suppression` },
      { method: 'PATCH', path: `/v1/leads/${encodeURIComponent(DEMO_LEAD_ID)}/suppression`, body: { reason: 'other' } },
    ]) {
      const response = await jsonFetch(base, attempt.path, {
        method: attempt.method,
        headers: { authorization: `Bearer ${OPERATOR_TOKEN_A}` },
        ...(attempt.body ? { body: attempt.body } : {}),
      });
      assert.ok(
        response.status === 404 || response.status === 405,
        `${attempt.method} ${attempt.path} must not be a suppression edit or delete route (got ${response.status})`,
      );
    }

    // The row survives every attempt.
    const queue = await getSuppressedQueue(base);
    const rows = queue.json.results ?? queue.json.rows ?? queue.json.items;
    assert.equal(rows.filter((row) => row.lead_id === DEMO_LEAD_ID).length, 1, 'the suppression row persists');
  });
});
