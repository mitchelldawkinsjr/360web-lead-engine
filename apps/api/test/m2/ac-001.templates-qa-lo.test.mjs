// AC-001 acceptance tests — three template types over the M2 generation API.
//
// Acceptance line (milestone M2): "three template types pass fixtures/QA and
// L&O mock import". Proven through the authenticated public entry point
// POST /v1/generation/drafts, the artifact read, the independent portable
// export and QA smoke rules, and the mock Launch & Own importer in
// tests/helpers/m2-fixture.mjs.
//
// The tests are the M2 acceptance suite. The shipped server now registers the
// renderer and G3 routes; the suite drives them through the authenticated
// entry point. The QA browser worker is injected through the renderer's
// declared `config.qaWorker` port, and copy-heavy renders use template-default
// copy so the assertions are offline and deterministic. Contracted behavior
// (template inputs, export rules, QA floor, L&O import rules, fail-closed
// rejection) is not adjustable here.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS, WORKSPACE, OTHER_WORKSPACE, withApi } from '../helpers.mjs';
import {
  BRIEFS,
  REJECTED_BRIEF,
  ROUTES,
  TEMPLATE_IDS,
  WORKSPACE_B,
  buildBrief,
  buildManifest,
  createTempDir,
  mockLoImport,
  normalizeFiles,
  removeTempDir,
  sha256Hex,
} from '../../../../tests/helpers/m2-fixture.mjs';
import { validateExport } from '../../../../src/export/portable-rules.mjs';
import { validateSiteSmoke } from '../../../../src/qa/qa-rules.mjs';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

// The isolated browser worker is the QA stream's. The acceptance suite
// supplies an explicit verdict stub through the renderer's declared
// `config.qaWorker` port (the same seam the renderer tests use) so the route's
// QA-pass path is exercised; the real sandbox worker is tested in
// apps/api/test/implement-qa. `copyAdapter: null` is the declared
// template-default mode, keeping this suite offline and deterministic.
const qaWorker = async () => [
  { id: 'responsiveness', result: 'pass' },
  { id: 'screenshot_quality', result: 'pass' },
];

const withGenerationApi = (run) => {
  const artifactsDir = createTempDir('m2-ac-001-');
  return withApi(run, { artifactsDir, qaWorker, copyAdapter: null }).finally(() => removeTempDir(artifactsDir));
};

async function generate(call, brief, token = TOKENS.admin) {
  return call('POST', ROUTES.generation, { token, body: brief });
}

async function readArtifact(call, artifactId, token = TOKENS.admin) {
  return call('GET', ROUTES.artifact(artifactId), { token });
}

function filesWithContent(record) {
  const files = record?.files ?? record?.manifest?.files ?? [];
  return normalizeFiles(files.map((file) => ({
    path: file.path,
    text: file.text ?? file.content,
    bytes: file.bytes,
    sha256: file.sha256,
  })));
}

const qaOf = (record) => record?.qa ?? record?.generation?.qa ?? null;

test('AC-001: landscaping, cleaning and auto-detailing briefs render, pass QA, and pass the L&O mock import', () => withGenerationApi(async ({ call }) => {
  for (const templateId of TEMPLATE_IDS) {
    const brief = buildBrief(templateId);
    const generated = await generate(call, brief);
    assert.equal(generated.status, 200, `${templateId} generation failed: ${JSON.stringify(generated.body)}`);
    assert.equal(generated.body.workspace_id, WORKSPACE, 'the workspace comes from the token');
    assert.match(generated.body.artifact_id, uuid);
    assert.equal(generated.body.template_id, templateId);
    assert.equal(generated.body.approval_state, 'draft', 'a QA-passed render starts at draft');
    assert.equal(qaOf(generated.body)?.result, 'pass', `${templateId} records a passing QA result`);

    const artifact = await readArtifact(call, generated.body.artifact_id);
    assert.equal(artifact.status, 200);
    const files = filesWithContent(artifact.body);
    // The pack's two files plus the in-set LICENSES.txt the storage contract
    // requires (ARTIFACT-VERSIONS-AND-STORAGE.md §3.2); byte-order sorted.
    assert.deepEqual(files.map((file) => file.path), ['LICENSES.txt', 'index.html', 'styles.css']);
    assert.ok(files.find((file) => file.path === 'index.html').bytes.length > 0, 'root index.html is delivered');

    assert.equal(validateExport(files).ok, true, `${templateId} passes the portable export contract`);
    assert.equal(validateSiteSmoke(files).ok, true, `${templateId} passes the QA smoke floor`);

    const manifest = artifact.body.manifest ?? buildManifest({
      artifactId: generated.body.artifact_id,
      leadRef: brief.lead_ref,
      files,
    });
    const imported = mockLoImport(files, manifest);
    assert.equal(imported.accepted, true, `${templateId} L&O mock import: ${imported.code} ${imported.detail ?? ''}`);
  }
}));

test('AC-001: the same brief renders byte-identical files and ZIP bytes on every attempt', () => withGenerationApi(async ({ call }) => {
  const brief = buildBrief('landscaping');
  const first = await generate(call, brief);
  const second = await generate(call, brief);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.notEqual(first.body.artifact_id, second.body.artifact_id, 'each attempt is a new immutable version');

  const firstFiles = filesWithContent((await readArtifact(call, first.body.artifact_id)).body);
  const secondFiles = filesWithContent((await readArtifact(call, second.body.artifact_id)).body);
  assert.deepEqual(
    secondFiles.map((file) => [file.path, sha256Hex(file.bytes)]),
    firstFiles.map((file) => [file.path, sha256Hex(file.bytes)]),
    'the renderer is deterministic: identical inputs give identical file hashes',
  );
  assert.equal(second.body.bundle_zip_sha256, first.body.bundle_zip_sha256, 'the deterministic ZIP is stable');
}));

test('AC-001: a brief carrying a fake review is refused fail-closed and creates no artifact', () => withGenerationApi(async ({ call }) => {
  const before = await call('GET', ROUTES.artifacts, { token: TOKENS.admin });
  assert.equal(before.status, 200);

  const refused = await generate(call, REJECTED_BRIEF);
  assert.ok([400, 422].includes(refused.status), `expected a fail-closed refusal, got ${refused.status}`);
  assert.ok(['brief_invalid', 'render_failed', 'forbidden_fact'].includes(refused.body.error), JSON.stringify(refused.body));
  assert.equal(refused.body.artifact_id, undefined, 'a refused brief produces no artifact');

  const after = await call('GET', ROUTES.artifacts, { token: TOKENS.admin });
  assert.equal(after.status, 200);
  const list = (body) => body.artifacts ?? body.results ?? body.rows ?? [];
  assert.equal(list(after.body).length, list(before.body).length, 'a refused render leaves no partial version');
}));

test('AC-001: an unknown template id is refused without writing anything', () => withGenerationApi(async ({ call }) => {
  const brief = buildBrief('landscaping');
  brief.template_id = 'roofing';
  const refused = await generate(call, brief);
  assert.ok([400, 422].includes(refused.status));
  assert.ok(['template_unknown', 'pack_invalid', 'brief_invalid'].includes(refused.body.error), JSON.stringify(refused.body));
  assert.equal(refused.body.artifact_id, undefined);
}));

test('AC-001: generation is workspace-scoped from the token, not the brief body', () => withGenerationApi(async ({ call }) => {
  const listOf = (body) => body.artifacts ?? body.results ?? body.rows ?? [];
  assert.notEqual(WORKSPACE_B, WORKSPACE, 'the forged body workspace really differs from the token workspace');

  // Workspace A's token, a brief that names workspace B: the body never decides.
  const forged = await generate(call, buildBrief('cleaning', { workspaceId: WORKSPACE_B }));
  if (forged.status === 200) {
    assert.equal(forged.body.workspace_id, WORKSPACE, 'scoped to the token workspace, not the body');
    const own = await readArtifact(call, forged.body.artifact_id);
    assert.equal(own.status, 200);
    assert.equal(own.body.workspace_id, WORKSPACE);
    assert.equal((await readArtifact(call, forged.body.artifact_id, TOKENS.otherAdmin)).status, 404, 'workspace B cannot read it');
  } else {
    assert.ok([400, 403, 422].includes(forged.status), `a mismatched workspace is scoped or refused, got ${forged.status}`);
    assert.equal(forged.body.artifact_id, undefined, 'a refused brief writes nothing');
  }

  // Whatever the outcome, nothing landed in workspace B.
  const otherList = await call('GET', ROUTES.artifacts, { token: TOKENS.otherAdmin });
  assert.equal(otherList.status, 200);
  assert.deepEqual(listOf(otherList.body), [], 'workspace B lists nothing it did not generate');

  // Workspace B generating its own draft stays in B and is invisible to A.
  const own = await generate(call, buildBrief('cleaning', { workspaceId: WORKSPACE_B }), TOKENS.otherAdmin);
  assert.equal(own.status, 200, 'workspace B may generate its own draft');
  assert.equal(own.body.workspace_id, OTHER_WORKSPACE);
  assert.equal((await readArtifact(call, own.body.artifact_id, TOKENS.admin)).status, 404);
  const ownList = listOf((await call('GET', ROUTES.artifacts, { token: TOKENS.admin })).body);
  assert.ok(!ownList.some((row) => row.artifact_id === own.body.artifact_id), 'workspace A never lists B art');
}));

test('AC-001: an unauthenticated or ingest-scoped generation request is refused', () => withGenerationApi(async ({ call }) => {
  const brief = buildBrief('auto-detailing');
  const anonymous = await call('POST', ROUTES.generation, { body: brief });
  assert.equal(anonymous.status, 401);
  const ingest = await generate(call, brief, TOKENS.ingest);
  assert.equal(ingest.status, 403);
  assert.equal((await call('GET', ROUTES.artifacts)).status, 401);
}));

// The frozen fixtures are the source of the template ids this suite drives.
test('AC-001: the three declared template ids match the frozen brief fixtures', () => {
  assert.deepEqual(Object.keys(BRIEFS).sort(), [...TEMPLATE_IDS].sort());
});
