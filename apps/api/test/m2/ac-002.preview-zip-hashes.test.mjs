// AC-002 acceptance tests — exact preview-to-ZIP file hashes over the M2 API.
//
// Acceptance line (milestone M2): "exact preview-to-ZIP file hashes". Proven
// through the authenticated artifact read, the raw file-preview route, the
// raw bundle.zip route and the human G3 approval that makes a version
// eligible. The per-file SHA-256 values are recomputed from the served bytes
// and compared with the out-of-band manifest; the ZIP is parsed entry by
// entry and the archive hash is compared with the stored
// bundle_zip_sha256.
//
// The tests run against the shipped server, which registers the generation,
// artifact-read and G3 routes. The QA browser worker is injected through the
// renderer's declared `config.qaWorker` port and renders use template-default
// copy, keeping the byte assertions offline and deterministic. The storage
// contract's single-bytes guarantee and the approval contract's eligibility
// derivation are not adjustable here.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS, withApi } from '../helpers.mjs';
import {
  ROUTES,
  buildBrief,
  buildDecision,
  createTempDir,
  removeTempDir,
  sha256Hex,
} from '../../../../tests/helpers/m2-fixture.mjs';
import { parseDeterministicZip } from '../../../../tests/artifact-check.mjs';

// The browser verdicts come from the QA stream's isolated worker. The suite
// passes an explicit stub through the renderer's declared `config.qaWorker`
// seam (the real worker is covered in apps/api/test/implement-qa), and uses
// template-default copy so the hash assertions stay offline and deterministic.
const qaWorker = async () => [
  { id: 'responsiveness', result: 'pass' },
  { id: 'screenshot_quality', result: 'pass' },
];

const withArtifactApi = (run) => {
  const artifactsDir = createTempDir('m2-ac-002-');
  return withApi(run, { artifactsDir, qaWorker, copyAdapter: null }).finally(() => removeTempDir(artifactsDir));
};

async function generate(call, brief, token = TOKENS.admin) {
  return call('POST', ROUTES.generation, { token, body: brief });
}

async function readArtifact(call, artifactId, token = TOKENS.admin) {
  return call('GET', ROUTES.artifact(artifactId), { token });
}

async function decide(call, artifactId, decision, token = TOKENS.admin) {
  return call('POST', ROUTES.artifactDecisions(artifactId), { token, body: decision });
}

async function rawFetch(base, pathname, token = TOKENS.admin) {
  const response = await fetch(`${base}${pathname}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return {
    status: response.status,
    headers: response.headers,
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

// The operator preview hands back the stored bytes verbatim, and they can
// never render as a live page on the authenticated API origin (origin
// separation §1.2): served sandboxed or as a download, never sniffed.
function assertOperatorPreview(preview, file, label) {
  assert.equal(preview.status, 200, `${label} operator preview failed`);
  assert.equal(preview.bytes.byteLength, file.bytes, `${label} preview length`);
  assert.equal(sha256Hex(preview.bytes), file.sha256, `${label} preview hash`);
  assert.equal(preview.headers.get('x-content-type-options'), 'nosniff', `${label} is not sniffed`);
  const csp = preview.headers.get('content-security-policy') ?? '';
  const disposition = preview.headers.get('content-disposition') ?? '';
  assert.ok(/\bsandbox\b/.test(csp) || /^attachment\b/i.test(disposition), `${label} cannot render on the API origin`);
}

const eligibleOf = async (call, artifactId) => (await readArtifact(call, artifactId)).body.outreach_eligible;

function manifestFiles(record) {
  if (record?.manifest?.files) return record.manifest.files;
  if (record?.files) return record.files;
  return [];
}

test('AC-002: preview file bytes and ZIP entry bytes hash-match the manifest for all three templates', () => withArtifactApi(async ({ call, base }) => {
  for (const templateId of ['landscaping', 'cleaning', 'auto-detailing']) {
    const generated = await generate(call, buildBrief(templateId));
    assert.equal(generated.status, 200, `${templateId} generation failed: ${JSON.stringify(generated.body)}`);
    const artifactId = generated.body.artifact_id;

    const artifact = await readArtifact(call, artifactId);
    assert.equal(artifact.status, 200);
    const listed = manifestFiles(artifact.body);
    assert.ok(listed.length > 0, `${templateId} has a manifest file set`);

    const expectedZipHash = artifact.body.bundle_zip_sha256
      ?? artifact.body.generation?.bundle_zip_sha256
      ?? generated.body.bundle_zip_sha256;

    // G3 reviews the preview, so the operator sees the draft's stored bytes
    // before approving; delivery and eligibility stay closed until approval.
    for (const file of listed) {
      assertOperatorPreview(await rawFetch(base, ROUTES.artifactFile(artifactId, file.path)), file, `${templateId}/${file.path} (draft)`);
    }
    assert.equal((await rawFetch(base, ROUTES.artifactBundle(artifactId))).status, 409, `${templateId} draft ZIP is not delivered`);
    assert.equal(await eligibleOf(call, artifactId), false, `${templateId} draft is not outreach-eligible`);

    const approved = await decide(call, artifactId, buildDecision({
      artifactId,
      decision: 'approve',
      reason: 'Preview checked against the verified brief; approved for outreach.',
      bundleZipSha256: expectedZipHash,
    }));
    assert.equal(approved.status, 200, `${templateId} approval failed: ${JSON.stringify(approved.body)}`);
    assert.equal(await eligibleOf(call, artifactId), true, `${templateId} approved + QA pass is outreach-eligible`);

    // Preview: every served file is byte-identical to its manifest entry.
    for (const file of listed) {
      const preview = await rawFetch(base, ROUTES.artifactFile(artifactId, file.path));
      assertOperatorPreview(preview, file, `${templateId}/${file.path}`);

      // The route serves the delivered bytes, not a rewritten or chrome-wrapped copy.
      assert.ok(!preview.bytes.toString('utf8').includes('preview-chrome'), `${templateId}/${file.path} carries no stored chrome`);
    }

    // ZIP: every entry is the same byte sequence the preview served.
    const zip = await rawFetch(base, ROUTES.artifactBundle(artifactId));
    assert.equal(zip.status, 200, `${templateId} bundle.zip failed`);
    assert.equal(sha256Hex(zip.bytes), expectedZipHash, `${templateId} bundle.zip hash matches the stored record`);

    const entries = parseDeterministicZip(zip.bytes);
    assert.deepEqual(
      entries.map((entry) => entry.path),
      listed.map((file) => file.path),
      `${templateId} ZIP entries are exactly the manifest set`,
    );
    for (const entry of entries) {
      const manifestFile = listed.find((file) => file.path === entry.path);
      assert.equal(sha256Hex(entry.bytes), manifestFile.sha256, `${templateId}/${entry.path} ZIP == manifest`);

      const preview = await rawFetch(base, ROUTES.artifactFile(artifactId, entry.path));
      assert.equal(sha256Hex(entry.bytes), sha256Hex(preview.bytes), `${templateId}/${entry.path} ZIP == preview`);
    }

    for (const forbidden of ['manifest.json', 'generation.json', 'asset-licenses.json', 'qa-report.json']) {
      assert.ok(!entries.some((entry) => entry.path.endsWith(forbidden)), `${templateId} ZIP excludes ${forbidden}`);
    }
  }
}));

test('AC-002: an approval that pins different bytes is refused and the version never serves', () => withArtifactApi(async ({ call, base }) => {
  const generated = await generate(call, buildBrief('landscaping'));
  assert.equal(generated.status, 200);
  const artifactId = generated.body.artifact_id;
  const artifact = await readArtifact(call, artifactId);
  const realHash = artifact.body.bundle_zip_sha256 ?? artifact.body.generation?.bundle_zip_sha256;

  const refused = await decide(call, artifactId, buildDecision({
    artifactId,
    decision: 'approve',
    bundleZipSha256: '0'.repeat(64),
  }));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'hash_mismatch');
  assert.equal((await readArtifact(call, artifactId)).body.approval_state, 'draft', 'a refused decision changes no state');

  // The draft stays reviewable (operator preview) but is neither delivered nor eligible.
  assert.equal((await rawFetch(base, ROUTES.artifactFile(artifactId, 'index.html'))).status, 200);
  assert.equal((await rawFetch(base, ROUTES.artifactBundle(artifactId))).status, 409);
  assert.equal(await eligibleOf(call, artifactId), false);

  // Approving the real bytes succeeds, proving the refusal was the pin, not the route.
  const approved = await decide(call, artifactId, buildDecision({ artifactId, decision: 'approve', bundleZipSha256: realHash }));
  assert.equal(approved.status, 200);
  assert.equal((await rawFetch(base, ROUTES.artifactBundle(artifactId))).status, 200);
  assert.equal(await eligibleOf(call, artifactId), true);
}));

test('AC-002: a revoked or replaced approval stops serving the old bytes', () => withArtifactApi(async ({ call, base }) => {
  const generated = await generate(call, buildBrief('cleaning'));
  assert.equal(generated.status, 200);
  const artifactId = generated.body.artifact_id;
  const artifact = await readArtifact(call, artifactId);
  const hash = artifact.body.bundle_zip_sha256 ?? artifact.body.generation?.bundle_zip_sha256;

  assert.equal((await decide(call, artifactId, buildDecision({ artifactId, decision: 'approve', bundleZipSha256: hash }))).status, 200);
  assert.equal((await rawFetch(base, ROUTES.artifactFile(artifactId, 'index.html'))).status, 200);

  const revoked = await decide(call, artifactId, buildDecision({ artifactId, decision: 'revoke', reason: 'Owner objected to the preview.' }));
  assert.equal(revoked.status, 200);
  assert.equal((await readArtifact(call, artifactId)).body.approval_state, 'revoked');
  assert.equal((await rawFetch(base, ROUTES.artifactFile(artifactId, 'index.html'))).status, 409);
  assert.equal((await rawFetch(base, ROUTES.artifactBundle(artifactId))).status, 409);
  assert.equal(await eligibleOf(call, artifactId), false);

  // A newer draft does not inherit the old approval: reviewable, not delivered.
  const newer = await generate(call, buildBrief('cleaning', { facts: { business_name: 'Freshpoint Cleaning Services', city: 'Grand Rapids' } }));
  assert.equal(newer.status, 200);
  assert.equal((await rawFetch(base, ROUTES.artifactFile(newer.body.artifact_id, 'index.html'))).status, 200);
  assert.equal((await rawFetch(base, ROUTES.artifactBundle(newer.body.artifact_id))).status, 409);
  assert.equal(await eligibleOf(call, newer.body.artifact_id), false);
}));

test('AC-002: unknown, cross-tenant and traversal requests never serve a byte', () => withArtifactApi(async ({ call, base }) => {
  const generated = await generate(call, buildBrief('auto-detailing'));
  assert.equal(generated.status, 200);
  const artifactId = generated.body.artifact_id;
  const artifact = await readArtifact(call, artifactId);
  const hash = artifact.body.bundle_zip_sha256 ?? artifact.body.generation?.bundle_zip_sha256;
  assert.equal((await decide(call, artifactId, buildDecision({ artifactId, decision: 'approve', bundleZipSha256: hash }))).status, 200);

  const missing = '00000000-0000-4000-8000-000000000000';
  assert.equal((await rawFetch(base, ROUTES.artifactFile(missing, 'index.html'))).status, 404);
  assert.equal((await rawFetch(base, ROUTES.artifactBundle(missing))).status, 404);

  assert.equal((await rawFetch(base, ROUTES.artifactFile(artifactId, 'index.html'), TOKENS.otherAdmin)).status, 404);
  assert.equal((await rawFetch(base, ROUTES.artifactBundle(artifactId), TOKENS.otherAdmin)).status, 404);

  const traversal = await rawFetch(base, `${ROUTES.artifacts}/${artifactId}/files/..%2Fmanifest.json`);
  assert.ok([400, 404].includes(traversal.status), `traversal must fail closed, got ${traversal.status}`);
  assert.ok(!traversal.bytes.toString('utf8').includes('bundle_sha256'), 'no out-of-band record is served');
}));
