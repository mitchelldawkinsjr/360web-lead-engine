// Immutable artifact version store (M2, artifact versions and storage).
//
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §2 fixes the private
// directory layout; migration 0005 adds the workspace-scoped D1 index over it.
// This module is the one writer/reader for that pair:
//
//   <root>/<workspace_id>/<artifact_id>/files/<path>
//   <root>/<workspace_id>/<artifact_id>/manifest.json
//   <root>/<workspace_id>/<artifact_id>/asset-licenses.json
//   <root>/<workspace_id>/<artifact_id>/generation.json
//   <root>/<workspace_id>/<artifact_id>/bundle.zip
//
// The method shape deliberately matches the renderer/approval stores
// (`listVersions`, `readVersion`, `readLineage`, `writeVersion`), so the
// wiring stream can inject this store wherever those slices accept one.
//
// Enforced here, not documented and hoped for:
//
// - **Write-once.** A version is staged under <root>/.staging and renamed into
//   its final prefix. The rename fails on an existing prefix, and the SQL
//   primary key rejects a duplicate artifact id. Nothing under a committed
//   version prefix is ever rewritten.
// - **Scoped and contained.** The workspace comes from the authenticated
//   caller, both id segments must be lowercase UUIDs, every file path is a
//   relative import-safe path, and resolution is contained under the root.
// - **One validated byte set.** The manifest, asset-license record and
//   generation record must all name exactly the delivered file set; every
//   digest is recomputed. Reads re-verify the stored files and rebuild the
//   deterministic archive, so preview bytes and the downloadable ZIP are the
//   same bytes or the version is not returned at all.
// - **No chrome inside.** Preview banners, analytics and tracking markers are
//   refused in the delivered file set, as are the out-of-band records
//   themselves. Preview decoration belongs to the preview origin at serve
//   time.
// - **No contact/eligibility state.** A stored generation record carries no
//   preview URL, outreach flag or contactability field; rejected output stays
//   un-contactable by construction. `readBundleZip` additionally serves only
//   an approved, QA-passed version.

import fs from 'node:fs';
import path from 'node:path';

import { transaction } from '../store/db.mjs';
import { createDecisionLog } from '../g3-approve/decision-log.mjs';
import { deriveApproval } from '../g3-approve/service.mjs';
import {
  MANIFEST_KIND,
  LICENSES_KIND,
  GENERATION_KIND,
  GENERATOR,
  LICENSES_PATH,
  buildBundleZip,
  manifestDigest,
  normalizeFiles,
  sha256Hex,
} from './records.mjs';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const LEAD_REF = /^mi:[a-z0-9]+(?: [a-z0-9]+)*:[a-z0-9]+(?: [a-z0-9]+)*$/;
const STAGING_DIR = '.staging';

export const ARTIFACT_STORE_LIMITS = Object.freeze({
  maxFiles: 128,
  maxFileBytes: 2 * 1024 * 1024,
  maxSiteBytes: 8 * 1024 * 1024,
  maxZipBytes: 6 * 1024 * 1024,
});

export const APPROVAL_STATES = Object.freeze(['draft', 'qa_failed', 'rejected', 'approved', 'revoked']);
export const QA_RESULTS = Object.freeze(['pass', 'fail']);

// Out-of-band records never travel inside the delivered site (storage §4).
const OUT_OF_BAND_NAMES = new Set([
  'template.json', 'manifest.json', 'generation.json', 'asset-licenses.json', 'qa-report.json',
]);

// Preview chrome and outreach tracking never persist in the delivered bytes
// (storage §5). This mirrors tests/artifact-check.mjs' storage-side denylist.
const CHROME_MARKERS = Object.freeze([
  'googletagmanager', 'google-analytics', 'gtag(', 'fbq(', 'connect.facebook.net',
  'scorecardresearch', 'preview-chrome', 'x-seos-preview', 'seos-preview',
  'utm_source=', 'utm_medium=', 'utm_campaign=',
]);

// Contact/eligibility is derived at read time, never stored on a version.
const FORBIDDEN_GENERATION_FIELDS = new Set([
  'preview_url', 'preview_link', 'preview_token', 'outreach_eligible', 'outreach_approved',
  'contact_eligible', 'contactable', 'eligible', 'contact_flag', 'preview_chrome',
]);

const PROVENANCE_SOURCES = new Set(['generated', 'template', 'third-party']);

// The importable extension vocabulary (site handoff §2, mirrored by the
// export/QA rule modules). Keeping it here means a file the store accepts can
// reach the L&O boundary without a rename.
const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8', rsc: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8', xml: 'application/xml', rss: 'application/rss+xml', atom: 'application/atom+xml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  pdf: 'application/pdf', wasm: 'application/wasm', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg',
  wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', vtt: 'text/vtt; charset=utf-8',
};

const NAME_PATTERN = /^[a-z0-9_][a-z0-9 _.,+@()[\]~-]{0,119}$/i;
const SPECIAL_NAME = /^(?:functions|_worker\.js|_headers|_redirects|_routes\.json|wrangler\.(?:jsonc?|toml))$/i;

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const contentType = (filePath) => {
  const extension = /\.([a-z0-9]+)$/i.exec(filePath)?.[1]?.toLowerCase();
  return Object.hasOwn(TYPES, extension) ? TYPES[extension] : null;
};
const safeSegment = (name) => NAME_PATTERN.test(name)
  && !/[. ]$/.test(name)
  && !SPECIAL_NAME.test(name)
  && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
const isImportablePath = (filePath) => typeof filePath === 'string'
  && filePath.length > 0
  && filePath.length <= 240
  && filePath.split('/').every(safeSegment)
  && Boolean(contentType(filePath));

class ArtifactStoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ArtifactStoreError';
    this.code = code;
  }
}

const invalid = (message) => new ArtifactStoreError('artifact_invalid', message);
const exists = (message) => new ArtifactStoreError('artifact_exists', message);
const lineageConflict = (message) => new ArtifactStoreError('lineage_conflict', message);

function containedPath(base, ...segments) {
  const resolved = path.resolve(base, ...segments);
  const prefix = path.resolve(base) + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

function readJson(target) {
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(target, value) {
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
}

function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function scanForbiddenFields(node, trail, found) {
  if (Array.isArray(node)) {
    node.forEach((value, index) => scanForbiddenFields(value, `${trail}${index}.`, found));
    return;
  }
  if (!isPlainObject(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (FORBIDDEN_GENERATION_FIELDS.has(key.toLowerCase())) found.push(`${trail}${key}`);
    scanForbiddenFields(value, `${trail}${key}.`, found);
  }
}

/**
 * Validate and normalize the delivered file set. Returns sorted
 * `[{ path, bytes, sha256 }]`; throws `artifact_invalid` on any violation.
 */
export function validateFileSet(files) {
  if (!Array.isArray(files) || files.length === 0) throw invalid('a version needs a non-empty file set');
  if (files.length > ARTIFACT_STORE_LIMITS.maxFiles) {
    throw invalid(`the delivered site has ${files.length} files (max ${ARTIFACT_STORE_LIMITS.maxFiles})`);
  }

  const normalized = normalizeFiles(files);
  const seen = new Set();
  let total = 0;
  for (const file of normalized) {
    if (!isPlainObject(file) || typeof file.path !== 'string') throw invalid('each file needs a path');
    if (!isImportablePath(file.path)) throw invalid(`not an importable bundle path: ${file.path}`);
    if (!Buffer.isBuffer(file.bytes)) throw invalid(`file bytes must be a Buffer: ${file.path}`);
    if (file.bytes.byteLength > ARTIFACT_STORE_LIMITS.maxFileBytes) {
      throw invalid(`${file.path} exceeds the per-file byte limit`);
    }
    const identity = file.path.toLowerCase();
    if (seen.has(identity)) throw invalid(`duplicate file path (case-insensitive): ${file.path}`);
    seen.add(identity);
    total += file.bytes.byteLength;
    if (total > ARTIFACT_STORE_LIMITS.maxSiteBytes) throw invalid('the delivered site exceeds the site byte limit');

    const basename = file.path.slice(file.path.lastIndexOf('/') + 1).toLowerCase();
    if (OUT_OF_BAND_NAMES.has(basename)) throw invalid(`${file.path} is an out-of-band record, not a delivered file`);
    if (file.path.toLowerCase().startsWith('screenshots/')) throw invalid('QA screenshots never ride in the delivered site');

    // Preview chrome and outreach tracking must be injected by the preview
    // origin at serve time, never stored in the delivered bytes.
    const text = file.bytes.toString('latin1').toLowerCase();
    for (const marker of CHROME_MARKERS) {
      if (text.includes(marker)) throw invalid(`${file.path} carries stored preview chrome/tracking: ${marker}`);
    }
  }

  if (!normalized.some((file) => file.path === 'index.html')) throw invalid('the delivered set must carry a root index.html');
  if (!normalized.some((file) => file.path === LICENSES_PATH)) {
    throw invalid(`the delivered set must carry ${LICENSES_PATH} (the human-readable rights record)`);
  }
  return normalized;
}

/** Validate the out-of-band artifact record against the delivered bytes. */
export function validateManifest(manifest, { workspaceId, artifactId, files }) {
  if (!isPlainObject(manifest)) throw invalid('manifest.json must be an object');
  if (manifest.schema_version !== 1) throw invalid('manifest.schema_version must be 1');
  if (manifest.kind !== MANIFEST_KIND) throw invalid(`manifest.kind must be ${MANIFEST_KIND}`);
  if (manifest.generator !== GENERATOR) throw invalid(`manifest.generator must be ${GENERATOR}`);
  if (manifest.workspace_id !== workspaceId) throw invalid('manifest.workspace_id must equal the token workspace');
  if (manifest.artifact_id !== artifactId) throw invalid('manifest.artifact_id must equal the committed version id');
  if (typeof manifest.lead_ref !== 'string' || !LEAD_REF.test(manifest.lead_ref)) {
    throw invalid('manifest.lead_ref must be the mi:<name>:<city> shape');
  }
  if (manifest.entry_point !== 'index.html') throw invalid('manifest.entry_point must be index.html');
  if (!isInstant(manifest.generated_at)) throw invalid('manifest.generated_at must be an instant');

  const expected = files.map((file) => ({
    path: file.path,
    bytes: file.bytes.byteLength,
    sha256: file.sha256,
  }));
  if (!Array.isArray(manifest.files) || JSON.stringify(manifest.files) !== JSON.stringify(expected)) {
    throw invalid('manifest.files must equal the delivered file set (sorted, with byte counts and SHA-256)');
  }
  if (manifest.bundle_sha256 !== manifestDigest(files)) {
    throw invalid('manifest.bundle_sha256 does not match the delivered bytes');
  }
  return manifest.lead_ref;
}

/** Validate the per-file rights record (§3.2) against the manifest set. */
export function validateLicenseRecord(licenses, { workspaceId, artifactId, leadRef, files }) {
  if (!isPlainObject(licenses)) throw invalid('asset-licenses.json must be an object');
  if (licenses.schema_version !== 1) throw invalid('asset-licenses.schema_version must be 1');
  if (licenses.kind !== LICENSES_KIND) throw invalid(`asset-licenses.kind must be ${LICENSES_KIND}`);
  if (licenses.generator !== GENERATOR) throw invalid(`asset-licenses.generator must be ${GENERATOR}`);
  if (licenses.workspace_id !== workspaceId) throw invalid('asset-licenses.workspace_id must equal the token workspace');
  if (licenses.artifact_id !== artifactId) throw invalid('asset-licenses.artifact_id must equal the committed version id');
  if (licenses.lead_ref !== leadRef) throw invalid('asset-licenses.lead_ref must equal the manifest lead_ref');
  if (!Array.isArray(licenses.assets)) throw invalid('asset-licenses.assets must be an array');
  if (licenses.assets.length !== files.length) {
    throw invalid('asset-licenses must carry exactly one entry per delivered file');
  }

  const expectedPaths = files.map((file) => file.path);
  const seen = new Set();
  for (const asset of licenses.assets) {
    if (!isPlainObject(asset)) throw invalid('each asset license must be an object');
    if (typeof asset.path !== 'string' || !expectedPaths.includes(asset.path)) {
      throw invalid(`asset license names an unknown file: ${asset.path}`);
    }
    if (seen.has(asset.path)) throw invalid(`duplicate asset license for ${asset.path}`);
    seen.add(asset.path);

    if (typeof asset.license_id !== 'string' || asset.license_id.trim() === ''
      || asset.license_id.trim().toLowerCase() === 'unknown') {
      throw invalid(`${asset.path} needs a named license (an SPDX id or generated-original)`);
    }
    const provenance = asset.provenance;
    if (!isPlainObject(provenance) || !PROVENANCE_SOURCES.has(provenance.source)) {
      throw invalid(`${asset.path} needs provenance.source generated | template | third-party`);
    }
    if (provenance.source === 'third-party') {
      if (typeof provenance.source_url !== 'string' || !/^https:\/\/\S+$/.test(provenance.source_url)) {
        throw invalid(`${asset.path} is third-party and needs an https provenance.source_url`);
      }
    }
    if (provenance.note !== undefined && typeof provenance.note !== 'string') {
      throw invalid(`${asset.path} provenance.note must be a string when present`);
    }
  }
  for (const filePath of expectedPaths) {
    if (!seen.has(filePath)) throw invalid(`asset-licenses is missing the delivered file ${filePath}`);
  }
  return licenses;
}

/** Validate the generation/QA/cost record (§3.3) and its invariants. */
export function validateGenerationRecord(generation, {
  workspaceId,
  artifactId,
  leadRef,
  manifest,
  files,
  zip,
}) {
  if (!isPlainObject(generation)) throw invalid('generation.json must be an object');
  if (generation.schema_version !== 1) throw invalid('generation.schema_version must be 1');
  if (generation.kind !== GENERATION_KIND) throw invalid(`generation.kind must be ${GENERATION_KIND}`);
  if (generation.generator !== GENERATOR) throw invalid(`generation.generator must be ${GENERATOR}`);
  if (generation.workspace_id !== workspaceId) throw invalid('generation.workspace_id must equal the token workspace');
  if (generation.artifact_id !== artifactId) throw invalid('generation.artifact_id must equal the committed version id');
  if (generation.lead_ref !== leadRef) throw invalid('generation.lead_ref must equal the manifest lead_ref');
  if (generation.generated_at !== manifest.generated_at) {
    throw invalid('generation.generated_at must equal manifest.generated_at');
  }
  if (!Number.isInteger(generation.lineage_ordinal) || generation.lineage_ordinal < 1) {
    throw invalid('generation.lineage_ordinal must be a positive integer');
  }
  if (generation.supersedes !== null
    && (typeof generation.supersedes !== 'string' || !UUID.test(generation.supersedes))) {
    throw invalid('generation.supersedes must be null or a previous artifact id');
  }
  for (const field of ['template_id', 'template_version', 'renderer_version', 'model', 'model_version', 'adapter_id', 'seed']) {
    if (typeof generation[field] !== 'string' || generation[field].trim() === '') {
      throw invalid(`generation.${field} must be a non-empty string`);
    }
  }
  if (!Number.isInteger(generation.cost_micro_usd) || generation.cost_micro_usd < 0) {
    throw invalid('generation.cost_micro_usd must be a non-negative integer');
  }

  const qa = generation.qa;
  if (!isPlainObject(qa) || !QA_RESULTS.includes(qa.result)) {
    throw invalid('generation.qa.result must be pass | fail');
  }
  if (!Array.isArray(qa.checks) || qa.checks.length === 0) {
    throw invalid('generation.qa.checks must be a non-empty list');
  }
  for (const check of qa.checks) {
    if (!isPlainObject(check) || typeof check.id !== 'string' || check.id === ''
      || !QA_RESULTS.includes(check.result)) {
      throw invalid('each QA check needs a non-empty id and result pass | fail');
    }
  }
  const allPass = qa.checks.every((check) => check.result === 'pass');
  if ((qa.result === 'pass') !== allPass) {
    throw invalid('generation.qa.result must agree with its checks (a failing check means fail)');
  }
  if (typeof qa.qa_version !== 'string' || qa.qa_version.trim() === '') {
    throw invalid('generation.qa.qa_version must be a non-empty string');
  }
  if (!isInstant(qa.finished_at)) throw invalid('generation.qa.finished_at must be an instant');

  if (!APPROVAL_STATES.includes(generation.approval_state)) {
    throw invalid('generation.approval_state is outside the stored set');
  }
  // Approval is never a write-time input: only a recorded human G3 decision
  // can approve, reject or revoke, so a version is born `draft` (or
  // `qa_failed`) and nothing else.
  if (!INITIAL_APPROVAL_STATES.includes(generation.approval_state)) {
    throw invalid('generation.approval_state must be draft or qa_failed at commit; approved, rejected and revoked come only from the G3 decision log');
  }
  if (generation.approval_state === 'qa_failed' && qa.result !== 'fail') {
    throw invalid('a qa_failed version must carry a failing QA result');
  }
  if (generation.approval_state === 'draft' && qa.result !== 'pass') {
    throw invalid('a draft version must have a passing QA result');
  }
  if (generation.approval_at !== null && generation.approval_at !== undefined
    && !isInstant(generation.approval_at)) {
    throw invalid('generation.approval_at must be an instant or null');
  }

  const forbidden = [];
  scanForbiddenFields(generation, '', forbidden);
  if (forbidden.length > 0) {
    throw invalid(`generation.json stores contact/eligibility state: ${forbidden.join(', ')}`);
  }

  if (generation.bundle_zip_sha256 !== sha256Hex(zip)) {
    throw invalid('generation.bundle_zip_sha256 does not match the delivered ZIP bytes');
  }
  if (generation.bundle_zip_sha256 !== sha256Hex(buildBundleZip(files))) {
    throw invalid('the delivered ZIP is not the deterministic archive of the delivered bytes');
  }
  return generation;
}

const INITIAL_APPROVAL_STATES = Object.freeze(['draft', 'qa_failed']);

/**
 * Open the store. Returns `null` when no private artifact directory is
 * configured: callers must fail closed rather than write somewhere they do
 * not own.
 */
export function createImmutableArtifactStore({ db, artifactsDir, now = () => new Date().toISOString() } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createImmutableArtifactStore needs the live SQLite store');
  if (typeof artifactsDir !== 'string' || artifactsDir.trim() === '') return null;
  const root = path.resolve(artifactsDir);
  const decisionLog = createDecisionLog({ artifactsDir: root });

  // Current approval state: the stored initial state replayed through the
  // append-only G3 decision log. A log that does not replay resolves to
  // `null`, so every serving path refuses.
  const currentState = (version) => {
    const log = decisionLog.read(version.generation.workspace_id, version.artifact_id);
    const derived = deriveApproval(version, log);
    return derived.replay_valid ? derived.approval_state : null;
  };

  const workspaceDir = (workspaceId) => {
    if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) return null;
    return containedPath(root, workspaceId);
  };
  const versionDir = (workspaceId, artifactId) => {
    if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) return null;
    if (typeof artifactId !== 'string' || !UUID.test(artifactId)) return null;
    return containedPath(root, workspaceId, artifactId);
  };

  const versionRow = (workspaceId, artifactId) => db.prepare(
    'SELECT * FROM artifact_version WHERE workspace_id = ? AND artifact_id = ?',
  ).get(workspaceId, artifactId) ?? null;

  const fileRows = (workspaceId, artifactId) => db.prepare(
    'SELECT * FROM artifact_version_file WHERE workspace_id = ? AND artifact_id = ? ORDER BY ordinal',
  ).all(workspaceId, artifactId);

  const licenseRows = (workspaceId, artifactId) => db.prepare(
    'SELECT * FROM artifact_asset_license WHERE workspace_id = ? AND artifact_id = ? ORDER BY path',
  ).all(workspaceId, artifactId);

  /** Every stored version of one workspace, newest lineage first. */
  function listVersions(workspaceId) {
    if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) return [];
    const rows = db.prepare(`
      SELECT artifact_id, manifest_json, generation_json
      FROM artifact_version
      WHERE workspace_id = ?
      ORDER BY lineage_ordinal DESC, generated_at DESC
    `).all(workspaceId);
    const versions = [];
    for (const row of rows) {
      try {
        const manifest = JSON.parse(row.manifest_json);
        const generation = JSON.parse(row.generation_json);
        if (manifest.workspace_id !== workspaceId || generation.workspace_id !== workspaceId) continue;
        versions.push({ artifact_id: row.artifact_id, generation, manifest });
      } catch {
        // A corrupt index row is skipped, never served.
      }
    }
    return versions;
  }

  /**
   * Read one lead's lineage from the immutable generation records.
   * Attempts include every stored version (draft, approved, rejected and
   * QA-failed), exactly as the approval contract's cap/budget reads it.
   */
  function readLineage(workspaceId, leadRef) {
    if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) {
      return { attempts: 0, spent_micro_usd: 0, next_ordinal: 1, latest_artifact_id: null };
    }
    if (typeof leadRef !== 'string' || !LEAD_REF.test(leadRef)) {
      return { attempts: 0, spent_micro_usd: 0, next_ordinal: 1, latest_artifact_id: null };
    }
    const rows = db.prepare(`
      SELECT artifact_id, lineage_ordinal, cost_micro_usd
      FROM artifact_version
      WHERE workspace_id = ? AND lead_ref = ?
      ORDER BY lineage_ordinal ASC
    `).all(workspaceId, leadRef);
    const latest = rows[rows.length - 1] ?? null;
    return {
      attempts: rows.length,
      spent_micro_usd: rows.reduce((sum, row) => sum + Number(row.cost_micro_usd || 0), 0),
      next_ordinal: (latest?.lineage_ordinal ?? 0) + 1,
      latest_artifact_id: latest?.artifact_id ?? null,
    };
  }

  function storedVersionIsConsistent(row, manifest, generation, licenses, files, fileIndex, licenseIndex) {
    if (row.workspace_id !== manifest.workspace_id || row.workspace_id !== generation.workspace_id
      || row.workspace_id !== licenses.workspace_id) return false;
    if (row.artifact_id !== manifest.artifact_id || row.artifact_id !== generation.artifact_id
      || row.artifact_id !== licenses.artifact_id) return false;
    if (row.lead_ref !== manifest.lead_ref || row.lead_ref !== generation.lead_ref
      || row.lead_ref !== licenses.lead_ref) return false;

    if (row.template_id !== generation.template_id) return false;
    if (row.template_version !== generation.template_version) return false;
    if (row.renderer_version !== generation.renderer_version) return false;
    if (row.model !== generation.model || row.model_version !== generation.model_version) return false;
    if (row.adapter_id !== generation.adapter_id || row.seed !== generation.seed) return false;
    if (row.cost_micro_usd !== generation.cost_micro_usd) return false;
    if (row.generated_at !== generation.generated_at) return false;
    if (row.qa_result !== generation.qa.result) return false;
    if (row.qa_version !== generation.qa.qa_version) return false;
    if (row.qa_finished_at !== generation.qa.finished_at) return false;
    if (JSON.stringify(JSON.parse(row.qa_checks_json)) !== JSON.stringify(generation.qa.checks)) return false;
    if (row.approval_state !== generation.approval_state) return false;
    if ((row.approval_at ?? null) !== (generation.approval_at ?? null)) return false;
    if (row.lineage_ordinal !== generation.lineage_ordinal) return false;
    if ((row.supersedes ?? null) !== (generation.supersedes ?? null)) return false;
    if (row.bundle_sha256 !== manifest.bundle_sha256) return false;
    if (row.bundle_zip_sha256 !== generation.bundle_zip_sha256) return false;
    if (JSON.stringify(JSON.parse(row.manifest_json)) !== JSON.stringify(manifest)) return false;
    if (JSON.stringify(JSON.parse(row.generation_json)) !== JSON.stringify(generation)) return false;
    if (JSON.stringify(JSON.parse(row.asset_licenses_json)) !== JSON.stringify(licenses)) return false;

    const indexedPaths = fileIndex.map((entry) => entry.path);
    const deliveredPaths = files.map((file) => file.path);
    if (indexedPaths.length !== deliveredPaths.length) return false;
    if (indexedPaths.some((filePath, index) => filePath !== deliveredPaths[index])) return false;
    if (licenseIndex.length !== deliveredPaths.length) return false;
    if (licenseIndex.some((entry) => !deliveredPaths.includes(entry.path))) return false;
    return true;
  }

  /**
   * Read and re-verify one version. Returns the renderer/approval-compatible
   * shape or `null` when the index or any stored byte disagrees.
   */
  function readVersion(workspaceId, artifactId) {
    const directory = versionDir(workspaceId, artifactId);
    if (!directory) return null;
    const row = versionRow(workspaceId, artifactId);
    if (!row || !fs.existsSync(directory)) return null;

    try {
      const manifest = readJson(path.join(directory, 'manifest.json'));
      const generation = readJson(path.join(directory, 'generation.json'));
      const licenses = readJson(path.join(directory, 'asset-licenses.json'));
      if (!manifest || !generation || !licenses) return null;
      if (manifest.kind !== MANIFEST_KIND || generation.kind !== GENERATION_KIND
        || licenses.kind !== LICENSES_KIND) return null;
      if (!Array.isArray(manifest.files) || manifest.files.length === 0) return null;

      const files = [];
      let total = 0;
      for (const entry of manifest.files) {
        if (!isImportablePath(entry.path)) return null;
        const absolute = containedPath(path.join(directory, 'files'), ...entry.path.split('/'));
        if (!absolute) return null;
        let stat;
        try {
          stat = fs.lstatSync(absolute);
        } catch {
          return null;
        }
        if (!stat.isFile() || stat.isSymbolicLink()) return null;
        const bytes = fs.readFileSync(absolute);
        if (bytes.byteLength !== entry.bytes || sha256Hex(bytes) !== entry.sha256) return null;
        total += bytes.byteLength;
        if (total > ARTIFACT_STORE_LIMITS.maxSiteBytes) return null;
        files.push({ path: entry.path, bytes, sha256: entry.sha256, text: decodeText(bytes) });
      }

      // Re-run the storage rules on the read bytes: a version written by an
      // older slice or hand-copied into the root must still be a valid,
      // chrome-free delivered set.
      const normalized = validateFileSet(files.map(({ path: filePath, bytes }) => ({ path: filePath, bytes })));
      const leadRef = validateManifest(manifest, { workspaceId, artifactId, files: normalized });
      validateLicenseRecord(licenses, { workspaceId, artifactId, leadRef, files: normalized });
      const bundlePath = path.join(directory, 'bundle.zip');
      if (!fs.existsSync(bundlePath)) return null;
      const bundleZip = fs.readFileSync(bundlePath);
      if (bundleZip.byteLength > ARTIFACT_STORE_LIMITS.maxZipBytes) return null;
      validateGenerationRecord(generation, {
        workspaceId,
        artifactId,
        leadRef,
        manifest,
        files: normalized,
        zip: bundleZip,
      });

      const index = fileRows(workspaceId, artifactId);
      const licenseIndex = licenseRows(workspaceId, artifactId);
      if (!storedVersionIsConsistent(row, manifest, generation, licenses, normalized, index, licenseIndex)) return null;

      return { artifact_id: artifactId, manifest, generation, licenses, files, bundle_zip: bundleZip };
    } catch {
      return null;
    }
  }

  /**
   * Commit one version. Fails with `artifact_exists` rather than overwriting,
   * and `lineage_conflict` when the ordinal/supersession chain is not the
   * next immutable step for the lead.
   */
  function writeVersion({ workspaceId, artifactId, files, manifest, licenses, generation, zip }) {
    if (!workspaceDir(workspaceId) || !versionDir(workspaceId, artifactId)) {
      throw invalid('workspace and artifact ids must be lowercase uuids');
    }
    const normalized = validateFileSet(files);
    const leadRef = validateManifest(manifest, { workspaceId, artifactId, files: normalized });
    validateLicenseRecord(licenses, { workspaceId, artifactId, leadRef, files: normalized });
    if (!Buffer.isBuffer(zip)) throw invalid('the commit needs the deterministic bundle.zip bytes');
    if (zip.byteLength > ARTIFACT_STORE_LIMITS.maxZipBytes) throw invalid('bundle.zip exceeds the ZIP byte limit');
    validateGenerationRecord(generation, {
      workspaceId,
      artifactId,
      leadRef,
      manifest,
      files: normalized,
      zip,
    });

    const finalDirectory = versionDir(workspaceId, artifactId);
    if (versionRow(workspaceId, artifactId) || fs.existsSync(finalDirectory)) {
      throw exists(`artifact version already exists: ${artifactId}`);
    }

    const lineage = readLineage(workspaceId, leadRef);
    if (generation.lineage_ordinal !== lineage.next_ordinal) {
      throw lineageConflict(
        `lineage ordinal ${generation.lineage_ordinal} is not the next attempt ${lineage.next_ordinal} for ${leadRef}`,
      );
    }
    if ((generation.supersedes ?? null) !== lineage.latest_artifact_id) {
      throw lineageConflict('generation.supersedes must name the previous version of this lead (or be null for the first)');
    }

    fs.mkdirSync(root, { recursive: true });
    const staging = path.join(root, STAGING_DIR, `${artifactId}-${process.pid}-${Date.now()}`);
    fs.mkdirSync(path.join(staging, 'files'), { recursive: true });
    try {
      for (const file of normalized) {
        const target = containedPath(path.join(staging, 'files'), ...file.path.split('/'));
        if (!target) throw invalid('artifact file path escapes staging');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, file.bytes);
      }
      writeJson(path.join(staging, 'manifest.json'), manifest);
      writeJson(path.join(staging, 'asset-licenses.json'), licenses);
      writeJson(path.join(staging, 'generation.json'), generation);
      fs.writeFileSync(path.join(staging, 'bundle.zip'), zip);
      fs.mkdirSync(path.dirname(finalDirectory), { recursive: true });
      try {
        fs.renameSync(staging, finalDirectory);
      } catch (error) {
        if (['EEXIST', 'ENOTEMPTY', 'ENOTDIR'].includes(error.code)) {
          throw exists(`artifact version already exists: ${artifactId}`);
        }
        throw error;
      }
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }

    try {
      transaction(db, () => {
        db.prepare(`
          INSERT INTO artifact_version (
            workspace_id, artifact_id, lead_ref, lineage_ordinal, supersedes,
            template_id, template_version, renderer_version,
            model, model_version, adapter_id, seed, cost_micro_usd,
            generated_at, qa_result, qa_version, qa_finished_at, qa_checks_json,
            bundle_sha256, bundle_zip_sha256, manifest_json, generation_json,
            asset_licenses_json, approval_state, approval_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          workspaceId, artifactId, leadRef, generation.lineage_ordinal, generation.supersedes ?? null,
          generation.template_id, generation.template_version, generation.renderer_version,
          generation.model, generation.model_version, generation.adapter_id, generation.seed,
          generation.cost_micro_usd, generation.generated_at, generation.qa.result,
          generation.qa.qa_version, generation.qa.finished_at, JSON.stringify(generation.qa.checks),
          manifest.bundle_sha256, generation.bundle_zip_sha256,
          JSON.stringify(manifest), JSON.stringify(generation), JSON.stringify(licenses),
          generation.approval_state, generation.approval_at ?? null, now(),
        );
        const insertFile = db.prepare(`
          INSERT INTO artifact_version_file (workspace_id, artifact_id, path, ordinal, bytes, sha256)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        normalized.forEach((file, ordinal) => {
          insertFile.run(workspaceId, artifactId, file.path, ordinal, file.bytes.byteLength, file.sha256);
        });
        const insertLicense = db.prepare(`
          INSERT INTO artifact_asset_license (
            workspace_id, artifact_id, path, license_id, provenance_source, source_url, note
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const asset of licenses.assets) {
          insertLicense.run(
            workspaceId, artifactId, asset.path, asset.license_id,
            asset.provenance.source, asset.provenance.source_url ?? null, asset.provenance.note ?? '',
          );
        }
      });
    } catch (error) {
      // The bytes were staged but the index commit failed: remove the
      // just-created prefix so it cannot masquerade as a committed version.
      fs.rmSync(finalDirectory, { recursive: true, force: true });
      if (/UNIQUE constraint failed/.test(String(error.message))) {
        throw exists(`artifact version already exists: ${artifactId}`);
      }
      throw error;
    }
    return finalDirectory;
  }

  /**
   * One preview file's bytes, verbatim from the validated version. Only a
   * draft or approved version is reviewable; the returned bytes are the same
   * bytes the ZIP is built from.
   */
  function readPreviewFile(workspaceId, artifactId, requestedPath) {
    const version = readVersion(workspaceId, artifactId);
    if (!version) return { ok: false, refusal: 'artifact_not_found' };
    const state = currentState(version);
    if (state !== 'draft' && state !== 'approved') return { ok: false, refusal: 'version_not_previewable' };
    const wanted = typeof requestedPath === 'string' ? requestedPath : '';
    const file = version.files.find((candidate) => candidate.path === wanted);
    if (!file) return { ok: false, refusal: 'file_not_found' };
    return {
      ok: true,
      bytes: file.bytes,
      sha256: file.sha256,
      contentType: contentType(file.path) ?? 'application/octet-stream',
      path: file.path,
    };
  }

  /**
   * The stored deterministic ZIP, only for an approved, QA-passed version.
   * Rejected, revoked, draft and QA-failed versions have no state this method
   * resolves to.
   */
  function readBundleZip(workspaceId, artifactId) {
    const version = readVersion(workspaceId, artifactId);
    if (!version) return { ok: false, refusal: 'artifact_not_found' };
    if (currentState(version) !== 'approved' || version.generation.qa.result !== 'pass') {
      return { ok: false, refusal: 'version_not_eligible' };
    }
    return {
      ok: true,
      bytes: version.bundle_zip,
      sha256: version.generation.bundle_zip_sha256,
      contentType: 'application/zip',
    };
  }

  return {
    root,
    db,
    listVersions,
    readVersion,
    readLineage,
    writeVersion,
    readPreviewFile,
    readBundleZip,
  };
}

/** The renderer's historical name for the same seam. */
export const createArtifactStore = createImmutableArtifactStore;

export { ArtifactStoreError, sha256Hex };

export default { createImmutableArtifactStore, createArtifactStore };
