import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../../src/server.mjs';

// The dashboard never imports API code, so these tests stand up a stub API
// that answers like the real one and records what the dashboard sent.

const LEAD_ID = 'mi:demo lawn care:caledonia'; // fictional fixture lead
const AUTH = { authorization: `Basic ${Buffer.from('op:test-password').toString('base64')}` };
const DETAIL = {
  lead: { lead_id: LEAD_ID, business_name: 'Demo <Lawn> Care', state: 'needs_review', opportunity_score: 100, engagement_score: null },
  evidence: [{ kind: 'research_link', observed: 'Demo Lawn Care opens', source_url: 'https://example.invalid/r', observed_at: 't', note: '' }],
  timeline: [{ from_state: null, to_state: 'needs_review', actor: 'n8n:02-research', reason: 'v1 qualification', occurred_at: 't' }],
  suppression: [],
  allowed_next_transitions: ['hold', 'review', 'suppressed'],
};

async function withStack(run) {
  const seen = [];
  const stub = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const url = new URL(req.url, 'http://stub');
      let status = 200;
      let body;
      if (url.pathname === '/v1/leads') body = { page: 1, page_size: 200, leads: [{ ...DETAIL.lead, city: 'Caledonia', industry: 'lawn care', segment: 'no_site', website_status: 'unknown', suppression_reasons: ['complaint'], updated_at: 't' }] };
      else if (url.pathname === '/v1/lead') body = DETAIL;
      else if (url.pathname === '/v1/lead/transitions') [status, body] = [409, { error: 'transition_not_allowed', from_state: 'needs_review', to_state: 'sent' }];
      else body = { action: 'recorded' };
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const app = createApp({ host: '127.0.0.1', port: 0, apiOrigin: `http://127.0.0.1:${stub.address().port}`, apiToken: 'test-admin-token', user: 'op', password: 'test-password' });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  try {
    await run({ base, seen });
  } finally {
    await app.close();
    await new Promise((r) => stub.close(r));
  }
}

const post = (base, path, form, headers = {}) => fetch(base + path, {
  method: 'POST', redirect: 'manual', headers: { ...AUTH, 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(form),
});

test('the queue page lists leads from the API, escaped, with suppression flagged', () =>
  withStack(async ({ base, seen }) => {
    const res = await fetch(`${base}/?queue=needs_review`, { headers: AUTH });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
    const html = await res.text();
    assert.match(html, /Demo &#60;Lawn&#62; Care/);
    assert.ok(!html.includes('<Lawn>'), 'API values are escaped');
    assert.match(html, /suppressed: complaint/);
    assert.equal(seen[0].url, '/v1/leads?state=needs_review&page_size=200');
    assert.equal(seen[0].auth, 'Bearer test-admin-token');
    assert.equal((await fetch(`${base}/?queue=nope`, { headers: AUTH })).status, 400);
  }));

test('the lead page shows facts, timeline, evidence and only the allowed transitions', () =>
  withStack(async ({ base }) => {
    const html = await (await fetch(`${base}/lead?lead_id=${encodeURIComponent(LEAD_ID)}`, { headers: AUTH })).text();
    for (const s of ['hold', 'review', 'suppressed']) assert.match(html, new RegExp(`<option>${s}</option>`));
    assert.match(html, /engagement_score<\/th><td>null/);
    assert.match(html, /\(created\)/);
    assert.match(html, /Demo Lawn Care opens/);
  }));

test('a qualification post is forwarded to the API and the refusal comes back as a notice', () =>
  withStack(async ({ base, seen }) => {
    const res = await post(base, '/lead/transition', { lead_id: LEAD_ID, to_state: 'sent', reason: 'try' }, { origin: base });
    assert.equal(res.status, 303);
    assert.match(decodeURIComponent(res.headers.get('location')), /notice=Refused: transition_not_allowed \(needs_review → sent\)/);
    assert.deepEqual(seen.at(-1).body, { lead_id: LEAD_ID, to_state: 'sent', reason: 'try' });
  }));

test('a suppression post is forwarded to the API', () =>
  withStack(async ({ base, seen }) => {
    const res = await post(base, '/lead/suppress', { lead_id: LEAD_ID, reason: 'reply_opt_out', note: '' }, { origin: base });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), `/lead?lead_id=${encodeURIComponent(LEAD_ID)}`);
    assert.deepEqual(seen.at(-1), { method: 'POST', url: '/v1/suppression', auth: 'Bearer test-admin-token', body: { lead_id: LEAD_ID, reason: 'reply_opt_out', note: '' } });
  }));

test('cross-origin or origin-less posts are refused before reaching the API', () =>
  withStack(async ({ base, seen }) => {
    assert.equal((await post(base, '/lead/transition', { lead_id: LEAD_ID }, { origin: 'https://evil.example.invalid' })).status, 403);
    assert.equal((await post(base, '/lead/suppress', { lead_id: LEAD_ID })).status, 403);
    assert.equal(seen.length, 0);
  }));
