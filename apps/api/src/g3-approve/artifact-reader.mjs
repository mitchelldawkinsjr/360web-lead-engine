// Read side of the G3 approval surface.
//
// The generation stream writes immutable versions in the layout frozen by
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §2:
//
//   <root>/<workspace_id>/<artifact_id>/{manifest,asset-licenses,generation}.json
//   <root>/<workspace_id>/<artifact_id>/files/<path>
//   <root>/<workspace_id>/<artifact_id>/bundle.zip
//
// This module reads exactly that layout and never writes a version. It is
// deliberately the same four-method shape the renderer's own store exposes
// (`listVersions`, `readVersion`, `readLineage`, `writeVersion`), so the
// wiring stream may inject the renderer's store instead of this reader
// without changing the approval service. The approval service never calls
// `writeVersion`; the reader simply does not provide one.
//
// Containment and fail-closed reading:
// - the workspace and artifact id must be lowercase UUIDs, and the workspace
//   always comes from the bearer token;
// - every manifest path is a relative, export-safe path resolved under the
//   version's `files/` directory;
// - a version whose bytes do not match its manifest is not returned, so a
//   corrupted or substituted file can never become the preview or ZIP.
//
// Nothing here stores approval state: the decision log owns the human
// decisions and the service derives the state, which is what makes rejected
// output un-contactable by construction.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const ARTIFACT_READER_LIMITS = Object.freeze({
  maxFiles: 128,
  maxFileBytes: 2 * 1024 * 1024,
  maxSiteBytes: 8 * 1024 * 1024,
});

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

export const isArtifactId = (value) => typeof value === 'string' && UUID.test(value);

export const isSafeRelativePath = (value) => {
  if (typeof value !== 'string' || value === '' || value.length > 240) return false;
  if (value.includes('\0') || value.includes('\\') || value.startsWith('/')) return false;
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
};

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

function decodeText(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Create the read-only artifact store for one private artifact directory.
 *
 * Returns `null` when no directory is configured: callers must fail closed
 * with `artifacts_unconfigured` rather than search another location.
 */
export function createArtifactReader({ artifactsDir } = {}) {
  if (typeof artifactsDir !== 'string' || artifactsDir.trim() === '') return null;
  const root = path.resolve(artifactsDir);

  const workspaceDir = (workspaceId) => {
    if (!isArtifactId(workspaceId)) return null;
    return containedPath(root, workspaceId);
  };

  const versionDir = (workspaceId, artifactId) => {
    if (!isArtifactId(workspaceId) || !isArtifactId(artifactId)) return null;
    return containedPath(root, workspaceId, artifactId);
  };

  /** Every stored version of one workspace, newest lineage first. */
  function listVersions(workspaceId) {
    const directory = workspaceDir(workspaceId);
    if (!directory || !fs.existsSync(directory)) return [];
    const versions = [];
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || !isArtifactId(entry.name)) continue;
      const prefix = path.join(directory, entry.name);
      const generation = readJson(path.join(prefix, 'generation.json'));
      const manifest = readJson(path.join(prefix, 'manifest.json'));
      if (!generation || !manifest) continue;
      if (generation.workspace_id !== workspaceId) continue;
      if (manifest.workspace_id !== workspaceId) continue;
      if (generation.artifact_id !== entry.name || manifest.artifact_id !== entry.name) continue;
      if (!Number.isInteger(generation.lineage_ordinal) || generation.lineage_ordinal < 1) continue;
      versions.push({ artifact_id: entry.name, generation, manifest });
    }
    return versions.sort((a, b) => b.generation.lineage_ordinal - a.generation.lineage_ordinal);
  }

  /**
   * Read one lead lineage from the stored generation records.
   * Returns `{ attempts, spent_micro_usd, next_ordinal, latest_artifact_id }`.
   * Lineage attempts include rejected and QA-failed versions: every stored
   * generation record is one attempt, exactly as the approval contract reads
   * it for the cap and budget.
   */
  function readLineage(workspaceId, leadRef) {
    const versions = listVersions(workspaceId)
      .filter((version) => version.generation.lead_ref === leadRef);
    const spent = versions.reduce(
      (sum, version) => sum + (Number(version.generation.cost_micro_usd) || 0),
      0,
    );
    return {
      attempts: versions.length,
      spent_micro_usd: spent,
      next_ordinal: versions.length + 1,
      latest_artifact_id: versions[0]?.artifact_id ?? null,
    };
  }

  /** Read a complete version including the delivered bytes, or `null`. */
  function readVersion(workspaceId, artifactId) {
    const directory = versionDir(workspaceId, artifactId);
    if (!directory || !fs.existsSync(directory)) return null;
    const manifest = readJson(path.join(directory, 'manifest.json'));
    const generation = readJson(path.join(directory, 'generation.json'));
    if (!manifest || !generation) return null;
    if (manifest.workspace_id !== workspaceId || manifest.artifact_id !== artifactId) return null;
    if (generation.workspace_id !== workspaceId || generation.artifact_id !== artifactId) return null;
    if (!Array.isArray(manifest.files) || manifest.files.length > ARTIFACT_READER_LIMITS.maxFiles) return null;

    const files = [];
    let totalBytes = 0;
    for (const entry of manifest.files) {
      if (!isSafeRelativePath(entry.path)) return null;
      const absolute = containedPath(path.join(directory, 'files'), ...entry.path.split('/'));
      if (!absolute || !fs.existsSync(absolute)) return null;
      const bytes = fs.readFileSync(absolute);
      if (bytes.byteLength > ARTIFACT_READER_LIMITS.maxFileBytes) return null;
      totalBytes += bytes.byteLength;
      if (totalBytes > ARTIFACT_READER_LIMITS.maxSiteBytes) return null;
      if (sha256Hex(bytes) !== entry.sha256 || bytes.byteLength !== entry.bytes) return null;
      files.push({ path: entry.path, bytes, sha256: entry.sha256, text: decodeText(bytes) });
    }

    const bundlePath = path.join(directory, 'bundle.zip');
    const bundleZip = fs.existsSync(bundlePath) ? fs.readFileSync(bundlePath) : null;
    const licenses = readJson(path.join(directory, 'asset-licenses.json'));

    return { artifact_id: artifactId, manifest, generation, licenses, files, bundle_zip: bundleZip };
  }

  return { root, listVersions, readVersion, readLineage };
}

export default { createArtifactReader, isSafeRelativePath, sha256Hex };
