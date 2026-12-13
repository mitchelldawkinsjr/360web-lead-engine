// Private, write-once artifact version storage (filesystem half).
//
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §2 fixes the layout; ADR
// 0006 places it in the VPS artifact directory configured as
// `config.artifactsDir`:
//
//   <root>/<workspace_id>/<artifact_id>/files/<path>
//   <root>/<workspace_id>/<artifact_id>/manifest.json
//   <root>/<workspace_id>/<artifact_id>/asset-licenses.json
//   <root>/<workspace_id>/<artifact_id>/generation.json
//   <root>/<workspace_id>/<artifact_id>/bundle.zip
//
// Two rules are enforced here, not documented and hoped for:
//
// - **Write-once.** A version is written into a staging directory and renamed
//   into its final prefix. A rename onto an existing version fails, so an
//   artifact id can be committed exactly once; nothing under a version prefix
//   is ever rewritten. A crash before the rename leaves only staging debris,
//   never a visible partial version.
// - **Scoped and contained.** The workspace is always the caller's token
//   workspace and both path segments must be lowercase UUIDs; every file path
//   is a relative, export-safe path. Resolution is contained under the root,
//   so a crafted id or path cannot address another workspace's bytes.
//
// No SQLite mirror is written: the storage contract defers "any D1 mirror of
// the generation record" to the platform workstream, and the immutable bytes
// plus the three records are the version. The lineage (attempts and spend) is
// derived by reading the workspace's own `generation.json` files, which is
// authoritative because a version is immutable.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { sha256Hex } from '../implement-versioned/zip.mjs';
import { MANIFEST_KIND, GENERATION_KIND, LICENSES_KIND } from './records.mjs';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const STAGING_DIR = '.staging';

const isSafeSegment = (value) => typeof value === 'string' && UUID.test(value);

const isSafeRelativePath = (value) => {
  if (typeof value !== 'string' || value === '' || value.length > 240) return false;
  if (value.includes('\0') || value.includes('\\') || value.startsWith('/')) return false;
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
};

function containedPath(base, ...segments) {
  const resolved = path.resolve(base, ...segments);
  const prefix = path.resolve(base) + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

function writeJson(target, value) {
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(target) {
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
}

function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Create the version store for one artifact directory.
 *
 * Returns `null` when no directory is configured: the generation route then
 * fails closed with `artifacts_unconfigured` instead of writing somewhere it
 * does not own.
 */
export function createArtifactStore({ artifactsDir } = {}) {
  if (typeof artifactsDir !== 'string' || artifactsDir.trim() === '') return null;
  const root = path.resolve(artifactsDir);

  const workspaceDir = (workspaceId) => {
    if (!isSafeSegment(workspaceId)) return null;
    return containedPath(root, workspaceId);
  };

  const versionDir = (workspaceId, artifactId) => {
    if (!isSafeSegment(workspaceId) || !isSafeSegment(artifactId)) return null;
    return containedPath(root, workspaceId, artifactId);
  };

  /** Every stored version of one workspace, newest lineage first. */
  function listVersions(workspaceId) {
    const directory = workspaceDir(workspaceId);
    if (!directory || !fs.existsSync(directory)) return [];
    const versions = [];
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isSafeSegment(entry.name)) continue;
      const generation = readJson(path.join(directory, entry.name, 'generation.json'));
      const manifest = readJson(path.join(directory, entry.name, 'manifest.json'));
      if (!generation || !manifest) continue;
      if (generation.kind !== GENERATION_KIND || generation.workspace_id !== workspaceId) continue;
      versions.push({ artifact_id: entry.name, generation, manifest });
    }
    return versions.sort((a, b) => b.generation.lineage_ordinal - a.generation.lineage_ordinal);
  }

  /**
   * Read one lead's lineage from its stored generation records.
   *
   * Returns `{ attempts, spent_micro_usd, next_ordinal, latest_artifact_id }`.
   * A lead with no versions starts at ordinal 1 with no supersession.
   */
  function readLineage(workspaceId, leadRef) {
    const versions = listVersions(workspaceId)
      .filter((version) => version.generation.lead_ref === leadRef);
    const spent = versions.reduce((sum, version) => sum + (Number(version.generation.cost_micro_usd) || 0), 0);
    const latest = versions[0] ?? null;
    return {
      attempts: versions.length,
      spent_micro_usd: spent,
      next_ordinal: versions.length + 1,
      latest_artifact_id: latest?.artifact_id ?? null,
    };
  }

  /** Read a complete version, including the delivered bytes, or `null`. */
  function readVersion(workspaceId, artifactId) {
    const directory = versionDir(workspaceId, artifactId);
    if (!directory || !fs.existsSync(directory)) return null;
    const manifest = readJson(path.join(directory, 'manifest.json'));
    const generation = readJson(path.join(directory, 'generation.json'));
    const licenses = readJson(path.join(directory, 'asset-licenses.json'));
    if (!manifest || manifest.kind !== MANIFEST_KIND || manifest.workspace_id !== workspaceId) return null;
    if (!generation || generation.workspace_id !== workspaceId) return null;
    if (!licenses || licenses.kind !== LICENSES_KIND || licenses.workspace_id !== workspaceId) return null;

    const files = [];
    for (const entry of manifest.files) {
      if (!isSafeRelativePath(entry.path)) return null;
      const absolute = containedPath(path.join(directory, 'files'), ...entry.path.split('/'));
      if (!absolute || !fs.existsSync(absolute)) return null;
      const bytes = fs.readFileSync(absolute);
      if (sha256Hex(bytes) !== entry.sha256 || bytes.byteLength !== entry.bytes) return null;
      files.push({ path: entry.path, bytes, sha256: entry.sha256, text: decodeText(bytes) });
    }

    const bundlePath = path.join(directory, 'bundle.zip');
    const bundleZip = fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath) : null;
    return { artifact_id: artifactId, manifest, generation, licenses, files, bundle_zip: bundleZip };
  }

  /**
   * Commit one version. Fails with `artifact_exists` rather than overwriting.
   */
  function writeVersion({ workspaceId, artifactId, files, manifest, licenses, generation, zip }) {
    const finalDirectory = versionDir(workspaceId, artifactId);
    const scopedWorkspaceDir = workspaceDir(workspaceId);
    if (!finalDirectory || !scopedWorkspaceDir) {
      throw Object.assign(new Error('artifact version paths must be lowercase uuids'), { code: 'artifact_invalid' });
    }
    for (const file of files) {
      if (!isSafeRelativePath(file.path)) {
        throw Object.assign(new Error('artifact file path is not export-safe: ' + file.path), { code: 'artifact_invalid' });
      }
    }

    fs.mkdirSync(root, { recursive: true });
    const staging = path.join(root, STAGING_DIR, randomUUID());
    fs.mkdirSync(path.join(staging, 'files'), { recursive: true });
    try {
      for (const file of files) {
        const target = containedPath(path.join(staging, 'files'), ...file.path.split('/'));
        if (!target) throw Object.assign(new Error('artifact file path escapes staging'), { code: 'artifact_invalid' });
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, file.bytes);
      }
      writeJson(path.join(staging, 'manifest.json'), manifest);
      writeJson(path.join(staging, 'asset-licenses.json'), licenses);
      writeJson(path.join(staging, 'generation.json'), generation);
      fs.writeFileSync(path.join(staging, 'bundle.zip'), zip);

      fs.mkdirSync(scopedWorkspaceDir, { recursive: true });
      try {
        fs.renameSync(staging, finalDirectory);
      } catch (error) {
        if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY' || error.code === 'ENOTDIR') {
          throw Object.assign(new Error('artifact version already exists: ' + artifactId), { code: 'artifact_exists' });
        }
        throw error;
      }
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
    return finalDirectory;
  }

  return { root, readLineage, listVersions, readVersion, writeVersion };
}

export const ARTIFACT_STORE_LIMITS = Object.freeze({ maxFiles: 128, maxFileBytes: 2 * 1024 * 1024, maxSiteBytes: 8 * 1024 * 1024 });
