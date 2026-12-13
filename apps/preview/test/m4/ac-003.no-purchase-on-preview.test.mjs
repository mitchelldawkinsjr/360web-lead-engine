// AC-003 acceptance test — the preview origin never gates the free claim
// behind a purchase or a required call (M4).
//
// Acceptance line (milestone M4): "independent customer can complete free
// launch with no purchase once L&O gate is satisfied."
//
// The claim CTA lives on the authenticated claim origin; the preview origin
// is the untrusted concept page that leads to it. The preview may not carry a
// payment, checkout, form, call scheduler or claim control (origin separation
// §6; claim CTA §2). This test checks the negative at the public preview
// surface so a paywall cannot hide in the concept chrome.
//
// Written ahead of the M3/M4 serving slices, so it lands skipped.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import { withHttpApp } from '../../../../tests/helpers/http-app.mjs';
import {
  M4_PREVIEW_TOKEN,
  createClaimPreviewFixtureDir,
  previewConfigEnv,
} from '../../../../tests/helpers/m4-fixture.mjs';

const SKIP_PREVIEW_FREE =
  'AC-003 awaits the M3 preview serving slice: the preview app has no /p/{token} route yet. '
  + 'Enable by removing this skip once the preview origin serves the frozen claim bundle.';

async function withPreviewApp(run) {
  const fixture = createClaimPreviewFixtureDir();
  try {
    const app = createApp(loadConfig(previewConfigEnv(fixture)));
    return await withHttpApp(app, (base) => run(base, fixture));
  } finally {
    fixture.cleanup();
  }
}

test('AC-003: the preview origin carries no purchase, checkout, call or claim control', { skip: SKIP_PREVIEW_FREE }, () =>
  withPreviewApp(async (base) => {
    const response = await fetch(`${base}/p/${M4_PREVIEW_TOKEN}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    const lower = html.toLowerCase();

    for (const forbidden of ['paypal.com', 'stripe.com', 'checkout', 'buy now', 'purchase', 'add to cart']) {
      assert.ok(!lower.includes(forbidden), `the preview carries no purchase mechanism (${forbidden})`);
    }
    assert.doesNotMatch(html, /<form\b/i, 'the preview has no form');
    assert.doesNotMatch(html, /\bcalendly\b|\bbook a call\b|\bschedule (?:a )?call\b/i,
      'the preview has no required-call control');
    assert.doesNotMatch(html, /\bclaim\b/i, 'the preview carries no claim control');
    assert.equal(response.headers.get('set-cookie'), null, 'the preview sets no session');
    assert.match(response.headers.get('cache-control') ?? '', /no-store/i);
  }));

test('AC-003: the preview is GET/HEAD only; a POST cannot start a purchase or a claim', { skip: SKIP_PREVIEW_FREE }, () =>
  withPreviewApp(async (base) => {
    for (const pathname of ['/p/' + M4_PREVIEW_TOKEN, '/checkout', '/claim']) {
      const response = await fetch(`${base}${pathname}`, { method: 'POST' });
      assert.ok([404, 405].includes(response.status), `${pathname}: a POST has no handler, got ${response.status}`);
      assert.equal(response.headers.get('set-cookie'), null, `${pathname}: no session is created`);
    }
  }));
