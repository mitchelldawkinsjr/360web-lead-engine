// Executable rules for docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md
// (schema_version: 1). The second M4 bullet: verifying control of an
// authorized business contact channel — an email challenge to the
// business's verified public email, with manual review for the
// ambiguous cases — no link alone grants ownership, and the claim is
// idempotent, bound to the workspace, the claimant and the immutable
// artifact version.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage, no imports at all. Verification records, claim attempts and
// the workspace's own logs arrive as plain records and read back a
// verdict with a stable refusal code. The claim origin's serve-time
// flow and tests/owner-verification-check.mjs import this same module
// so the contract cannot drift from its enforcement — the role
// src/claim/claim-cta-rules.mjs plays for the first M4 bullet.
//
// The never-identity invariant is imported at the check, not restated
// here: the activity events contract froze the identity-confirming
// list empty, and the check derives disjointness from that module's
// own exported vocabulary — no engagement type may ever join
// VERIFICATION_METHODS, so "they clicked like a human" can never
// become "they verified like an owner".
//
// Layering: the artifact and claim records contract owns the claim
// record this module's authorization feeds (owner_ref is its own
// opaque reference, a provider never resolves it to PII); the handoff
// contract owns the mint the authorized claim terminates at; the
// public contact contract owns the channel fields (public_email is
// usable only when contact_verified); the origin separation contract
// owns the claim origin and sessions; ADR 0004 owns the manual-send
// discipline the email challenge inherits — this module has no send
// path at all, and the check refuses a send-shaped export; the M4
// events workstream owns the vocabulary the records here project
// into.

export const OWNER_VERIFICATION_RULES_VERSION = 1;

// §2 The two verification methods — the milestone's own pair: email
// verification, and manual review for the ambiguous cases. The list is
// closed: possession of a preview link is not on it and can never be
// added to it — a link visit is engagement vocabulary, and the check
// derives disjointness from the activity contract's own EVENT_TYPES.
export const VERIFICATION_METHODS = ['email_challenge', 'manual_review'];

// §1 The only channel whose control v1 verifies: the public contact
// contract's own verified-only usable channel field. A business with
// no verified public email has no authorized channel to verify control
// of, and so no claim — fail closed, exactly as the boundary intends.
export const VERIFIABLE_CHANNEL_KINDS = ['public_email'];

// §1 The owner reference pattern is the claim ticket's own (records
// §3, handoff §4): ovr_<20 lowercase hex>, opaque to every provider.
export const OWNER_REF_PATTERN = /^ovr_[0-9a-f]{20}$/;

// §1 The record allowlist is the whole of it: the channel KIND rides
// the record, never the channel value — the address stays in the lead
// store under the public contact contract's rules.
export const VERIFICATION_RECORD_FIELDS = [
  'schema_version', 'kind', 'owner_ref', 'workspace_id', 'lead_ref',
  'method', 'channel_kind', 'completed_at', 'reviewed_by'
];

// §4 The attempt allowlist: binding, never evidence. Evidence of
// control lives in the verification record; a preview link token
// riding the attempt refuses by shape before it can imply one.
export const CLAIM_ATTEMPT_FIELDS = [
  'workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256', 'owner_ref'
];

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'verification_record_malformed', 'verification_record_overprivileged',
  'verification_method_unknown', 'verification_channel_unknown',
  'manual_review_without_reviewer',
  'claim_attempt_malformed', 'owner_unverified', 'claim_binding_mismatch'
];

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const BUNDLE_SHA256_PATTERN = /^[0-9a-f]{64}$/;

// §1 recordOwnerVerification — the record G5 checks. Guards in order;
// the first refusal wins. The pairing is strict by design: an
// email challenge is completed by the claimant's response, so it
// carries no reviewer; a manual review is a human judgment, so it
// must name the human who made it — and ambiguity routes TO review,
// never around verification.
export function recordOwnerVerification(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'verification_record_malformed' };
  }
  if (record.schema_version !== 1 || record.kind !== 'owner-verification-record') {
    return { ok: false, refusal: 'verification_record_malformed' };
  }
  for (const field of Object.keys(record)) {
    if (!VERIFICATION_RECORD_FIELDS.includes(field)) {
      return { ok: false, refusal: 'verification_record_overprivileged' };
    }
  }
  // reviewed_by is the one conditional field: its presence is governed
  // by the method pairing below, not required by shape.
  for (const field of VERIFICATION_RECORD_FIELDS) {
    if (field === 'reviewed_by') continue;
    if (!(field in record)) return { ok: false, refusal: 'verification_record_malformed' };
  }
  if (!OWNER_REF_PATTERN.test(record.owner_ref)
    || !isNonEmptyString(record.workspace_id) || !isNonEmptyString(record.lead_ref)
    || !isoInstant(record.completed_at)) {
    return { ok: false, refusal: 'verification_record_malformed' };
  }
  // The closed method vocabulary is the no-link teeth: a link_visit
  // "verification" refuses here, whatever link the visitor holds.
  if (!VERIFICATION_METHODS.includes(record.method)) {
    return { ok: false, refusal: 'verification_method_unknown' };
  }
  // The closed channel vocabulary: control of a contact_url is not
  // verified in v1, and an unknown kind has no source rules.
  if (!VERIFIABLE_CHANNEL_KINDS.includes(record.channel_kind)) {
    return { ok: false, refusal: 'verification_channel_unknown' };
  }
  // The reviewer pairing: manual review names its human; an email
  // challenge is machine-completed and names nobody.
  if (record.method === 'manual_review' && !isNonEmptyString(record.reviewed_by)) {
    return { ok: false, refusal: 'manual_review_without_reviewer' };
  }
  if (record.method === 'email_challenge' && 'reviewed_by' in record) {
    return { ok: false, refusal: 'verification_record_malformed' };
  }
  return { ok: true, record: { ...record } };
}

// §4 authorizeClaim — the idempotent binding decision. The claimant is
// the verification record's own owner_ref — the durable, opaque
// reference to the completed verification; the claim never carries a
// name or an address. Guards in order; the first refusal wins:
// shape, then the no-link refusal, then the binding refusals, then
// the idempotent replay, then the fresh authorization the Claims
// module records under its own contract.
export function authorizeClaim(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'claim_attempt_malformed' };
  }
  const verifications = input.verifications ?? [];
  const claims = input.claims ?? [];
  if (!Array.isArray(verifications) || !Array.isArray(claims)) {
    return { ok: false, refusal: 'claim_attempt_malformed' };
  }
  const attempt = input.attempt;
  if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)) {
    return { ok: false, refusal: 'claim_attempt_malformed' };
  }
  for (const field of Object.keys(attempt)) {
    if (!CLAIM_ATTEMPT_FIELDS.includes(field)) {
      return { ok: false, refusal: 'claim_attempt_malformed' };
    }
  }
  for (const field of CLAIM_ATTEMPT_FIELDS) {
    if (!(field in attempt)) return { ok: false, refusal: 'claim_attempt_malformed' };
  }
  for (const field of ['workspace_id', 'lead_ref', 'artifact_id']) {
    if (!isNonEmptyString(attempt[field])) {
      return { ok: false, refusal: 'claim_attempt_malformed' };
    }
  }
  if (!OWNER_REF_PATTERN.test(attempt.owner_ref)
    || !BUNDLE_SHA256_PATTERN.test(attempt.bundle_sha256)) {
    return { ok: false, refusal: 'claim_attempt_malformed' };
  }
  // The no-link refusal: only a passing record in this workspace's own
  // log verifies anyone. A refusing entry (a link_visit record, an
  // overprivileged one) verifies nobody, and a record from another
  // workspace verifies nothing here — scope by workspace from day one.
  const candidates = [];
  for (const entry of verifications) {
    const verdict = recordOwnerVerification(entry);
    if (!verdict.ok) continue;
    if (verdict.record.owner_ref !== attempt.owner_ref) continue;
    if (verdict.record.workspace_id !== attempt.workspace_id) continue;
    candidates.push(verdict.record);
  }
  if (candidates.length === 0) {
    return { ok: false, refusal: 'owner_unverified' };
  }
  // The claimant binds the lead: a verification record for another
  // lead's owner authorizes nothing for this lead.
  if (!candidates.some((record) => record.lead_ref === attempt.lead_ref)) {
    return { ok: false, refusal: 'claim_binding_mismatch' };
  }
  const binding = {
    workspace_id: attempt.workspace_id,
    lead_ref: attempt.lead_ref,
    artifact_id: attempt.artifact_id,
    bundle_sha256: attempt.bundle_sha256,
    owner_ref: attempt.owner_ref
  };
  // The idempotent replay: the binding key is the milestone's own
  // triple — workspace, claimant, immutable artifact version. The
  // same key returns the same claim; a changed digest under the same
  // artifact_id is tampering, not a version, and refuses.
  for (const claim of claims) {
    if (!claim || typeof claim !== 'object' || Array.isArray(claim)) continue;
    if (claim.workspace_id !== attempt.workspace_id
      || claim.owner_ref !== attempt.owner_ref
      || claim.artifact_id !== attempt.artifact_id) continue;
    if (claim.bundle_sha256 !== attempt.bundle_sha256
      || claim.lead_ref !== attempt.lead_ref) {
      return { ok: false, refusal: 'claim_binding_mismatch' };
    }
    return { ok: true, idempotent: true, claim_id: claim.claim_id, binding };
  }
  // A different immutable artifact version is a different claim; the
  // artifact lifecycle owns supersession and the older claim stays
  // addressable for audit.
  return { ok: true, idempotent: false, binding };
}
