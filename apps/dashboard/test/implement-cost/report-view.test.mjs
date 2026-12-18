// Cost and revenue report view tests (M5 workstream D).
//
// The dashboard never imports API code, so these tests stand a recording stub
// API in for the real one and assert both what the dashboard sends and what
// it renders: the API's own unit-economics rollup, with every observed and
// estimate line labelled, the mixed margin's estimated component named, and
// no recomputed ratio or invented conversion.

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
  schema_version: 1,
  kind: 'unit-economics-rollup',
  workspace_id: WORKSPACE_A,
  period: { from: FROM, to: TO },
  generation: { attempts: 3, cost_micro_usd: 1234567, basis: 'observed' },
  outreach: { entries: 5, corrections: 2, messages: 9, cost_micro_usd: 234567, basis: 'observed' },
  support: { entries: 4, corrections: 1, minutes: 42, basis: 'observed' },
  revenue: {
    paid_orders: 2,
    gross_micro_usd: 398000000,
    refund_count: 1,
    refunds_micro_usd: 20000000,
    net_micro_usd: 378000000,
    basis: 'observed',
  },
  recurring_attachment: {
    attached: 1,
    attached_orders: 1,
    attached_prior_orders: 0,
    paid_orders: 2,
    attachment_rate_permyriad: 5000,
    basis: 'observed',
  },
  estimates: {
    assumptions_version: 'pilot-2026-12',
    declared_at: '2026-11-01T08:00:00.000Z',
    support_cost_micro_usd: {
      minutes: 42,
      rate_micro_usd_per_minute: 125000,
      amount_micro_usd: 5250000,
      basis: 'estimate',
    },
    outreach_cost_micro_usd: {
      messages: 9,
      rate_micro_usd_per_message: 300000,
      amount_micro_usd: 2700000,
      basis: 'estimate',
    },
  },
  contribution_margin: {
    net_revenue_micro_usd: 378000000,
    generation_cost_micro_usd: 1234567,
    outreach_cost_micro_usd: 234567,
    support_cost_micro_usd: 5250000,
    direct_costs_micro_usd: 6719124,
    margin_micro_usd: 371280876,
    margin_share_pct: 98,
    basis: 'mixed',
    estimated_components: ['support_cost_micro_usd'],
  },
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

test('the report renders observed, estimate and mixed-margin blocks with the API numbers verbatim', () =>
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
    assert.match(html, /mixed/i);

    assert.match(html, /1,234,567/, 'the observed generation cost is printed as sent');
    assert.match(html, /234,567/, 'the observed outreach cost is printed as sent');
    assert.match(html, /5,250,000/, 'the estimate is printed beside the observed blocks');
    assert.match(html, /2,700,000/);
    assert.match(html, /371,280,876/, 'the margin is printed as sent');
    assert.match(html, /5,000/, 'the per-10,000 attachment rate is printed as sent');
    assert.match(html, /support_cost_micro_usd/, 'the mixed margin names its estimated component');
    assert.match(html, /pilot-2026-12/, 'the declared assumption set version is shown');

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

test('the page renders a different report verbatim rather than hardcoding the fixture', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, ROUTE);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /987,654/, 'the stub’s own generation cost is printed');
    assert.match(html, /12,345/, 'the stub’s own attachment rate is printed');
    const requests = api.requests.length;
    assert.equal(requests, 1);
  }, ({ path }) => (path === '/v1/reports/economics'
    ? {
      status: 200,
      json: {
        report: {
          ...REPORT,
          generation: { attempts: 1, cost_micro_usd: 987654, basis: 'observed' },
          recurring_attachment: { ...REPORT.recurring_attachment, attachment_rate_permyriad: 12345 },
        },
      },
    }
    : null)));

test('an API refusal is shown as the API’s own refusal, never recomputed or widened', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, ROUTE);
    assert.equal(response.status, 502);
    const html = await response.text();
    assert.match(html, /rollup_malformed/);
    assert.match(html, /refused/i);
    assert.equal(api.requests.length, 1, 'a refusal is not retried');
  }, ({ path }) => (path === '/v1/reports/economics'
    ? { status: 422, json: { error: 'rollup_malformed' } }
    : null)));

test('an unauthenticated report request never reaches the API', () =>
  withDashboard(async ({ base, api }) => {
    const response = await get(base, ROUTE, {});
    assert.equal(response.status, 401, 'the report is an authenticated operator view');
    assert.equal(api.requests.length, 0, 'nothing reaches the API without a session');
  }));
