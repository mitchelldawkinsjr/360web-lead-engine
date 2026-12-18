import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SESSION_COOKIE, createSessionStore } from '../../src/owner-session/session.mjs';

const KEY = '0f'.repeat(32);
const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const GRANT = Object.freeze({
  workspace_id: '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41',
  lead_ref: 'lead_fixture',
  artifact_id: 'fixture-artifact',
  bundle_sha256: 'b'.repeat(64),
  claim_id: `claim_${'c'.repeat(20)}`,
  owner_ref: `ovr_${'d'.repeat(20)}`,
  exp: NOW / 1000 + 3600,
  business_name: 'Fictional Bakery',
});

function store(nowMs = NOW, key = KEY) {
  return createSessionStore({ sessionKeyHex: key, now: () => new Date(nowMs).toISOString() });
}
const request = (setCookie) => ({ headers: { cookie: setCookie.split(';')[0] } });

test('the session cookie is host-only, Secure, HttpOnly, SameSite=Lax and ends with the claim', () => {
  const header = store().open(GRANT);
  const parts = header.split('; ');
  assert.ok(parts[0].startsWith(`${SESSION_COOKIE}=`));
  assert.ok(SESSION_COOKIE.startsWith('__Host-'));
  for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Max-Age=3600']) {
    assert.ok(parts.includes(attribute), attribute);
  }
  assert.ok(!/domain=/i.test(header), 'no Domain attribute');
  assert.ok(!header.includes(GRANT.owner_ref) && !header.includes(GRANT.lead_ref), 'the binding is sealed, not readable');
});

test('a sealed session reads back with a session-bound CSRF token', () => {
  const sessions = store();
  const first = sessions.read(request(sessions.open(GRANT)));
  const second = sessions.read(request(sessions.open(GRANT)));
  assert.equal(first.claim_id, GRANT.claim_id);
  assert.equal(first.owner_ref, GRANT.owner_ref);
  assert.equal(first.business_name, 'Fictional Bakery');
  assert.ok(sessions.csrfMatches(first, first.csrf_token));
  assert.ok(!sessions.csrfMatches(first, second.csrf_token), 'another session\'s token does not match');
  assert.ok(!sessions.csrfMatches(first, undefined));
});

test('a tampered, foreign-key, expired or missing cookie is no session', () => {
  const sessions = store();
  const header = sessions.open(GRANT);
  const value = header.split(';')[0].split('=')[1];
  const flipped = `${value.slice(0, 20)}${value[20] === 'A' ? 'B' : 'A'}${value.slice(21)}`;
  assert.equal(sessions.read({ headers: { cookie: `${SESSION_COOKIE}=${flipped}` } }), null);
  assert.equal(store(NOW, '1e'.repeat(32)).read(request(header)), null, 'another key cannot open it');
  assert.equal(store(NOW + 3600 * 1000).read(request(header)), null, 'it ends with the claim');
  assert.equal(sessions.read({ headers: {} }), null);
  assert.equal(sessions.read({ headers: { cookie: `${SESSION_COOKIE}=not-a-session` } }), null);
});

test('a grant missing its binding never opens a session', () => {
  const { owner_ref: _omit, ...partial } = GRANT;
  assert.throws(() => store().open(partial), /owner_ref/);
  assert.match(store().clear(), /Max-Age=0/);
});
