// The authenticated origins' provisioning and credential boundary
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §1 and §5).
//
// The preview process gets exactly the allowlisted settings, never a copy of
// the API's environment; no credential value serves two origins; and a session
// cookie exists only for the origin that owns that session kind, in the frozen
// Host-only/Secure/HttpOnly/SameSite shape. The preview origin gets none.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SESSION_BY_ORIGIN,
  SESSION_SAMESITE,
  checkAuthenticatedCookie,
  checkSessionScope,
} from '../../../../src/origin/origin-separation-rules.mjs';
import {
  AUTHENTICATED_SECRET_NAME_PATTERN,
  PREVIEW_ORIGIN_CREDENTIALS,
  PREVIEW_ORIGIN_ENV_ALLOWLIST,
  assertNoCredentialServesTwoOrigins,
  issueSessionCookie,
  previewOriginEnvironment,
  sessionCookieName,
  sameSiteForSession,
} from '../../src/implement-origin/origin-env.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('the preview environment is built from the allowlist, never from the API environment', () => {
  const built = previewOriginEnvironment({
    host: '127.0.0.1',
    port: 8789,
    projectionFile: '/srv/360web/preview/projection.json',
    artifactRoot: '/srv/360web/artifacts',
    now: '2026-12-06T12:00:00.000Z',
  });
  assert.equal(built.ok, true);
  assert.deepEqual(Object.keys(built.env).sort(), [...PREVIEW_ORIGIN_ENV_ALLOWLIST].sort());
  assert.equal(built.env.PORT, '8789');
  assert.equal(built.env.PREVIEW_NOW, '2026-12-06T12:00:00.000Z');

  // The API's own environment is never an input: the module does not read it.
  const source = fs.readFileSync(path.join(HERE, '..', '..', 'src', 'implement-origin', 'origin-env.mjs'), 'utf8');
  assert.doesNotMatch(source, /process\.env/, 'provisioning never copies the authenticated environment');

  const partial = previewOriginEnvironment({ projectionFile: '/p.json' });
  assert.deepEqual(partial.env, { PREVIEW_PROJECTION_FILE: '/p.json' }, 'undefined settings are omitted, not stringified');
});

test('no credential value serves two origins', () => {
  const shared = assertNoCredentialServesTwoOrigins({
    authenticatedSecrets: ['owner-session-signing-key', 'gmail-refresh-token'],
    previewEnv: { HOST: '127.0.0.1', PREVIEW_ARTIFACT_ROOT: 'gmail-refresh-token' },
  });
  assert.deepEqual(shared, {
    ok: false,
    refusal: 'credential_shared_with_authenticated_origin',
    key: 'PREVIEW_ARTIFACT_ROOT',
  });

  assert.deepEqual(assertNoCredentialServesTwoOrigins({
    authenticatedSecrets: ['owner-session-signing-key'],
    previewEnv: { HOST: '127.0.0.1', PREVIEW_PROJECTION_FILE: '/p.json' },
  }), { ok: true });

  // The untrusted origin's one credential is a local read, not a secret.
  assert.deepEqual(PREVIEW_ORIGIN_CREDENTIALS, [{ name: 'artifact-store-read-only', kind: 'filesystem-read', secret: false }]);
  assert.equal(PREVIEW_ORIGIN_CREDENTIALS.some((credential) => credential.secret), false);
});

test('a session cookie exists only on the origin that owns the session kind', () => {
  for (const [origin, session] of [['admin-api', 'operator'], ['claim', 'owner-claim']]) {
    const issued = issueSessionCookie({ origin, session, value: 'fictional-session-value' });
    assert.equal(issued.ok, true, `${origin}: issued`);
    assert.equal(issued.name, sessionCookieName(session));
    assert.match(issued.header, /; Secure;/);
    assert.match(issued.header, /; HttpOnly;/);
    assert.doesNotMatch(issued.header, /Domain=/i, 'never domain-scoped');
    assert.equal(issued.attributes.samesite, SESSION_SAMESITE[session]);
    assert.equal(issued.attributes.host_only, true);
    if (session === 'operator') assert.match(issued.header, /SameSite=Strict$/);
    else assert.match(issued.header, /SameSite=Lax$/);

    // The frozen contract gate accepts the shape this module hands back.
    const verdict = checkAuthenticatedCookie({
      origin,
      cookie: {
        name: issued.name,
        domain_attribute: null,
        secure: issued.attributes.secure,
        http_only: issued.attributes.http_only,
        samesite: issued.attributes.samesite,
      },
    });
    assert.equal(verdict.ok, true, `${origin}: passes the contract's attribute gate`);
  }

  // Wrong origin, wrong kind, and the untrusted origin: no cookie at all.
  for (const attempt of [
    { origin: 'claim', session: 'operator' },
    { origin: 'admin-api', session: 'owner-claim' },
    { origin: 'preview', session: 'operator' },
    { origin: 'preview', session: 'owner-claim' },
    { origin: 'preview', session: null },
  ]) {
    assert.deepEqual(issueSessionCookie({ ...attempt, value: 'fictional' }),
      { ok: false, refusal: 'session_wrong_origin' }, JSON.stringify(attempt));
  }

  // A value that would break the cookie grammar is refused, not escaped.
  assert.deepEqual(issueSessionCookie({ origin: 'admin-api', session: 'operator', value: 'a b' }),
    { ok: false, refusal: 'session_wrong_origin' });
  assert.equal(issueSessionCookie({ origin: 'admin-api', session: 'operator' }).ok, false);
  assert.equal(sessionCookieName('nope'), null);
  assert.equal(sameSiteForSession('nope'), null);
});

test('the frozen per-origin session table is what the boundary implements', () => {
  for (const [origin, session] of Object.entries(SESSION_BY_ORIGIN)) {
    assert.equal(checkSessionScope({ origin, session }).ok, true, `${origin}: ${session}`);
    assert.equal(issueSessionCookie({ origin, session, value: 'fictional' }).ok, session !== null, `${origin}: cookie only for its own kind`);
  }
  assert.equal(AUTHENTICATED_SECRET_NAME_PATTERN.test('SESSION_SIGNING_KEY'), true);
  assert.equal(AUTHENTICATED_SECRET_NAME_PATTERN.test('HOST'), false);
});
