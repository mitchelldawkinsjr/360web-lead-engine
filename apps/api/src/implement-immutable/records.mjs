// Record builders for one immutable artifact version.
//
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §2–§4 fixes the on-disk
// shape this slice commits:
//
//   <root>/<workspace_id>/<artifact_id>/files/<path>        delivered bytes
//   <root>/<workspace_id>/<artifact_id>/manifest.json       artifact record
//   <root>/<workspace_id>/<artifact_id>/asset-licenses.json per-file rights
//   <root>/<workspace_id>/<artifact_id>/generation.json     model/cost/QA/lineage
//   <root>/<workspace_id>/<artifact_id>/bundle.zip          deterministic ZIP
//
// The builders here are deliberately small and pure: they make the three
// out-of-band records from the exact delivered file set, so the store can
// validate that the manifest, license record and generation record all name
// the same bytes. The store never trusts a caller-supplied record: it
// recomputes every digest and rejects a record that disagrees.
//
// `LICENSES.txt` is the human-readable half of the rights record and is part
// of the delivered file set (§3.2). It names no workspace, lead or artifact
// id, so the delivered site stays free of internal identifiers.

import { createHash } from 'node:crypto';

import { buildDeterministicZip, bundleDigest } from '../implement-direct/zip.mjs';

export const GENERATOR = '360web-lead-engine';
export const RENDERER_VERSION = '0.1.0';
export const QA_VERSION = '0.1.0';
export const LICENSES_PATH = 'LICENSES.txt';
export const MANIFEST_KIND = 'site-bundle-manifest';
export const LICENSES_KIND = 'artifact-asset-licenses';
export const GENERATION_KIND = 'artifact-generation-record';

const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

export const toBytes = (value) => (Buffer.isBuffer(value)
  ? value
  : Buffer.from(String(value ?? ''), 'utf8'));

/** `[{ path, text }]` or `[{ path, bytes }]` → `[{ path, bytes, sha256 }]`, sorted. */
export function normalizeFiles(files) {
  return files
    .map((file) => {
      const bytes = toBytes(file.bytes ?? file.text);
      return { path: file.path, bytes, sha256: sha256Hex(bytes) };
    })
    .sort(byPath);
}

/** The deterministic archive for the exact delivered bytes (§4). */
export const buildBundleZip = (files) => buildDeterministicZip(normalizeFiles(files));

/** The Launch & Own `manifestDigest` formula, used as `manifest.bundle_sha256`. */
export const manifestDigest = (files) => bundleDigest(normalizeFiles(files));

/**
 * Human-readable rights summary shipped inside the delivered site.
 * Deterministic from the file set alone: no ids, no clock, no model output.
 */
export function buildLicensesText(files) {
  const lines = [
    'Delivered site — rights summary',
    '',
    'This site was generated for the business it describes. No customer reviews,',
    'third-party logos, stock photography or invented credentials are included.',
    '',
    'Rights per delivered file:',
    ...normalizeFiles(files).map((file) => `- ${file.path}: generated-original`),
    '',
    'generated-original work product passes to the site owner on acceptance.',
    '',
  ];
  return lines.join('\n');
}

/** Rendered pack files plus the in-set rights summary, in manifest order. */
export function withLicenses(renderedFiles) {
  const files = normalizeFiles(renderedFiles).filter((file) => file.path !== LICENSES_PATH);
  files.push({ path: LICENSES_PATH, bytes: toBytes(buildLicensesText(files)) });
  return normalizeFiles(files);
}

/** Out-of-band artifact record (docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md §2). */
export function buildManifest({ workspaceId, artifactId, leadRef, generatedAt, files }) {
  const normalized = normalizeFiles(files);
  return {
    schema_version: 1,
    kind: MANIFEST_KIND,
    generator: GENERATOR,
    workspace_id: workspaceId,
    artifact_id: artifactId,
    lead_ref: leadRef,
    entry_point: 'index.html',
    generated_at: generatedAt,
    files: normalized.map((file) => ({
      path: file.path,
      bytes: file.bytes.byteLength,
      sha256: file.sha256,
    })),
    bundle_sha256: bundleDigest(normalized),
  };
}

/** Per-file rights record (storage §3.2); never rides inside the ZIP. */
export function buildLicenseRecord({ workspaceId, artifactId, leadRef, files }) {
  return {
    schema_version: 1,
    kind: LICENSES_KIND,
    generator: GENERATOR,
    workspace_id: workspaceId,
    artifact_id: artifactId,
    lead_ref: leadRef,
    assets: normalizeFiles(files).map((file) => ({
      path: file.path,
      license_id: 'generated-original',
      provenance: {
        source: 'generated',
        source_url: null,
        note: file.path === LICENSES_PATH
          ? 'Pipeline-generated rights summary.'
          : 'Pipeline-generated work product from the licensed template pack and verified public facts.',
      },
    })),
  };
}

/** Generation/QA/cost record (storage §3.3). */
export function buildGenerationRecord({
  workspaceId,
  artifactId,
  leadRef,
  generatedAt,
  lineageOrdinal,
  supersedes = null,
  templateId,
  templateVersion,
  provenance = {},
  seed,
  costMicroUsd,
  qa,
  approvalState,
  approvalAt = null,
  bundleZipSha256,
  finishedAt,
}) {
  return {
    schema_version: 1,
    kind: GENERATION_KIND,
    generator: GENERATOR,
    workspace_id: workspaceId,
    artifact_id: artifactId,
    lead_ref: leadRef,
    lineage_ordinal: lineageOrdinal,
    supersedes,
    template_id: templateId,
    template_version: templateVersion,
    copy_source: provenance.copy_source ?? 'template-default',
    renderer_version: RENDERER_VERSION,
    model: provenance.adapter?.model ?? 'none',
    model_version: provenance.adapter?.model ?? 'none',
    adapter_id: provenance.adapter?.id ?? 'none',
    seed,
    cost_micro_usd: costMicroUsd,
    generated_at: generatedAt,
    qa: {
      result: qa.result,
      checks: qa.checks,
      qa_version: QA_VERSION,
      finished_at: finishedAt,
    },
    approval_state: approvalState,
    approval_at: approvalAt,
    bundle_zip_sha256: bundleZipSha256,
  };
}

export default {
  GENERATOR,
  LICENSES_KIND,
  LICENSES_PATH,
  MANIFEST_KIND,
  GENERATION_KIND,
  buildBundleZip,
  buildGenerationRecord,
  buildLicenseRecord,
  buildLicensesText,
  buildManifest,
  manifestDigest,
  normalizeFiles,
  sha256Hex,
  toBytes,
  withLicenses,
};
