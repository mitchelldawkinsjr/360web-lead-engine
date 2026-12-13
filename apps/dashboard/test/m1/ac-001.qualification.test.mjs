// AC-001.4 acceptance tests — the operator qualifies a lead from the
// dashboard, with no external calls beyond the API (workstream AZ, M1).
//
// Acceptance line (milestone M1): "operator can qualify a lead without
// external calls". The API-level half is proven in
// apps/api/test/m1/ac-001.qualification.test.mjs; this suite proves the
// operator-facing half — the dashboard's own HTTP surface. The dashboard
// never imports API code (.seos/bans.json: apps-talk-over-http): it calls
// its API over HTTP, so the observable the dashboard owns is exactly what
// it sends — recorded here by a stub API standing in for the real one
// (tests/helpers/http-app.mjs: startStubServer).
//
// The no-external-calls clause at the dashboard layer: a qualification
// performed through the dashboard makes outbound calls to its configured
// API origin only — never anywhere else. Proven mechanically: every
// standard outbound path is guarded (tests/helpers/no-external-calls.mjs)
// with the stub's origin allowed, and anything beyond it fails the test.
// The judgment itself stays the operator's and lands in the API's audit
// (docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md §6); the dashboard
// relays it, it never re-derives or invents it.
//
// SKIPPED until the enabling stream lands. Awaiting: the M1 dashboard
// operator views (the authenticated qualification surface). Nothing here
// runs today — remove each test's `skip` option when the view exists.
//
// Declared expectations pending the dashboard contract (adjust here +
// test/m1/README.md when the contract lands, then enable):
//   - `loadConfig` env knobs: PORT and API_ORIGIN (already scaffolded) plus
//     SESSION_TOKENS — the dashboard's offline operator-session map, the
//     same JSON { "<token>": "<workspace_id>" } shape the API suites use
//     for their token knobs. The operator identity comes from the session,
//     never from the request body.
//   - Dashboard route mirroring the operator action: POST
//     /leads/{leadId}/transitions with body { to_state, reason } — the
//     dashboard attaches the session's actor and relays the action tuple to
//     the API's POST /v1/leads/{leadId}/transitions
//     (docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md §6), and answers with
//     the API's result.
// The action tuple itself is CONTRACTED and is asserted exactly as written.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import {
  OPERATOR_ACTOR,
  OPERATOR_TOKEN_A,
  WORKSPACE_A,
} from '../../../../tests/helpers/m1-fixture.mjs';
import { jsonFetch, startStubServer, withHttpApp } from '../../../../tests/helpers/http-app.mjs';
import { guardOutbound } from '../../../../tests/helpers/no-external-calls.mjs';

const SKIP_DASHBOARD_QUALIFICATION =
  'AC-001.4 awaiting the M1 dashboard operator views: the dashboard qualification route does not exist yet. ' +
  'Enable by removing this skip option once the authenticated operator view lands; adjust the declared route and ' +
  'session knobs here first if the dashboard contract differs (see test/m1/README.md).';

const DEMO_LEAD_ID = 'mi:demo lawn care:caledonia';
const QUALIFY_REASON = 'human reviewed the recorded searches and registration evidence; website recorded not_found_after_review';
const DASHBOARD_ACTION_PATH = `/leads/${encodeURIComponent(DEMO_LEAD_ID)}/transitions`;
const API_ACTION_PATH = `/v1/leads/${encodeURIComponent(DEMO_LEAD_ID)}/transitions`;

/**
 * A dashboard app over a fresh stub API. `run(base, stub)` gets the
 * dashboard's base URL and the recording stub the dashboard relays to.
 */
async function withDashboardOverStubApi(run) {
  const stub = await startStubServer(({ method, path, body }) => {
    if (method === 'POST' && path === API_ACTION_PATH) {
      // The stub stands in for the API's contracted action surface
      // (LEAD-QUERY §6): the transition is applied and the audit records
      // the operator's judgment. It returns the API-shaped result.
      return { status: 200, json: { state: body?.to_state, actor: body?.actor } };
    }
    return null;
  });
  try {
    const app = createApp(
      loadConfig({
        PORT: '0',
        API_ORIGIN: stub.base,
        SESSION_TOKENS: JSON.stringify({ [OPERATOR_TOKEN_A]: WORKSPACE_A }),
      }),
    );
    return await withHttpApp(app, (base) => run(base, stub));
  } finally {
    await stub.close();
  }
}

test('AC-001.4: the dashboard qualifies a lead by relaying one call to its API — nothing else leaves the app', { skip: SKIP_DASHBOARD_QUALIFICATION }, async () => {
  await withDashboardOverStubApi(async (base, stub) => {
    const guard = guardOutbound({ allow: [stub.base] }); // the API origin is the one allowed caller
    try {
      const response = await jsonFetch(base, DASHBOARD_ACTION_PATH, {
        method: 'POST',
        headers: { authorization: `Bearer ${OPERATOR_TOKEN_A}` },
        body: { to_state: 'review', reason: QUALIFY_REASON },
      });
      assert.equal(response.status, 200, `the dashboard action must succeed: ${JSON.stringify(response.json)}`);
      guard.assertNoneBeyondAllowed('AC-001.4 the dashboard qualification made a call beyond its API origin');

      // Exactly one relayed action, carrying the contracted tuple: the
      // to_state and reason the operator submitted, and the actor from the
      // session — never from the client body.
      const relayed = stub.requests.filter(
        (request) => request.method === 'POST' && request.path === API_ACTION_PATH,
      );
      assert.equal(relayed.length, 1, 'the dashboard relays the action exactly once');
      assert.equal(relayed[0].body.to_state, 'review');
      assert.equal(relayed[0].body.reason, QUALIFY_REASON);
      assert.equal(relayed[0].body.actor, OPERATOR_ACTOR, 'the actor comes from the session, never the body');

      // The dashboard answers with the API's result — the judgment the
      // operator's audit recorded, not a dashboard-invented one.
      assert.equal(response.json.state, 'review');
    } finally {
      guard.restore();
    }
  });
});

test('AC-001.4: an unauthenticated dashboard action is refused before any call reaches the API', { skip: SKIP_DASHBOARD_QUALIFICATION }, async () => {
  await withDashboardOverStubApi(async (base, stub) => {
    const anonymous = await jsonFetch(base, DASHBOARD_ACTION_PATH, {
      method: 'POST',
      body: { to_state: 'review', reason: 'no session' },
    });
    // The refusal's exact form follows the dashboard contract when it
    // lands (adjust here per test/m1/README.md); the invariant is that it
    // is a refusal.
    assert.ok(
      anonymous.status === 401 || anonymous.status === 403 || anonymous.status === 302,
      `an unauthenticated operator action is refused, got ${anonymous.status}`,
    );
    assert.equal(stub.requests.length, 0, 'the dashboard never proxies an unauthenticated action to the API');
  });
});
