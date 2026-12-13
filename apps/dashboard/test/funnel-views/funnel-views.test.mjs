// Funnel dashboard slice tests (M5 workstream C).
//
// The dashboard reaches the API over HTTP and never imports API code. These
// tests stand a recording stub API in for the real one, register the slice
// exactly as stream G wires it, sign in with real HTTP Basic credentials, and
// assert what the dashboard sends and what it renders. The API's own numbers
// are rendered verbatim: no count, ratio or cost is recomputed here.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { registerFunnelViews } from '../../src/funnel-views/funnel-views.mjs';
import {
  ROUTES,
  expectedFunnel,
  startRecordingApi,
} from '../../../../tests/helpers/m5-fixture.mjs';

const AUTH = { authorization: `Basic ${Buffer.from('op:test-password').toString('base64')}` };
const STAGES = ['discovered', 'qualified', 'generated', 'approved', 'contacted',
  'engaged', 'claimed', 'imported', 'published'];
const M5_ROUTE = ROUTES.dashboardFunnel();

async function withDashboard(run, handler) {
  const defaultHandler = ({ path }) =>
    path === '/v1/funnel' ? { status: 200, json: { funnel: expectedFunnel() } } : null;
  const api = await startRecordingApi(handler ?? defaultHandler);
  const config = {
    host: '127.0.0.1',
    port: 0,
    apiOrigin: api.base,
    apiToken: 'test-admin-token',
    user: 'op',
    password: 'test-password',
  };
  const app = createApp(config);
  registerFunnelViews({ router: app.router, config });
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

test('AC-002: the dashboard renders the API’s nine stages and the paid-assistance branch verbatim', () =>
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

    // The API's own floored parts-per-million are displayed as sent.
    assert.match(html, /1,?000,?000/);
    assert.match(html, /555,?555/);
    assert.match(html, /333,?333/);
    assert.match(html, /222,?222/);

    // Attribution and observed cost divisions are on the operator page.
    assert.match(html, /https:\/\/registry\.example\.invalid\/filing\/harbor-light-repair/);
    assert.match(html, /2026-12-02T18:20:00\.000Z/, 'the paid event timestamp is rendered');
    assert.match(html, /12,?500,?000/, 'the observed discovery spend is rendered as sent');
    assert.match(html, /Observed costs/);
    assert.match(html, /Per qualified lead/);
    assert.match(html, /Per generated lead/);
    assert.match(html, /Per paid lead/);

    for (const forbidden of ['expected conversion', 'assumed conversion', 'forecast', 'target rate', 'conversion rate']) {
      assert.ok(!new RegExp(forbidden, 'i').test(html), `the page never invents ${forbidden}`);
    }
    for (const forbidden of ['checkout', 'card number', 'cvv', 'provider token']) {
      assert.ok(!new RegExp(forbidden, 'i').test(html), `the read-only funnel offers no ${forbidden}`);
    }
    assert.ok(!/<form/i.test(html), 'the funnel view has no form or action control');

    assert.equal(api.requests.length, 1);
    assert.equal(api.requests[0].method, 'GET');
    assert.equal(api.requests[0].path, '/v1/funnel');
    assert.deepEqual(api.requests[0].query, {
      cohort_from: '2026-11-20T00:00:00.000Z',
      cohort_to: '2026-11-28T00:00:00.000Z',
    });
    assert.equal(api.requests[0].token, 'test-admin-token');
  }));

test('AC-002: unusual API counts are rendered as sent, never replaced with the frozen fixture', async () => {
  const unusual = expectedFunnel();
  unusual.stages.qualified.lead_count = 7;
  unusual.stages.qualified.entry_count = 7;
  unusual.stages.qualified.of_denominator_ppm = 777777;
  unusual.stages.qualified.of_previous_ppm = 777777;
  unusual.denominator = 9;

  await withDashboard(async ({ base }) => {
    const html = await (await get(base, M5_ROUTE)).text();
    assert.match(html, /777,?777/, 'the API’s count is displayed as sent');
    assert.ok(!/555,?555/.test(html), 'the dashboard does not fall back to the frozen fixture’s numbers');
  }, ({ path }) => (path === '/v1/funnel' ? { status: 200, json: { funnel: unusual } } : null));
});

test('AC-002: an API cohort refusal is shown as a notice, not swallowed into an empty funnel', () =>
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

test('AC-002: an unauthenticated funnel request never reaches the API', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, M5_ROUTE, {});
    assert.equal(response.status, 401, 'the funnel is an authenticated operator view');
    assert.equal(api.requests.length, 0, 'nothing reaches the API without a session');
  }));

test('AC-002: a window is required before the API is called', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, '/funnel');
    assert.equal(response.status, 400);
    assert.match(await response.text(), /cohort_from/);
    assert.equal(api.requests.length, 0);
  }));
