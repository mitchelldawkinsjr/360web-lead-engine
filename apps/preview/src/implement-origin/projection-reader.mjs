// The untrusted origin's only lead data: a one-way, read-only projection of
// exactly what the preview links contract's resolution guards read
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §2).
//
// The projection is owned by the control plane and published to this origin
// (apps/api/src/implement-origin/projection.mjs). This module is the read
// side: it validates the envelope and every entry against the frozen field
// allowlist and refuses the whole snapshot if anything is over-shaped, so a
// contact channel, a revocation identity, a suppression reason or a credential
// can never reach the untrusted origin through the projection.
//
// The snapshot is read on every lookup, never cached: expiry, revocation, a G3
// revoke and an opt-out take effect on the next request (contract §2, "current
// at read time"), and a missing or unreadable file fails closed — every token
// answers the same safe failure as an unknown token.
//
// Pure I/O with no network and no writes: this origin reads its own artifact
// prefix and its own projection file, nothing else.

import fs from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

import { PREVIEW_PROJECTION_FIELDS, checkProjection } from '../../../../src/origin/origin-separation-rules.mjs';
import { TOKEN_PATTERN, tokenSha256 } from '../../../../src/preview/preview-link-rules.mjs';

export const PREVIEW_PROJECTION_KIND = 'preview-resolution-projection';
export const PREVIEW_PROJECTION_SCHEMA_VERSION = 1;

// The transport envelope. Everything inside each entry is the frozen §2
// allowlist and nothing else; the envelope keys are the contract's own three.
export const PROJECTION_ENVELOPE_FIELDS = ['schema_version', 'kind', 'links'];

// The stored link record's own envelope, which the control plane's issuance
// log carries (and the M3 acceptance fixture publishes verbatim). The origin
// prunes it before use and refuses any of it that carries a value: the
// untrusted origin needs *whether* a link died, never who revoked it or why.
// `schema_version`/`kind` are the record's constants; the other three must be
// absent or null. This is the only tolerance in the projection reader, and it
// exists because the frozen acceptance projection is built from the stored
// records (`tests/helpers/m3-fixture.mjs`). Every other extra field — a
// contact channel, a claim ticket key, a suppression reason, a cost — refuses.
export const STORED_LINK_ENVELOPE_FIELDS = Object.freeze([
  'schema_version', 'kind', 'supersedes', 'revoked_by', 'revoke_reason',
]);
const STORED_LINK_ENVELOPE_CONSTANTS = Object.freeze({ schema_version: 1, kind: 'preview-link-record' });
const STORED_LINK_ENVELOPE_MUST_BE_NULL = Object.freeze(['supersedes', 'revoked_by', 'revoke_reason']);


const HEX64 = /^[a-f0-9]{64}$/;
const ISO_INSTANT = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// An entry carries every field its section needs and no field it must not.
// `checkProjection` refuses extras; the completeness check below refuses a
// snapshot that would make the origin guess (a missing suppression flag, a
// version with no approval state, a file with no digest).
function missingFields(entry) {
  const { link, version, lead, files } = entry;
  const missing = [];
  for (const field of PREVIEW_PROJECTION_FIELDS.link) {
    if (!(field in link)) missing.push(`link.${field}`);
  }
  for (const field of PREVIEW_PROJECTION_FIELDS.version) {
    if (!(field in version)) missing.push(`version.${field}`);
  }
  if (!('suppressed' in lead)) missing.push('lead.suppressed');
  if (typeof lead.suppressed !== 'boolean') missing.push('lead.suppressed');
  if (!Array.isArray(files) || files.length === 0) missing.push('files');
  return missing;
}

function entryShapesAreValid(entry) {
  const { link, version, files } = entry;
  if (typeof link.workspace_id !== 'string' || !link.workspace_id) return false;
  if (typeof link.lead_ref !== 'string' || !link.lead_ref) return false;
  if (typeof link.artifact_id !== 'string' || !link.artifact_id) return false;
  if (typeof link.token_sha256 !== 'string' || !HEX64.test(link.token_sha256)) return false;
  if (!ISO_INSTANT(link.issued_at) || !ISO_INSTANT(link.expires_at)) return false;
  if (link.revoked_at !== null && !ISO_INSTANT(link.revoked_at)) return false;
  if (typeof version.approval_state !== 'string' || typeof version.qa_result !== 'string') return false;
  if (!Array.isArray(files)) return false;
  return files.every((file) => isPlainObject(file)
    && typeof file.path === 'string' && file.path !== ''
    && typeof file.sha256 === 'string' && HEX64.test(file.sha256));
}

/**
 * Project one entry: prune the stored-link envelope, then require every field
 * the frozen §2 table names and nothing beyond it. Returns
 * `{ ok: true, entry }` or `{ ok: false, refusal }`.
 *
 * A nonconforming entry refuses on its own (never partially trusted); the
 * other entries of the same snapshot are unaffected, which is what lets the
 * fictional acceptance projection — built from stored link records, some of
 * them revoked with an identity and reason — still serve its live link.
 */
export function projectEntry(raw) {
  if (!isPlainObject(raw)) return { ok: false, refusal: 'projection_overprivileged' };
  const sections = Object.keys(raw);
  if (sections.some((section) => !Object.prototype.hasOwnProperty.call(PREVIEW_PROJECTION_FIELDS, section))) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  for (const section of ['link', 'version', 'lead']) {
    if (!isPlainObject(raw[section])) return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (!isPlainObject(raw.link)) return { ok: false, refusal: 'projection_overprivileged' };

  const link = {};
  for (const field of PREVIEW_PROJECTION_FIELDS.link) {
    if (field in raw.link) link[field] = raw.link[field];
  }
  for (const field of Object.keys(raw.link)) {
    if (PREVIEW_PROJECTION_FIELDS.link.includes(field)) continue;
    if (!STORED_LINK_ENVELOPE_FIELDS.includes(field)) {
      return { ok: false, refusal: 'projection_overprivileged' };
    }
    if (field in STORED_LINK_ENVELOPE_CONSTANTS) {
      if (raw.link[field] !== STORED_LINK_ENVELOPE_CONSTANTS[field]) {
        return { ok: false, refusal: 'projection_overprivileged' };
      }
      continue;
    }
    if (STORED_LINK_ENVELOPE_MUST_BE_NULL.includes(field)
      && raw.link[field] !== null && raw.link[field] !== undefined) {
      // A revocation identity or reason is information the origin must never
      // hold, so an entry carrying one refuses like any other over-shaped one.
      return { ok: false, refusal: 'projection_overprivileged' };
    }
  }

  const entry = {
    link,
    version: { ...raw.version },
    lead: { ...raw.lead },
    files: Array.isArray(raw.files) ? raw.files.map((file) => (isPlainObject(file) ? { ...file } : file)) : raw.files,
  };
  if (!checkProjection(entry).ok) return { ok: false, refusal: 'projection_overprivileged' };
  if (missingFields(entry).length > 0) return { ok: false, refusal: 'projection_overprivileged' };
  if (!entryShapesAreValid(entry)) return { ok: false, refusal: 'projection_overprivileged' };
  return { ok: true, entry };
}

/**
 * Validate a parsed projection snapshot. The envelope must be exact; every
 * entry is projected on its own, so one over-shaped entry refuses itself and
 * its own token only.
 */
export function validateProjection(value) {
  if (!isPlainObject(value)) return { ok: false, refusal: 'projection_overprivileged' };
  const keys = Object.keys(value);
  if (keys.some((key) => !PROJECTION_ENVELOPE_FIELDS.includes(key))) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (value.schema_version !== PREVIEW_PROJECTION_SCHEMA_VERSION) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (value.kind !== PREVIEW_PROJECTION_KIND) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (!Array.isArray(value.links)) return { ok: false, refusal: 'projection_overprivileged' };
  return {
    ok: true,
    entries: value.links.map((raw) => {
      const verdict = projectEntry(raw);
      if (verdict.ok) return verdict;
      // Keep only the lookup key of a refused entry, so the origin can answer
      // *that* token with the same safe failure without ever exposing the
      // over-shaped fields it was carrying.
      const hash = raw && isPlainObject(raw.link) && typeof raw.link.token_sha256 === 'string'
        && HEX64.test(raw.link.token_sha256) ? raw.link.token_sha256 : null;
      return { ok: false, refusal: verdict.refusal, token_sha256: hash };
    }),
  };
}

/** Read and validate the projection file. Never throws; never caches. */
export function readProjectionFile(file) {
  if (typeof file !== 'string' || file === '') return { ok: false, refusal: 'projection_unavailable' };
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return { ok: false, refusal: 'projection_unavailable' };
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  return validateProjection(parsed);
}

const sameHash = (left, right) => {
  const a = Buffer.from(String(left), 'hex');
  const b = Buffer.from(String(right), 'hex');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
};

/**
 * The serve-time projection reader. `lookup(token)` re-reads the snapshot,
 * matches the token by SHA-256 only (the cleartext token is never stored or
 * logged), and returns the frozen §2 entry or a refusal code.
 */
export function createProjectionReader({ file } = {}) {
  return {
    lookup(token) {
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
        return { ok: false, refusal: 'malformed_token' };
      }
      const snapshot = readProjectionFile(file);
      if (!snapshot.ok) return { ok: false, refusal: snapshot.refusal };
      const presented = tokenSha256(token);
      for (const verdict of snapshot.entries) {
        const hash = verdict.ok ? verdict.entry.link.token_sha256 : verdict.token_sha256;
        if (!hash || !sameHash(hash, presented)) continue;
        // A conforming entry is served (subject to the resolution guards); an
        // over-shaped one refuses its own token.
        return verdict.ok ? { ok: true, entry: verdict.entry } : { ok: false, refusal: verdict.refusal };
      }
      return { ok: false, refusal: 'unknown_token' };
    },
    /** The current snapshot, for the serve-time boot log and diagnostics. */
    snapshot() {
      return readProjectionFile(file);
    },
  };
}
