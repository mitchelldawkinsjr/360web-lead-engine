// AC-001 acceptance tests — the preview link on phone and desktop, and the
// one safe failure every refused link answers.
//
// Acceptance line (milestone M3): "preview link works on phone/desktop,
// revoked previews fail safely".
//
// Surface: the preview app's public HTTP origin, started through
// `createApp(loadConfig(env))` on an ephemeral port. The projection and
// artifact-root knobs below are declared expectations: the preview links
// contract leaves the projection transport open, so the serving slice may
// carry the read-only projection by any mechanism; adjust this header and
// test/m3/README.md first if the landed shape differs, then enable.
//
// SKIP option: awaiting the M3 preview serving slice. Once it lands, remove
// the `skip` option on each test; the assertions are contract behavior
// (preview links §4/§5, origin separation §4/§5) and are not adjustable here.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import {
  FULL_PREVIEW_HEADERS,
  PREVIEW_CSP,
} from '../../../../src/origin/origin-separation-rules.mjs';
import {
  PREVIEW_CHROME,
  ROBOTS_TXT,
  SERVE_HEADERS,
  safeFailureResponse,
} from '../../../../src/preview/preview-link-rules.mjs';
import {
  PREVIEW,
  createPreviewFixtureDir,
  deviceHeaders,
  previewConfigEnv,
} from '../../../../tests/helpers/m3-fixture.mjs';
import { httpFetch, withHttpApp } from '../../../../tests/helpers/http-app.mjs';

const SKIP_PREVIEW_SERVE =
  'AC-001 awaits the M3 preview serving slice (opaque link resolution and the serve-time chrome): '
  + 'the preview app has no /p/{token} route yet. Enable by removing this skip option once it lands; '
  + 'adjust the declared projection and artifact-root knobs here first if the preview contract differs.';

async function withPreviewApp(run) {
  const fixture = createPreviewFixtureDir();
  try {
    const app = createApp(loadConfig(previewConfigEnv(fixture)));
    return await withHttpApp(app, (base) => run(base, fixture));
  } finally {
    fixture.cleanup();
  }
}

function assertSafeFailure(response, expected, label) {
  assert.equal(response.status, expected.status, `${label}: status`);
  assert.equal(response.text, expected.html, `${label}: byte-identical safe-failure page`);
  for (const [name, value] of Object.entries({ ...expected.headers, ...FULL_PREVIEW_HEADERS })) {
    assert.equal(response.headers.get(name.toLowerCase()), value, `${label}: ${name}`);
  }
  assert.equal(response.headers.get('set-cookie'), null, `${label}: no cookie on the untrusted origin`);
  assert.ok(!response.text.includes(PREVIEW.business_name), `${label}: no business name`);
}

test('AC-001: a live preview link serves the concept page on phone and desktop', { skip: SKIP_PREVIEW_SERVE }, async () => {
  await withPreviewApp(async (base) => {
    const phone = await httpFetch(base, `/p/${PREVIEW.live_token}`, { headers: deviceHeaders('phone') });
    const desktop = await httpFetch(base, `/p/${PREVIEW.live_token}`, { headers: deviceHeaders('desktop') });

    for (const [label, response] of [['phone', phone], ['desktop', desktop]]) {
      assert.equal(response.status, 200, `${label}: the live link resolves`);
      assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i, `${label}: HTML`);
      assert.match(response.text, /<meta\s+name="viewport"[^>]*width=device-width/i, `${label}: viewport meta`);
      assert.ok(response.text.includes('id="unofficial-preview-banner"'), `${label}: unofficial banner`);
      assert.ok(response.text.includes('id="preview-activity-notice"'), `${label}: activity notice`);
      assert.ok(response.text.includes('<meta name="robots" content="noindex, noarchive">'), `${label}: robots meta`);
      assert.doesNotMatch(response.text, /<form\b[^>]*\bmethod\s*=\s*["']?\s*post/i, `${label}: no POST form`);
      assert.doesNotMatch(response.text, /paypal\.com|stripe\.com|venmo\.com|cash\.app|squareup\.com/i, `${label}: no payment mechanism`);
      assert.equal(response.headers.get('set-cookie'), null, `${label}: no cookie`);
      assert.equal(response.headers.get('content-security-policy'), PREVIEW_CSP, `${label}: frozen CSP`);
      for (const [name, value] of Object.entries({ ...SERVE_HEADERS, ...FULL_PREVIEW_HEADERS })) {
        assert.equal(response.headers.get(name.toLowerCase()), value, `${label}: ${name}`);
      }
    }

    // A phone and a desktop receive the same page: the link is not a
    // device-specific route, and the viewport meta is what makes it render
    // on both. No user agent is persisted by the served page.
    assert.equal(phone.text, desktop.text, 'the served bytes are device-independent');

    const robots = await httpFetch(base, '/robots.txt');
    assert.equal(robots.status, 200, 'robots.txt exists at the origin root');
    assert.equal(robots.text, ROBOTS_TXT, 'robots.txt is disallow-all');
  });
});

test('AC-001: every refused preview answers the one indistinguishable safe failure', { skip: SKIP_PREVIEW_SERVE }, async () => {
  await withPreviewApp(async (base) => {
    const expected = safeFailureResponse();
    const refused = [
      ['revoked', PREVIEW.revoked_token],
      ['superseded', PREVIEW.superseded_token],
      ['expired', PREVIEW.expired_token],
      ['unknown', PREVIEW.unknown_token],
      ['malformed', PREVIEW.malformed_token],
      ['stale approval after issuance', PREVIEW.stale_approval_token],
      ['suppressed after issuance', PREVIEW.suppressed_token],
      ['hash mismatch', PREVIEW.hash_mismatch_token],
    ];

    for (const [label, token] of refused) {
      const response = await httpFetch(base, `/p/${token}`, { headers: deviceHeaders('desktop') });
      assertSafeFailure(response, expected, label);
      assert.ok(!response.text.includes(token), `${label}: no token echo`);
      assert.ok(!response.text.includes('revoked'), `${label}: no refusal reason`);
      assert.ok(!response.text.includes(PREVIEW.business_name), `${label}: no business name`);
    }

    // A revoked link stays dead through an explicit rotation: the replaced
    // link fails and the replacement resolves, so revocation is not a global
    // outage and supersession is not a resurrection.
    const replacement = await httpFetch(base, `/p/${PREVIEW.live_token}`, { headers: deviceHeaders('desktop') });
    assert.equal(replacement.status, 200, 'the replacement link still resolves');

    // The origin handles no form or payment method: POST receives the same
    // safe failure as a dead token, never a handler.
    const post = await httpFetch(base, `/p/${PREVIEW.live_token}`, { method: 'POST', body: { claim: true } });
    assertSafeFailure(post, expected, 'POST');
    assert.equal(post.text, expected.html, 'the safe failure is identical for a wrong method');
  });
});

test('AC-001: the safe-failure page carries no banner or business name', { skip: SKIP_PREVIEW_SERVE }, async () => {
  await withPreviewApp(async (base) => {
    const response = await httpFetch(base, `/p/${PREVIEW.unknown_token}`);
    const expected = safeFailureResponse();
    assertSafeFailure(response, expected, 'unknown token');
    assert.ok(!response.text.includes(PREVIEW_CHROME.bannerHtml.slice(0, 40)), 'no preview banner on the failure page');
    assert.ok(!response.text.includes('preview-activity-notice'), 'no activity notice on the failure page');
    assert.match(response.text, /This preview link is not available\./, 'the frozen failure sentence');
  });
});
