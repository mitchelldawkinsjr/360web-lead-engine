// AC-003 acceptance tests — the operator's follow-up priority queue.
//
// Acceptance line (milestone M3): "operator gets notification on qualifying
// human engagement, opt-out blocks follow-up". The API half is proven in
// apps/api/test/m3/ac-003.notifications.test.mjs; this suite proves the
// operator-facing queue: a qualifying engagement is visible in the follow-up
// queue, ordered by the API's own priority read, and suppressed leads never
// enter it.
//
// The dashboard never imports API code (.seos/bans.json: apps-talk-over-http),
// so a recording stub API stands in for the real one and the test asserts the
// exact query the dashboard sends plus what it renders from the answer.
//
// SKIP option: awaiting the M3 dashboard follow-up queue.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import { httpFetch, startStubServer, withHttpApp } from '../../../../tests/helpers/http-app.mjs';

const SKIP_FOLLOW_UP_QUEUE =
  'AC-003 awaits the M3 dashboard follow-up queue: the authenticated follow-up view is not implemented yet. '
  + 'Enable by removing this skip option once it lands; adjust the declared route and API query here first if '
  + 'the dashboard contract differs.';

const DASHBOARD_USER = 'operator';
const DASHBOARD_PASSWORD = 'fixture-password';
const BASIC = `Basic ${Buffer.from(`${DASHBOARD_USER}:${DASHBOARD_PASSWORD}`).toString('base64')}`;

const QUALIFYING_LEAD = {
  lead_id: 'mi:demo lawn care:caledonia',
  business_name: 'Demo Lawn Care',
  city: 'Caledonia',
  industry: 'lawn care',
  state: 'engaged',
  segment: 'no_site',
  website_status: 'not_found_after_review',
  opportunity_score: 100,
  engagement_score: 14,
  follow_up_tier: 'pricing-interest',
  suppression_reasons: [],
  updated_at: '2026-12-12T19:30:00.000Z',
};

const RAW_ONLY_LEAD = {
  ...QUALIFYING_LEAD,
  lead_id: 'mi:front porch bakery:hastings',
  business_name: 'Front Porch Bakery',
  city: 'Hastings',
  state: 'needs_review',
  engagement_score: 0,
  follow_up_tier: 'none',
};

async function withDashboardOverStubApi(run, { leads = [QUALIFYING_LEAD] } = {}) {
  const stub = await startStubServer(({ method, path, query }) => {
    if (method === 'GET' && path === '/v1/leads' && query.state === 'follow_up') {
      return { status: 200, json: { page: 1, page_size: 200, leads } };
    }
    return null;
  });
  try {
    const app = createApp(loadConfig({
      PORT: '0',
      API_ORIGIN: stub.base,
      API_TOKEN: 'fixture-admin-token',
      DASHBOARD_USER,
      DASHBOARD_PASSWORD,
    }));
    return await withHttpApp(app, (base) => run(base, stub));
  } finally {
    await stub.close();
  }
}

test('AC-003: the follow-up queue shows qualifying engagement from the API priority read', { skip: SKIP_FOLLOW_UP_QUEUE }, () =>
  withDashboardOverStubApi(async (base, stub) => {
    const response = await httpFetch(base, '/?queue=follow_up', { headers: { authorization: BASIC } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i);
    assert.ok(response.text.includes(QUALIFYING_LEAD.business_name), 'the qualifying lead is rendered');
    assert.ok(response.text.includes(QUALIFYING_LEAD.follow_up_tier), 'the follow-up tier is visible');
    assert.ok(response.text.includes(String(QUALIFYING_LEAD.engagement_score)), 'the engagement score is visible');
    assert.doesNotMatch(response.text, /<script\b/i, 'the queue is server-rendered with no client script');
    assert.equal(response.headers.get('set-cookie'), null, 'the dashboard sends no session cookie');

    const query = stub.requests.find((request) => request.path === '/v1/leads');
    assert.ok(query, 'the dashboard asks its API for the queue');
    assert.equal(query.query.state, 'follow_up');
    assert.equal(query.query.page_size, '200');
    assert.equal(query.method, 'GET');
  }));

test('AC-003: an empty priority answer presents no follow-up work', { skip: SKIP_FOLLOW_UP_QUEUE }, () =>
  withDashboardOverStubApi(async (base) => {
    // The API owns suppression exclusion and raw-visit filtering; an empty
    // priority answer must stay empty rather than being filled by the view.
    const response = await httpFetch(base, '/?queue=follow_up', { headers: { authorization: BASIC } });
    assert.equal(response.status, 200);
    assert.ok(!response.text.includes(QUALIFYING_LEAD.business_name), 'no lead is invented');
    assert.ok(!response.text.includes(RAW_ONLY_LEAD.business_name), 'a raw-visit-only lead orders nothing');
    assert.match(response.text, /No leads in this queue\./);
  }, { leads: [] }));

test('AC-003: an unauthenticated follow-up queue is refused before the API is called', { skip: SKIP_FOLLOW_UP_QUEUE }, () =>
  withDashboardOverStubApi(async (base, stub) => {
    const response = await httpFetch(base, '/?queue=follow_up');
    assert.equal(response.status, 401, 'the operator queue requires sign-in');
    assert.equal(stub.requests.length, 0, 'no unauthenticated request reaches the API');
  }));
