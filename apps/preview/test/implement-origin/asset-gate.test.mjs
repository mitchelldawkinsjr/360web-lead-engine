// Manifest-gated asset paths and serve-time byte verification
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §3).
//
// The path table is the origin separation contract's own frozen fixture; the
// served set is the artifact storage contract's own frozen manifest. Every
// refusal must be the preview contract's one safe failure, with the same
// headers as a served page, and unverified bytes are never served.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FULL_PREVIEW_HEADERS } from '../../../../src/origin/origin-separation-rules.mjs';
import { safeFailureResponse } from '../../../../src/preview/preview-link-rules.mjs';
import {
  ARTIFACT_MANIFEST,
  ARTIFACTS_ROOT,
  PREVIEW,
  REPO_ROOT,
} from '../../../../tests/helpers/m3-fixture.mjs';
import { httpFetch } from '../../../../tests/helpers/http-app.mjs';
import { gateAssetPath, readVerifiedAsset } from '../../src/implement-origin/asset-gate.mjs';
import {
  cloneArtifactRoot,
  corruptDeliveredFile,
  refusals,
  withPreviewOrigin,
} from './support.mjs';

const LIVE = `/p/${PREVIEW.live_token}`;
const FIXTURE = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'origin', 'origin-separation.json'), 'utf8'));
const MANIFEST_PATHS = ARTIFACT_MANIFEST.files.map((file) => file.path);

const assertSafeFailure = (response, label) => {
  assert.equal(response.status, safeFailureResponse().status, `${label}: status`);
  assert.equal(response.text, safeFailureResponse().html, `${label}: the one safe-failure page`);
  for (const [name, value] of Object.entries(FULL_PREVIEW_HEADERS)) {
    assert.equal(response.headers.get(name.toLowerCase()), value, `${label}: ${name}`);
  }
  assert.equal(response.headers.get('set-cookie'), null, `${label}: no cookie`);
  assert.ok(!response.text.includes(PREVIEW.business_name), `${label}: no business name`);
};

test('every manifest file serves, verbatim, and nothing outside it does', () =>
  withPreviewOrigin(async ({ base }) => {
    for (const assetPath of MANIFEST_PATHS) {
      const response = await httpFetch(base, `${LIVE}/${assetPath}`);
      assert.equal(response.status, 200, `${assetPath}: serves`);
      const delivered = fs.readFileSync(path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id, 'files', ...assetPath.split('/')), 'utf8');
      if (assetPath.endsWith('.html')) {
        // HTML gains the serve-time chrome; the delivered bytes stay inside it.
        assert.ok(response.text.includes(delivered.slice(delivered.indexOf('<header>'), delivered.indexOf('</main>'))),
          `${assetPath}: delivered bytes preserved verbatim beneath the chrome`);
      } else {
        assert.equal(response.text, delivered, `${assetPath}: served bytes are the frozen bytes`);
      }
      assert.equal(response.headers.get('set-cookie'), null, `${assetPath}: no cookie`);
    }
  }));

test('the frozen path refusal table: every malformed, unsafe or unlisted path is refused', () => {
  for (const { name, request_path: requestPath, expected_refusal: expected } of FIXTURE.asset_path_cases) {
    const verdict = gateAssetPath(requestPath, MANIFEST_PATHS.map((assetPath) => ({ path: assetPath, sha256: 'a'.repeat(64) })));
    assert.equal(verdict.ok, false, `${name}: refused`);
    assert.equal(verdict.refusal, expected, `${name}: ${expected}`);
  }
  // A manifest entry is admitted exactly; case variants and internal records
  // are refused by the same gate, not a second rule.
  assert.equal(gateAssetPath('index.html', MANIFEST_PATHS.map((assetPath) => ({ path: assetPath, sha256: 'a'.repeat(64) }))).ok, true);
});

test('every path refusal over HTTP is the one indistinguishable safe failure', () =>
  withPreviewOrigin(async ({ base, log }) => {
    const probes = [
      'INDEX.HTML',
      'manifest.json',
      'generation.json',
      'asset-licenses.json',
      'bundle.zip',
      'js/site.js.bak',
      '%252e%252e/bundle.zip',
      '%2e%2e/manifest.json',
      'index%zz.html',
      '%2findex.html',
      '%5c..%5cgeneration.json',
    ];
    for (const probe of probes) {
      const response = await httpFetch(base, `${LIVE}/${probe}`);
      assertSafeFailure(response, probe);
    }
    const codes = new Set(refusals(log));
    assert.ok(codes.has('path_not_in_manifest'), 'the manifest gate fired');
    assert.ok([...codes].every((code) => typeof code === 'string' && code.length > 0));
  }));

test('bytes that do not match the manifest are never served, and the fixture is untouched', () => {
  const clone = cloneArtifactRoot();
  corruptDeliveredFile({ artifactDir: clone.artifactDir, assetPath: 'index.html' });
  return withPreviewOrigin(async ({ base, log }) => {
    const before = fs.readFileSync(path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id, 'files', 'index.html'), 'utf8');
    const response = await httpFetch(base, LIVE);
    assertSafeFailure(response, 'corrupted entry page');
    assert.ok(refusals(log).includes('hash_mismatch'), 'the serve-time hash re-verification refused the bytes');
    const after = fs.readFileSync(path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id, 'files', 'index.html'), 'utf8');
    assert.equal(after, before, 'the frozen artifact is never rewritten by a serve');
  }, { artifactRoot: clone.root }).finally(() => clone.cleanup());
});

test('readVerifiedAsset refuses an oversized, missing or prefix-escaping read', () => {
  const clone = cloneArtifactRoot();
  try {
    const file = { path: 'index.html', sha256: 'a'.repeat(64) };
    assert.equal(readVerifiedAsset({
      artifactRoot: clone.root,
      artifactId: PREVIEW.artifact_id,
      file,
      maxBytes: 8,
    }).refusal, 'asset_unavailable', 'oversized file refused');

    assert.equal(readVerifiedAsset({
      artifactRoot: clone.root,
      artifactId: PREVIEW.artifact_id,
      file: { path: 'missing.html', sha256: 'a'.repeat(64) },
    }).refusal, 'asset_unavailable', 'missing file refused');

    assert.equal(readVerifiedAsset({
      artifactRoot: clone.root,
      artifactId: '../' + PREVIEW.artifact_id,
      file,
    }).refusal, 'asset_unavailable', 'artifact id outside the store refused');

    corruptDeliveredFile({ artifactDir: clone.artifactDir, assetPath: 'index.html' });
    assert.equal(readVerifiedAsset({
      artifactRoot: clone.root,
      artifactId: PREVIEW.artifact_id,
      file: { path: 'index.html', sha256: ARTIFACT_MANIFEST.files.find((entry) => entry.path === 'index.html').sha256 },
    }).refusal, 'hash_mismatch', 'corrupted bytes refused');
  } finally {
    clone.cleanup();
  }
});
