// AC-002 acceptance tests — the dashboard funnel view (M5, workstream F).
//
// Acceptance line (milestone M5): "funnel counts and cohort denominators
// reproduce the frozen funnel fixture against the live SQLite store, with no
// assumed conversion rates." The API suite proves the projection over the
// live store; this suite proves the operator-facing view renders exactly that
// projection, including the paid-assistance parallel branch, and invents no
// conversion rate.
//
// The dashboard reaches the API over HTTP and never imports API code, so the
// test stands a recording stub API in for the real one. The runtime test lands
// with a `skip` option naming the dashboard funnel stream; the implementing
// stream removes it when `GET /funnel` exists.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import {
  ROUTES,
  expectedFunnel,
  startRecordingApi,
} from '../../../../tests/helpers/m5-fixture.mjs';

const SKIP_DASHBOARD_FUNNEL =
  'AC-002 awaits the M5 dashboard funnel view: GET /funnel is not implemented yet. '
  + 'Enable by removing this skip once the route renders the API projection declared in '
  + 'test/m5/README.md.';

const AUTH = { authorization: `Basic ${Buffer.from('op:test-password').toString('base64')}` };
const STAGES = ['discovered', 'qualified', 'generated', 'approved', 'contacted', 'engaged', 'claimed', 'imported', 'published'];
const M5_ROUTE = ROUTES.dashboardFunnel();

async function withDashboard(run, handler) {
  const defaultHandler = ({ path }) =>
    path === '/v1/funnel' ? { status: 200, json: { funnel: expectedFunnel() } } : null;
  const api = await startRecordingApi(handler ?? defaultHandler);
  const app = createApp({
    host: '127.0.0.1',
    port: 0,
    apiOrigin: api.base,
    apiToken: 'test-admin-token',
    user: 'op',
    password: 'test-password',
  });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  try {
    await run({ base, api });
  } finally {
    await app.close();
    await api.close();
  }
}

const get = (base, path, headers = AUTH) => fetch(base + path, { headers, redirect: 'manual' });

test('AC-002: the dashboard renders the API’s nine stages and the paid-assistance branch', { skip: SKIP_DASHBOARD_FUNNEL }, () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, M5_ROUTE);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
    const html = await response.text();

    for (const stage of STAGES) {
      assert.match(html, new RegExp(stage, 'i'), `the ${stage} stage is rendered`);
    }
    assert.match(html, /paid[ _-]?assistance/i);
    assert.match(html, /free[ _-]?publications?/i);
    assert.match(html, /paid[ _-]?without[ _-]?publication/i);

    // The API's own numbers appear; no expected/assumed/forecast language.
    assert.match(html, /1,?000,?000/, 'the discovered denominator ratio is rendered as sent');
    assert.match(html, /555,?555/, 'the qualified part-per-million is rendered, not a rounded percentage');
    assert.match(html, /333,?333/);
    assert.match(html, /222,?222/);
    for (const forbidden of ['expected conversion', 'assumed conversion', 'forecast', 'target rate', 'conversion rate']) {
      assert.ok(!new RegExp(forbidden, 'i').test(html), `the page never invents ${forbidden}`);
    }
    for (const forbidden of ['checkout', 'card number', 'cvv', 'provider token']) {
      assert.ok(!new RegExp(forbidden, 'i').test(html), `the read-only funnel offers no ${forbidden}`);
    }

    assert.equal(api.requests.length, 1);
    assert.equal(api.requests[0].method, 'GET');
    assert.equal(api.requests[0].path, '/v1/funnel');
    assert.deepEqual(api.requests[0].query, {
      cohort_from: '2026-11-20T00:00:00.000Z',
      cohort_to: '2026-11-28T00:00:00.000Z',
    });
    assert.equal(api.requests[0].token, 'test-admin-token');
  }));

test('AC-002: the dashboard renders the API’s counts verbatim rather than recomputing or hardcoding the fixture', { skip: SKIP_DASHBOARD_FUNNEL }, async () => {
  const unusual = expectedFunnel();
  unusual.stages.qualified.lead_count = 7;
  unusual.stages.qualified.entry_count = 7;
  unusual.stages.qualified.of_denominator_ppm = 777777;
  unusual.stages.qualified.of_previous_ppm = 777777;
  unusual.denominator = 9;

  await withDashboard(async ({ base }) => {
    const html = await (await get(base, M5_ROUTE)).text();
    assert.match(html, /777,?777/, 'the API’s count is displayed as sent');
    assert.match(html, /7/, 'the qualified lead count is displayed');
    assert.ok(!/555,?555/.test(html), 'the dashboard does not fall back to the frozen fixture’s numbers');
  }, ({ path }) => (path === '/v1/funnel' ? { status: 200, json: { funnel: unusual } } : null));
});

test('AC-002: an API cohort refusal is shown as a notice, not swallowed into an empty funnel', { skip: SKIP_DASHBOARD_FUNNEL }, () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, M5_ROUTE);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /entry_window_mismatch/, 'the API’s refusal is surfaced');
    assert.match(html, /refus|error|API/i);
    assert.equal(api.requests.length, 1, 'a refusal is not retried');
  }, ({ path }) => (path === '/v1/funnel'
    ? { status: 422, json: { error: 'entry_window_mismatch' } }
    : null)));

test('AC-002: an unauthenticated funnel request never reaches the API', { skip: SKIP_DASHBOARD_FUNNEL }, () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, M5_ROUTE, {});
    assert.equal(response.status, 401, 'the funnel is an authenticated operator view');
    assert.equal(api.requests.length, 0, 'nothing reaches the API without a session');
  }));
