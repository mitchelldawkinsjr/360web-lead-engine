// The serve sandbox: the byte-frozen CSP and header set on every response,
// every response cookie-free, and the one safe failure carrying the same set.
//
// docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §4 and §5.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FULL_PREVIEW_HEADERS,
  PREVIEW_CSP,
  checkUntrustedResponse,
} from '../../../../src/origin/origin-separation-rules.mjs';
import {
  ROBOTS_TXT,
  safeFailureResponse,
} from '../../../../src/preview/preview-link-rules.mjs';
import { ACTIVITY_NOTICE_ID, ACTIVITY_NOTICE_MARKERS } from '../../../../src/events/preview-activity-rules.mjs';
import { PREVIEW, deviceHeaders } from '../../../../tests/helpers/m3-fixture.mjs';
import { httpFetch } from '../../../../tests/helpers/http-app.mjs';
import { finalizeResponse, sandboxHeaders } from '../../src/implement-origin/sandbox.mjs';
import { withPreviewOrigin } from './support.mjs';

const LIVE = `/p/${PREVIEW.live_token}`;

function assertSandboxHeaders(response, label) {
  for (const [name, value] of Object.entries(FULL_PREVIEW_HEADERS)) {
    assert.equal(response.headers.get(name.toLowerCase()), value, `${label}: ${name} is the frozen value`);
  }
  assert.equal(response.headers.get('content-security-policy'), PREVIEW_CSP, `${label}: CSP byte-equal`);
  assert.equal(response.headers.get('set-cookie'), null, `${label}: no cookie on the untrusted origin`);
}

test('every response the origin sends carries the byte-frozen sandbox set', () =>
  withPreviewOrigin(async ({ base }) => {
    const responses = [
      ['live page', await httpFetch(base, LIVE, { headers: deviceHeaders('phone') }), 200],
      ['robots.txt', await httpFetch(base, '/robots.txt'), 200],
      ['served asset', await httpFetch(base, `${LIVE}/css/site.css`), 200],
      ['unknown token', await httpFetch(base, `/p/${PREVIEW.unknown_token}`), 404],
      ['unknown path', await httpFetch(base, '/no-such-route'), 404],
      ['wrong method', await httpFetch(base, LIVE, { method: 'POST', body: { claim: true } }), 404],
      ['HEAD page', await httpFetch(base, LIVE, { method: 'HEAD' }), 200],
    ];
    for (const [label, response, status] of responses) {
      assert.equal(response.status, status, `${label}: status`);
      assertSandboxHeaders(response, label);
    }

    // HEAD answers with the same headers and no body (contract §2 fixture case).
    const head = responses[6][1];
    assert.equal(head.text, '', 'HEAD sends no body');
    assert.ok(Number(head.headers.get('content-length')) > 0, 'HEAD still advertises the page length');

    // robots.txt is the preview contract's frozen file, never a directory.
    assert.equal(responses[1][1].text, ROBOTS_TXT);
    assert.match(responses[1][1].headers.get('content-type') ?? '', /^text\/plain\b/);
  }));

test('a served page carries the preview chrome and the activity notice; the safe failure carries neither', () =>
  withPreviewOrigin(async ({ base }) => {
    const page = await httpFetch(base, LIVE, { headers: deviceHeaders('desktop') });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') ?? '', /^text\/html\b/);
    assert.ok(page.text.includes(`id="unofficial-preview-banner"`), 'the unofficial banner is serve-time chrome');
    assert.ok(page.text.includes(`id="${ACTIVITY_NOTICE_ID}"`), 'the activity notice is serve-time chrome');
    assert.ok(page.text.includes('<meta name="robots" content="noindex, noarchive">'), 'robots meta');
    assert.ok(page.text.includes('<meta name="viewport" content="width=device-width, initial-scale=1">'), 'viewport meta');
    assert.doesNotMatch(page.text, /<form\b[^>]*\bmethod\s*=\s*["']?\s*post/i, 'no POST form');
    assert.doesNotMatch(page.text, /paypal\.com|stripe\.com|venmo\.com|cash\.app|squareup\.com/i, 'no payment mechanism');
    assert.ok(!page.text.includes('id="claim-portal-chrome"'), 'no claim chrome on the preview origin');
    for (const marker of ACTIVITY_NOTICE_MARKERS) {
      assert.ok(page.text.toLowerCase().includes(marker), `notice marker: ${marker}`);
    }

    const failure = await httpFetch(base, `/p/${PREVIEW.unknown_token}`);
    assert.equal(failure.status, safeFailureResponse().status);
    assert.equal(failure.text, safeFailureResponse().html, 'the frozen safe-failure page');
    assert.ok(!failure.text.includes('unofficial-preview-banner'), 'no banner on the failure page');
    assert.ok(!failure.text.includes(ACTIVITY_NOTICE_ID), 'no notice on the failure page');
    assert.ok(!failure.text.includes(PREVIEW.business_name), 'no business name on the failure page');
  }));

test('the response gate refuses a cookie, a loosened CSP, tracking and claim chrome', () => {
  const base = { method: 'GET', contentType: 'text/html; charset=utf-8', body: '<p>ok</p>', policyContent: '<p>ok</p>' };

  const clean = finalizeResponse(base);
  assert.equal(clean.ok, true);
  assert.equal(clean.headers['Content-Security-Policy'], PREVIEW_CSP);
  assert.equal(clean.headers['Content-Type'], 'text/html; charset=utf-8');

  const withCookie = finalizeResponse({ ...base, setCookies: ['__Host-ownerclaim=e30aa9f1; Path=/'] });
  assert.deepEqual(withCookie, { ok: false, refusal: 'cookie_on_untrusted_origin' });

  const withTracking = finalizeResponse({ ...base, policyContent: '<img src="https://x.invalid/p.gif?utm_source=email">' });
  assert.deepEqual(withTracking, { ok: false, refusal: 'tracking_in_chrome' });

  const withClaimChrome = finalizeResponse({ ...base, policyContent: '<div id="claim-portal-chrome"></div>' });
  assert.deepEqual(withClaimChrome, { ok: false, refusal: 'chrome_crossed_origins' });

  const nonGet = finalizeResponse({ ...base, method: 'POST' });
  assert.deepEqual(nonGet, { ok: false, refusal: 'claim_control_on_untrusted_origin' });

  // The composed header set is the rules module's own bytes, never a local copy.
  assert.deepEqual(sandboxHeaders({ contentType: 'text/plain; charset=utf-8' }), {
    ...FULL_PREVIEW_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
  });

  // The policy dependency: if the served header set ever stopped being the
  // frozen one, the contract gate refuses it rather than loosening.
  const doctored = { ...sandboxHeaders(), 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'" };
  assert.deepEqual(checkUntrustedResponse({
    method: 'GET',
    headers: doctored,
    set_cookies: [],
    content: '<p>ok</p>',
  }), { ok: false, refusal: 'sandbox_csp_missing' });
});
