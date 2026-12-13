// Serve-time verification of the private artifact version.
//
// docs/contracts/VERSIONED-CLAIM-EXCHANGE.md §5: the exchange serves the
// stored deterministic `bundle.zip` from Lead Engine's own storage, resolved
// only from the claim record's binding, and verifies the store both ways
// before a byte is handed over. The read carries its own proof — the per-file
// path/size/SHA-256, the recomputed `bundle_sha256`, and the computed archive
// digest — and the pure gate cross-checks every value.
//
// Checks, in order:
//   1. the version directory exists under the configured private artifact root;
//   2. `manifest.json` is the frozen `site-bundle-manifest` for this workspace,
//      artifact id and `bundle_sha256`;
//   3. `files/` contains exactly the manifest file set, each file's size and
//      SHA-256 matching the manifest;
//   4. the recomputed manifest digest equals the manifest's own and the claim's
//      bound digest;
//   5. `bundle.zip` exists and equals the deterministic rebuild of those files,
//      so the archive served is exactly the bound version.
//
// Any difference fails closed. The artifact id is a path segment, never a
// client-supplied address: it is checked for containment and the version is
// always read from Lead Engine's root.

import fs from 'node:fs';
import path from 'node:path';

import { bundleDigest, buildDeterministicZip, sha256Hex } from './zip.mjs';

const HEX64 = /^[0-9a-f]{64}$/;
const MANIFEST_KIND = 'site-bundle-manifest';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const fail = (refusal) => ({ ok: false, refusal });

function rootFromConfig(config, explicit) {
  return explicit ?? config?.artifactsDir ?? config?.artifactRoot ?? null;
}

function safeSegment(value) {
  return typeof value === 'string'
    && value !== ''
    && value.length <= 200
    && !value.includes('/')
    && !value.includes('\\')
    && !value.includes('\0')
    && value !== '.'
    && value !== '..';
}

function safeContainedPath(base, ...segments) {
  const resolved = path.resolve(base, ...segments);
  const prefix = path.resolve(base) + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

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
 *
 * Returns `{ ok: true, bytes, manifest, artifact }` where `artifact` is the
 * store read the pure gate consumes (`manifest`, computed archive digest, and
 * the per-file recomputation), or `{ ok: false, refusal }` with
 * `bundle_unavailable` / `bundle_mismatch`.
 */
export function readBoundArtifact({ artifactsDir, workspaceId, claim } = {}) {
  if (typeof artifactsDir !== 'string' || artifactsDir === '') return fail('bundle_unavailable');
  if (!isPlainObject(claim)) return fail('bundle_mismatch');
  if (!safeSegment(workspaceId) || !safeSegment(claim.artifact_id)) return fail('bundle_unavailable');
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
    manifest,
    artifact: {
      manifest,
      bundle_zip_sha256: archive.bundleZipSha256,
      stored: {
        files: filesResult.files.map((file) => ({
          path: file.path,
          bytes: file.bytes.byteLength,
          sha256: sha256Hex(file.bytes),
        })),
        bundle_sha256: recomputed,
        bundle_zip_sha256: archive.bundleZipSha256,
      },
    },
  };
}
