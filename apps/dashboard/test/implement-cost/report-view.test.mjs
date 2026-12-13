// Cost and revenue report view tests (M5 workstream D).
//
// The dashboard never imports API code, so these tests stand a recording stub
// API in for the real one and assert both what the dashboard sends and what
// it renders: the API's own numbers, labelled observed vs estimate, with no
// recomputed ratio and no invented conversion.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { createEconomicsRoute } from '../../src/implement-cost/report-view.mjs';
import { startRecordingApi, WORKSPACE_A } from '../../../../tests/helpers/m5-fixture.mjs';

const AUTH = { authorization: `Basic ${Buffer.from('op:test-password').toString('base64')}` };
const FROM = '2026-12-01T00:00:00.000Z';
const TO = '2026-12-31T00:00:00.000Z';
const ROUTE = `/reports/economics?period_from=${encodeURIComponent(FROM)}&period_to=${encodeURIComponent(TO)}`;

const REPORT = {
  rules_version: 1,
  workspace_id: WORKSPACE_A,
  period: { from: FROM, to: TO },
  labels: {
    observed: 'observed',
    estimated: 'estimate',
    margin_basis: 'observed only; estimates are reported separately and never enter the margin',
  },
  costs: {
    observed: {
      generation_micro_usd: 1234567,
      outreach_micro_usd: 234567,
      support_micro_usd: 34567,
      support_minutes: 42,
      total_micro_usd: 1503701,
    },
    estimated: {
      generation_micro_usd: 999999,
      outreach_micro_usd: 0,
      support_micro_usd: 0,
      support_minutes: 5,
      total_micro_usd: 999999,
    },
    estimate_excluded_from_margin: true,
  },
  revenue: { basis: 'observed', gross_usd: 398, paid_orders: 2, refunds_usd: 20, net_usd: 378 },
  refunds: { basis: 'observed', count: 1, total_usd: 20 },
  recurring: { basis: 'observed', attached_orders: 1, active_monthly_usd: 49 },
  contribution_margin: {
    basis: 'observed',
    gross_revenue_usd: 398,
    refunds_usd: 20,
    net_revenue_usd: 378,
    variable_costs_micro_usd: 1503701,
    margin_micro_usd: 376462299,
    margin_per_gross_revenue_ppm: 945885,
    estimate_excluded: true,
  },
  intent: { counted_as_revenue: false, counted_usd: 0 },
};

async function withDashboard(run, handler) {
  const api = await startRecordingApi(handler ?? (({ path }) =>
    (path === '/v1/reports/economics' ? { status: 200, json: { report: REPORT } } : null)));
  const app = createApp({
    host: '127.0.0.1',
    port: 0,
    apiOrigin: api.base,
    apiToken: 'test-admin-token',
    user: 'op',
    password: 'test-password',
  });
  // The wiring stream mounts this one route with the dashboard's own api
  // helper; the test reproduces that helper over the recording stub.
  app.router.add('GET', '/reports/economics', createEconomicsRoute(async (method, path) => {
    const res = await fetch(api.base + path, {
      method,
      headers: { authorization: 'Bearer test-admin-token' },
    });
    return { status: res.status, body: await res.json() };
  }));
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

test('the report renders observed and estimate blocks and the API numbers verbatim', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, ROUTE);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
    const html = await response.text();

    assert.match(html, /observed/i);
    assert.match(html, /estimate/i);
    assert.match(html, /contribution margin/i);
    assert.match(html, /recurring attachment/i);
    assert.match(html, /refunds/i);
    assert.match(html, /intent/i);

    assert.match(html, /1,234,567/, 'the observed generation cost is printed as sent');
    assert.match(html, /999,999/, 'the estimate is printed beside it');
    assert.match(html, /1,503,701/, 'the observed total is printed as sent');
    assert.match(html, /945,885/, 'the API part-per-million is printed, not a rounded percentage');
    assert.match(html, /376,462,299/, 'the margin is printed as sent');

    for (const forbidden of ['expected conversion', 'assumed conversion', 'conversion rate', 'forecast', 'target rate']) {
      assert.ok(!new RegExp(forbidden, 'i').test(html), `the page never invents ${forbidden}`);
    }
    for (const forbidden of ['checkout', 'card number', 'cvv', 'provider token']) {
      assert.ok(!new RegExp(forbidden, 'i').test(html), `the read-only report offers no ${forbidden}`);
    }

    assert.equal(api.requests.length, 1);
    assert.equal(api.requests[0].method, 'GET');
    assert.equal(api.requests[0].path, '/v1/reports/economics');
    assert.deepEqual(api.requests[0].query, { period_from: FROM, period_to: TO });
    assert.equal(api.requests[0].token, 'test-admin-token');
  }));

test('an API refusal is shown as the API’s own refusal, never recomputed or widened', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, ROUTE);
    assert.equal(response.status, 502);
    const html = await response.text();
    assert.match(html, /report_window_malformed/);
    assert.match(html, /refused/i);
    assert.equal(api.requests.length, 1, 'a refusal is not retried');
  }, ({ path }) => (path === '/v1/reports/economics'
    ? { status: 422, json: { error: 'report_window_malformed' } }
    : null)));

test('an unauthenticated report request never reaches the API', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, ROUTE, {});
    assert.equal(response.status, 401, 'the report is an authenticated operator view');
    assert.equal(api.requests.length, 0, 'nothing reaches the API without a session');
  }));
