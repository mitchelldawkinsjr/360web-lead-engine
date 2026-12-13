// Manifest-gated asset paths and serve-time byte verification
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §3).
//
// Within a resolved link serve the untrusted origin serves exactly the pinned
// version's manifest `files[]` set and nothing else. The gate is the frozen
// rule (`servableAssetPath`): one percent-decode, unsafe shapes refused, then
// byte-equality against the manifest — internal records (`manifest.json`,
// `generation.json`, `asset-licenses.json`, `bundle.zip`) are refused by the
// same gate because they are not manifest entries, so no second rule exists to
// get wrong.
//
// The read is confined to `<artifactRoot>/<artifact_id>/files/`, so a path that
// passed the gate still cannot escape the frozen version's prefix, and the
// fetched bytes are hashed and compared with the manifest entry before anything
// is served: unlisted paths are never fetched, fetched paths are never served
// unverified (storage contract §5, preview links §4 guard 8).
//
// Every refusal is internal log only — the caller answers the preview
// contract's one indistinguishable safe failure.

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { servableAssetPath } from '../../../../src/origin/origin-separation-rules.mjs';

// A frozen served file is a static asset, not a download: the frozen versions
// are kilobytes, and a runaway read must fail closed rather than stream.
export const MAX_ASSET_BYTES = 8 * 1024 * 1024;
export const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

// Content types are chosen by extension, never sniffed (`nosniff` is on every
// response). An unknown extension is an opaque download type, not HTML.
const CONTENT_TYPES = new Map(Object.entries({
  'html': 'text/html; charset=utf-8',
  'htm': 'text/html; charset=utf-8',
  'css': 'text/css; charset=utf-8',
  'js': 'text/javascript; charset=utf-8',
  'mjs': 'text/javascript; charset=utf-8',
  'json': 'application/json; charset=utf-8',
  'webmanifest': 'application/manifest+json; charset=utf-8',
  'txt': 'text/plain; charset=utf-8',
  'xml': 'application/xml; charset=utf-8',
  'svg': 'image/svg+xml',
  'png': 'image/png',
  'jpg': 'image/jpeg',
  'jpeg': 'image/jpeg',
  'gif': 'image/gif',
  'webp': 'image/webp',
  'avif': 'image/avif',
  'ico': 'image/x-icon',
  'woff': 'font/woff',
  'woff2': 'font/woff2',
  'mp4': 'video/mp4',
  'webm': 'video/webm',
  'mp3': 'audio/mpeg',
}));

export function contentTypeFor(assetPath) {
  const extension = path.extname(String(assetPath ?? '')).toLowerCase().replace(/^\./, '');
  return CONTENT_TYPES.get(extension) ?? 'application/octet-stream';
}

const isTextual = (contentType) => /^(text\/|application\/(json|xml|manifest\+json)|image\/svg\+xml)/i.test(contentType);

export { isTextual as isTextualContentType };

/**
 * Gate a request path against one resolved version's manifest set.
 * `files` is the projection's `files[]` (`path`, `sha256` only).
 *
 * Returns `{ ok: true, file }` or `{ ok: false, refusal }` with the frozen
 * §3 refusal vocabulary (`malformed_path`, `unsafe_path`,
 * `path_not_in_manifest`).
 */
export function gateAssetPath(requestPath, files) {
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, refusal: 'path_not_in_manifest' };
  }
  const paths = files.map((file) => file?.path);
  const gate = servableAssetPath(requestPath, paths);
  if (!gate.ok) return { ok: false, refusal: gate.refusal };
  const file = files.find((candidate) => candidate.path === gate.path);
  if (!file || typeof file.sha256 !== 'string') {
    return { ok: false, refusal: 'path_not_in_manifest' };
  }
  return { ok: true, file: { path: file.path, sha256: file.sha256 } };
}

/**
 * Read one manifest-gated asset from the frozen version's `files/` prefix and
 * verify its bytes against the recorded digest.
 *
 * Returns `{ ok: true, bytes, sha256 }` or `{ ok: false, refusal }`. A missing
 * or oversized file refuses `asset_unavailable`; bytes that do not hash to the
 * manifest digest refuse the contract's `hash_mismatch`. Both answer the one
 * safe failure, so which one fired is only ever in the origin's log.
 */
export function readVerifiedAsset({ artifactRoot, artifactId, file, maxBytes = MAX_ASSET_BYTES } = {}) {
  if (typeof artifactRoot !== 'string' || artifactRoot === '') {
    return { ok: false, refusal: 'asset_unavailable' };
  }
  if (typeof artifactId !== 'string' || !ARTIFACT_ID_PATTERN.test(artifactId)) {
    return { ok: false, refusal: 'asset_unavailable' };
  }
  if (!file || typeof file.path !== 'string' || file.path === ''
    || typeof file.sha256 !== 'string') {
    return { ok: false, refusal: 'path_not_in_manifest' };
  }

  const filesRoot = path.resolve(artifactRoot, artifactId, 'files');
  const target = path.resolve(filesRoot, ...file.path.split('/'));
  // Belt to the gate's brace: a decoded path may never resolve outside the
  // frozen version's own files prefix.
  if (target !== filesRoot && !target.startsWith(filesRoot + path.sep)) {
    return { ok: false, refusal: 'unsafe_path' };
  }

  let stats;
  try {
    stats = fs.statSync(target);
  } catch {
    return { ok: false, refusal: 'asset_unavailable' };
  }
  if (!stats.isFile() || stats.size > maxBytes) {
    return { ok: false, refusal: 'asset_unavailable' };
  }

  let bytes;
  try {
    bytes = fs.readFileSync(target);
  } catch {
    return { ok: false, refusal: 'asset_unavailable' };
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== file.sha256) return { ok: false, refusal: 'hash_mismatch' };
  return { ok: true, bytes, sha256: digest };
}
