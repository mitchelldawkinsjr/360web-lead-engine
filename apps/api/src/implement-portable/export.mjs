// Portable site export stage (M2, third bullet).
//
// docs/contracts/PORTABLE-SITE-EXPORT.md freezes what the website generator may
// emit: an export directory whose root is `index.html`, whose references are
// relative and resolve inside the set, whose runtime is self-contained plain
// browser ECMAScript, and which carries neither an unbuilt project (a
// `package.json`, `node_modules/`, bundler config or framework build tree) nor
// a secret-bearing file.
//
// The executable rules live in `src/export/portable-rules.mjs` (the same module
// `tests/export-check.mjs` freezes). This module is the `apps/api` stage on top
// of them: it normalizes a rendered file set, runs the contract, builds the
// out-of-band export manifest, and (through `storage.mjs`) freezes the bytes in
// private storage. It never renders, never executes a delivered byte, never
// calls the network and never adds preview chrome — the export is the exact
// set the preview and ZIP deliveries must reproduce byte-for-byte.
//
// Input is the renderer's output, not a brief: the renderer runtime (its own
// workstream) owns turning facts into files. This stage owns the export
// boundary, so the artifact, QA and preview streams can call one function and
// get either a frozen record or the contract's closed violation vocabulary.

import { createHash, randomUUID } from 'node:crypto';

import {
  EXPORT_RULES_VERSION,
  contentType,
  validateExport,
} from '../../../../src/export/portable-rules.mjs';

export const PORTABLE_EXPORT_SCHEMA_VERSION = 1;
export const PORTABLE_EXPORT_KIND = 'portable-site-export';
export const PORTABLE_EXPORT_REQUEST_KIND = 'site-export-request';
export const PORTABLE_EXPORT_ENTRY_POINT = 'index.html';

// The HTTP request envelope is deliberately exact: a caller names the files it
// already rendered and nothing else. There is no workspace, lead, artifact,
// preview URL, price or deploy field — tenancy comes from the bearer token and
// every artifact-side decision belongs to another stream.
export const PORTABLE_EXPORT_REQUEST_FIELDS = Object.freeze(['schema_version', 'kind', 'files']);
export const PORTABLE_EXPORT_FILE_FIELDS = Object.freeze(['path', 'text', 'base64']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export const EXPORT_REFUSALS = Object.freeze({
  export_request_invalid: 400,
  export_not_portable: 422,
  export_store_unconfigured: 503,
  export_exists: 409,
  export_not_found: 404,
  export_tampered: 409,
  export_write_failed: 500,
});

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const sortByPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * The export digest that the stored manifest pins. It covers the sorted file
 * set by path, byte length and SHA-256, so a changed byte, a renamed file or a
 * dropped file all change the digest. The formula is local to this stage: the
 * cross-product manifest digest (handoff §3) belongs to the bundle contract.
 */
export function exportDigest(files) {
  const staged = [...files].sort(sortByPath).map((file) => ({
    path: file.path,
    bytes: file.bytes.byteLength,
    sha256: sha256Hex(file.bytes),
  }));
  return sha256Hex(Buffer.from(JSON.stringify([PORTABLE_EXPORT_SCHEMA_VERSION, staged]), 'utf8'));
}

const exactKeys = (value, allowed) => {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length === allowed.length && keys.every((key) => allowed.includes(key));
};

const decodeBase64 = (value) => {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0 || !BASE64.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  // Buffer.from is lenient; the round-trip check keeps one canonical spelling
  // so a caller cannot smuggle a different byte string than it displayed.
  return bytes.toString('base64') === value ? bytes : null;
};

/**
 * Normalize one request file to `{ path, bytes }`.
 * Returns `{ ok: true, file }` or `{ ok: false, detail }`.
 */
export function normalizeFile(value, index) {
  const where = 'files[' + index + ']';
  if (!isPlainObject(value)) return { ok: false, detail: where + ' must be an object' };
  const keys = Object.keys(value);
  if (keys.some((key) => !PORTABLE_EXPORT_FILE_FIELDS.includes(key))) {
    return { ok: false, detail: where + ' carries an undeclared field: ' + keys.find((key) => !PORTABLE_EXPORT_FILE_FIELDS.includes(key)) };
  }
  if (typeof value.path !== 'string' || value.path.length === 0) {
    return { ok: false, detail: where + '.path must be a non-empty string' };
  }
  const hasText = typeof value.text !== 'undefined';
  const hasBase64 = typeof value.base64 !== 'undefined';
  if (hasText === hasBase64) {
    return { ok: false, detail: where + ' must carry exactly one content field: text or base64' };
  }
  if (hasText) {
    if (typeof value.text !== 'string') return { ok: false, detail: where + '.text must be a string' };
    return { ok: true, file: { path: value.path, bytes: Buffer.from(value.text, 'utf8') } };
  }
  const bytes = decodeBase64(value.base64);
  if (bytes === null) return { ok: false, detail: where + '.base64 must be canonical base64' };
  return { ok: true, file: { path: value.path, bytes } };
}

/**
 * Validate and normalize a request body.
 * Returns `{ ok: true, files }` or `{ ok: false, refusal, detail }`.
 */
export function normalizeExportRequest(body) {
  if (!exactKeys(body, PORTABLE_EXPORT_REQUEST_FIELDS)) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'body must be exactly { schema_version, kind, files }' };
  }
  if (body.schema_version !== PORTABLE_EXPORT_SCHEMA_VERSION) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'schema_version must be ' + PORTABLE_EXPORT_SCHEMA_VERSION };
  }
  if (body.kind !== PORTABLE_EXPORT_REQUEST_KIND) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'kind must be ' + PORTABLE_EXPORT_REQUEST_KIND };
  }
  if (!Array.isArray(body.files) || body.files.length === 0) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'files must be a non-empty array' };
  }
  const files = [];
  for (const [index, value] of body.files.entries()) {
    const normalized = normalizeFile(value, index);
    if (!normalized.ok) return { ok: false, refusal: 'export_request_invalid', detail: normalized.detail };
    files.push(normalized.file);
  }
  return { ok: true, files };
}

/**
 * Run the portable export contract over a rendered file set and build the
 * record that storage pins.
 *
 * Returns:
 *   { ok: true, record, files }                       the frozen export
 *   { ok: false, refusal, detail?, violations? }      the closed refusal
 */
export function buildPortableExport(files, {
  workspaceId,
  exportId = randomUUID(),
  now = () => new Date().toISOString(),
} = {}) {
  if (!UUID.test(workspaceId ?? '')) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'workspaceId must be a lowercase uuid' };
  }
  if (!UUID.test(exportId)) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'exportId must be a lowercase uuid' };
  }
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'files must be a non-empty array' };
  }
  const normalized = [];
  for (const file of files) {
    if (!isPlainObject(file) || typeof file.path !== 'string' || file.path.length === 0) {
      return { ok: false, refusal: 'export_request_invalid', detail: 'every file needs a non-empty path' };
    }
    if (!(Buffer.isBuffer(file.bytes) || file.bytes instanceof Uint8Array || typeof file.bytes === 'string')) {
      return { ok: false, refusal: 'export_request_invalid', detail: file.path + ' needs bytes (Buffer, Uint8Array or string)' };
    }
    normalized.push({ path: file.path, bytes: Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.bytes) });
  }
  const verdict = validateExport(normalized);
  if (!verdict.ok) {
    return { ok: false, refusal: 'export_not_portable', violations: verdict.violations };
  }
  const sorted = normalized.sort(sortByPath);
  const createdAt = now();
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) {
    return { ok: false, refusal: 'export_request_invalid', detail: 'now() must return an ISO-8601 instant' };
  }
  const record = {
    schema_version: PORTABLE_EXPORT_SCHEMA_VERSION,
    kind: PORTABLE_EXPORT_KIND,
    workspace_id: workspaceId,
    export_id: exportId,
    entry_point: PORTABLE_EXPORT_ENTRY_POINT,
    export_rules_version: EXPORT_RULES_VERSION,
    created_at: createdAt,
    files: sorted.map((file) => ({
      path: file.path,
      bytes: file.bytes.byteLength,
      sha256: sha256Hex(file.bytes),
    })),
    export_digest: exportDigest(sorted),
  };
  return { ok: true, record, files: sorted };
}

/**
 * A read-back record adds the delivered text for the text-bearing files so an
 * operator or the QA stream can inspect exactly what was frozen without
 * re-reading the private directory. Binary files stay hash-only; the preview
 * and ZIP streams serve their bytes.
 */
export function withFileText(record, files) {
  const textByPath = new Map(files.map((file) => [file.path, file.bytes]));
  return {
    ...record,
    files: record.files.map((file) => {
      const bytes = textByPath.get(file.path);
      const type = contentType(file.path);
      const isText = type !== null && /text\/|json|xml|manifest|vtt/.test(type);
      return isText && bytes !== undefined
        ? { ...file, text: bytes.toString('utf8') }
        : { ...file };
    }),
  };
}

export { EXPORT_RULES_VERSION, UUID };
