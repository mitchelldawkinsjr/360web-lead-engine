// AC-001 acceptance tests — three template types over the M2 generation API.
//
// Acceptance line (milestone M2): "three template types pass fixtures/QA and
// L&O mock import". Proven through the authenticated public entry point
// POST /v1/generation/drafts, the artifact read, the independent portable
// export and QA smoke rules, and the mock Launch & Own importer in
// tests/helpers/m2-fixture.mjs.
//
// The tests are written ahead of the M2 generation stream, so each one lands
// with a skip option naming that stream. The implementing stream removes the
// option when the route exists; if the landed surface differs, the declared
// expectations in test/m2/README.md and this file are adjusted first, then
// the test is enabled. Contracted behavior (template inputs, export rules,
// QA floor, L&O import rules, fail-closed rejection) is not adjustable here.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS, WORKSPACE, OTHER_WORKSPACE, withApi } from '../helpers.mjs';
import {
  BRIEFS,
  REJECTED_BRIEF,
  ROUTES,
  TEMPLATE_IDS,
  WORKSPACE_A,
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

const SKIP_GENERATION =
  'AC-001 awaits the M2 generation stream: POST /v1/generation/drafts is not implemented yet. '
  + 'Enable by removing this skip option when the route renders the three template packs and records QA.';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

const withGenerationApi = (run) => {
  const artifactsDir = createTempDir('m2-ac-001-');
  return withApi(run, { artifactsDir }).finally(() => removeTempDir(artifactsDir));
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

test('AC-001: landscaping, cleaning and auto-detailing briefs render, pass QA, and pass the L&O mock import', { skip: SKIP_GENERATION }, () => withGenerationApi(async ({ call }) => {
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
    assert.deepEqual(files.map((file) => file.path), ['index.html', 'styles.css']);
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

test('AC-001: the same brief renders byte-identical files and ZIP bytes on every attempt', { skip: SKIP_GENERATION }, () => withGenerationApi(async ({ call }) => {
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

test('AC-001: a brief carrying a fake review is refused fail-closed and creates no artifact', { skip: SKIP_GENERATION }, () => withGenerationApi(async ({ call }) => {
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

test('AC-001: an unknown template id is refused without writing anything', { skip: SKIP_GENERATION }, () => withGenerationApi(async ({ call }) => {
  const brief = buildBrief('landscaping');
  brief.template_id = 'roofing';
  const refused = await generate(call, brief);
  assert.ok([400, 422].includes(refused.status));
  assert.ok(['template_unknown', 'pack_invalid', 'brief_invalid'].includes(refused.body.error), JSON.stringify(refused.body));
  assert.equal(refused.body.artifact_id, undefined);
}));

test('AC-001: generation is workspace-scoped from the token, not the brief body', { skip: SKIP_GENERATION }, () => withGenerationApi(async ({ call }) => {
  const brief = buildBrief('cleaning', { workspaceId: WORKSPACE_A });
  const generated = await generate(call, brief);
  assert.equal(generated.status, 200);
  assert.equal(generated.body.workspace_id, WORKSPACE, 'workspace A token wins');

  const crossTenant = await generate(call, { ...brief, workspace_id: WORKSPACE_B }, TOKENS.otherAdmin);
  assert.equal(crossTenant.status, 200, 'workspace B may generate its own draft');
  assert.equal(crossTenant.body.workspace_id, OTHER_WORKSPACE);
  assert.notEqual(crossTenant.body.artifact_id, generated.body.artifact_id);

  const hidden = await readArtifact(call, generated.body.artifact_id, TOKENS.otherAdmin);
  assert.equal(hidden.status, 404, 'workspace B can never read workspace A art');
  assert.equal((await readArtifact(call, crossTenant.body.artifact_id, TOKENS.admin)).status, 404);
}));

test('AC-001: an unauthenticated or ingest-scoped generation request is refused', { skip: SKIP_GENERATION }, () => withGenerationApi(async ({ call }) => {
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
