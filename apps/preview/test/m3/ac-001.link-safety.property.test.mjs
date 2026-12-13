// AC-001 acceptance properties — the preview-link rules behind the rendered
// page (workstream G, M3).
//
// The target rules already exist in src/preview/preview-link-rules.mjs and
// stay pinned by tests/preview-links-check.mjs. These properties generalize
// the acceptance behavior the serving slice must expose: every refusal shares
// one safe failure, issuance refuses guessable or ineligible links, and the
// served page carries the chrome without an active form or payment path.
//
// Each test carries a `skip` option naming the M3 preview serving slice. The
// implementing stream turns them on together with the HTTP suite.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  REFUSAL_CODES,
  issueLink,
  resolveLink,
  safeFailureResponse,
  tokenSha256,
  wrapServedPage,
  checkServedPage,
} from '../../../../src/preview/preview-link-rules.mjs';
import {
  checkActivityNotice,
  wrapWithActivityNotice,
} from '../../../../src/events/preview-activity-rules.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import {
  ARTIFACTS_ROOT,
  ELIGIBLE_VERSION,
  PREVIEW,
  buildLinkRecord,
  previewLinkRecord,
} from '../../../../tests/helpers/m3-fixture.mjs';

const SKIP_PREVIEW_RULES =
  'AC-001 awaits the M3 preview serving slice: these properties stand on the rules the route will call. '
  + 'Enable by removing this skip option when the preview app serves /p/{token}.';

const NOW = PREVIEW.now;
const LIVE = previewLinkRecord('live-link');
const SAFE_FAILURE = safeFailureResponse();

const tokenGen = gen.letters({
  min: 22,
  max: 64,
  alphabet: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-',
  name: 'urlSafeToken',
});

const revision = (link, overrides = {}) => ({ ...structuredClone(link), ...overrides });

test('AC-001 (property): revoked, expired, suppressed, ineligible and unverified links never resolve', { skip: SKIP_PREVIEW_RULES }, () => {
  forAll(
    'AC-001: every resolution refusal is a stable code, never a reason-bearing response',
    { seed: 20261213, cases: 120 },
    [tokenGen],
    (token) => {
      const link = buildLinkRecord({ token });
      const file = { path: 'index.html', sha256: 'a'.repeat(64) };
      const requests = [
        { method: 'POST', token, link },
        { method: 'GET', token, link: null },
        { method: 'GET', token, link: revision(link, { revoked_at: '2026-12-05T00:00:00.000Z' }) },
        { method: 'GET', token, link: revision(link, { expires_at: '2026-12-05T00:00:00.000Z' }) },
        { method: 'GET', token, link, version: { approval_state: 'rejected', qa_result: 'fail' } },
        { method: 'GET', token, link, suppressed: true },
        { method: 'GET', token, link, version: ELIGIBLE_VERSION, file_sha256: 'b'.repeat(64), manifest_sha256: file.sha256 },
      ];
      for (const request of requests) {
        const verdict = resolveLink({
          ...request,
          version: request.version ?? ELIGIBLE_VERSION,
          suppressed: request.suppressed ?? false,
          file_sha256: request.file_sha256 ?? file.sha256,
          manifest_sha256: request.manifest_sha256 ?? file.sha256,
        }, NOW);
        assert.equal(verdict.ok, false, `token ${token} must not resolve`);
        assert.ok(REFUSAL_CODES.includes(verdict.refusal), `unfrozen refusal ${verdict.refusal}`);
        assert.equal(verdict.html, undefined, 'the module never returns bytes for a refusal');
        assert.equal(verdict.headers, undefined, 'the module never returns serve headers for a refusal');
      }
      assert.deepEqual(safeFailureResponse(), SAFE_FAILURE, 'the safe failure is one constant answer');
    },
  );
});

test('AC-001 (property): a live eligible link resolves only while its bytes and manifest agree', { skip: SKIP_PREVIEW_RULES }, () => {
  forAll(
    'AC-001: hash equality, eligibility, expiry and revocation gate the serve independently',
    { seed: 20261214, cases: 120 },
    [tokenGen, gen.letters({ min: 64, max: 64, alphabet: 'abcdef0123456789', name: 'hex64' })],
    (token, digest) => {
      const link = buildLinkRecord({ token });
      const ok = resolveLink({
        method: 'GET',
        token,
        link,
        version: ELIGIBLE_VERSION,
        suppressed: false,
        file_sha256: digest,
        manifest_sha256: digest,
      }, NOW);
      assert.equal(ok.ok, true, 'a live eligible link with matching bytes resolves');

      const mismatched = resolveLink({
        method: 'GET',
        token,
        link,
        version: ELIGIBLE_VERSION,
        suppressed: false,
        file_sha256: digest,
        manifest_sha256: digest === 'f'.repeat(64) ? 'e'.repeat(64) : 'f'.repeat(64),
      }, NOW);
      assert.equal(mismatched.ok, false);
      assert.equal(mismatched.refusal, 'hash_mismatch');
    },
  );
});

test('AC-001 (property): issuance refuses guessable tokens, invalid expiry and ineligible versions', { skip: SKIP_PREVIEW_RULES }, () => {
  const identifiers = {
    workspace_id: PREVIEW.workspace_id,
    lead_ref: PREVIEW.lead_ref,
    artifact_id: PREVIEW.artifact_id,
    business_name: PREVIEW.business_name,
    city: PREVIEW.city,
  };

  forAll(
    'AC-001: a token carrying a business or city word is derived_token',
    { seed: 20261215, cases: 120 },
    [gen.letters({ min: 22, max: 40, alphabet: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', name: 'prefix' })],
    (prefix) => {
      const token = `${prefix}${PREVIEW.city.replace(/\s+/g, '').toUpperCase()}`;
      if (token.length > 64) return;
      const result = issueLink({
        token,
        identifiers,
        version: ELIGIBLE_VERSION,
        issued_at: LIVE.issued_at,
        expires_at: LIVE.expires_at,
      });
      assert.deepEqual(result, { ok: false, refusal: 'derived_token' });
    },
  );

  forAll(
    'AC-001: an expiry at or before issuance, beyond the TTL, or an ineligible version refuses',
    { seed: 20261216, cases: 160 },
    [tokenGen, gen.int(-90, 90), gen.bool()],
    (token, offsetDays, approved) => {
      const issuedAt = LIVE.issued_at;
      if (!approved) {
        // Isolate the eligibility guard: keep the expiry valid so the first
        // refusal is the version's, not an earlier expiry guard.
        const result = issueLink({
          token,
          identifiers,
          version: { approval_state: 'rejected', qa_result: 'fail' },
          issued_at: issuedAt,
          expires_at: new Date(Date.parse(issuedAt) + 10 * 86400000).toISOString(),
        });
        assert.deepEqual(result, { ok: false, refusal: 'version_not_eligible' });
        return;
      }
      const expiresAt = new Date(Date.parse(issuedAt) + offsetDays * 86400000).toISOString();
      const result = issueLink({
        token,
        identifiers,
        version: ELIGIBLE_VERSION,
        issued_at: issuedAt,
        expires_at: expiresAt,
      });
      if (offsetDays <= 0) {
        assert.deepEqual(result, { ok: false, refusal: 'invalid_expiry' });
        return;
      }
      if (offsetDays > 30) {
        assert.deepEqual(result, { ok: false, refusal: 'ttl_exceeds_max' });
        return;
      }
      assert.equal(result.ok, true, 'an eligible version within thirty days issues');
      assert.equal(result.record.token_sha256, tokenSha256(token));
    },
  );
});

test('AC-001 (property): the served page carries the unofficial chrome and no active business form', { skip: SKIP_PREVIEW_RULES }, () => {
  const pagePath = path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id, 'files', 'index.html');
  const delivered = fs.readFileSync(pagePath, 'utf8');

  const wrapped = wrapServedPage(delivered, { business_name: PREVIEW.business_name });
  assert.equal(wrapped.ok, true);
  const withNotice = wrapWithActivityNotice(wrapped.html);
  assert.equal(withNotice.ok, true);

  assert.equal(checkServedPage(withNotice.html).ok, true, 'the canonical served page passes its chrome rules');
  assert.equal(checkActivityNotice(withNotice.html).ok, true, 'the canonical served page carries the activity notice');
  assert.match(withNotice.html, /<meta\s+name="viewport"[^>]*width=device-width/i);

  const withoutBanner = withNotice.html.replace(/<div\b[^>]*id="unofficial-preview-banner"[^>]*>[\s\S]*?<\/div>/i, '');
  assert.equal(checkServedPage(withoutBanner).refusal, 'banner_missing');

  const withPostForm = withNotice.html.replace('</body>', '<form method="post"><input name="x"></form></body>');
  assert.equal(checkServedPage(withPostForm).refusal, 'form_method_post');

  const withPayment = withNotice.html.replace('</body>', '<a href="https://www.paypal.com/checkout">Pay</a></body>');
  assert.equal(checkServedPage(withPayment).refusal, 'payment_mechanism');

  const noticeWithLink = withNotice.html.replace(
    /(<div\b[^>]*id="preview-activity-notice"[^>]*>)([\s\S]*?)(<\/div>)/i,
    '$1$2<a href="https://evil.invalid">x</a>$3',
  );
  assert.equal(checkActivityNotice(noticeWithLink).refusal, 'activity_notice_not_text');
});
