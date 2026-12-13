// Shared harness for the immutable artifact version store (M2, workstream E).
//
// Everything is real production code: the SQLite store is opened through
// `openStore` (which applies migrations/0005), the private artifact root is a
// throwaway directory, and versions are built with the slice's own record
// builders over the repository's frozen template packs and briefs. Nothing
// here is a fixture-only shortcut around the store's validation.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { openStore, provisionWorkspace } from '../../src/store/db.mjs';
import { loadPack, renderSite } from '../../../../src/render/render.mjs';
import {
  buildBundleZip,
  buildGenerationRecord,
  buildLicenseRecord,
  buildManifest,
  buildLicensesText,
  manifestDigest,
  normalizeFiles,
  sha256Hex,
  withLicenses,
} from '../../src/implement-immutable/records.mjs';
import { createImmutableArtifactStore } from '../../src/implement-immutable/store.mjs';
import { createDecisionLog } from '../../src/g3-approve/decision-log.mjs';
import { buildDecisionRecord } from '../../src/g3-approve/service.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../../../..');
export const PACKS_DIR = path.join(REPO_ROOT, 'templates', 'sites');
export const WORKSPACE = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41';
export const OTHER_WORKSPACE = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52';
export const TEMPLATE_IDS = Object.freeze(['landscaping', 'cleaning', 'auto-detailing']);
export const GENERATED_AT = '2026-12-02T12:34:56.000Z';
export const FINISHED_AT = '2026-12-02T12:35:40.000Z';

const readBrief = (templateId) => JSON.parse(fs.readFileSync(
  path.join(REPO_ROOT, 'tests', 'fixtures', 'templates', templateId, 'brief.json'),
  'utf8',
));
export const BRIEFS = Object.freeze(Object.fromEntries(
  TEMPLATE_IDS.map((templateId) => [templateId, readBrief(templateId)]),
));

const packs = new Map();
const packFor = (templateId) => {
  if (!packs.has(templateId)) packs.set(templateId, loadPack(path.join(PACKS_DIR, templateId)));
  return packs.get(templateId);
};

/** Render one frozen brief through the real renderer; add the in-set rights summary. */
export function renderTemplate(templateId) {
  const rendered = renderSite(packFor(templateId), BRIEFS[templateId]);
  return withLicenses(rendered.files);
}

/** Replace/add one text file in a rendered set (for adversarial bytes). */
export function replaceFile(files, filePath, text) {
  const replaced = files
    .filter((file) => file.path !== filePath)
    .concat({ path: filePath, bytes: Buffer.from(text, 'utf8') });
  return normalizeFiles(replaced);
}

/**
 * Build one complete version for `files`: the manifest, per-file license
 * record, generation/QA record and deterministic ZIP all name the same bytes.
 */
export function versionFor({
  templateId,
  files,
  artifactId = randomUUID(),
  leadRef = BRIEFS[templateId].lead_ref,
  ordinal = 1,
  supersedes = null,
  approvalState = 'draft',
  qaResult = 'pass',
  costMicroUsd = 0,
  generatedAt = GENERATED_AT,
  finishedAt = FINISHED_AT,
  model = 'fixture-1',
  adapterId = 'stub-copy',
  seed = `fixture-${ordinal}`,
} = {}) {
  const normalized = normalizeFiles(files);
  const manifest = buildManifest({
    workspaceId: WORKSPACE,
    artifactId,
    leadRef,
    generatedAt,
    files: normalized,
  });
  const licenses = buildLicenseRecord({
    workspaceId: WORKSPACE,
    artifactId,
    leadRef,
    files: normalized,
  });
  const checks = [
    { id: 'zip_safety', result: 'pass' },
    { id: 'lo_compatibility', result: 'pass' },
    { id: 'navigation', result: 'pass' },
    { id: 'accessibility', result: 'pass' },
    { id: 'broken_links', result: 'pass' },
    { id: 'responsiveness', result: qaResult },
    { id: 'screenshot_quality', result: qaResult },
  ];
  const zip = buildBundleZip(normalized);
  const generation = buildGenerationRecord({
    workspaceId: WORKSPACE,
    artifactId,
    leadRef,
    generatedAt,
    lineageOrdinal: ordinal,
    supersedes,
    templateId,
    templateVersion: packFor(templateId).version,
    provenance: {
      copy_source: 'model:stub-copy/fixture-1',
      adapter: { id: adapterId, model, cost_usd: costMicroUsd / 1_000_000 },
    },
    seed,
    costMicroUsd,
    qa: { result: qaResult, checks },
    approvalState,
    approvalAt: null,
    bundleZipSha256: sha256Hex(zip),
    finishedAt,
  });
  return { artifactId, files: normalized, manifest, licenses, generation, zip };
}

/** Write a complete version through the production store. */
export function writeVersion(store, version) {
  return store.writeVersion({
    workspaceId: WORKSPACE,
    artifactId: version.artifactId,
    files: version.files,
    manifest: version.manifest,
    licenses: version.licenses,
    generation: version.generation,
    zip: version.zip,
  });
}

/**
 * Record one human G3 decision in the append-only decision log under `root`,
 * exactly as the approval route does. Approval state only ever comes from here.
 */
export function recordDecision(root, version, decision, extra = {}) {
  const record = buildDecisionRecord({
    workspaceId: WORKSPACE,
    artifactId: version.artifactId,
    leadRef: version.manifest.lead_ref,
    body: {
      decision,
      reviewer: 'Pat Reviewer',
      decided_at: '2026-12-02T15:00:00.000Z',
      reason: decision === 'approve' ? undefined : 'fixture reason',
      ...(decision === 'approve' ? { bundle_zip_sha256: version.generation.bundle_zip_sha256 } : {}),
      ...extra,
    },
  });
  return createDecisionLog({ artifactsDir: root }).append(WORKSPACE, version.artifactId, record);
}

/**
 * Open a fresh in-memory SQLite store and private artifact root, provision the
 * fixture workspace, and run `run({ db, store, root, close })`.
 */
export async function withStore(run, { workspaceId = WORKSPACE, slug = 'fixture-workspace' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm2-immutable-'));
  const db = openStore(':memory:');
  provisionWorkspace(db, { workspaceId, slug });
  let tick = 0;
  const store = createImmutableArtifactStore({
    db,
    artifactsDir: root,
    now: () => new Date(Date.parse(GENERATED_AT) + tick++).toISOString(),
  });
  try {
    return await run({ db, store, root });
  } finally {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export {
  buildBundleZip,
  buildGenerationRecord,
  buildLicenseRecord,
  buildLicensesText,
  buildManifest,
  manifestDigest,
  normalizeFiles,
  sha256Hex,
  withLicenses,
};
