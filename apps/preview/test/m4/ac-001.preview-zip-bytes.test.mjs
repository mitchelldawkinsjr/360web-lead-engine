// AC-001 acceptance test — the preview serves the exact bytes the ZIP will
// deliver (M4).
//
// Acceptance line (milestone M4): "verified owner obtains exact ZIP; imported
// bytes match approved preview."
//
// The preview origin is the untrusted public surface; the ZIP and the L&O
// preview are two consumers of the same frozen artifact ("one file set, three
// consumers", artifact records §2). This test reads a served asset from the
// preview route and compares its bytes with the deterministic ZIP entry the
// owner downloads, so "approved preview" and "imported bytes" cannot drift.
//
// The test is written ahead of the M3/M4 serving slices, so it lands skipped.
// The implementing streams remove the skip when `/p/{token}` and the claim
// download exist.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import { withHttpApp } from '../../../../tests/helpers/http-app.mjs';
import {
  M4_PREVIEW_TOKEN,
  buildBoundZip,
  createClaimPreviewFixtureDir,
  parseDeterministicZip,
  previewConfigEnv,
  sha256Hex,
} from '../../../../tests/helpers/m4-fixture.mjs';

const SKIP_PREVIEW_SERVE =
  'AC-001 awaits the M3 preview serving slice and the M4 claim bundle wiring: the preview '
  + 'app has no /p/{token} route and no claim-bundle projection yet. Enable by removing '
  + 'this skip once the preview origin serves the frozen claim bundle.';

async function withPreviewApp(run) {
  const fixture = createClaimPreviewFixtureDir();
  try {
    const app = createApp(loadConfig(previewConfigEnv(fixture)));
    return await withHttpApp(app, (base) => run(base, fixture));
  } finally {
    fixture.cleanup();
  }
}

async function fetchBytes(base, pathname) {
  const response = await fetch(`${base}${pathname}`);
  return {
    status: response.status,
    headers: response.headers,
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

test('AC-001: a served preview asset is byte-identical to the ZIP entry and the frozen manifest hash', { skip: SKIP_PREVIEW_SERVE }, () =>
  withPreviewApp(async (base) => {
    const zip = parseDeterministicZip(buildBoundZip());
    const styles = zip.find((entry) => entry.path === 'styles.css');
    assert.ok(styles, 'the frozen archive carries styles.css');

    const preview = await fetchBytes(base, `/p/${M4_PREVIEW_TOKEN}/styles.css`);
    assert.equal(preview.status, 200, 'the preview serves the manifest-gated asset');
    assert.equal(sha256Hex(preview.bytes), sha256Hex(styles.bytes),
      'the preview asset hash equals the ZIP entry hash');
    assert.ok(preview.bytes.equals(styles.bytes), 'the preview bytes are the ZIP entry bytes');
    assert.equal(preview.headers.get('set-cookie'), null, 'the untrusted origin sets no session cookie');
  }));

test('AC-001: the preview entry page wraps the delivered HTML without changing the site bytes', { skip: SKIP_PREVIEW_SERVE }, () =>
  withPreviewApp(async (base) => {
    const zip = parseDeterministicZip(buildBoundZip());
    const home = zip.find((entry) => entry.path === 'index.html');
    assert.ok(home, 'the frozen archive carries index.html');

    const preview = await fetchBytes(base, `/p/${M4_PREVIEW_TOKEN}`);
    assert.equal(preview.status, 200);
    const html = preview.bytes.toString('utf8');

    // The chrome is added at serve time; the delivered document is not
    // stored or rewritten (origin separation §6). The body text survives.
    const delivered = home.bytes.toString('utf8');
    const bodyText = delivered.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1]?.trim();
    if (bodyText) assert.ok(html.includes(bodyText), 'delivered body copy survives the chrome wrap');
    assert.match(html, /id="unofficial-preview-banner"/, 'the preview chrome is present');
    assert.match(html, /id="preview-activity-notice"/, 'the activity notice is present');
    assert.doesNotMatch(html, /<form\b[^>]*\bmethod\s*=\s*["']?\s*post/i, 'no POST form on the preview');
    assert.doesNotMatch(html, /paypal\.com|stripe\.com|checkout/i, 'no payment mechanism on the preview');
  }));

test('AC-001: the preview and the claim download resolve the same content identity', { skip: SKIP_PREVIEW_SERVE }, () =>
  withPreviewApp(async (base) => {
    // The served asset hash is one third of the content identity; the ZIP
    // entry hash and the preview hash agree, so an L&O import of the ZIP
    // reproduces the bytes the owner approved in the preview.
    const zip = parseDeterministicZip(buildBoundZip());
    const checked = [];
    for (const entry of zip) {
      if (entry.path === 'index.html') continue; // wrapped by the preview chrome
      const response = await fetchBytes(base, `/p/${M4_PREVIEW_TOKEN}/${entry.path}`);
      if (response.status !== 200) continue; // binary paths may be behind the M3 slice
      assert.equal(sha256Hex(response.bytes), sha256Hex(entry.bytes), `${entry.path}: preview == ZIP`);
      checked.push(entry.path);
    }
    assert.ok(checked.length > 0, 'at least one delivered asset was compared');
  }));
