// M3 workstream D regression — the dashboard follow-up priority queue.
//
// The dashboard never imports API code (.seos/bans.json: apps-talk-over-http),
// so a recording stub API stands in for the real one and the test asserts the
// exact query the dashboard sends plus what it renders from the answer. The
// bake-off in test/m3 stays skipped until the wiring stream mounts the queue
// into the shared `/` route; this suite registers the slice exactly as that
// wiring will.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import { FOLLOW_UP_PATH, registerFollowUpQueueRoutes } from '../../src/implement-notifications/follow-up-queue.mjs';
import { httpFetch, startStubServer, withHttpApp } from '../../../../tests/helpers/http-app.mjs';

const DASHBOARD_USER = 'operator';
const DASHBOARD_PASSWORD = 'fixture-password';
const BASIC = `Basic ${Buffer.from(`${DASHBOARD_USER}:${DASHBOARD_PASSWORD}`).toString('base64')}`;

const QUALIFYING_LEAD = {
  lead_id: 'mi:demo lawn care:caledonia',
  business_name: 'Demo <Lawn> Care',
  city: 'Caledonia',
  industry: 'lawn care',
  state: 'engaged',
  engagement_score: 14,
  follow_up_tier: 'pricing-interest',
  suppression_reasons: [],
  updated_at: '2026-12-12T19:30:00.000Z',
};

async function withDashboardOverStubApi(run, { leads = [QUALIFYING_LEAD] } = {}) {
  const stub = await startStubServer(({ method, path, query }) => {
    if (method === 'GET' && path === '/v1/leads' && query.state === 'follow_up') {
      return { status: 200, json: { page: 1, page_size: 200, leads } };
    }
    return null;
  });
  try {
    const config = loadConfig({
      PORT: '0',
      API_ORIGIN: stub.base,
      API_TOKEN: 'fixture-admin-token',
      DASHBOARD_USER,
      DASHBOARD_PASSWORD,
    });
    const app = createApp(config);
    const api = async (method, path) => {
      const response = await fetch(new URL(path, config.apiOrigin), {
        method,
        headers: { authorization: `Bearer ${config.apiToken}` },
      });
      return { status: response.status, body: await response.json() };
    };
    registerFollowUpQueueRoutes({ add: (method, path, handler) => app.router.add(method, path, handler), api });
    return await withHttpApp(app, (base) => run(base, stub));
  } finally {
    await stub.close();
  }
}

test('the follow-up queue renders the API priority read with tier and engagement score', () =>
  withDashboardOverStubApi(async (base, stub) => {
    const response = await httpFetch(base, FOLLOW_UP_PATH, { headers: { authorization: BASIC } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i);
    assert.ok(response.text.includes('Demo &#60;Lawn&#62; Care'), 'the business name is rendered and escaped');
    assert.ok(response.text.includes('pricing-interest'), 'the follow-up tier is visible');
    assert.ok(response.text.includes('14'), 'the engagement score is visible');
    assert.doesNotMatch(response.text, /<script\b/i, 'the queue is server-rendered with no client script');
    assert.equal(response.headers.get('set-cookie'), null, 'the dashboard sends no session cookie');
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/);

    const query = stub.requests.find((request) => request.path === '/v1/leads');
    assert.ok(query, 'the dashboard asks its API for the queue');
    assert.equal(query.query.state, 'follow_up');
    assert.equal(query.query.page_size, '200');
    assert.equal(query.method, 'GET');
  }));

test('an empty priority answer presents no follow-up work and invents no lead', () =>
  withDashboardOverStubApi(async (base) => {
    const response = await httpFetch(base, FOLLOW_UP_PATH, { headers: { authorization: BASIC } });
    assert.equal(response.status, 200);
    assert.ok(!response.text.includes('Demo'), 'no lead is invented');
    assert.match(response.text, /No leads in this queue\./);
  }, { leads: [] }));

test('an unauthenticated follow-up queue is refused before the API is called', () =>
  withDashboardOverStubApi(async (base, stub) => {
    const response = await httpFetch(base, FOLLOW_UP_PATH);
    assert.equal(response.status, 401, 'the operator queue requires sign-in');
    assert.equal(stub.requests.length, 0, 'no unauthenticated request reaches the API');
  }));
