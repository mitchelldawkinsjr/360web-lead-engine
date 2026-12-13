// Private storage for one frozen portable export.
//
// The export directory the contract talks about is `files/` below an export
// id; the manifest (`export.json`) sits beside it and never inside it, so the
// delivered site carries no generation metadata. A write is staged in a
// private temporary directory and renamed into place, and every stored file is
// read back before a read is answered: a changed byte, a dropped file, an
// extra file or a symlink refuses the whole export (`export_tampered`).
//
// This is deliberately not the artifact-version store (that is the artifact
// workstream's contract). It is the smallest thing the export stage needs to
// prove that the bytes it handed to the next stage are the bytes it froze.

import fs from 'node:fs';
import path from 'node:path';

import { EXPORT_RULES_VERSION, validateExport } from '../../../../src/export/portable-rules.mjs';
import {
  PORTABLE_EXPORT_ENTRY_POINT,
  PORTABLE_EXPORT_KIND,
  PORTABLE_EXPORT_SCHEMA_VERSION,
  exportDigest,
  sha256Hex,
} from './export.mjs';

export const EXPORT_MANIFEST_FILE = 'export.json';
export const EXPORT_FILES_DIR = 'files';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const RECORD_FIELDS = Object.freeze([
  'schema_version', 'kind', 'workspace_id', 'export_id', 'entry_point',
  'export_rules_version', 'created_at', 'files', 'export_digest',
]);
const FILE_FIELDS = Object.freeze(['path', 'bytes', 'sha256']);

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, allowed) => isPlainObject(value)
  && Object.keys(value).length === allowed.length
  && Object.keys(value).every((key) => allowed.includes(key));
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

const configuredPath = (value) =>
  (typeof value === 'string' && value.trim().length > 0 ? path.resolve(value) : null);

/**
 * Resolve the configured private export root; null means fail closed.
 * A dedicated `portableExportsDir` is used as given. The `artifactsDir`
 * fallback gets a `portable-exports/` child so the export stage can never
 * collide with the artifact-version store's own version directories.
 */
export function resolveExportRoot(config = {}) {
  const dedicated = configuredPath(config.portableExportsDir) ?? configuredPath(config.exportsDir);
  if (dedicated) return dedicated;
  const artifacts = configuredPath(config.artifactsDir);
  return artifacts ? path.join(artifacts, 'portable-exports') : null;
}

function locationFor(root, workspaceId, exportId) {
  if (!UUID.test(workspaceId ?? '') || !UUID.test(exportId ?? '')) return null;
  return {
    workspaceRoot: path.join(root, workspaceId),
    final: path.join(root, workspaceId, exportId),
  };
}

const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    const absolute = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) return { ok: false };
    if (entry.isDirectory()) {
      const nested = walk(absolute, relative);
      if (!nested.ok) return nested;
      found.push(...nested.files);
    } else if (entry.isFile()) {
      found.push(relative);
    } else {
      return { ok: false };
    }
  }
  return { ok: true, files: found.sort() };
};

function safeTarget(rootDir, relativePath) {
  const target = path.resolve(rootDir, ...relativePath.split('/'));
  return target.startsWith(rootDir + path.sep) ? target : null;
}

/**
 * Freeze one validated export under `<root>/<workspace_id>/<export_id>/`.
 * `record` is the exact record `buildPortableExport` produced; `files` is its
 * sorted `[{ path, bytes }]` set. Returns `{ ok, refusal? }`.
 */
export function writePortableExport(root, record, files) {
  if (typeof root !== 'string' || root.length === 0) return { ok: false, refusal: 'export_request_invalid' };
  const location = locationFor(root, record?.workspace_id, record?.export_id);
  if (!location) return { ok: false, refusal: 'export_request_invalid' };
  if (!recordShape(record, record.workspace_id, record.export_id)) {
    return { ok: false, refusal: 'export_request_invalid' };
  }
  if (!Array.isArray(files) || files.length !== record.files.length) {
    return { ok: false, refusal: 'export_request_invalid' };
  }
  const byPath = new Map();
  for (const file of files) {
    if (!isPlainObject(file) || typeof file.path !== 'string' || !Buffer.isBuffer(file.bytes)) {
      return { ok: false, refusal: 'export_request_invalid' };
    }
    if (byPath.has(file.path)) return { ok: false, refusal: 'export_request_invalid' };
    byPath.set(file.path, file.bytes);
  }
  for (const declared of record.files) {
    const bytes = byPath.get(declared.path);
    if (!bytes || bytes.byteLength !== declared.bytes || sha256Hex(bytes) !== declared.sha256) {
      return { ok: false, refusal: 'export_request_invalid' };
    }
  }
  let digest;
  try {
    digest = exportDigest(files);
  } catch {
    return { ok: false, refusal: 'export_request_invalid' };
  }
  if (digest !== record.export_digest) {
    return { ok: false, refusal: 'export_request_invalid' };
  }
  const { workspaceRoot, final } = location;
  if (fs.existsSync(final)) return { ok: false, refusal: 'export_exists' };

  let staging;
  try {
    fs.mkdirSync(workspaceRoot, { recursive: true, mode: 0o700 });
    staging = fs.mkdtempSync(path.join(workspaceRoot, '.staging-'));
    fs.chmodSync(staging, 0o700);
    const filesRoot = path.join(staging, EXPORT_FILES_DIR);
    fs.mkdirSync(filesRoot, { mode: 0o700 });
    for (const file of files) {
      const target = safeTarget(filesRoot, file.path);
      if (!target) {
        fs.rmSync(staging, { recursive: true, force: true });
        return { ok: false, refusal: 'export_request_invalid' };
      }
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, file.bytes, { mode: 0o600, flag: 'wx' });
    }
    const manifest = JSON.stringify(record, null, 2) + '\n';
    fs.writeFileSync(path.join(staging, EXPORT_MANIFEST_FILE), manifest, { mode: 0o600, flag: 'wx' });
    fs.renameSync(staging, final);
    return { ok: true, record, files };
  } catch (error) {
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
    if (error?.code === 'EEXIST' || error?.code === 'ENOTEMPTY') return { ok: false, refusal: 'export_exists' };
    return { ok: false, refusal: 'export_write_failed' };
  }
}

function recordShape(record, workspaceId, exportId) {
  if (!exactKeys(record, RECORD_FIELDS)) return false;
  if (record.schema_version !== PORTABLE_EXPORT_SCHEMA_VERSION) return false;
  if (record.kind !== PORTABLE_EXPORT_KIND) return false;
  if (record.workspace_id !== workspaceId || record.export_id !== exportId) return false;
  if (record.entry_point !== PORTABLE_EXPORT_ENTRY_POINT) return false;
  if (record.export_rules_version !== EXPORT_RULES_VERSION) return false;
  if (!isoInstant(record.created_at)) return false;
  if (!HEX64.test(record.export_digest ?? '')) return false;
  if (!Array.isArray(record.files) || record.files.length === 0) return false;
  let previous = '';
  for (const file of record.files) {
    if (!exactKeys(file, FILE_FIELDS)) return false;
    if (typeof file.path !== 'string' || !(file.path > previous)) return false;
    if (!Number.isInteger(file.bytes) || file.bytes < 0) return false;
    if (!HEX64.test(file.sha256 ?? '')) return false;
    previous = file.path;
  }
  return true;
}

/**
 * Read one frozen export back and verify every declaration against the bytes
 * that are actually on disk — then re-run the portable export contract on
 * those bytes. Returns:
 *   { ok: true, found: false }                        nothing at that id
 *   { ok: true, record, files }                       the verified export
 *   { ok: false, refusal: 'export_tampered' }         a broken/stale export
 */
export function readPortableExport(root, workspaceId, exportId) {
  if (typeof root !== 'string' || root.length === 0) return { ok: false, refusal: 'export_request_invalid' };
  const location = locationFor(root, workspaceId, exportId);
  if (!location) return { ok: false, refusal: 'export_request_invalid' };
  const { final } = location;
  if (!fs.existsSync(final)) return { ok: true, found: false };

  let record;
  try {
    const finalStat = fs.lstatSync(final);
    const manifestPath = path.join(final, EXPORT_MANIFEST_FILE);
    const manifestStat = fs.lstatSync(manifestPath);
    if (!finalStat.isDirectory() || finalStat.isSymbolicLink()
      || !manifestStat.isFile() || manifestStat.isSymbolicLink()) {
      return { ok: false, refusal: 'export_tampered' };
    }
    record = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return { ok: false, refusal: 'export_tampered' };
  }
  if (!recordShape(record, workspaceId, exportId)) return { ok: false, refusal: 'export_tampered' };

  const filesRoot = path.join(final, EXPORT_FILES_DIR);
  let walked;
  try {
    const filesRootStat = fs.lstatSync(filesRoot);
    if (!filesRootStat.isDirectory() || filesRootStat.isSymbolicLink()) {
      return { ok: false, refusal: 'export_tampered' };
    }
    walked = walk(filesRoot);
  } catch {
    return { ok: false, refusal: 'export_tampered' };
  }
  if (!walked.ok) return { ok: false, refusal: 'export_tampered' };
  const storedPaths = walked.files;
  const declaredPaths = record.files.map((file) => file.path);
  if (JSON.stringify(storedPaths) !== JSON.stringify(declaredPaths)) {
    return { ok: false, refusal: 'export_tampered' };
  }

  const files = [];
  for (const declared of record.files) {
    const target = safeTarget(filesRoot, declared.path);
    if (!target) return { ok: false, refusal: 'export_tampered' };
    let bytes;
    try {
      bytes = fs.readFileSync(target);
    } catch {
      return { ok: false, refusal: 'export_tampered' };
    }
    if (bytes.byteLength !== declared.bytes) return { ok: false, refusal: 'export_tampered' };
    if (sha256Hex(bytes) !== declared.sha256) return { ok: false, refusal: 'export_tampered' };
    files.push({ path: declared.path, bytes });
  }

  // The stored bytes must still pass the contract, not merely match a manifest
  // written earlier. A future rules revision therefore fails closed rather
  // than serving an export the current contract would reject.
  if (!validateExport(files).ok) return { ok: false, refusal: 'export_tampered' };
  if (exportDigest(files) !== record.export_digest) return { ok: false, refusal: 'export_tampered' };
  return { ok: true, found: true, record, files };
}
