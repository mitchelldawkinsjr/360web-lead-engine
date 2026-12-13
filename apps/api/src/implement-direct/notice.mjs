// The download step's rights notice and optional Launch & Own offer.
//
// docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md §3 and §5: the notice is a
// projection over the claim's own identity fields — never a stored record —
// and its allowlist is the whole of it. A tier, price or contact-capture
// field riding the notice is refused by the pure rules, so the rights display
// can never become a second offer surface. The markers are placeholders for
// the owner's voice (contract open point 1); the defaults below are the
// frozen fixture's wording, and a deployment may override the statement
// through config as long as it still carries every marker.
//
// The handoff offer is optional by shape (`required: false`). Its two modes
// are `available` (the handoff contract's §4 presentation is offered) and
// `unavailable` (the automated import is down/not integrated), and the
// degraded mode still hands the owner the manual upload path — the same ZIP
// taking the same import path by hand. The download has already completed;
// the offer adds a path, never a condition.

import {
  checkHandoffOffer,
  checkRightsNotice,
} from '../../../../src/claim/direct-download-rules.mjs';

export const NOTICE_SCHEMA_VERSION = 1;
export const NOTICE_KIND = 'download-rights-notice';
export const OFFER_SCHEMA_VERSION = 1;
export const OFFER_KIND = 'launch-handoff-offer';

// The frozen fixture's canonical statement (tests/fixtures/claim/
// direct-download.json). Open point 1: the owner's voice may replace the
// wording; the markers are the contract.
export const DEFAULT_RIGHTS_STATEMENT =
  "This website ZIP is yours: you own the files, and you may modify them and "
  + 'host anywhere you choose. Every bundled asset\'s license is documented in '
  + 'LICENSES.txt inside the ZIP. No account on this portal and no provider is '
  + 'required to keep, use, or re-host what you download.';

export const AVAILABLE_FALLBACK_NOTE =
  "Prefer your own host? Skip this offer — your downloaded ZIP uploads unchanged "
  + "to any static host, and Launch & Own's manual import takes the same file.";

export const UNAVAILABLE_FALLBACK_NOTE =
  'The automated import is unavailable right now. Your downloaded ZIP is complete '
  + 'on its own: you can upload it to Launch & Own or any static host manually.';

/**
 * The two frozen modes, resolved from configuration. `launchHandoffMode` is
 * the explicit knob; otherwise the L&O adapter port's mode decides. `mock`
 * means the rehearsal adapter is available; an explicit `unavailable` (or an
 * adapter declaring itself unavailable) degrades to the manual upload path.
 * Anything unrecognized also degrades safely rather than claiming an
 * automated path that may not exist.
 */
export function resolveHandoffMode(config = {}) {
  const explicit = config?.launchHandoffMode ?? config?.handoffMode;
  if (explicit === 'available' || explicit === 'unavailable') return explicit;
  if (config?.launchAdapterMode === 'unavailable') return 'unavailable';
  if (config?.launchAdapter?.available === false) return 'unavailable';
  return 'available';
}

/** Project the claim's identity fields into the frozen notice shape. */
export function buildRightsNotice(claim, statement = DEFAULT_RIGHTS_STATEMENT) {
  return {
    schema_version: NOTICE_SCHEMA_VERSION,
    kind: NOTICE_KIND,
    workspace_id: claim.workspace_id,
    lead_ref: claim.lead_ref,
    artifact_id: claim.artifact_id,
    bundle_sha256: claim.bundle_sha256,
    statement,
  };
}

/** Project the claim's identity fields into the frozen two-mode offer. */
export function buildHandoffOffer(claim, mode, overrides = {}) {
  const offer = {
    schema_version: OFFER_SCHEMA_VERSION,
    kind: OFFER_KIND,
    workspace_id: claim.workspace_id,
    lead_ref: claim.lead_ref,
    mode,
    required: false,
    fallback_note: mode === 'unavailable' ? UNAVAILABLE_FALLBACK_NOTE : AVAILABLE_FALLBACK_NOTE,
    ...overrides,
  };
  // required is never allowed to become a gate through an override.
  if (mode === 'unavailable' && !offer.fallback_note) {
    offer.fallback_note = UNAVAILABLE_FALLBACK_NOTE;
  }
  return offer;
}

/**
 * Build and validate the notice/offer pair the download step displays.
 * Returns `{ ok: true, notice, offer }` or `{ ok: false, refusal }` with the
 * pure gate's own code. A malformed configured statement fails closed rather
 * than displaying a promise the contract cannot verify.
 */
export function projectDownloadStep(claim, { statement, mode } = {}) {
  const notice = buildRightsNotice(claim, statement ?? DEFAULT_RIGHTS_STATEMENT);
  const noticeVerdict = checkRightsNotice(notice);
  if (!noticeVerdict.ok) return { ok: false, refusal: noticeVerdict.refusal };

  const offer = buildHandoffOffer(claim, mode ?? 'available');
  const offerVerdict = checkHandoffOffer(offer);
  if (!offerVerdict.ok) return { ok: false, refusal: offerVerdict.refusal };

  return { ok: true, notice: noticeVerdict.notice, offer: offerVerdict.offer };
}
