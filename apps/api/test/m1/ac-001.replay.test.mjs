// AC-001.2 acceptance tests — duplicate and replay handling over the
// ingestion endpoint (workstream AZ, M1).
//
// Acceptance line (milestone M1): "duplicate/replay handling". Proven
// through the contracted public entry point
// POST /v1/ingest/leads (docs/contracts/N8N-INGESTION-AND-CUTOVER.md §1:
// path-versioned, authenticated per workspace; §3: the per-item decision
// table; §4: "the same request posted twice ... never a second lead row,
// never a second evidence or audit row. n8n may retry a failed execution
// blindly").
//
// SKIPPED until the enabling streams land. Awaiting: workstream AW (the
// authenticated idempotent ingestion endpoint) and, for the detail reads
// the replay assertions use, workstream AU (the admin API). Nothing here
// runs today — remove each test's `skip` option when the endpoint exists.
//
// Declared expectations pending contracts (adjust here + test/m1/README.md
// when the owning contract lands, then enable):
//   - `loadConfig` env knobs: DB_PATH (file-backed SQLite store for the
//     API app), INGEST_TOKENS / OPERATOR_TOKENS (JSON
//     { "<token>": "<workspace_id>" } — offline token provisioning; the
//     workspace always comes from the token, never the body) and
//     FIXED_NOW (ISO-8601 instant): when set, the app's rule
//     re-derivation clock is pinned there instead of the wall clock —
//     the HTTP-side counterpart of the frozen-clock replay the offline
//     checks perform. The harness pins it to the same instant the
//     fixture builders froze at, so client and server derivations agree
//     by construction (review BH: with an uncontrolled server clock the
//     frozen score drifts — 30 days breaks the recency component, 90
//     days breaks normalization itself).
//   - Read surface for the replay no-op assertion: GET /v1/leads/{leadId}
//     with operator credentials, per the lead query contract §4 detail
//     payload (timeline, evidence, suppression, allowed transitions).
// The ingestion path, request/response shapes, outcomes and summary are
// CONTRACTED (N8N-INGESTION §2) and are asserted exactly as written.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import {
  FROZEN_MS,
  INGEST_TOKEN_A,
  INGEST_TOKEN_B,
  OPERATOR_TOKEN_A,
  WORKSPACE_A,
  WORKSPACE_B,
  buildIngestionItem,
  buildIngestionRequest,
  buildIntakeRow,
  fixedNowIso,
  provisionalKey,
} from '../../../../tests/helpers/m1-fixture.mjs';
import { createTempStoreDir, removeTempStoreDir } from '../../../../tests/helpers/sqlite-store.mjs';
import { jsonFetch, withHttpApp } from '../../../../tests/helpers/http-app.mjs';

const SKIP_AW_INGESTION =
  'AC-001.2 awaiting workstream AW (idempotent ingestion endpoint) and AU (admin API reads): ' +
  'POST /v1/ingest/leads is not implemented yet. Enable by removing this skip option once the endpoint lands; ' +
  'adjust the declared config knobs here first if the admin-API contract differs (see test/m1/README.md).';

const DEMO_LEAD_ID = 'mi:demo lawn care:caledonia';

function ingestHeaders(token) {
  return { authorization: `Bearer ${token}` };
}

/**
 * Start the API app on an ephemeral port over a fresh throwaway store, at
 * one controlled reference instant: the same clock the fixture builders
 * derive at is pinned into the app via FIXED_NOW (`atMs`, default: the
 * frozen fixture instant), and handed back to the scenario.
 */
async function withApiApp(run, { atMs = FROZEN_MS } = {}) {
  const dir = createTempStoreDir('ac-001-replay-');
  try {
    const app = createApp(
      loadConfig({
        PORT: '0',
        DB_PATH: `${dir}/store.db`,
        FIXED_NOW: fixedNowIso(atMs),
        INGEST_TOKENS: JSON.stringify({ [INGEST_TOKEN_A]: WORKSPACE_A, [INGEST_TOKEN_B]: WORKSPACE_B }),
        OPERATOR_TOKENS: JSON.stringify({ [OPERATOR_TOKEN_A]: WORKSPACE_A }),
      }),
    );
    return await withHttpApp(app, (base) => run(base, { dir, atMs }));
  } finally {
    removeTempStoreDir(dir);
  }
}

function itemFor({ name = 'Demo Lawn Care', city = 'Caledonia', ...overrides } = {}) {
  return buildIngestionItem({ intake: buildIntakeRow({ business_name: name, city, ...overrides }) });
}

async function postIngest(base, body, token = INGEST_TOKEN_A) {
  return jsonFetch(base, '/v1/ingest/leads', { method: 'POST', headers: ingestHeaders(token), body });
}

async function getLeadDetail(base, leadId) {
  return jsonFetch(base, `/v1/leads/${encodeURIComponent(leadId)}`, { headers: ingestHeaders(OPERATOR_TOKEN_A) });
}

test('AC-001.2: a first post creates at needs_review; a blind retry replays unchanged with no new rows', { skip: SKIP_AW_INGESTION }, async () => {
  await withApiApp(async (base) => {
    const request = buildIngestionRequest([itemFor()]);

    const first = await postIngest(base, request);
    assert.equal(first.status, 200);
    assert.equal(first.json.schema_version, 1);
    assert.equal(first.json.workspace_id, WORKSPACE_A, 'the workspace comes from the token, never the body');
    assert.equal(first.json.summary.created, 1);
    const created = first.json.results[0];
    assert.equal(created.outcome, 'created');
    assert.equal(created.lead_id, DEMO_LEAD_ID);
    // Ingestion never auto-promotes: the lead lands needs_review even
    // though the V1 qualification said review (N8N-INGESTION §3.7).
    assert.equal(created.lead.state, 'needs_review');
    assert.equal(created.lead.opportunity_score, 100);
    assert.equal(created.lead.offer, '$299');
    assert.equal(created.v1_comparison.match, true);

    const detailAfterCreate = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(detailAfterCreate.status, 200);

    // n8n retries failed executions blindly: the same request again.
    const retry = await postIngest(base, request);
    assert.equal(retry.status, 200);
    assert.equal(retry.json.summary.created, 0);
    assert.equal(retry.json.summary.unchanged, 1);
    const replayed = retry.json.results[0];
    assert.equal(replayed.outcome, 'unchanged');
    assert.equal(replayed.lead_id, DEMO_LEAD_ID);

    // Never a second evidence or audit row: the detail's timeline and
    // evidence are unchanged by the replay.
    const detailAfterRetry = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(detailAfterRetry.status, 200);
    assert.deepEqual(detailAfterRetry.json.timeline, detailAfterCreate.json.timeline);
    assert.deepEqual(detailAfterRetry.json.evidence, detailAfterCreate.json.evidence);
  });
});

test('AC-001.2: a duplicate key inside one batch creates once and replays the second item as unchanged', { skip: SKIP_AW_INGESTION }, async () => {
  await withApiApp(async (base) => {
    const duplicate = buildIngestionRequest([itemFor(), itemFor()]);
    const response = await postIngest(base, duplicate);
    assert.equal(response.status, 200);
    assert.deepEqual(
      response.json.results.map((result) => result.outcome),
      ['created', 'unchanged'],
      'items are processed independently and in order',
    );
    assert.equal(response.json.summary.created, 1);
    assert.equal(response.json.summary.unchanged, 1);
    assert.equal(new Set(response.json.results.map((result) => result.lead_id)).size, 1);
  });
});

test('AC-001.2: the same key with differing facts is rejected, never silently merged', { skip: SKIP_AW_INGESTION }, async () => {
  await withApiApp(async (base) => {
    const first = await postIngest(base, buildIngestionRequest([itemFor()]));
    assert.equal(first.json.summary.created, 1);

    // Same business, different facts: ingestion never mutates an existing
    // lead; reconciliation is a recorded human decision
    // (N8N-INGESTION §3.5).
    const differing = await postIngest(
      base,
      buildIngestionRequest([itemFor({ industry: 'snow removal', operating_verified: 'no' })]),
    );
    assert.equal(differing.status, 200);
    const result = differing.json.results[0];
    assert.equal(result.outcome, 'rejected');
    assert.equal(result.reason, 'existing_lead_differs');
    assert.ok(Array.isArray(result.differs) && result.differs.length > 0, 'the differing field names are reported');
  });
});

test('AC-001.2: the same business key in two workspaces is two leads — the dedupe boundary', { skip: SKIP_AW_INGESTION }, async () => {
  await withApiApp(async (base) => {
    const request = buildIngestionRequest([itemFor()]);

    const inA = await postIngest(base, request, INGEST_TOKEN_A);
    assert.equal(inA.status, 200);
    assert.equal(inA.json.workspace_id, WORKSPACE_A);
    assert.equal(inA.json.summary.created, 1);

    // Same provisional key, second workspace: a different lead row
    // (LEAD-STORE §2: the (workspace_id, lead_id) pair is the boundary).
    const inB = await postIngest(base, request, INGEST_TOKEN_B);
    assert.equal(inB.status, 200);
    assert.equal(inB.json.workspace_id, WORKSPACE_B);
    assert.equal(inB.json.summary.created, 1);

    // And workspace B's write never touched workspace A: A's replay is
    // still a pure unchanged.
    const replayA = await postIngest(base, request, INGEST_TOKEN_A);
    assert.equal(replayA.json.summary.created, 0);
    assert.equal(replayA.json.summary.unchanged, 1);
  });
});

test('AC-001.2: unauthenticated or unknown-token posts are refused without writing anything', { skip: SKIP_AW_INGESTION }, async () => {
  await withApiApp(async (base) => {
    const request = buildIngestionRequest([itemFor()]);

    const anonymous = await jsonFetch(base, '/v1/ingest/leads', { method: 'POST', body: request });
    assert.equal(anonymous.status, 401, 'a missing token is refused');

    const unknown = await postIngest(base, request, 'not-a-provisioned-token');
    assert.equal(unknown.status, 401, 'an unknown token is refused');

    // Nothing was written by the refused attempts: the first authenticated
    // post is still a create.
    const first = await postIngest(base, request);
    assert.equal(first.status, 200);
    assert.equal(first.json.summary.created, 1);
  });
});

test('AC-001.2: a mixed batch replays to the same summary minus the creates', { skip: SKIP_AW_INGESTION }, async () => {
  await withApiApp(async (base) => {
    const createItem = itemFor({ name: 'Replay Roasters', city: 'Hastings' });
    const suppressedItem = itemFor({
      name: 'Replay Banished Bistro',
      city: 'Lowell',
      do_not_contact: 'yes',
    });
    const request = buildIngestionRequest([createItem, suppressedItem]);

    const first = await postIngest(base, request);
    assert.equal(first.status, 200);
    assert.equal(first.json.summary.created, 1);
    assert.equal(first.json.summary.suppressed, 1);
    assert.equal(first.json.results[1].outcome, 'suppressed');

    const replay = await postIngest(base, request);
    assert.equal(replay.status, 200);
    assert.equal(replay.json.summary.created, 0);
    assert.equal(replay.json.summary.unchanged, 1);
    assert.equal(replay.json.summary.suppressed, 1);
    assert.equal(replay.json.results[0].outcome, 'unchanged');
    assert.equal(replay.json.results[1].outcome, 'suppressed');
    assert.equal(
      replay.json.results[1].suppression.action,
      'already_present',
      'an already-suppressed key replays as already_present, never re-recorded',
    );

    // The provisional keys used above are exactly what the frozen rules
    // derive (the builders and the endpoint must agree on the boundary).
    assert.equal(
      first.json.results[0].lead_id,
      provisionalKey({ businessName: 'Replay Roasters', city: 'Hastings' }),
    );
  });
});

test('AC-001.2: one shared reference time per scenario — a deliberately non-frozen instant agrees between client and server', { skip: SKIP_AW_INGESTION }, async () => {
  // The harness controls the clock; the wall clock never enters the
  // scenario (review BH). This instant is far past the frozen fixture
  // date and unrelated to any real run date: only a server that honors
  // the pinned FIXED_NOW can accept the row below.
  const shiftedMs = FROZEN_MS + 70 * 86400000; // 2027-02-10T12:00:00.000Z

  await withApiApp(
    async (base, { atMs }) => {
      // The builder's default registration date at this scenario clock
      // sits 12 days in the past of `atMs` — in-window, recency-scored —
      // but 58 days in the FUTURE of the frozen fixture instant and of
      // any wall clock near it. A server reading the wall clock (or
      // hardcoding the frozen instant) fails normalization and rejects
      // the item; only the pinned clock creates it.
      const item = buildIngestionItem(
        {
          intake: buildIntakeRow(
            { business_name: 'Clockwork Kitchen', city: 'Hastings' },
            { atMs },
          ),
        },
        { atMs },
      );

      const first = await postIngest(base, buildIngestionRequest([item]));
      assert.equal(first.status, 200);
      const created = first.json.results[0];
      assert.equal(
        created.outcome,
        'created',
        `only a server pinned to the scenario clock normalizes this row: ${JSON.stringify(created)}`,
      );
      assert.equal(created.lead.state, 'needs_review');

      // The server's re-derivation and the builder's frozen derivation
      // agree exactly because both ran at the same reference instant.
      assert.equal(created.lead.opportunity_score, item.qualification.score, 'client and server scores agree at the shared clock');
      assert.equal(created.lead.offer, item.qualification.offer);
      assert.equal(created.v1_comparison.match, true, 'the dry-run comparison matches only when both clocks are the scenario clock');
      assert.deepEqual(
        created.v1_comparison.server,
        { score: item.qualification.score, offer: item.qualification.offer, status: item.qualification.status },
        'the server re-derivation is the frozen-rules result at the scenario instant',
      );

      // And the blind retry is still the pure no-op at this clock.
      const retry = await postIngest(base, buildIngestionRequest([item]));
      assert.equal(retry.json.summary.created, 0);
      assert.equal(retry.json.summary.unchanged, 1);
    },
    { atMs: shiftedMs },
  );
});
