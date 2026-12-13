// The preview resolution projection (M3 workstream A).
//
// docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §2 freezes what the
// untrusted origin may hold: a one-way projection of exactly the fields the
// preview contract's resolution guards read — link (whether a link died, not
// who revoked it or why), version approval/QA inputs, the lead's suppression
// boolean and the manifest's path/sha256 pairs.
//
// This module owns the read, the shape check and the minimization, and
// indexes by token_sha256 so a request token is hashed once and looked up.
// It is strict in the safe direction: an unknown section or an extra
// version/lead/file field refuses the *whole* projection, so a pipeline
// mistake fails every link closed instead of serving a half-trusted set.
//
// The link section is pruned to the §2 allowlist rather than refused for
// extras: the frozen acceptance projection (tests/helpers/m3-fixture.mjs)
// carries the API's stored link record, whose `supersedes`, `revoked_by` and
// `revoke_reason` the origin must *not* use or reveal. Dropping them is the
// minimization §2 asks for; the pruned record is then re-checked against the
// contract module so the two cannot drift.

import fs from 'node:fs';

import {
  PREVIEW_PROJECTION_FIELDS,
  checkProjection,
} from '../../../../src/origin/origin-separation-rules.mjs';

export const PROJECTION_SCHEMA_VERSION = 1;
export const PROJECTION_KIND = 'preview-resolution-projection';

const PROJECTION_FIELDS = ['schema_version', 'kind', 'links'];
const ENTRY_SECTIONS = Object.keys(PREVIEW_PROJECTION_FIELDS);
const HEX64 = /^[a-f0-9]{64}$/;
const SINGLE_SEGMENT = /^[A-Za-z0-9._-]+$/;

const refusal = (code) => ({ ok: false, refusal: code });

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const pick = (record, fields) => Object.fromEntries(
  fields.filter((field) => field in record).map((field) => [field, record[field]]),
);

function checkSectionFields(section, value) {
  if (!isRecord(value)) return refusal('projection_invalid');
  const allowed = PREVIEW_PROJECTION_FIELDS[section];
  for (const field of Object.keys(value)) {
    if (!allowed.includes(field)) return refusal('projection_overprivileged');
  }
  return { ok: true };
}

// One projection entry, pruned to the frozen allowlist. Sections comparable
// by exact field set (version, lead, files) refuse extras; the link record is
// pruned because the acceptance projection is the stored record.
function pruneEntry(entry) {
  if (!isRecord(entry)) return refusal('projection_invalid');
  for (const section of Object.keys(entry)) {
    if (!ENTRY_SECTIONS.includes(section)) return refusal('projection_overprivileged');
  }

  for (const section of ['version', 'lead']) {
    const check = checkSectionFields(section, entry[section]);
    if (!check.ok) return check;
  }
  if (!isRecord(entry.link)) return refusal('projection_invalid');

  // version: the outreach-eligibility derivation's two inputs.
  const version = pick(entry.version, PREVIEW_PROJECTION_FIELDS.version);
  if (typeof version.approval_state !== 'string' || typeof version.qa_result !== 'string') {
    return refusal('projection_invalid');
  }

  // lead: the boolean only; an absent boolean is malformed, never an
  // implicit "not suppressed".
  const lead = pick(entry.lead, PREVIEW_PROJECTION_FIELDS.lead);
  if (typeof lead.suppressed !== 'boolean') return refusal('projection_invalid');

  // files: the servable set and the hash re-verification input.
  if (!Array.isArray(entry.files)) return refusal('projection_invalid');
  const files = [];
  for (const file of entry.files) {
    const check = checkSectionFields('files', file);
    if (!check.ok) return check;
    if (typeof file.path !== 'string' || file.path === ''
      || typeof file.sha256 !== 'string' || !HEX64.test(file.sha256)) {
      return refusal('projection_invalid');
    }
    files.push({ path: file.path, sha256: file.sha256 });
  }

  // link: the lookup key, the pinned version and the guarded instants. The
  // revocation identity and supersession record stay behind.
  const link = pick(entry.link, PREVIEW_PROJECTION_FIELDS.link);
  if (typeof link.token_sha256 !== 'string' || !HEX64.test(link.token_sha256)) {
    return refusal('projection_invalid');
  }
  if (typeof link.artifact_id !== 'string' || !SINGLE_SEGMENT.test(link.artifact_id)
    || link.artifact_id === '.' || link.artifact_id === '..') {
    return refusal('projection_invalid');
  }
  if (!isInstant(link.expires_at)) return refusal('projection_invalid');
  if (link.revoked_at !== undefined && link.revoked_at !== null && !isInstant(link.revoked_at)) {
    return refusal('projection_invalid');
  }

  const pruned = { link, version, lead, files };
  // The origin contract's own gate over the pruned record: the slice cannot
  // drift from the allowlist it claims to enforce.
  const shape = checkProjection(pruned);
  if (!shape.ok) return refusal(shape.refusal);
  return { ok: true, entry: pruned };
}

/**
 * Read, validate and minimize the resolution projection at `file`.
 *
 * @returns {{ok: true, links: Map<string, object>}
 *   | {ok: false, refusal: string}}
 *   `links` is keyed by token_sha256 and holds only allowlisted fields.
 *   Every refusal here is an internal log code; the HTTP edge answers the
 *   one safe failure regardless.
 */
export function readResolutionProjection(file) {
  if (typeof file !== 'string' || file === '') return refusal('projection_not_configured');

  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    // Missing, unreadable or a directory: refuse, never substitute.
    return refusal('projection_unreadable');
  }

  let document;
  try {
    document = JSON.parse(raw);
  } catch {
    return refusal('projection_unreadable');
  }

  if (!isRecord(document)) return refusal('projection_invalid');
  for (const field of Object.keys(document)) {
    if (!PROJECTION_FIELDS.includes(field)) return refusal('projection_overprivileged');
  }
  if (document.schema_version !== PROJECTION_SCHEMA_VERSION
    || document.kind !== PROJECTION_KIND
    || !Array.isArray(document.links)) {
    return refusal('projection_invalid');
  }

  const links = new Map();
  for (const record of document.links) {
    const pruned = pruneEntry(record);
    if (!pruned.ok) return pruned;
    const hash = pruned.entry.link.token_sha256;
    // A duplicate token hash would let a later record shadow an earlier one;
    // two records claiming one token is a broken projection.
    if (links.has(hash)) return refusal('projection_invalid');
    links.set(hash, pruned.entry);
  }
  return { ok: true, links };
}
