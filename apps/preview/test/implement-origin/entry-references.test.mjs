// F-001 regression: the entry page opened from the issued `/p/{token}` URL
// (no trailing slash) must load its own CSS, JS, images and page links. The
// crawl resolves every href/src in the served HTML against the final URL,
// exactly as a browser would, and fetches each same-origin one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ARTIFACTS_ROOT, PREVIEW, deviceHeaders } from '../../../../tests/helpers/m3-fixture.mjs';
import { rebaseEntryReferences } from '../../src/implement-origin/origin.mjs';
import { refusals, withPreviewOrigin } from './support.mjs';

const refsIn = (html) => [...html.matchAll(/\s(?:href|src)\s*=\s*(["'])([^"']*)\1/gi)].map((m) => m[2]);

for (const entryPath of [`/p/${PREVIEW.live_token}`, `/p/${PREVIEW.live_token}/`]) {
  test(`every same-origin reference on ${entryPath.endsWith('/') ? 'the slash' : 'the bare'} entry URL resolves to a 200`, async () => {
    await withPreviewOrigin(async ({ base, log }) => {
      const page = await fetch(`${base}${entryPath}`, { headers: deviceHeaders('phone') });
      assert.equal(page.status, 200);
      const finalUrl = page.url;
      const html = await page.text();

      const sameOrigin = refsIn(html)
        .map((ref) => new URL(ref, finalUrl))
        .filter((url) => url.origin === base);
      const assetPaths = sameOrigin.map((url) => url.pathname);
      for (const expected of ['css/site.css', 'assets/hero.svg', 'js/site.js', 'LICENSES.txt']) {
        assert.ok(assetPaths.includes(`/p/${PREVIEW.live_token}/${expected}`), `${expected} resolves under the token`);
      }
      for (const url of sameOrigin) {
        const asset = await fetch(url, { headers: deviceHeaders('phone') });
        assert.equal(asset.status, 200, `${url.pathname} loads`);
        await asset.arrayBuffer();
      }
      assert.deepEqual(refusals(log), [], 'no reference was refused');
    });
  });
}

test('the rebase touches only relative references and leaves the export bytes alone', () => {
  const html = '<a href="about.html">a</a><a href="#top">t</a><a href="mailto:x@example.invalid">m</a>'
    + '<a href="/elsewhere">r</a><a href="//cdn.invalid/x">p</a><a href="https://example.invalid/">h</a>'
    + "<img src='img/a.png' srcset=\"img/a.png 1x, img/b.png 2x\"><link href=\"\">";
  assert.equal(rebaseEntryReferences(html, 'TOKEN'),
    '<a href="TOKEN/about.html">a</a><a href="#top">t</a><a href="mailto:x@example.invalid">m</a>'
    + '<a href="/elsewhere">r</a><a href="//cdn.invalid/x">p</a><a href="https://example.invalid/">h</a>'
    + "<img src='TOKEN/img/a.png' srcset=\"TOKEN/img/a.png 1x, TOKEN/img/b.png 2x\"><link href=\"\">");

  const stored = path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id, 'files', 'index.html');
  const before = fs.readFileSync(stored);
  rebaseEntryReferences(before.toString('utf8'), PREVIEW.live_token);
  assert.deepEqual(fs.readFileSync(stored), before, 'stored bytes unchanged');
});
