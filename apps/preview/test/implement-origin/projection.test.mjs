// The read-only projection and the resolution refusals the untrusted origin
// answers (origin separation §2; preview links §4).
//
// Every refusal is byte-identical to the one safe failure, the failing code
// lives only in the origin's log, and an over-shaped projection fails closed
// for every token — a contact channel, a suppression reason or a credential
// carried in a push never reaches a browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { safeFailureResponse, tokenSha256 } from '../../../../src/preview/preview-link-rules.mjs';
import { PREVIEW, REPO_ROOT, buildPreviewProjection, deviceHeaders } from '../../../../tests/helpers/m3-fixture.mjs';
import { httpFetch } from '../../../../tests/helpers/http-app.mjs';
import { validateProjection } from '../../src/implement-origin/projection-reader.mjs';
import { pruneProjection, refusals, updateProjection, withPreviewOrigin } from './support.mjs';

const LIVE = `/p/${PREVIEW.live_token}`;

test('the live link serves the same bytes on phone and desktop', () =>
  withPreviewOrigin(async ({ base }) => {
    const phone = await httpFetch(base, LIVE, { headers: deviceHeaders('phone') });
    const desktop = await httpFetch(base, LIVE, { headers: deviceHeaders('desktop') });
    assert.equal(phone.status, 200);
    assert.equal(desktop.status, 200);
    assert.equal(phone.text, desktop.text, 'the link is not a device-specific route');
  }));

test('every refused link answers one indistinguishable safe failure, with its code only in the log', () =>  withPreviewOrigin(async ({ base, log }) => {
    const cases = [
      ['revoked', PREVIEW.revoked_token, 'link_revoked'],
      ['superseded', PREVIEW.superseded_token, 'link_revoked'],
      ['expired', PREVIEW.expired_token, 'link_expired'],
      ['unknown', PREVIEW.unknown_token, 'unknown_token'],
      ['malformed', PREVIEW.malformed_token, 'malformed_token'],
      ['stale approval after issuance', PREVIEW.stale_approval_token, 'version_not_eligible'],
      ['suppressed after issuance', PREVIEW.suppressed_token, 'lead_suppressed'],
      ['hash mismatch', PREVIEW.hash_mismatch_token, 'hash_mismatch'],
    ];
    for (const [label, token, code] of cases) {
      const response = await httpFetch(base, `/p/${token}`, { headers: deviceHeaders('desktop') });
      assert.equal(response.status, safeFailureResponse().status, `${label}: status`);
      assert.equal(response.text, safeFailureResponse().html, `${label}: byte-identical safe failure`);
      assert.ok(!response.text.includes(token), `${label}: no token echo`);
      assert.ok(!response.text.includes(PREVIEW.business_name), `${label}: no business name`);
      assert.equal(response.headers.get('set-cookie'), null, `${label}: no cookie`);
      assert.equal(refusals(log).at(-1), code, `${label}: internal refusal ${code}`);
    }

    // The replacement link still resolves: revocation is not an outage.
    assert.equal((await httpFetch(base, LIVE)).status, 200);
  }));

test('revocation and expiry take effect on the next request (no cached snapshot)', () =>
  withPreviewOrigin(async ({ base, projectionPath }) => {
    assert.equal((await httpFetch(base, LIVE)).status, 200);
    const digest = tokenSha256(PREVIEW.live_token);
    updateProjection(projectionPath, (projection) => {
      const entry = projection.links.find((candidate) => candidate.link.token_sha256 === digest);
      entry.link.revoked_at = PREVIEW.now;
    });
    const revoked = await httpFetch(base, LIVE);
    assert.equal(revoked.status, safeFailureResponse().status, 'a revoke recorded after issuance dies on the next request');
    assert.equal(revoked.text, safeFailureResponse().html);
  }));

test('an over-shaped projection fails closed for every token, including the live one', () =>
  withPreviewOrigin(async ({ base, projectionPath, log }) => {
    updateProjection(projectionPath, (projection) => {
      projection.links[0].lead.contact_email = 'hello@example.invalid';
    });
    const served = await httpFetch(base, LIVE);
    assert.equal(served.status, safeFailureResponse().status);
    assert.equal(served.text, safeFailureResponse().html);
    assert.ok(refusals(log).includes('projection_overprivileged'), 'the projection was refused whole');
  }));

test('a missing projection fails closed: nothing resolves without the read-only snapshot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'origin-projection-'));
  const projectionPath = path.join(dir, 'absent.json');
  return withPreviewOrigin(async ({ base, log }) => {
    const response = await httpFetch(base, LIVE);
    assert.equal(response.status, safeFailureResponse().status);
    assert.equal(response.text, safeFailureResponse().html);
    assert.ok(refusals(log).includes('projection_unavailable'));
  }, { projectionPath }).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
});

test('a query string is not an issued link shape', () =>
  withPreviewOrigin(async ({ base, log }) => {
    const response = await httpFetch(base, `${LIVE}?utm_source=email`);
    assert.equal(response.status, safeFailureResponse().status);
    assert.equal(response.text, safeFailureResponse().html);
    assert.ok(refusals(log).includes('query_not_handled'));
  }));

test('the acceptance projection, published verbatim from stored link records, still serves the live link', () =>
  // tests/helpers/m3-fixture.mjs publishes the stored link records as-is. The
  // origin prunes the record envelope it may carry and refuses any part of it
  // that holds a value, so the live entry serves while the revoked and
  // superseded entries refuse themselves with the one safe failure.
  withPreviewOrigin(async ({ base, log }) => {
    const live = await httpFetch(base, LIVE, { headers: deviceHeaders('desktop') });
    assert.equal(live.status, 200, 'the acceptance projection serves its live link');
    const revoked = await httpFetch(base, `/p/${PREVIEW.revoked_token}`);
    assert.equal(revoked.status, safeFailureResponse().status);
    assert.equal(revoked.text, safeFailureResponse().html);
    assert.ok(refusals(log).includes('projection_overprivileged'),
      'a revocation identity in the entry is refused rather than held');
  }, { rawProjection: true }));

test('the contract\'s projection cases: every over-shaped entry refuses, the canonical one passes', () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'origin', 'origin-separation.json'), 'utf8'));
  const projection = buildPreviewProjection();
  const canonical = pruneProjection(projection);
  assert.equal(validateProjection(canonical).ok, true, 'the canonical §2 projection is accepted');
  assert.equal(validateProjection(canonical).entries[0].ok, true);

  for (const testCase of fixture.projection_cases.filter((entry) => entry.extra)) {
    const pertubed = structuredClone(canonical);
    for (const [section, fields] of Object.entries(testCase.extra)) {
      pertubed.links[0][section] = { ...pertubed.links[0][section], ...fields };
    }
    const verdict = validateProjection(pertubed);
    assert.equal(verdict.ok, true, `${testCase.name}: envelope still valid`);
    assert.equal(verdict.entries[0].ok, false, `${testCase.name}: entry refused`);
    assert.equal(verdict.entries[0].refusal, testCase.expected_refusal, `${testCase.name}: ${testCase.expected_refusal}`);
  }
});
