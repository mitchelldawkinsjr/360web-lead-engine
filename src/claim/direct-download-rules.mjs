// Executable rules for docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md
// (schema_version: 1). The third M4 bullet: the verified owner
// downloads the exact ZIP directly from Lead Engine, authorized by the
// workspace's own claim record alone; the download comes with
// documented rights and asset license; no account and no provider is
// forced to receive or keep it; and the "Open in Launch & Own"
// handoff is offered after the download, never required.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage, no imports at all. Download requests, claim logs, rights
// notices and handoff offers arrive as plain records and read back a
// verdict with a stable refusal code. The claim origin's serve-time
// flow and tests/direct-download-check.mjs import this same module so
// the contract cannot drift from its enforcement — the role
// src/claim/owner-verification-rules.mjs plays for the second M4
// bullet.
//
// The cross-contract reads are imported at the check, not restated
// here: the free route's zip_download step is the claim CTA module's
// own FREE_ROUTE_STEPS, the claim states are the handoff contract's
// own nine, and the in-ZIP license documentation is the artifact
// storage contract's own LICENSES.txt — the check derives each from
// the owning contract's own frozen text so this module cannot drift
// from the boundaries it serves.
//
// Layering: the artifact and claim records contract owns the claim
// record this gate reads (no second record shape is added here); the
// owner verification contract owns the authorization that minted it;
// the artifact storage contract owns the bytes served (the stored
// deterministic bundle.zip) and the single-bytes guarantee; the handoff
// contract owns the sealed ticket exchange the optional offer
// terminates at; the claim CTA contract owns the offers and the route
// whose third step this delivery completes; the M4 events workstream
// owns the vocabulary the delivery projects into.

export const DIRECT_DOWNLOAD_RULES_VERSION = 1;

// §1 The download request allowlist: binding only, never evidence.
// workspace + claimant (owner_ref) + the claim + the exact immutable
// version. A preview token, a session id, an account hint riding the
// request refuses by shape before it can imply authorization — the
// same discipline the verification contract froze on the claim
// attempt.
export const DOWNLOAD_REQUEST_FIELDS = [
  'workspace_id', 'owner_ref', 'claim_id', 'artifact_id', 'bundle_sha256'
];

// §1 The claim id pattern is the claim record's own (records §3,
// handoff §4): claim_<20 lowercase hex>, single-use idempotency key.
export const CLAIM_ID_PATTERN = /^claim_[0-9a-f]{20}$/;

// §1 The owner reference pattern is the verification record's own
// (verification §1): ovr_<20 lowercase hex>, opaque to every provider.
export const OWNER_REF_PATTERN = /^ovr_[0-9a-f]{20}$/;

// §1 The handoff contract's own §5 claim states, partitioned by what
// ends ownership. The downloadable set is every live, outcome or
// security-recorded state: the owner who presented, exchanged,
// consumed, abandoned or was replay-denied at the provider boundary
// still owns the site, and the direct download is their channel — no
// ownership loss (ownership boundaries: declining or cancelling a
// service never removes the site or the ability to export it). The
// refusing set is ownership-ending alone: a withdrawn verification
// (revoked) and the claim's own expired lifetime. The check asserts
// the partition covers the handoff contract's nine exactly, so a new
// state there fails here until this contract is re-frozen.
export const DOWNLOADABLE_CLAIM_STATES = [
  'minted', 'presented', 'exchanged', 'delivered', 'launched', 'abandoned', 'replay_denied'
];
export const DOWNLOAD_REFUSING_STATES = ['revoked', 'expired'];

// §3 The rights notice markers — the displayed half of "documented
// rights/asset license". The rights grant (you own, modify, host
// anywhere — ADR 0003's rejected mandatory hosting subscription), the
// license documentation location (the storage contract's own in-ZIP
// LICENSES.txt), and the two lock-ins this bullet forbids forcing (no
// account, no provider). Placeholder strings for the owner's voice
// (open point 1), exactly as the claim CTA contract's offer markers
// are placeholders.
export const RIGHTS_MARKERS = ['you own', 'modify', 'host anywhere'];
export const LICENSE_MARKERS = ['LICENSES.txt'];
export const NO_LOCK_IN_MARKERS = ['no account', 'no provider'];

// §3 The notice allowlist: the displayed rights statement over the
// claim's own identity fields. A tier, a price or a contact-capture
// field riding the notice refuses overprivileged — the rights display
// is documentation, not a second offer surface.
export const RIGHTS_NOTICE_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256', 'statement'
];

// §5 The handoff offer's two modes, and nothing else: available (the
// handoff contract's §4 presentation is offered) or unavailable (the
// automated import is down or not integrated, and the manual fallback
// instruction stands in its place).
export const HANDOFF_OFFER_MODES = ['available', 'unavailable'];

// §5 The offer allowlist. required is present-and-false by shape,
// mirroring the free route's optional: true step — the offer must
// declare itself optional, never rely on an absence.
export const HANDOFF_OFFER_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'lead_ref', 'mode', 'required', 'fallback_note'
];

// §5 A fallback note is an instruction, wherever it sits: it names the
// manual upload path the same ZIP takes to any host, Launch & Own's
// own import path included.
export const FALLBACK_INSTRUCTION_MARKER = 'upload';

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'download_request_malformed', 'claim_unauthorized', 'claim_revoked', 'claim_expired',
  'artifact_version_mismatch',
  'rights_notice_malformed', 'rights_notice_overprivileged', 'rights_undisclosed',
  'license_undisclosed', 'lock_in_undisclosed',
  'handoff_offer_malformed', 'handoff_offer_required', 'handoff_fallback_missing'
];

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const BUNDLE_SHA256_PATTERN = /^[0-9a-f]{64}$/;
const lowerHas = (text, marker) => String(text ?? '').toLowerCase().includes(marker.toLowerCase());

// §1 authorizeDownload — the direct download's gate. The claimant is
// the claim record's own owner_ref; the claim is the Claims module's
// own record, read here and never redefined. Guards in order; the
// first refusal wins: shape, then the no-record refusal, then the
// exact-version refusal, then the ownership-ending states, then the
// delivery — repeatable, never consumed.
export function authorizeDownload(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'download_request_malformed' };
  }
  const claims = input.claims ?? [];
  if (!Array.isArray(claims)) {
    return { ok: false, refusal: 'download_request_malformed' };
  }
  const request = input.request;
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return { ok: false, refusal: 'download_request_malformed' };
  }
  // Binding, never evidence: exactly the five frozen fields, and a
  // preview token, session id or account hint riding the request
  // refuses by shape before it can imply anything.
  for (const field of Object.keys(request)) {
    if (!DOWNLOAD_REQUEST_FIELDS.includes(field)) {
      return { ok: false, refusal: 'download_request_malformed' };
    }
  }
  for (const field of DOWNLOAD_REQUEST_FIELDS) {
    if (!(field in request)) return { ok: false, refusal: 'download_request_malformed' };
  }
  for (const field of ['workspace_id', 'artifact_id']) {
    if (!isNonEmptyString(request[field])) {
      return { ok: false, refusal: 'download_request_malformed' };
    }
  }
  if (!CLAIM_ID_PATTERN.test(request.claim_id)
    || !OWNER_REF_PATTERN.test(request.owner_ref)
    || !BUNDLE_SHA256_PATTERN.test(request.bundle_sha256)) {
    return { ok: false, refusal: 'download_request_malformed' };
  }
  // The no-record refusal: only a claim in this workspace's own log,
  // carrying this claim_id and this claimant, authorizes anything —
  // whatever link, session or portal the requester arrived through.
  // A record from another workspace or another claimant is not a
  // match at all; scope by workspace from day one.
  const matches = [];
  for (const claim of claims) {
    if (!claim || typeof claim !== 'object' || Array.isArray(claim)) continue;
    if (claim.claim_id !== request.claim_id) continue;
    if (claim.workspace_id !== request.workspace_id) continue;
    if (claim.owner_ref !== request.owner_ref) continue;
    matches.push(claim);
  }
  if (matches.length === 0) {
    return { ok: false, refusal: 'claim_unauthorized' };
  }
  const claim = matches[0];
  // The exact-version refusal: a claim binds one immutable artifact
  // version (workspace + claimant + artifact_id + bundle_sha256), and
  // the download serves that version only. A different artifact id
  // under the same claim, or a changed digest under the same id, is
  // a request the claim never authorized.
  if (claim.artifact_id !== request.artifact_id
    || claim.bundle_sha256 !== request.bundle_sha256) {
    return { ok: false, refusal: 'artifact_version_mismatch' };
  }
  // The ownership-ending states refuse, each with its own name:
  // revocation is a security action (verification withdrawn after
  // mint), expiry a lifetime event. Every other frozen state still
  // downloads — no ownership loss across the whole provider journey.
  if (claim.state === 'revoked') return { ok: false, refusal: 'claim_revoked' };
  if (claim.state === 'expired') return { ok: false, refusal: 'claim_expired' };
  if (!DOWNLOADABLE_CLAIM_STATES.includes(claim.state)) {
    // An out-of-vocabulary state fails closed: the record as given
    // authorizes nothing, and the vocabulary is the handoff
    // contract's to widen, never this gate's to guess.
    return { ok: false, refusal: 'claim_unauthorized' };
  }
  // The delivery: repeatable and never consumed. Single use is the
  // ticket's rule at the provider boundary, not the download's — a
  // re-request replays to the identical delivery, and nothing is
  // spent, minted or invalidated by serving the owner's own files.
  return {
    ok: true,
    delivery: {
      claim_id: request.claim_id,
      artifact_id: request.artifact_id,
      bundle_sha256: request.bundle_sha256
    }
  };
}

// §3 checkRightsNotice — the download step's serve-time display. The
// notice is a projection over the claim's own identity fields, never
// a stored record; the allowlist is the anti-sales teeth and the
// markers are the said half of the milestone's promise. Guards in
// order; the first refusal wins.
export function checkRightsNotice(notice = {}) {
  if (!notice || typeof notice !== 'object' || Array.isArray(notice)) {
    return { ok: false, refusal: 'rights_notice_malformed' };
  }
  if (notice.schema_version !== 1 || notice.kind !== 'download-rights-notice') {
    return { ok: false, refusal: 'rights_notice_malformed' };
  }
  for (const field of Object.keys(notice)) {
    if (!RIGHTS_NOTICE_FIELDS.includes(field)) {
      return { ok: false, refusal: 'rights_notice_overprivileged' };
    }
  }
  for (const field of RIGHTS_NOTICE_FIELDS) {
    if (!(field in notice)) return { ok: false, refusal: 'rights_notice_malformed' };
  }
  for (const field of ['workspace_id', 'lead_ref', 'artifact_id', 'statement']) {
    if (!isNonEmptyString(notice[field])) {
      return { ok: false, refusal: 'rights_notice_malformed' };
    }
  }
  if (!BUNDLE_SHA256_PATTERN.test(notice.bundle_sha256)) {
    return { ok: false, refusal: 'rights_notice_malformed' };
  }
  // The rights grant: ownership, the right to modify, the right to
  // host anywhere.
  for (const marker of RIGHTS_MARKERS) {
    if (!lowerHas(notice.statement, marker)) {
      return { ok: false, refusal: 'rights_undisclosed' };
    }
  }
  // The license documentation location: the delivered set's own
  // human-readable half, named so the owner knows where it rides.
  for (const marker of LICENSE_MARKERS) {
    if (!lowerHas(notice.statement, marker)) {
      return { ok: false, refusal: 'license_undisclosed' };
    }
  }
  // The two lock-ins this bullet forbids forcing: no account, no
  // provider — said on the download page itself.
  for (const marker of NO_LOCK_IN_MARKERS) {
    if (!lowerHas(notice.statement, marker)) {
      return { ok: false, refusal: 'lock_in_undisclosed' };
    }
  }
  return { ok: true, notice: { ...notice } };
}

// §5 checkHandoffOffer — the optional "Open in Launch & Own" control
// at the download step. The offer is a projection, never a stored
// record; the exchange it names is the handoff contract's own §4. Two
// teeth are load-bearing: required is present-and-false (the handoff
// is never a gate — the free route already completed at the download,
// and the CTA contract froze the step optional and last), and the
// degraded mode must still hand the owner a path (the manual upload
// fallback, which is no degraded experience at all: it is the same
// ZIP taking the same import path by hand).
export function checkHandoffOffer(offer = {}) {
  if (!offer || typeof offer !== 'object' || Array.isArray(offer)) {
    return { ok: false, refusal: 'handoff_offer_malformed' };
  }
  if (offer.schema_version !== 1 || offer.kind !== 'launch-handoff-offer') {
    return { ok: false, refusal: 'handoff_offer_malformed' };
  }
  for (const field of Object.keys(offer)) {
    if (!HANDOFF_OFFER_FIELDS.includes(field)) {
      return { ok: false, refusal: 'handoff_offer_malformed' };
    }
  }
  // fallback_note is the one conditional field: its presence is
  // governed by the mode below, not required by shape — the
  // verification contract's own reviewed_by discipline.
  for (const field of HANDOFF_OFFER_FIELDS) {
    if (field === 'fallback_note') continue;
    if (!(field in offer)) return { ok: false, refusal: 'handoff_offer_malformed' };
  }
  for (const field of ['workspace_id', 'lead_ref']) {
    if (!isNonEmptyString(offer[field])) {
      return { ok: false, refusal: 'handoff_offer_malformed' };
    }
  }
  if (!HANDOFF_OFFER_MODES.includes(offer.mode)) {
    return { ok: false, refusal: 'handoff_offer_malformed' };
  }
  // Never a gate: required is present and false, mirroring the free
  // route's optional: true step. An absent or true required field
  // both refuse here — the offer cannot be silent about being
  // optional.
  if (offer.required !== false) {
    return { ok: false, refusal: 'handoff_offer_required' };
  }
  // The degraded mode must still hand the owner a path, and a note
  // that rides the offer must be an instruction wherever it sits:
  // "try again later" is not a path, and the manual upload always is.
  if (offer.mode === 'unavailable' && !isNonEmptyString(offer.fallback_note)) {
    return { ok: false, refusal: 'handoff_fallback_missing' };
  }
  if (isNonEmptyString(offer.fallback_note)
    && !lowerHas(offer.fallback_note, FALLBACK_INSTRUCTION_MARKER)) {
    return { ok: false, refusal: 'handoff_fallback_missing' };
  }
  return { ok: true, offer: { ...offer } };
}
