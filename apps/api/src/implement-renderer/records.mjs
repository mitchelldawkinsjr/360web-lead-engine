// Artifact records the generation route writes beside a rendered site.
//
// docs/contracts/SITE-TEMPLATES-AND-RENDERER.md §5/§7: the renderer emits the
// delivered file set; the generation provenance (template id and version,
// copy source, adapter/model and cost) is recorded beside the artifact record.
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §3 fixes the three
// out-of-band records and the deterministic archive profile:
//
//   manifest.json         the artifact record (ARTIFACT-AND-CLAIM-RECORDS.md §2)
//   asset-licenses.json   per-file rights, `generated-original` for pack work
//   generation.json       model, cost, template/version, lineage and QA
//   files/<path>          the delivered bytes (the exact served set)
//   bundle.zip            deterministic ZIP of files/ (§4)
//
// Two invariants are load-bearing and enforced here rather than trusted:
//
// - **The delivered set is complete and sorted.** `LICENSES.txt` (the
//   human-readable half of the rights record, storage §3.2) always rides in
//   the file set; nothing referencing internal ids or third-party assets is
//   invented, and no entry exists that is not in the manifest.
// - **One digest formula.** `bundle_sha256` is the Launch & Own
//   `manifestDigest` formula and `bundle.zip` is the profile from
//   `implement-versioned/zip.mjs` — the same modules the M4 exchange verifies
//   stored archives with, so a version this route writes is readable by that
//   verifier unchanged.
//
// The manifest is the only place a workspace/lead/artifact key appears. The
// delivered files must stay free of them (PORTABLE-SITE-EXPORT.md §2), which
// is why LICENSES.txt names no ids.

import { buildDeterministicZip, bundleDigest, sha256Hex } from '../implement-versioned/zip.mjs';

export const GENERATOR = '360web-lead-engine';
export const RENDERER_VERSION = '0.1.0';
export const QA_RULES_VERSION_STRING = '0.1.0';
export const LICENSES_PATH = 'LICENSES.txt';
export const MANIFEST_KIND = 'site-bundle-manifest';
export const LICENSES_KIND = 'artifact-asset-licenses';
export const GENERATION_KIND = 'artifact-generation-record';

const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export const toBytes = (value) => (Buffer.isBuffer(value) ? value : Buffer.from(String(value ?? ''), 'utf8'));

/** `[{ path, text }]` from the renderer → `[{ path, bytes, sha256 }]`, sorted. */
export function normalizeFiles(files) {
  return files
    .map((file) => {
      const bytes = toBytes(file.bytes ?? file.text);
      return { path: file.path, bytes, sha256: sha256Hex(bytes) };
    })
    .sort(byPath);
}

/**
 * The human-readable rights summary that ships inside the delivered site.
 *
 * Deterministic from the file set alone: no artifact/workspace id, no clock,
 * no model output. Every file in a v1 pack is pipeline work product, so the
 * licence is `generated-original` (storage §3.2); a third-party asset cannot
 * appear here without an entry in the pack's own `assets` manifest and a
 * licensing review, and v1 packs ship none.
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
  return files
    .map((file) => ({ path: file.path, bytes: file.bytes, sha256: sha256Hex(file.bytes) }))
    .sort(byPath);
}

/** The out-of-band artifact record (ARTIFACT-AND-CLAIM-RECORDS.md §2). */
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
    files: normalized.map((file) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: file.sha256 })),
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
  supersedes,
  templateId,
  templateVersion,
  provenance,
  seed,
  costMicroUsd,
  qa,
  approvalState,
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
    ...(typeof provenance?.note === 'undefined' ? {} : { note: provenance.note }),
    lineage_ordinal: lineageOrdinal,
    supersedes: supersedes ?? null,
    template_id: templateId,
    template_version: templateVersion,
    copy_source: provenance?.copy_source ?? 'template-default',
    renderer_version: RENDERER_VERSION,
    model: provenance?.adapter?.model ?? 'none',
    model_version: provenance?.adapter?.model ?? 'none',
    adapter_id: provenance?.adapter?.id ?? 'none',
    seed,
    cost_micro_usd: costMicroUsd,
    generated_at: generatedAt,
    qa: {
      result: qa.result,
      checks: qa.checks,
      qa_version: QA_RULES_VERSION_STRING,
      finished_at: finishedAt,
    },
    approval_state: approvalState,
    approval_at: null,
    bundle_zip_sha256: bundleZipSha256,
  };
}

export const buildBundleZip = (files) => buildDeterministicZip(files);

export { bundleDigest, sha256Hex };
