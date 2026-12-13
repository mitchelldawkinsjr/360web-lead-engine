// Preview and claim chrome are served separately, and the exported bytes stay
// clean (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §6).
//
// The stored version carries neither chrome anchor and no tracking; the
// preview origin injects its own chrome at serve time and never writes a byte
// back; a delivered file that smuggles claim chrome or a tracker is refused
// with the same one safe failure as a dead link.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { TRACKING_TOKENS } from '../../../../src/origin/origin-separation-rules.mjs';
import { PREVIEW_CHROME, safeFailureResponse } from '../../../../src/preview/preview-link-rules.mjs';
import { ACTIVITY_NOTICE_HTML } from '../../../../src/events/preview-activity-rules.mjs';
import { ARTIFACTS_ROOT, PREVIEW, deviceHeaders } from '../../../../tests/helpers/m3-fixture.mjs';
import { httpFetch } from '../../../../tests/helpers/http-app.mjs';
import { PREVIEW_BANNER_ID as BANNER_ID } from '../../../../src/origin/origin-separation-rules.mjs';
import {
  cloneArtifactRoot,
  refusals,
  rewriteDeliveredFile,
  withPreviewOrigin,
} from './support.mjs';

const LIVE = `/p/${PREVIEW.live_token}`;
const CLAIM_ANCHOR = 'claim-portal-chrome';
const NOTICE_ID = 'preview-activity-notice';

function deliveredFiles() {
  const root = path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id, 'files');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
  return walk(root);
}

function fingerprint() {
  return deliveredFiles().map((file) => {
    const stats = fs.statSync(file);
    return [path.relative(ARTIFACTS_ROOT, file), stats.size, stats.mtimeMs, createHash('sha256').update(fs.readFileSync(file)).digest('hex')];
  });
}

test('the delivered version carries neither chrome, no activity notice and no tracking', () => {
  for (const file of deliveredFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!text.includes('unofficial-preview-banner'), `${file}: no preview banner stored`);
    assert.ok(!text.includes(CLAIM_ANCHOR), `${file}: no claim chrome stored`);
    assert.ok(!text.includes(NOTICE_ID), `${file}: no activity notice stored`);
    for (const token of TRACKING_TOKENS) {
      assert.ok(!text.toLowerCase().includes(token), `${file}: no ${token}`);
    }
    assert.doesNotMatch(text, /[?&]utm_/, `${file}: no outreach parameter`);
  }
  // The canonical chrome the origin injects is also tracking-free.
  const chrome = `${PREVIEW_CHROME.bannerHtml}${PREVIEW_CHROME.robotsMetaHtml}${ACTIVITY_NOTICE_HTML}`.toLowerCase();
  for (const token of TRACKING_TOKENS) assert.ok(!chrome.includes(token), `chrome: no ${token}`);
});

test('the preview origin serves its own chrome, never claim chrome, and writes nothing', () =>
  withPreviewOrigin(async ({ base }) => {
    const before = fingerprint();
    const page = await httpFetch(base, LIVE, { headers: deviceHeaders('phone') });
    assert.equal(page.status, 200);
    assert.ok(page.text.includes(`id="${BANNER_ID}"`), 'preview chrome is serve-time');
    assert.ok(page.text.includes(`id="${NOTICE_ID}"`));
    assert.ok(!page.text.includes(CLAIM_ANCHOR), 'claim chrome has no place on this origin');

    // No claim control exists to find: no claim route, no claimed sub-path, and
    // a POST (the claim/checkout shape) is the one safe failure.
    for (const probe of ['/claim', '/claim/verify', '/p/claim', `${LIVE}/claim`]) {
      const response = await httpFetch(base, probe);
      assert.equal(response.status, safeFailureResponse().status, `${probe}: no claim route`);
      assert.equal(response.text, safeFailureResponse().html, `${probe}: safe failure`);
    }
    const post = await httpFetch(base, '/claim', { method: 'POST', body: { claim: true } });
    assert.equal(post.status, safeFailureResponse().status);
    assert.equal(post.text, safeFailureResponse().html);

    assert.deepEqual(fingerprint(), before, 'serving never writes to the frozen artifact');
  }));

test('a delivered file smuggling claim chrome is refused like a dead link', () => {
  const clone = cloneArtifactRoot();
  return withPreviewOrigin(async ({ base, log, projectionPath }) => {
    rewriteDeliveredFile({
      artifactDir: clone.artifactDir,
      projectionPath,
      assetPath: 'index.html',
      transform: (html) => html.replace('</body>', '<div id="claim-portal-chrome">Claim your site</div></body>'),
    });
    const response = await httpFetch(base, LIVE);
    assert.equal(response.status, safeFailureResponse().status);
    assert.equal(response.text, safeFailureResponse().html);
    assert.ok(refusals(log).includes('chrome_crossed_origins'));
  }, { artifactRoot: clone.root }).finally(() => clone.cleanup());
});

test('a delivered file smuggling a tracking pixel is refused the same way', () => {
  const clone = cloneArtifactRoot();
  return withPreviewOrigin(async ({ base, log, projectionPath }) => {
    rewriteDeliveredFile({
      artifactDir: clone.artifactDir,
      projectionPath,
      assetPath: 'index.html',
      transform: (html) => html.replace('</body>', '<img src="https://collect.example.invalid/p.gif?utm_source=email" width="1" height="1"></body>'),
    });
    const response = await httpFetch(base, LIVE);
    assert.equal(response.status, safeFailureResponse().status);
    assert.equal(response.text, safeFailureResponse().html);
    assert.ok(refusals(log).includes('tracking_in_chrome'));
  }, { artifactRoot: clone.root }).finally(() => clone.cleanup());
});
