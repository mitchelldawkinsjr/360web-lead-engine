// AC-001.4 acceptance tests — the operator can qualify a lead without
// external calls, over the admin API (workstream AZ, M1).
//
// Acceptance line (milestone M1): "operator can qualify a lead without
// external calls". The action semantics are contracted:
//   - docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md §6: a qualification
//     action is (workspace_id, lead_id, to_state, actor, reason); the API
//     re-asserts the frozen rule first so the operator sees the rule
//     error, not a raw trigger failure; every applied action writes one
//     lifecycle audit row with a non-empty actor and reason; and "a
//     qualification action reads recorded evidence only and performs no
//     external calls" — a filing is not proof of operation and a missing
//     search result is not proof of no website; both judgments are the
//     operator's.
//   - docs/contracts/LEAD-STORE-AND-LIFECYCLE.md §4: the frozen
//     transition rules; opted_out and suppressed are terminal with no
//     outgoing rows.
//
// The no-external-calls clause is proven mechanically: the outbound
// guard (tests/helpers/no-external-calls.mjs) makes the standard
// outbound layers throw — global fetch, the node:http/https request/get
// module surfaces, and the agent socket-creation layer that named-import
// snapshots of those functions still traverse — and records every
// attempt. The action must still succeed and the guard must show zero
// attempts; the test driver runs on its own transport (captured in
// tests/helpers/http-app.mjs before the guard installs), so only the
// app's egress is ever counted.
//
// SKIPPED until the enabling streams land. Awaiting: workstream AU (the
// authenticated admin API) and AX (the qualification action semantics);
// the lead is seeded through workstream AW's contracted ingestion
// endpoint. Nothing here runs today — remove each test's `skip` option
// when they exist.
//
// Declared expectations pending contracts (adjust here + test/m1/README.md
// when the admin-API contract lands, then enable):
//   - `loadConfig` env knobs: DB_PATH, INGEST_TOKENS, OPERATOR_TOKENS
//     and FIXED_NOW (the scenario clock pin — see the replay suite's
//     header for the full rationale).
//   - Action surface: POST /v1/leads/{leadId}/transitions with body
//     { to_state, actor, reason } — the lead query contract §6 action
//     tuple carried over a path-versioned surface; the workspace comes
//     from the operator credential, never the body.
//   - Read surface: GET /v1/leads/{leadId} (§4 detail: state, timeline,
//     evidence, suppression, allowed_next_transitions).
// The rule table, terminal states and audit completeness are CONTRACTED
// and are asserted exactly as written.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import {
  INGEST_TOKEN_A,
  OPERATOR_ACTOR,
  OPERATOR_TOKEN_A,
  WORKSPACE_A,
  buildIngestionItem,
  buildIngestionRequest,
  fixedNowIso,
} from '../../../../tests/helpers/m1-fixture.mjs';
import { createTempStoreDir, removeTempStoreDir } from '../../../../tests/helpers/sqlite-store.mjs';
import { jsonFetch, withHttpApp } from '../../../../tests/helpers/http-app.mjs';
import { guardOutbound } from '../../../../tests/helpers/no-external-calls.mjs';

const SKIP_AU_QUALIFICATION =
  'AC-001.4 awaiting workstream AU (authenticated admin API) + AX (qualification action), ' +
  'seeded through AW (ingestion endpoint): not implemented yet. Enable by removing this skip option once they land; ' +
  'adjust the declared action surface here first if the admin-API contract differs (see test/m1/README.md).';

const DEMO_LEAD_ID = 'mi:demo lawn care:caledonia';
const QUALIFY_REASON = 'human reviewed the recorded searches and registration evidence; website recorded not_found_after_review';

// The no-external-calls clause is proven mechanically over this guard:
// global fetch, the module request/get surfaces, and the agent
// socket-creation layer all throw and record, while the test driver
// (tests/helpers/http-app.mjs) runs on a transport captured before the
// guard installs — so what the guard counts is exactly the app's egress.
async function withApiApp(run) {
  const dir = createTempStoreDir('ac-001-qualification-');
  try {
    const app = createApp(
      loadConfig({
        PORT: '0',
        DB_PATH: `${dir}/store.db`,
        FIXED_NOW: fixedNowIso(),
        INGEST_TOKENS: JSON.stringify({ [INGEST_TOKEN_A]: WORKSPACE_A }),
        OPERATOR_TOKENS: JSON.stringify({ [OPERATOR_TOKEN_A]: WORKSPACE_A }),
      }),
    );
    return await withHttpApp(app, (base) => run(base, dir));
  } finally {
    removeTempStoreDir(dir);
  }
}

/** Seed one lead at needs_review through the contracted ingestion endpoint. */
async function seedLead(base) {
  const response = await jsonFetch(base, '/v1/ingest/leads', {
    method: 'POST',
    headers: { authorization: `Bearer ${INGEST_TOKEN_A}` },
    body: buildIngestionRequest([buildIngestionItem()]),
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.summary.created, 1, 'the seed lead must be created');
}

async function postTransition(base, leadId, body, token = OPERATOR_TOKEN_A) {
  return jsonFetch(base, `/v1/leads/${encodeURIComponent(leadId)}/transitions`, {
    method: 'POST',
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    body,
  });
}

async function getLeadDetail(base, leadId) {
  return jsonFetch(base, `/v1/leads/${encodeURIComponent(leadId)}`, {
    headers: { authorization: `Bearer ${OPERATOR_TOKEN_A}` },
  });
}

test('AC-001.4: the operator qualifies a lead with zero external calls, and the judgment lands in the audit', { skip: SKIP_AU_QUALIFICATION }, async () => {
  await withApiApp(async (base) => {
    await seedLead(base);
    const before = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(before.status, 200);
    assert.equal(before.json.state, 'needs_review');
    const timelineBefore = before.json.timeline.length;

    const guard = guardOutbound({ allow: [] }); // nothing may leave the app
    try {
      const action = await postTransition(base, DEMO_LEAD_ID, {
        to_state: 'review',
        actor: OPERATOR_ACTOR,
        reason: QUALIFY_REASON,
      });
      assert.equal(action.status, 200, `the action must succeed offline: ${JSON.stringify(action.json)}`);
      guard.assertNone('AC-001.4 qualification made an external call');

      const after = await getLeadDetail(base, DEMO_LEAD_ID);
      assert.equal(after.status, 200);
      assert.equal(after.json.state, 'review');

      // Audit completeness: exactly one new row, carrying the operator's
      // recorded judgment (LEAD-QUERY §6, LEAD-STORE §4).
      assert.equal(after.json.timeline.length, timelineBefore + 1);
      const audit = after.json.timeline.at(-1);
      assert.equal(audit.from_state, 'needs_review');
      assert.equal(audit.to_state, 'review');
      assert.equal(audit.actor, OPERATOR_ACTOR);
      assert.equal(audit.reason, QUALIFY_REASON);
      guard.assertNone('AC-001.4 the detail read made an external call');
    } finally {
      guard.restore();
    }
  });
});

test('AC-001.4: the frozen rule table gates the action — the operator sees the rule error, not a raw trigger failure', { skip: SKIP_AU_QUALIFICATION }, async () => {
  await withApiApp(async (base) => {
    await seedLead(base);

    // needs_review → sent is not a seeded rule: refused as a rule error.
    const refused = await postTransition(base, DEMO_LEAD_ID, {
      to_state: 'sent',
      actor: OPERATOR_ACTOR,
      reason: 'should be refused by the rule table',
    });
    assert.ok(
      refused.status === 400 || refused.status === 409 || refused.status === 422,
      `a rule-gated refusal is a 4xx, got ${refused.status}`,
    );
    assert.ok(
      /rule|transition/i.test(JSON.stringify(refused.json ?? {})),
      'the refusal names the rule or transition, not a raw trigger failure',
    );

    // The lead did not move and no audit row was written.
    const detail = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(detail.json.state, 'needs_review');
    assert.equal(detail.json.timeline.length, 1, 'only the creation row exists');
  });
});

test('AC-001.4: terminal states offer no transitions and refuse every attempt', { skip: SKIP_AU_QUALIFICATION }, async () => {
  await withApiApp(async (base) => {
    await seedLead(base);

    // A seeded exit into a terminal state.
    const suppressed = await postTransition(base, DEMO_LEAD_ID, {
      to_state: 'suppressed',
      actor: OPERATOR_ACTOR,
      reason: 'operator recorded an owner objection',
    });
    assert.equal(suppressed.status, 200);

    const detail = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(detail.json.state, 'suppressed');
    assert.deepEqual(
      detail.json.allowed_next_transitions,
      [],
      'a terminal state never offers an action the store would abort',
    );

    const refused = await postTransition(base, DEMO_LEAD_ID, {
      to_state: 'review',
      actor: OPERATOR_ACTOR,
      reason: 'terminal states have no outgoing rules',
    });
    assert.ok(
      refused.status === 400 || refused.status === 409 || refused.status === 422,
      `a terminal-state refusal is a 4xx, got ${refused.status}`,
    );
    assert.equal((await getLeadDetail(base, DEMO_LEAD_ID)).json.state, 'suppressed', 'the lead stays terminal');
  });
});

test('AC-001.4: an unauthenticated qualification is refused and nothing reaches the audit', { skip: SKIP_AU_QUALIFICATION }, async () => {
  await withApiApp(async (base) => {
    await seedLead(base);

    const anonymous = await postTransition(
      base,
      DEMO_LEAD_ID,
      { to_state: 'review', actor: 'whoever', reason: 'no credentials' },
      null,
    );
    assert.equal(anonymous.status, 401, 'qualification is an authenticated operator action');

    const detail = await getLeadDetail(base, DEMO_LEAD_ID);
    assert.equal(detail.json.state, 'needs_review');
    assert.equal(detail.json.timeline.length, 1, 'no audit row for a refused action');
  });
});
