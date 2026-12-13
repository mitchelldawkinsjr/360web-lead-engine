// M2 renderer runtime — the generation route over the real authenticated app.
//
// Acceptance line (milestone M2, first bullet): an `apps/api` route renders the
// landscaping, cleaning and auto-detailing templates from a structured
// business brief through `src/render`, with a configurable copy/model adapter.
//
// Every assertion here goes through POST /v1/generation/drafts on a real
// `createApp` server with real bearer tokens. The page set is then checked
// against the independent contract rules (`validateExport`, `validateSiteSmoke`)
// and the provider-side Launch & Own mock importer in
// `tests/helpers/m2-fixture.mjs` — not against the production modules that
// produced it. Everything is fictional fixture data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';
import {
  BRIEFS,
  REJECTED_BRIEF,
  ROUTES,
  TEMPLATE_IDS,
  WORKSPACE_B,
  buildBrief,
  createStubCopyAdapter,
  mockLoImport,
  sha256Hex,
} from '../../../../tests/helpers/m2-fixture.mjs';
import { validateExport } from '../../../../src/export/portable-rules.mjs';
import { decide, outreachEligible } from '../../../../src/approval/approval-rules.mjs';
import { CHECK_CODES, validateSiteSmoke } from '../../../../src/qa/qa-rules.mjs';
import { readStoredJson, storedVersions, withRendererApi } from './support.mjs';

// The fixture briefs carry operator copy (landscaping, auto-detailing) or no
// copy at all (cleaning, which must resolve from the pack defaults). Pin the
// deterministic path here so the surface suite never reaches a model; the
// adapter suite proves the Ollama transport separately.
const withDeterministicApi = (run, options = {}) =>
  withRendererApi(run, { ...options, config: { copyAdapter: null, ...(options.config ?? {}) } });

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

// The response carries text; the contract validators take bytes. Rebuild the
// bytes from the delivered text and prove the reported hash covers them.
const delivered = (record) => record.files.map((file) => {
  const bytes = Buffer.from(file.text, 'utf8');
  assert.equal(file.bytes, bytes.byteLength, `${file.path} byte count matches the delivered text`);
  assert.equal(file.sha256, sha256Hex(bytes), `${file.path} sha256 covers the delivered text`);
  return { path: file.path, bytes };
});

test('M2 renderer: all three industry briefs render, pass export/QA and the L&O mock import', () => withDeterministicApi(async ({ call, artifactsDir }) => {
  for (const templateId of TEMPLATE_IDS) {
    const brief = buildBrief(templateId);
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });

    assert.equal(response.status, 200, `${templateId}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.workspace_id, WORKSPACE, 'the workspace comes from the token');
    assert.match(response.body.artifact_id, uuid);
    assert.equal(response.body.template_id, templateId);
    assert.equal(response.body.template_version, '1.0.0');
    assert.equal(response.body.approval_state, 'draft', 'a clean render starts at draft');
    assert.equal(response.body.qa.result, 'pending', `${templateId}: only offline checks ran, so QA is pending, not pass`);
    assert.notEqual(response.body.qa.checks.length, CHECK_CODES.length);
    assert.ok(response.body.qa.checks.every((check) => check.result === 'pass'));
    // G3 cannot approve it until the browser checks upgrade the result.
    const stored = { approval_state: response.body.approval_state, qa_result: response.body.qa.result, bundle_zip_sha256: response.body.bundle_zip_sha256 };
    const gate = decide(stored, {
      decision: 'approve', reviewer: 'operator-1', decided_at: '2026-01-01T00:00:00Z', bundle_zip_sha256: response.body.bundle_zip_sha256,
    });
    assert.equal(gate.ok, false);
    assert.equal(gate.refusal, 'approve_requires_qa_pass');
    assert.equal(outreachEligible(stored), false);
    assert.equal(response.body.outreach_eligible, false, 'a fresh draft is never outreach-eligible');

    const files = response.body.files;
    // Pack files plus the in-set rights summary (storage §3.2), sorted by path.
    assert.deepEqual(files.map((file) => file.path), ['LICENSES.txt', 'index.html', 'styles.css']);
    const bytes = delivered(response.body);
    assert.equal(validateExport(bytes).ok, true, `${templateId} passes the portable export contract`);
    assert.equal(validateSiteSmoke(bytes).ok, true, `${templateId} passes the QA smoke floor`);
    assert.equal(response.body.manifest.files.length, files.length);
    assert.equal(response.body.manifest.files.map((file) => file.sha256).join(','), files.map((file) => file.sha256).join(','));

    const imported = mockLoImport(bytes, response.body.manifest);
    assert.equal(imported.accepted, true, `${templateId} L&O mock import: ${imported.code} ${imported.detail ?? ''}`);

    // The persisted version carries the same three records the route returned.
    const storedManifest = readStoredJson(artifactsDir, WORKSPACE, response.body.artifact_id, 'manifest.json');
    const storedGeneration = readStoredJson(artifactsDir, WORKSPACE, response.body.artifact_id, 'generation.json');
    const storedLicenses = readStoredJson(artifactsDir, WORKSPACE, response.body.artifact_id, 'asset-licenses.json');
    assert.equal(storedManifest.bundle_sha256, response.body.manifest.bundle_sha256);
    assert.equal(storedGeneration.template_id, templateId);
    assert.equal(storedGeneration.qa.result, 'pending');
    // Regression: a stored `pass` must carry exactly the frozen gate set.
    if (storedGeneration.qa.result === 'pass') {
      assert.deepEqual(storedGeneration.qa.checks.map((c) => c.id).sort(), [...CHECK_CODES].sort());
    }
    assert.equal(storedGeneration.bundle_zip_sha256, response.body.bundle_zip_sha256);
    assert.equal(storedLicenses.assets.length, 3);
    assert.ok(fs.existsSync(`${artifactsDir}/${WORKSPACE}/${response.body.artifact_id}/bundle.zip`), 'the deterministic ZIP is stored');
  }
}));

test('M2 renderer: the same brief renders identical bytes and ZIP, as a new immutable version', () => withDeterministicApi(async ({ call }) => {
  const brief = buildBrief('landscaping');
  const first = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
  const second = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.notEqual(first.body.artifact_id, second.body.artifact_id, 'each attempt is a new immutable version');
  assert.deepEqual(
    second.body.files.map((file) => [file.path, file.sha256]),
    first.body.files.map((file) => [file.path, file.sha256]),
    'identical inputs give identical file hashes',
  );
  assert.equal(second.body.bundle_zip_sha256, first.body.bundle_zip_sha256, 'the deterministic ZIP is stable');
  assert.equal(first.body.lineage_ordinal, 1);
  assert.equal(first.body.supersedes, null);
  assert.equal(second.body.lineage_ordinal, 2);
  assert.equal(second.body.supersedes, first.body.artifact_id);
}));

test('M2 renderer: generation refuses anonymous and ingest-scoped callers', () => withDeterministicApi(async ({ call }) => {
  const brief = buildBrief('auto-detailing');
  assert.equal((await call('POST', ROUTES.generation, { body: brief })).status, 401);
  assert.equal((await call('POST', ROUTES.generation, { token: TOKENS.ingest, body: brief })).status, 403);
}));

test('M2 renderer: the brief body can never choose the workspace', () => withDeterministicApi(async ({ call, service }) => {
  assert.notEqual(WORKSPACE_B, WORKSPACE);
  const forged = await call('POST', ROUTES.generation, {
    token: TOKENS.admin,
    body: buildBrief('cleaning', { workspaceId: WORKSPACE_B }),
  });
  assert.equal(forged.status, 200);
  assert.equal(forged.body.workspace_id, WORKSPACE, 'scoped to the token workspace, not the body');
  assert.equal(forged.body.manifest.workspace_id, WORKSPACE);
  assert.deepEqual(service.listVersions(WORKSPACE_B), [], 'nothing landed in the body-named workspace');
  assert.equal(service.listVersions(WORKSPACE).length, 1);

  const own = await call('POST', ROUTES.generation, {
    token: TOKENS.otherAdmin,
    body: buildBrief('cleaning', { workspaceId: WORKSPACE }),
  });
  assert.equal(own.status, 200);
  assert.equal(own.body.workspace_id, OTHER_WORKSPACE);
}));

test('M2 renderer: a brief carrying a fake review is refused fail-closed and writes nothing', () => withDeterministicApi(async ({ call, artifactsDir }) => {
  const before = storedVersions(artifactsDir, WORKSPACE).length;
  const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: REJECTED_BRIEF });
  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'brief_invalid');
  assert.equal(response.body.artifact_id, undefined, 'a refused brief produces no artifact');
  assert.match(response.body.detail, /forbidden field/, 'the refusal names the forbidden field');
  assert.equal(storedVersions(artifactsDir, WORKSPACE).length, before, 'a refused render leaves no partial version');
}));

test('M2 renderer: an unknown template id is refused before any render work', () => withDeterministicApi(async ({ call, artifactsDir }) => {
  const brief = buildBrief('landscaping');
  brief.template_id = 'roofing';
  const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'template_unknown');
  assert.equal(response.body.artifact_id, undefined);
  assert.equal(storedVersions(artifactsDir, WORKSPACE).length, 0);
}));

test('M2 renderer: generation fails closed when no artifact directory is configured', () => withDeterministicApi(async ({ call }) => {
  const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: BRIEFS.landscaping });
  assert.equal(response.status, 503);
  assert.equal(response.body.error, 'artifacts_unconfigured');
}, { artifactsDir: null }));

test('M2 renderer: an invalid brief is refused before the model adapter is ever called', () => {
  const stub = createStubCopyAdapter();
  return withRendererApi(async ({ call, artifactsDir }) => {
    const brief = buildBrief('landscaping', { copy: null, facts: { reviews: [{ stars: 5, quote: 'Invented' }] } });
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'brief_invalid');
    assert.match(response.body.detail, /forbidden field: facts\.reviews/);
    assert.equal(stub.calls, 0, 'no model call for a brief that can never render');
    assert.deepEqual(storedVersions(artifactsDir, WORKSPACE), []);
  }, { config: { copyAdapter: stub } });
});

test('M2 renderer: an unknown template is refused before the model adapter is ever called', () => {
  const stub = createStubCopyAdapter();
  return withRendererApi(async ({ call }) => {
    const brief = buildBrief('landscaping', { copy: null });
    brief.template_id = 'roofing';
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, 'template_unknown');
    assert.equal(stub.calls, 0);
  }, { config: { copyAdapter: stub } });
});

test('M2 renderer: with only an artifact directory configured, the three frozen briefs still render', () => withRendererApi(async ({ call }) => {
  // This is the acceptance suites' environment: no adapter injected, no model
  // reachable. Landscaping and auto-detailing carry operator/model-labelled
  // copy; cleaning carries none and resolves from the pack defaults.
  const expected = { landscaping: 'operator', cleaning: 'template-default', 'auto-detailing': 'model:fixture-mock/1' };
  for (const templateId of TEMPLATE_IDS) {
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: buildBrief(templateId) });
    assert.equal(response.status, 200, `${templateId}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.qa.result, 'pending');
    assert.equal(response.body.copy_source, expected[templateId], `${templateId} copy provenance`);
  }
}));

test('M2 renderer: concurrent generations for one lead take distinct lineage ordinals', () => withDeterministicApi(async ({ call }) => {
  const brief = buildBrief('landscaping');
  const responses = await Promise.all([
    call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief }),
    call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief }),
  ]);
  for (const response of responses) assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.deepEqual(
    responses.map((response) => response.body.lineage_ordinal).sort(),
    [1, 2],
    'the per-lead lock serializes ordinary and concurrent attempts',
  );
  assert.equal(new Set(responses.map((response) => response.body.artifact_id)).size, 2);
}));

test('M2 renderer: a version path is write-once — the same artifact id is never committed twice', () => withDeterministicApi(async ({ store, artifactsDir }) => {
  const workspaceId = WORKSPACE;
  const artifactId = '0f0e0d0c-0b0a-4998-8877-665544332211';
  const files = [
    { path: 'index.html', bytes: Buffer.from('<!doctype html><title>x</title>', 'utf8') },
  ];
  const manifest = { schema_version: 1, kind: 'site-bundle-manifest', workspace_id: workspaceId, artifact_id: artifactId, files: [] };
  const generation = { schema_version: 1, kind: 'artifact-generation-record', workspace_id: workspaceId, artifact_id: artifactId, lineage_ordinal: 1, lead_ref: 'mi:x:y', cost_micro_usd: 0 };
  const zip = Buffer.from('not-the-real-zip');
  const first = { workspaceId, artifactId, files, manifest, licenses: { assets: [] }, generation, zip };
  store.writeVersion(first);
  assert.throws(() => store.writeVersion({ ...first, zip: Buffer.from('replacement') }), (error) => error.code === 'artifact_exists');
  assert.deepEqual(
    fs.readFileSync(`${artifactsDir}/${workspaceId}/${artifactId}/bundle.zip`),
    zip,
    'a refused second commit never rewrites the stored bytes',
  );
  assert.equal(store.readVersion(workspaceId, '11111111-2222-4333-8444-555555555555'), null);
}));
