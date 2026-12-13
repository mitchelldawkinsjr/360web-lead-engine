// The untrusted origin's restricted network capabilities and credential
// boundary (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §2 and §5).
//
// Egress is one read of the frozen version prefix; there is no outbound client,
// no write, no session, no cookie, and no credential an authenticated origin
// also holds. The source scan is part of the test: a future edit that adds a
// network client or a filesystem write to this origin fails here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALLOWED_METHODS,
  FORBIDDEN_EGRESS,
  ORIGIN_ENV_ALLOWLIST,
  assertOriginEnvironment,
  checkEgress,
  originCapabilities,
  presentedSessionCookie,
} from '../../src/implement-origin/capabilities.mjs';
import { createPreviewOrigin } from '../../src/implement-origin/origin.mjs';
import { safeFailureResponse } from '../../../../src/preview/preview-link-rules.mjs';
import { PREVIEW, deviceHeaders } from '../../../../tests/helpers/m3-fixture.mjs';
import { httpFetch } from '../../../../tests/helpers/http-app.mjs';
import { withPreviewOrigin } from './support.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '..', '..', 'src', 'implement-origin');

test('the capability record is the frozen restriction', () => {
  const capabilities = originCapabilities();
  assert.equal(capabilities.origin, 'preview');
  assert.equal(capabilities.trust_class, 'untrusted');
  assert.deepEqual(capabilities.methods, ['GET', 'HEAD']);
  assert.deepEqual(ALLOWED_METHODS, ['GET', 'HEAD']);
  assert.deepEqual(capabilities.writes, [], 'no write anywhere');
  assert.deepEqual(capabilities.sessions, [], 'no session accepted');
  assert.deepEqual(capabilities.cookies, { sets: false, accepts: false });
  assert.deepEqual(capabilities.egress, [{ kind: 'artifact-read', scope: '<artifact-root>/<artifact_id>/files' }]);
  assert.deepEqual(FORBIDDEN_EGRESS, ['control-plane-api', 'external-provider', 'public-internet', 'email']);
  assert.equal(capabilities.credentials.length, 1);
  assert.equal(capabilities.credentials[0].secret, false, 'the read-only artifact access is a local read, not a secret');
});

test('egress is exactly one artifact read inside the frozen version prefix', () => {
  assert.deepEqual(checkEgress({ kind: 'artifact-read', artifactId: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', path: 'index.html' }), {
    ok: true,
    kind: 'artifact-read',
    artifactId: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b',
    path: 'index.html',
  });
  for (const kind of FORBIDDEN_EGRESS) {
    assert.deepEqual(checkEgress({ kind, artifactId: 'a', path: 'index.html' }), { ok: false, refusal: 'egress_not_permitted' }, kind);
  }
  for (const target of ['/etc/passwd', '..\\secret', '../manifest.json', '']) {
    assert.deepEqual(checkEgress({ kind: 'artifact-read', artifactId: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', path: target }),
      { ok: false, refusal: 'egress_not_permitted' }, target);
  }
  assert.equal(checkEgress({ kind: 'artifact-read', artifactId: '../escape', path: 'index.html' }).ok, false);
});

test('another origin\'s session cookie is refused at the edge; an unrelated cookie is ignored', () =>
  withPreviewOrigin(async ({ base }) => {
    for (const cookie of ['__Host-operator=abc; theme=dark', '__Host-ownerclaim=abc', 'owner_claim_session=abc', 'sid=abc']) {
      const response = await httpFetch(base, `/p/${PREVIEW.live_token}`, {
        headers: { cookie, ...deviceHeaders('desktop') },
      });
      assert.equal(response.status, safeFailureResponse().status, `${cookie}: refused`);
      assert.equal(response.text, safeFailureResponse().html, `${cookie}: safe failure`);
      assert.equal(response.headers.get('set-cookie'), null, `${cookie}: never echoed as a cookie`);
    }

    const unrelated = await httpFetch(base, `/p/${PREVIEW.live_token}`, {
      headers: { cookie: 'theme=dark', ...deviceHeaders('desktop') },
    });
    assert.equal(unrelated.status, 200, 'a cookie this origin never set does not gate the public route');
    assert.equal(unrelated.headers.get('set-cookie'), null);

    assert.equal(presentedSessionCookie('theme=dark; __Host-operator=abc'), '__Host-operator');
    assert.equal(presentedSessionCookie(undefined), null);
  }));

test('the boot environment boundary refuses a credential the authenticated origins keep', () => {
  const clean = { HOST: '127.0.0.1', PORT: '8789', PREVIEW_PROJECTION_FILE: '/tmp/p.json', PREVIEW_ARTIFACT_ROOT: '/tmp/a' };
  assert.deepEqual(assertOriginEnvironment({ ...clean, PATH: '/usr/bin' }), { ok: true });

  for (const key of ['SESSION_SIGNING_KEY', 'LO_TICKET_KEY', 'GMAIL_REFRESH_TOKEN', 'API_TOKEN_SECRET', 'PROVIDER_PRIVATE_KEY', 'INGEST_PASSWORD']) {
    const verdict = assertOriginEnvironment({ ...clean, [key]: 'value' });
    assert.equal(verdict.ok, false, `${key} must never reach the untrusted origin`);
    assert.equal(verdict.refusal, 'credential_shared_with_authenticated_origin');
    assert.equal(verdict.key, key);
  }

  const shared = assertOriginEnvironment(
    { ...clean, PREVIEW_ARTIFACT_ROOT: 'shared-secret-value' },
    { authenticatedSecretValues: ['shared-secret-value'] },
  );
  assert.deepEqual(shared, { ok: false, refusal: 'credential_shared_with_authenticated_origin', key: 'PREVIEW_ARTIFACT_ROOT' });

  assert.throws(() => createPreviewOrigin({
    projectionFile: '/tmp/p.json',
    artifactRoot: '/tmp/a',
    env: { ...clean, SESSION_SIGNING_KEY: 'value' },
  }), /credential_shared_with_authenticated_origin/);
  assert.ok(ORIGIN_ENV_ALLOWLIST.includes('PREVIEW_PROJECTION_FILE'));
});

test('the origin source holds no network client, no filesystem write and no process spawn', () => {
  const modules = ['origin.mjs', 'sandbox.mjs', 'asset-gate.mjs', 'projection-reader.mjs', 'capabilities.mjs'];
  const forbidden = [
    /\bfetch\s*\(/,
    /node:https/,
    /node:net/,
    /node:dgram/,
    /node:child_process/,
    /http\.request/,
    /writeFile|appendFile|mkdir|unlink|rmSync|createWriteStream/,
    /child_process|spawn\s*\(/,
    /sqlite/i,
  ];
  for (const file of modules) {
    const source = fs.readFileSync(path.join(SRC, file), 'utf8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(source, pattern, `${file} must not carry ${pattern}`);
    }
  }
});
