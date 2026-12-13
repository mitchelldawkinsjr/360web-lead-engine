// Serve-time verification of the exact bound artifact version.
//
// docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md §2: the bytes served are
// the artifact storage contract's own stored deterministic `bundle.zip`,
// served as stored. The gate never re-packages, re-generates or rewrites; it
// re-verifies the stored version against the claim's binding and the
// out-of-band manifest before serving, and fails closed on any mismatch.
//
// Checks, in order:
//   1. the version directory exists under the configured private artifact
//      root (workspace-scoped layout first, then the accepted fixture layout);
//   2. `manifest.json` is the frozen `site-bundle-manifest` for this
//      workspace, artifact id and `bundle_sha256`;
//   3. `files/` contains exactly the manifest file set, each file's size and
//      SHA-256 matching the manifest;
//   4. the recomputed manifest digest equals the claim's bound digest;
//   5. `bundle.zip` exists and equals the deterministic rebuild of those
//      files, so the stored archive is exactly the bound version.
//
// The version id is validated as a UUID and the artifact root is checked for
// containment, so a claim field can never become a filesystem path.

import fs from 'node:fs';
import path from 'node:path';

import { bundleDigest, buildDeterministicZip, sha256Hex } from './zip.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const MANIFEST_KIND = 'site-bundle-manifest';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const fail = (refusal) => ({ ok: false, refusal });

function rootFromConfig(config) {
  return config?.artifactsDir ?? config?.artifactRoot ?? null;
}

function safeContainedPath(base, ...segments) {
  const resolved = path.resolve(base, ...segments);
  const prefix = path.resolve(base) + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

// A relative POSIX path that cannot escape the version's files/ directory.
function safeRelativePath(value) {
  if (typeof value !== 'string' || value === '' || value.length > 1024) return false;
  if (value.includes('\0') || value.includes('\\') || value.startsWith('/')) return false;
  const parts = value.split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..');
}

function listFiles(filesDir) {
  const out = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) return false;
      if (entry.isDirectory()) {
        if (!walk(absolute)) return false;
      } else if (entry.isFile()) {
        out.push(path.relative(filesDir, absolute).split(path.sep).join('/'));
      } else {
        return false;
      }
    }
    return true;
  };
  if (!walk(filesDir)) return null;
  return out.sort();
}

function versionDirectories(root, workspaceId, artifactId) {
  const scoped = safeContainedPath(root, workspaceId, artifactId);
  const fixture = safeContainedPath(root, artifactId);
  return [scoped, fixture].filter((candidate) => candidate !== null);
}

function readManifest(versionDir) {
  const manifestPath = path.join(versionDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return fail('bundle_unavailable');
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return fail('bundle_mismatch');
  }
  if (!isPlainObject(manifest)
    || manifest.schema_version !== 1
    || manifest.kind !== MANIFEST_KIND
    || typeof manifest.workspace_id !== 'string'
    || typeof manifest.artifact_id !== 'string'
    || typeof manifest.bundle_sha256 !== 'string'
    || !HEX64.test(manifest.bundle_sha256)
    || !Array.isArray(manifest.files)) {
    return fail('bundle_mismatch');
  }
  return { ok: true, manifest };
}

function verifyFiles(versionDir, manifest) {
  const filesDir = path.join(versionDir, 'files');
  if (!fs.existsSync(filesDir) || !fs.statSync(filesDir).isDirectory()) {
    return fail('bundle_unavailable');
  }
  let listed;
  try {
    listed = listFiles(filesDir);
  } catch {
    return fail('bundle_unavailable');
  }
  if (listed === null) return fail('bundle_mismatch');

  const entries = [];
  for (const file of manifest.files) {
    if (!isPlainObject(file)
      || !safeRelativePath(file.path)
      || !Number.isInteger(file.bytes) || file.bytes < 0
      || typeof file.sha256 !== 'string' || !HEX64.test(file.sha256)) {
      return fail('bundle_mismatch');
    }
    entries.push(file);
  }
  const manifestPaths = entries.map((file) => file.path).sort();
  if (new Set(manifestPaths).size !== manifestPaths.length) return fail('bundle_mismatch');
  if (manifestPaths.length !== listed.length
    || manifestPaths.some((filePath, index) => filePath !== listed[index])) {
    return fail('bundle_mismatch');
  }

  const files = [];
  for (const file of entries) {
    const absolute = safeContainedPath(filesDir, ...file.path.split('/'));
    if (!absolute) return fail('bundle_mismatch');
    let stat;
    try {
      stat = fs.lstatSync(absolute);
    } catch {
      return fail('bundle_unavailable');
    }
    if (!stat.isFile() || stat.isSymbolicLink()) return fail('bundle_mismatch');
    const bytes = fs.readFileSync(absolute);
    if (bytes.byteLength !== file.bytes || sha256Hex(bytes) !== file.sha256) {
      return fail('bundle_mismatch');
    }
    files.push({ path: file.path, bytes });
  }
  return { ok: true, files };
}

function verifyArchive(versionDir, files) {
  const archivePath = path.join(versionDir, 'bundle.zip');
  if (!fs.existsSync(archivePath)) return fail('bundle_unavailable');
  const stat = fs.lstatSync(archivePath);
  if (!stat.isFile() || stat.isSymbolicLink()) return fail('bundle_mismatch');
  const stored = fs.readFileSync(archivePath);
  const rebuilt = buildDeterministicZip(files);
  if (stored.byteLength !== rebuilt.byteLength || !stored.equals(rebuilt)) {
    return fail('bundle_mismatch');
  }
  return { ok: true, bytes: stored, bundleZipSha256: sha256Hex(stored) };
}

/**
 * Verify and read the stored archive for one claim's binding.
 * Returns `{ ok: true, bytes, bundleZipSha256, manifest }` or
 * `{ ok: false, refusal: 'bundle_unavailable' | 'bundle_mismatch' }`.
 */
export function readBoundArtifact({ artifactsDir, workspaceId, claim } = {}) {
  if (typeof artifactsDir !== 'string' || artifactsDir === '') return fail('bundle_unavailable');
  if (!isPlainObject(claim)) return fail('bundle_mismatch');
  if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) return fail('bundle_unavailable');
  if (typeof claim.artifact_id !== 'string' || !UUID.test(claim.artifact_id)) return fail('bundle_unavailable');
  if (typeof claim.bundle_sha256 !== 'string' || !HEX64.test(claim.bundle_sha256)) {
    return fail('bundle_mismatch');
  }

  const root = path.resolve(artifactsDir);
  let versionDir = null;
  for (const candidate of versionDirectories(root, workspaceId, claim.artifact_id)) {
    if (!fs.existsSync(candidate)) continue;
    const stat = fs.lstatSync(candidate);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      versionDir = candidate;
      break;
    }
  }
  if (!versionDir) return fail('bundle_unavailable');

  const manifestResult = readManifest(versionDir);
  if (!manifestResult.ok) return manifestResult;
  const { manifest } = manifestResult;
  if (manifest.workspace_id !== workspaceId
    || manifest.artifact_id !== claim.artifact_id
    || manifest.bundle_sha256 !== claim.bundle_sha256) {
    return fail('bundle_mismatch');
  }

  const filesResult = verifyFiles(versionDir, manifest);
  if (!filesResult.ok) return filesResult;
  const recomputed = bundleDigest(filesResult.files);
  if (recomputed !== manifest.bundle_sha256 || recomputed !== claim.bundle_sha256) {
    return fail('bundle_mismatch');
  }

  const archive = verifyArchive(versionDir, filesResult.files);
  if (!archive.ok) return archive;
  return {
    ok: true,
    bytes: archive.bytes,
    bundleZipSha256: archive.bundleZipSha256,
    manifest,
  };
}
