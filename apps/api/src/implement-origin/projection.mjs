// The control plane's half of the read-only projection
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §2).
//
// The untrusted preview origin holds exactly one projection of the lead data
// its resolution guards read: the link, the pinned version's approval/QA
// inputs, the suppression boolean and the manifest's file digests. This module
// builds that snapshot from the control plane's stored records, refuses any
// field beyond the frozen allowlist, and publishes it atomically for the
// preview origin to read — one direction, never a write back.
//
// A snapshot carries no contact channel, no revocation identity or reason, no
// suppression reason, no claim ticket field, no cost figure and no credential.
// Anything else refuses the whole build (`projection_overprivileged`), so a
// pipeline mistake is loud at publication rather than silent at serve.
//
// The projection file is the transport for the VPS stack (ADR 0006; the
// contract leaves the transport open in §2 as long as it never lags the
// store). `publishPreviewProjection` replaces the file atomically, mode 0600,
// so a reader always sees one complete snapshot — never a half-written one.

import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

import {
  PREVIEW_PROJECTION_FIELDS,
  checkProjection,
} from '../../../../src/origin/origin-separation-rules.mjs';

export const PREVIEW_PROJECTION_KIND = 'preview-resolution-projection';
export const PREVIEW_PROJECTION_SCHEMA_VERSION = 1;
export const PREVIEW_PROJECTION_MODE = 0o600;

// The stored link record's own envelope. It is pruned here — the projection
// the preview origin receives never carries it — and any of its optional
// fields that holds a value refuses, because "who revoked" and "why" stay
// behind. (The M3 acceptance fixture publishes stored records verbatim; the
// preview reader tolerates the envelope only in that no-value form.)
export const STORED_LINK_ENVELOPE_FIELDS = Object.freeze([
  'schema_version', 'kind', 'supersedes', 'revoked_by', 'revoke_reason',
]);
const ENVELOPE_CONSTANTS = Object.freeze({ schema_version: 1, kind: 'preview-link-record' });
const ENVELOPE_MUST_BE_NULL = Object.freeze(['supersedes', 'revoked_by', 'revoke_reason']);

const HEX64 = /^[a-f0-9]{64}$/;
const ISO_INSTANT = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function projectLink(link) {
  if (!isPlainObject(link)) return { ok: false, refusal: 'projection_overprivileged' };
  const projected = {};
  for (const field of PREVIEW_PROJECTION_FIELDS.link) {
    if (field in link) projected[field] = link[field];
  }
  for (const [field, value] of Object.entries(link)) {
    if (PREVIEW_PROJECTION_FIELDS.link.includes(field)) continue;
    if (!STORED_LINK_ENVELOPE_FIELDS.includes(field)) {
      return { ok: false, refusal: 'projection_overprivileged', field };
    }
    if (field in ENVELOPE_CONSTANTS) {
      if (value !== ENVELOPE_CONSTANTS[field]) {
        return { ok: false, refusal: 'projection_overprivileged', field };
      }
      continue;
    }
    if (ENVELOPE_MUST_BE_NULL.includes(field) && value !== null && value !== undefined) {
      return { ok: false, refusal: 'projection_overprivileged', field };
    }
  }
  for (const field of PREVIEW_PROJECTION_FIELDS.link) {
    if (!(field in projected)) {
      return { ok: false, refusal: 'projection_overprivileged', field };
    }
  }
  if (typeof projected.workspace_id !== 'string' || !projected.workspace_id) {
    return { ok: false, refusal: 'projection_overprivileged', field: 'link.workspace_id' };
  }
  if (typeof projected.lead_ref !== 'string' || !projected.lead_ref) {
    return { ok: false, refusal: 'projection_overprivileged', field: 'link.lead_ref' };
  }
  if (typeof projected.artifact_id !== 'string' || !projected.artifact_id) {
    return { ok: false, refusal: 'projection_overprivileged', field: 'link.artifact_id' };
  }
  if (typeof projected.token_sha256 !== 'string' || !HEX64.test(projected.token_sha256)) {
    return { ok: false, refusal: 'projection_overprivileged', field: 'link.token_sha256' };
  }
  if (!ISO_INSTANT(projected.issued_at) || !ISO_INSTANT(projected.expires_at)) {
    return { ok: false, refusal: 'projection_overprivileged', field: 'link.expires_at' };
  }
  if (projected.revoked_at !== null && !ISO_INSTANT(projected.revoked_at)) {
    return { ok: false, refusal: 'projection_overprivileged', field: 'link.revoked_at' };
  }
  return { ok: true, link: projected };
}

function projectEntry(raw) {
  if (!isPlainObject(raw)) return { ok: false, refusal: 'projection_overprivileged' };
  const sections = Object.keys(raw);
  if (sections.some((section) => !Object.prototype.hasOwnProperty.call(PREVIEW_PROJECTION_FIELDS, section))) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  const link = projectLink(raw.link);
  if (!link.ok) return link;
  if (!isPlainObject(raw.version) || !isPlainObject(raw.lead)) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  const entry = {
    link: link.link,
    version: {
      approval_state: raw.version.approval_state,
      qa_result: raw.version.qa_result,
    },
    lead: { suppressed: raw.lead.suppressed },
    files: Array.isArray(raw.files)
      ? raw.files.map((file) => ({ path: file?.path, sha256: file?.sha256 }))
      : raw.files,
  };
  if (Object.keys(raw.version).length !== 2 || Object.keys(raw.lead).length !== 1) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (typeof entry.version.approval_state !== 'string' || typeof entry.version.qa_result !== 'string') {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (typeof entry.lead.suppressed !== 'boolean') {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (!Array.isArray(entry.files) || entry.files.length === 0) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (!entry.files.every((file) => typeof file.path === 'string' && file.path !== ''
    && typeof file.sha256 === 'string' && HEX64.test(file.sha256))) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  if (!checkProjection(entry).ok) return { ok: false, refusal: 'projection_overprivileged' };
  return { ok: true, entry };
}

/**
 * Build the projection the untrusted origin may hold from the control plane's
 * stored records. Refuses — never trims silently — any field outside the §2
 * allowlist, so a caller cannot smuggle contact data past publication.
 */
export function buildPreviewProjection({ links } = {}) {
  if (!Array.isArray(links)) return { ok: false, refusal: 'projection_overprivileged', field: 'links' };
  const entries = [];
  const seen = new Set();
  for (const raw of links) {
    const verdict = projectEntry(raw);
    if (!verdict.ok) return verdict;
    if (seen.has(verdict.entry.link.token_sha256)) {
      return { ok: false, refusal: 'projection_overprivileged', field: 'link.token_sha256' };
    }
    seen.add(verdict.entry.link.token_sha256);
    entries.push(verdict.entry);
  }
  return {
    ok: true,
    projection: {
      schema_version: PREVIEW_PROJECTION_SCHEMA_VERSION,
      kind: PREVIEW_PROJECTION_KIND,
      links: entries,
    },
  };
}

/** The snapshot's digest over its canonical bytes (what the reader consumed). */
export function previewProjectionDigest(projection) {
  const bytes = `${JSON.stringify(projection, null, 2)}\n`;
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Publish the projection for the untrusted origin: one atomic replacement,
 * mode 0600. A credential value must never appear in the snapshot; the caller
 * names the authenticated origins' secret values so an accidental projection
 * of one refuses before any byte is written.
 */
export function publishPreviewProjection(file, projection, { credentialValues = [] } = {}) {
  const built = buildPreviewProjection({ links: projection?.links });
  if (!built.ok) return built;
  const canonical = built.projection;
  const serialized = `${JSON.stringify(canonical, null, 2)}\n`;

  const forbidden = new Set((Array.isArray(credentialValues) ? credentialValues : [])
    .filter((value) => typeof value === 'string' && value.length > 0));
  if (forbidden.size > 0 && [...forbidden].some((value) => serialized.includes(value))) {
    return { ok: false, refusal: 'credential_in_projection' };
  }

  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(temporary, serialized, { mode: PREVIEW_PROJECTION_MODE, flag: 'wx' });
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch { /* nothing to clean up */ }
    throw error;
  }
  return {
    ok: true,
    file,
    bytes: Buffer.byteLength(serialized),
    links: canonical.links.length,
    sha256: createHash('sha256').update(serialized).digest('hex'),
    projection: canonical,
  };
}
