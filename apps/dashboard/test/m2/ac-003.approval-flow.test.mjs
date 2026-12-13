// AC-003 acceptance tests — dashboard G3 approve / reject / regenerate.
//
// Acceptance line (milestone M2): "rejected output cannot be contacted".
// The dashboard is where a human makes the G3 decision; this suite proves it
// exposes the approve / reject / regenerate controls, attaches the signed-in
// operator as the reviewer, relays exactly one decision to the API, and
// offers no contact path on a rejected version. It never imports API code:
// a recording stub API stands in for the real service.
//
// The decision record and the reviewer rule are contracted
// (`GENERATION-APPROVAL.md` §2-§3) and are asserted as written. server.mjs does
// not register the G3 routes yet (wiring stream), so the suite mounts them.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { registerG3ApproveRoutes } from '../../src/g3-approve/routes.mjs';
import { startStubServer } from '../../../../tests/helpers/m2-fixture.mjs';

// No colon: Basic auth splits user:password at the first colon.
const OPERATOR = 'operator-fixture';
const PASSWORD = 'test-password';
const AUTH = { authorization: `Basic ${Buffer.from(`${OPERATOR}:${PASSWORD}`).toString('base64')}` };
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
  qa: { result: 'pass', checks: [{ id: 'navigation', result: 'pass' }] },
};
const REJECTED = {
  ...DRAFT,
  artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f',
  lineage_ordinal: 2,
  approval_state: 'rejected',
  qa: { result: 'fail', checks: [{ id: 'screenshot-quality', result: 'fail' }] },
};

const decisionOf = (record) => {
  const match = /^\/v1\/artifacts\/([^/]+)\/decisions$/.exec(record.path);
  return match ? match[1] : null;
};

async function withDashboard(run, { refuse = false } = {}) {
  const stub = await startStubServer((record) => {
    const artifactId = decisionOf(record);
    if (record.method === 'POST' && artifactId) {
      if (refuse) return { status: 409, json: { error: 'already_decided' } };
      return { status: 200, json: { artifact_id: artifactId, approval_state: 'approved', decision: record.body?.decision } };
    }
    if (record.method === 'GET' && record.path === '/v1/artifacts') {
      const queue = record.query.queue ?? 'pending';
      const artifacts = queue === 'pending' ? [DRAFT] : [DRAFT, REJECTED];
      return { status: 200, json: { artifacts } };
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
  // Mirrors server.mjs's own API client, which it does not export.
  const api = async (method, path, body) => {
    const response = await fetch(new URL(path, config.apiOrigin), {
      method,
      headers: { authorization: `Bearer ${config.apiToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  registerG3ApproveRoutes({ add: (method, path, handler) => app.router.add(method, path, handler), api, config });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  try {
    await run({ base, stub });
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

// Live today: the fixture credentials authenticate against the current
// dashboard, so an enabled suite cannot fail on 401 for the wrong reason.
test('AC-003: the fixture operator credentials sign in to the current dashboard', () => withDashboard(async ({ base }) => {
  assert.notEqual((await getPage(base, '/')).status, 401, 'the fixture credentials authenticate');
  const wrong = { authorization: `Basic ${Buffer.from(`${OPERATOR}:not-the-password`).toString('base64')}` };
  assert.equal((await getPage(base, '/', wrong)).status, 401, 'and a wrong password does not');
}));

test('AC-003: the pending queue lists QA-passed drafts and never a rejected version',() => withDashboard(async ({ base, stub }) => {
  const response = await getPage(base, '/artifacts?queue=pending');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes(DRAFT.artifact_id), 'the pending draft is listed');
  assert.ok(!html.includes(REJECTED.artifact_id), 'a rejected version is not in the pending queue');
  assert.equal(stub.requests[0].path, '/v1/artifacts');
}));

test('AC-003: an open draft offers approve, reject, regenerate and a preview, but no contact control',() => withDashboard(async ({ base }) => {
  const response = await getPage(base, `/artifact?artifact_id=${encodeURIComponent(DRAFT.artifact_id)}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /approve/i);
  assert.match(html, /reject/i);
  assert.match(html, /regenerate/i);
  assert.match(html, new RegExp(DRAFT.artifact_id));
  assert.match(html, /pass/i);
  // G3 reviews the preview: a link naming this version that the operator can open before deciding.
  assert.match(html, new RegExp(`<a[^>]+href="[^"]*${DRAFT.artifact_id}[^"]*"[^>]*>[^<]*preview`, 'i'), 'the draft links its preview');
  assert.ok(!/\/outreach|send now|contact now|publish now/i.test(html), 'the G3 page offers no contact or publish action');
}));

test('AC-003: a rejected version offers no approve control and no contact path',() => withDashboard(async ({ base }) => {
  const response = await getPage(base, `/artifact?artifact_id=${encodeURIComponent(REJECTED.artifact_id)}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /rejected/i);
  assert.ok(!/name="decision"\s+value="approve"/i.test(html), 'no approve control on a rejected version');
  assert.ok(!/\/outreach|send now|contact now|publish now/i.test(html), 'no contact path on a rejected version');
}));

test('AC-003: a decision relays one record with the session reviewer, ignoring a form-supplied reviewer',() => withDashboard(async ({ base, stub }) => {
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
}));

test('AC-003: an API refusal becomes one notice and is never retried',() => withDashboard(async ({ base, stub }) => {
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

test('AC-003: cross-origin and origin-less decisions are refused before the API is called',() => withDashboard(async ({ base, stub }) => {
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

test('AC-003: an unauthenticated operator is refused and the API is never called',() => withDashboard(async ({ base, stub }) => {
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
