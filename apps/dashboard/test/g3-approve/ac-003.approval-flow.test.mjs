// AC-003 (dashboard half) — G3 approve / reject / regenerate operator flow.
//
// The dashboard never imports API code (.seos/bans.json:
// apps-talk-over-http), so a recording stub API stands in and the tests
// assert what the dashboard actually sends: path, method, decision record
// and the session's reviewer, plus that nothing reaches the API on a refused
// request. The app is the real `createApp`; the slice is mounted exactly as
// the wiring stream will mount it.
//
// Acceptance line (milestone M2): "rejected output cannot be contacted".

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { registerG3ApproveRoutes } from '../../src/g3-approve/routes.mjs';
import { startStubServer } from '../../../../tests/helpers/m2-fixture.mjs';

const OPERATOR = 'operator-fixture';
const PASSWORD = 'test-password';
const AUTH = { authorization: `Basic ${Buffer.from(`${OPERATOR}:${PASSWORD}`).toString('base64')}` };
const DECIDED_AT = '2026-12-12T15:00:00.000Z';
const HASH = 'a'.repeat(64);
const DRAFT = {
  artifact_id: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b',
  workspace_id: '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41',
  lead_ref: 'mi:meadowline lawn care:hastings',
  template_id: 'landscaping',
  template_version: '1.0.0',
  lineage_ordinal: 1,
  approval_state: 'draft',
  bundle_zip_sha256: HASH,
  outreach_eligible: false,
  qa: { result: 'pass', checks: [{ id: 'navigation', result: 'pass' }] },
  decisions: [],
};
const REJECTED = {
  ...DRAFT,
  artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f',
  lineage_ordinal: 2,
  approval_state: 'rejected',
  qa: { result: 'fail', checks: [{ id: 'screenshot-quality', result: 'fail' }] },
  decisions: [{ decision: 'reject', reviewer: 'Dana H.', decided_at: DECIDED_AT, reason: 'Wrong city.' }],
};

const decisionOf = (record) => {
  const match = /^\/v1\/artifacts\/([^/]+)\/decisions$/.exec(record.path);
  return match ? decodeURIComponent(match[1]) : null;
};

async function withDashboard(run, { refuse = false } = {}) {
  const stub = await startStubServer((record) => {
    const artifactId = decisionOf(record);
    if (record.method === 'POST' && artifactId) {
      if (refuse) return { status: 409, json: { error: 'already_decided' } };
      return { status: 200, json: { artifact_id: artifactId, approval_state: 'approved', decision: record.body?.decision } };
    }
    if (record.method === 'GET' && record.path === '/v1/artifacts') {
      const artifacts = record.query.queue === 'pending' ? [DRAFT] : [DRAFT, REJECTED];
      return { status: 200, json: { artifacts } };
    }
    if (record.method === 'GET' && record.path.includes('/files/')) {
      return { status: 200, json: { preview: 'preview bytes for the artifact' } };
    }
    if (record.method === 'GET' && record.path.startsWith('/v1/artifacts/')) {
      const id = decodeURIComponent(record.path.split('/')[3] ?? '');
      return { status: 200, json: id === REJECTED.artifact_id ? REJECTED : DRAFT };
    }
    return { status: 404, json: { error: 'not_found' } };
  });

  const config = {
    host: '127.0.0.1',
    port: 0,
    apiOrigin: stub.base,
    apiToken: 'test-admin-token',
    user: OPERATOR,
    password: PASSWORD,
  };
  const app = createApp(config);
  const api = async (method, path, body) => {
    const response = await fetch(new URL(path, config.apiOrigin), {
      method,
      headers: {
        authorization: `Bearer ${config.apiToken}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  registerG3ApproveRoutes({
    add: (method, path, handler) => app.router.add(method, path, handler),
    api,
    config,
    now: () => DECIDED_AT,
  });

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  try {
    return await run({ base, stub });
  } finally {
    await app.close();
    await stub.close();
  }
}

const getPage = (base, pathname, headers = AUTH) => fetch(`${base}${pathname}`, { headers });

const postDecision = (base, form, headers = {}) => fetch(`${base}/artifact/decision`, {
  method: 'POST',
  redirect: 'manual',
  headers: {
    ...AUTH,
    'content-type': 'application/x-www-form-urlencoded',
    origin: base,
    ...headers,
  },
  body: new URLSearchParams(form),
});

test('AC-003: the fixture operator credentials sign in to the dashboard', () => withDashboard(async ({ base }) => {
  assert.notEqual((await getPage(base, '/artifacts')).status, 401);
  const wrong = { authorization: `Basic ${Buffer.from(`${OPERATOR}:not-the-password`).toString('base64')}` };
  assert.equal((await getPage(base, '/artifacts', wrong)).status, 401);
}));

test('AC-003: the pending queue lists QA-passed drafts and never a rejected version', () =>
  withDashboard(async ({ base, stub }) => {
    const response = await getPage(base, '/artifacts?queue=pending');
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(DRAFT.artifact_id), 'the pending draft is listed');
    assert.ok(!html.includes(REJECTED.artifact_id), 'a rejected version is not in the pending queue');
    assert.equal(stub.requests[0].path, '/v1/artifacts');
    assert.equal(stub.requests[0].query.queue, 'pending');
  }));

test('AC-003: an open draft offers approve, reject, regenerate and a preview, but no contact control', () =>
  withDashboard(async ({ base }) => {
    const response = await getPage(base, `/artifact?artifact_id=${encodeURIComponent(DRAFT.artifact_id)}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /approve/i);
    assert.match(html, /reject/i);
    assert.match(html, /regenerate/i);
    assert.match(html, new RegExp(DRAFT.artifact_id));
    assert.match(html, /pass/i, 'the QA result is visible');
    assert.match(html, new RegExp(`<a[^>]+href="[^"]*${DRAFT.artifact_id}[^"]*"[^>]*>[^<]*preview`, 'i'));
    assert.ok(!/\/outreach|send now|contact now|publish now/i.test(html), 'the G3 page offers no contact or publish action');
  }));

test('AC-003: a rejected version offers no approve control and no contact path', () =>
  withDashboard(async ({ base }) => {
    const response = await getPage(base, `/artifact?artifact_id=${encodeURIComponent(REJECTED.artifact_id)}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /rejected/i);
    assert.ok(!/name="decision"\s+value="approve"/i.test(html), 'no approve control on a rejected version');
    assert.ok(!/\/outreach|send now|contact now|publish now/i.test(html), 'no contact path on a rejected version');
  }));

test('AC-003: a decision relays one record with the session reviewer, ignoring a form-supplied reviewer', () =>
  withDashboard(async ({ base, stub }) => {
    const response = await postDecision(base, {
      artifact_id: DRAFT.artifact_id,
      decision: 'reject',
      reason: 'Wrong city in the footer contact block.',
      bundle_zip_sha256: HASH,
      reviewer: 'automation',
    });
    assert.equal(response.status, 303);
    assert.equal(stub.requests.length, 1, 'exactly one API call');
    const call = stub.requests[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.path, `/v1/artifacts/${DRAFT.artifact_id}/decisions`);
    assert.equal(call.body.decision, 'reject');
    assert.equal(call.body.reason, 'Wrong city in the footer contact block.');
    assert.equal(call.body.bundle_zip_sha256, HASH);
    assert.equal(call.body.reviewer, OPERATOR, 'the signed-in operator is the reviewer');
    assert.notEqual(call.body.reviewer, 'automation');
    assert.equal(call.body.decided_at, DECIDED_AT, 'the dashboard attaches its own durable instant');
  }));

test('AC-003: an API refusal becomes one notice and is never retried', () =>
  withDashboard(async ({ base, stub }) => {
    const response = await postDecision(base, {
      artifact_id: REJECTED.artifact_id,
      decision: 'approve',
      reason: 'Changed my mind.',
      bundle_zip_sha256: HASH,
    });
    assert.equal(response.status, 303);
    assert.match(decodeURIComponent(response.headers.get('location') ?? ''), /already_decided/);
    assert.equal(stub.requests.length, 1, 'a refusal is not retried');
  }, { refuse: true }));

test('AC-003: cross-origin and origin-less decisions are refused before the API is called', () =>
  withDashboard(async ({ base, stub }) => {
    const cross = await postDecision(base, { artifact_id: DRAFT.artifact_id, decision: 'approve' }, { origin: 'https://evil.example.invalid' });
    assert.equal(cross.status, 403);
    const originless = await fetch(`${base}/artifact/decision`, {
      method: 'POST',
      redirect: 'manual',
      headers: { ...AUTH, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ artifact_id: DRAFT.artifact_id, decision: 'approve' }),
    });
    assert.equal(originless.status, 403);
    assert.equal(stub.requests.length, 0, 'no refused decision reaches the API');
  }));

test('AC-003: an unauthenticated operator is refused and the API is never called', () =>
  withDashboard(async ({ base, stub }) => {
    assert.equal((await getPage(base, '/artifacts', {})).status, 401);
    assert.equal((await getPage(base, `/artifact?artifact_id=${encodeURIComponent(DRAFT.artifact_id)}`, {})).status, 401);
    const post = await fetch(`${base}/artifact/decision`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base },
      body: new URLSearchParams({ artifact_id: DRAFT.artifact_id, decision: 'approve' }),
    });
    assert.equal(post.status, 401);
    assert.equal(stub.requests.length, 0);
  }));

test('AC-003: a reject or regenerate without a reason never reaches the API', () =>
  withDashboard(async ({ base, stub }) => {
    for (const decision of ['reject', 'regenerate']) {
      const response = await postDecision(base, {
        artifact_id: DRAFT.artifact_id,
        decision,
        reason: '   ',
      });
      assert.equal(response.status, 303);
      assert.match(decodeURIComponent(response.headers.get('location') ?? ''), /reason_required/);
    }
    assert.equal(stub.requests.length, 0, 'the missing reason is refused at the gate UI');
  }));

test('AC-003: preview bytes are passed through with a sandboxed, non-sniffing response', () =>
  withDashboard(async ({ base, stub }) => {
    const response = await getPage(base, `/artifact/preview?artifact_id=${encodeURIComponent(DRAFT.artifact_id)}&path=index.html`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /preview bytes for the artifact/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.equal(stub.requests.length, 1);
    assert.equal(stub.requests[0].path, `/v1/artifacts/${DRAFT.artifact_id}/files/index.html`);
  }));

test('AC-003: a forced-substituted reviewer in the form cannot override the session', () =>
  withDashboard(async ({ base, stub }) => {
    const response = await postDecision(base, {
      artifact_id: DRAFT.artifact_id,
      decision: 'approve',
      bundle_zip_sha256: HASH,
      reviewer: 'bot',
    });
    assert.equal(response.status, 303);
    assert.equal(stub.requests.length, 1);
    assert.equal(stub.requests[0].body.reviewer, OPERATOR);
  }));
