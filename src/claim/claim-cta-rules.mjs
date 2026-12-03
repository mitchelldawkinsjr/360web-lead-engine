// Executable rules for docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md
// (schema_version: 1). The first M4 bullet: the claim CTA presents the
// whole offer — $0 ZIP ownership, a $99 guided launch, a $299
// introductory professional launch — the free route to the ZIP carries
// no paywall and no required call, and an explicit assistance request
// is a separate act from the claim.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Offer sets, routes, tier choices, assistance requests and
// CTA compositions arrive as plain records and read back a verdict
// with a stable refusal code. The claim origin's serve-time flow and
// tests/claim-cta-check.mjs import this same module so the contract
// cannot drift from its enforcement — the role
// src/outreach/outreach-rules.mjs plays for the fifth M3 bullet.
//
// The one import is the chrome anchor the origin separation contract
// froze (CLAIM_CHROME_ID, its §6.1) — imported, never restated, so
// this module cannot compose a CTA under some second anchor the
// origin contract would refuse as chrome_crossed_origins.
//
// Layering: the artifact and claim records contract owns the claim
// record and the tier vocabulary shared here (the choice only, prices
// never in the record); the handoff contract owns the sealed-ticket
// exchange the optional lo_handoff step terminates at; the origin
// separation contract owns the claim origin, the anchor and the
// sessions; the M4 verification and direct-download workstreams own
// what the first and third route steps presuppose and deliver; the
// pricing config module owns the store these offers project from; the
// orders module owns paid fulfillment; the M4 events workstream owns
// the vocabulary these records project into.

import { CLAIM_CHROME_ID } from '../origin/origin-separation-rules.mjs';

export const CLAIM_CTA_RULES_VERSION = 1;

// §1 The tier vocabulary is the claim record's own (ARTIFACT-AND-
// CLAIM-RECORDS §3, handoff §4): the choice only. The CTA offers all
// three, never hides one, and never invents a fourth.
export const CLAIM_TIERS = ['free', 'guided', 'done_for_you'];
export const PAID_TIERS = ['guided', 'done_for_you'];

// §2 The free route's closed step vocabulary: verification leads, the
// choice follows, the download completes, the optional handoff is last.
export const FREE_ROUTE_STEPS = ['owner_verification', 'tier_choice', 'zip_download', 'lo_handoff'];

// §2 The milestone's named sins, as step kinds: a payment is a paywall,
// a scheduled call or sales consultation is a required call.
export const PAYMENT_STEP_KIND = 'payment';
export const CALL_STEP_KINDS = ['call_scheduling', 'consultation'];

// §3 The CTA's two controls, never one: the tier choice and the
// separate, explicit assistance request.
export const CTA_CONTROLS = ['tier_choice', 'assistance_request'];

// §1 The free offer's frozen clarity markers — the milestone's
// "$0 ZIP ownership" promise with the free-route guarantee said on the
// offer itself, mirroring the preview banner's "no payment or account
// is required". The ZIP deliverable itself is named by the
// FREE_DELIVERABLE_MARKER rule above, which covers every tier — so the
// marker list stays three and removing any one fires this refusal.
// Placeholder strings for the owner's voice (open point 1).
export const FREE_OFFER_MARKERS = ['$0', 'no payment', 'no call'];

// §1 Every tier's statement names the ZIP deliverable: the site files
// are included in every tier, so no paid tier can hold the site
// hostage (ADR 0003 decision 6).
export const FREE_DELIVERABLE_MARKER = 'ZIP';

// §1 An introductory price must say so and name the standard price.
export const INTRO_MARKER = 'introductory';

// §3 The tier-choice request carries the choice only; the assistance
// request record carries the ask only. The allowlists are the teeth.
export const TIER_CHOICE_FIELDS = ['workspace_id', 'lead_ref', 'tier', 'chosen_at'];
export const ASSISTANCE_ID_PATTERN = /^asr_[0-9a-f]{20}$/;
export const ASSISTANCE_RECORD_FIELDS = [
  'schema_version', 'kind', 'assistance_id', 'workspace_id', 'lead_ref',
  'requested_at', 'claim_ref'
];

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'offer_set_malformed', 'tier_missing', 'tier_unknown',
  'free_tier_priced', 'price_not_configured', 'offer_price_not_displayed',
  'intro_price_undisclosed', 'free_offer_unclear',
  'offer_without_free_deliverable',
  'claim_route_malformed', 'paywall_on_free_route',
  'call_required_on_free_route', 'free_route_gated',
  'free_route_incomplete',
  'tier_choice_malformed', 'paid_tier_preselected',
  'claim_bundles_assistance',
  'assistance_request_malformed', 'assistance_request_overprivileged',
  'cta_control_missing', 'claim_cta_malformed'
];

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const lowerHas = (text, marker) => String(text ?? '').toLowerCase().includes(marker.toLowerCase());

// §1 An offer is exactly the frozen shape: the tier, the configured
// price, the displayed statement, and — on paid tiers only — the
// introductory pair. The offer set itself is exactly this allowlist:
// a projection, not a stored record, so shape refusals share one code;
// the minimize-data teeth live on the records this contract does
// define (§3's assistance request).
export const OFFER_SET_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'lead_ref',
  'pricing_config_version', 'artifact_id', 'bundle_sha256', 'offers'
];
const OFFER_FIELDS = ['tier', 'price_usd', 'statement', 'introductory', 'standard_price_usd'];

// §1 checkClaimOfferSet — the CTA's offer table. Guards in order; the
// first refusal wins. The offer set is a projection, not a stored
// record, so shape refusals share one code; the minimize-data teeth
// live on the records this contract does define (§3's assistance
// request).
export function checkClaimOfferSet(offerSet) {
  if (!offerSet || typeof offerSet !== 'object' || Array.isArray(offerSet)) {
    return { ok: false, refusal: 'offer_set_malformed' };
  }
  if (offerSet.schema_version !== 1 || offerSet.kind !== 'claim-offer-set') {
    return { ok: false, refusal: 'offer_set_malformed' };
  }
  for (const field of Object.keys(offerSet)) {
    if (!OFFER_SET_FIELDS.includes(field)) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
  }
  for (const field of OFFER_SET_FIELDS) {
    if (!(field in offerSet)) return { ok: false, refusal: 'offer_set_malformed' };
  }
  for (const field of ['workspace_id', 'lead_ref', 'pricing_config_version',
    'artifact_id', 'bundle_sha256']) {
    if (!isNonEmptyString(offerSet[field])) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
  }
  if (!Array.isArray(offerSet.offers)) {
    return { ok: false, refusal: 'offer_set_malformed' };
  }
  const seenTiers = new Set();
  for (const offer of offerSet.offers) {
    if (!offer || typeof offer !== 'object' || Array.isArray(offer)) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
    for (const field of Object.keys(offer)) {
      if (!OFFER_FIELDS.includes(field)) {
        return { ok: false, refusal: 'offer_set_malformed' };
      }
    }
    if (!isNonEmptyString(offer.tier) || !isNonEmptyString(offer.statement)) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
    if (!Number.isInteger(offer.price_usd) || offer.price_usd < 0) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
    // An introductory free claim would imply the free path ends —
    // the field exists on paid offers only.
    if (offer.tier === 'free' && offer.introductory !== undefined) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
    if (offer.introductory !== undefined) {
      if (offer.introductory !== true || !isPositiveInteger(offer.standard_price_usd)
        || offer.standard_price_usd <= offer.price_usd) {
        return { ok: false, refusal: 'offer_set_malformed' };
      }
    } else if ('standard_price_usd' in offer) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
    if (seenTiers.has(offer.tier)) {
      return { ok: false, refusal: 'offer_set_malformed' };
    }
    seenTiers.add(offer.tier);
    if (!CLAIM_TIERS.includes(offer.tier)) {
      return { ok: false, refusal: 'tier_unknown' };
    }
  }
  // The CTA never hides a tier — all three offered, paid ones included.
  for (const tier of CLAIM_TIERS) {
    if (!seenTiers.has(tier)) return { ok: false, refusal: 'tier_missing' };
  }
  const byTier = {};
  for (const offer of offerSet.offers) byTier[offer.tier] = offer;
  // The free claim is not a price, it is the product (ADR 0003).
  if (byTier.free.price_usd !== 0) {
    return { ok: false, refusal: 'free_tier_priced' };
  }
  // Paid tiers carry their configured price.
  for (const tier of PAID_TIERS) {
    if (!isPositiveInteger(byTier[tier].price_usd)) {
      return { ok: false, refusal: 'price_not_configured' };
    }
  }
  // Every tier delivers the site: the ZIP is named in every statement,
  // so no paid tier can hold the site hostage.
  for (const offer of offerSet.offers) {
    if (!lowerHas(offer.statement, FREE_DELIVERABLE_MARKER)) {
      return { ok: false, refusal: 'offer_without_free_deliverable' };
    }
  }
  // Each paid offer displays its configured price.
  for (const tier of PAID_TIERS) {
    if (!lowerHas(byTier[tier].statement, '$' + byTier[tier].price_usd)) {
      return { ok: false, refusal: 'offer_price_not_displayed' };
    }
    if (byTier[tier].introductory === true
      && (!lowerHas(byTier[tier].statement, INTRO_MARKER)
        || !lowerHas(byTier[tier].statement, '$' + byTier[tier].standard_price_usd))) {
      return { ok: false, refusal: 'intro_price_undisclosed' };
    }
  }
  // The free offer says what it is: $0, no payment, no call — the
  // ZIP itself is the deliverable rule's, which already fired above.
  for (const marker of FREE_OFFER_MARKERS) {
    if (!lowerHas(byTier.free.statement, marker)) {
      return { ok: false, refusal: 'free_offer_unclear' };
    }
  }
  return { ok: true };
}

// §2 checkFreeClaimRoute — the free route's ordered verdict table. The
// milestone's two named sins get their named refusals; the catch-all
// refuses every gate not yet named; the route is incomplete without
// its download.
export function checkFreeClaimRoute(route) {
  if (!route || typeof route !== 'object' || Array.isArray(route)) {
    return { ok: false, refusal: 'claim_route_malformed' };
  }
  // This validator owns the free route only; paid fulfillment is the
  // orders module's.
  if (route.tier !== 'free') {
    return { ok: false, refusal: 'claim_route_malformed' };
  }
  if (!Array.isArray(route.steps) || route.steps.length === 0) {
    return { ok: false, refusal: 'claim_route_malformed' };
  }
  for (const step of route.steps) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      return { ok: false, refusal: 'claim_route_malformed' };
    }
    for (const field of Object.keys(step)) {
      if (field !== 'kind' && !(field === 'optional' && step.kind === 'lo_handoff')) {
        return { ok: false, refusal: 'claim_route_malformed' };
      }
    }
    if (!isNonEmptyString(step.kind)) {
      return { ok: false, refusal: 'claim_route_malformed' };
    }
  }
  // 1. No paywall: the ZIP is never behind a purchase.
  if (route.steps.some((step) => step.kind === PAYMENT_STEP_KIND)) {
    return { ok: false, refusal: 'paywall_on_free_route' };
  }
  // 2. No required call: the ZIP is never behind a call or sales
  //    conversation.
  if (route.steps.some((step) => CALL_STEP_KINDS.includes(step.kind))) {
    return { ok: false, refusal: 'call_required_on_free_route' };
  }
  // 3. No unnamed gate: an assistance_request step, a phone_capture
  //    step, any invented kind — and a handoff that is not optional.
  for (const step of route.steps) {
    if (!FREE_ROUTE_STEPS.includes(step.kind)) {
      return { ok: false, refusal: 'free_route_gated' };
    }
  }
  if (route.steps.some((step) => step.kind === 'lo_handoff' && step.optional !== true)) {
    return { ok: false, refusal: 'free_route_gated' };
  }
  // 4. A free route that ends anywhere short of the download is a
  //    teaser, not a route.
  if (!route.steps.some((step) => step.kind === 'zip_download')) {
    return { ok: false, refusal: 'free_route_incomplete' };
  }
  // 5. The frozen order: verification leads, the choice follows, the
  //    download completes, the optional handoff is last and alone.
  const kinds = route.steps.map((step) => step.kind);
  const expected = kinds.length === 4
    ? FREE_ROUTE_STEPS
    : FREE_ROUTE_STEPS.slice(0, 3);
  if (kinds.length < 3 || kinds.length > 4
    || kinds.some((kind, index) => kind !== expected[index])) {
    return { ok: false, refusal: 'claim_route_malformed' };
  }
  return { ok: true };
}

// §3 recordTierChoice — the CTA's first control. The choice only:
// any field beyond the four is a bundle the claim must refuse, because
// assistance has its own explicit record and a bundle refused here can
// never become a surprise call. The output is the projection the
// Claims module records into the claim record's own tier field.
export function recordTierChoice(request = {}) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return { ok: false, refusal: 'tier_choice_malformed' };
  }
  for (const field of TIER_CHOICE_FIELDS) {
    if (!isNonEmptyString(request[field])) {
      return { ok: false, refusal: 'tier_choice_malformed' };
    }
  }
  if (!isoInstant(request.chosen_at)) {
    return { ok: false, refusal: 'tier_choice_malformed' };
  }
  if (!CLAIM_TIERS.includes(request.tier)) {
    return { ok: false, refusal: 'tier_choice_malformed' };
  }
  for (const field of Object.keys(request)) {
    if (!TIER_CHOICE_FIELDS.includes(field)) {
      return { ok: false, refusal: 'claim_bundles_assistance' };
    }
  }
  return {
    ok: true,
    choice: {
      schema_version: 1,
      kind: 'tier-choice',
      workspace_id: request.workspace_id,
      lead_ref: request.lead_ref,
      tier: request.tier,
      chosen_at: request.chosen_at
    }
  };
}

// §3 recordAssistanceRequest — the CTA's second control: its own act,
// its own record. The allowlist is the whole of it: no tier, no
// price, no contact channel, no message body. claim_ref is nullable by
// design — an owner may ask for help before, during, or after
// claiming.
export function recordAssistanceRequest(request = {}) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return { ok: false, refusal: 'assistance_request_malformed' };
  }
  if (request.schema_version !== 1 || request.kind !== 'assistance-request-record') {
    return { ok: false, refusal: 'assistance_request_malformed' };
  }
  for (const field of Object.keys(request)) {
    if (!ASSISTANCE_RECORD_FIELDS.includes(field)) {
      return { ok: false, refusal: 'assistance_request_overprivileged' };
    }
  }
  for (const field of ASSISTANCE_RECORD_FIELDS) {
    if (!(field in request)) return { ok: false, refusal: 'assistance_request_malformed' };
  }
  if (!ASSISTANCE_ID_PATTERN.test(request.assistance_id)
    || !isNonEmptyString(request.workspace_id) || !isNonEmptyString(request.lead_ref)
    || !isoInstant(request.requested_at)
    || !(request.claim_ref === null || isNonEmptyString(request.claim_ref))) {
    return { ok: false, refusal: 'assistance_request_malformed' };
  }
  return { ok: true, record: { ...request } };
}

// §3 composeClaimCta — the one CTA the claim origin renders: the
// validated offer set, the validated free route, the preselection and
// both controls, anchored claim-portal-chrome (imported from the origin
// rules module so the anchor cannot drift). A paid tier may never be
// preselected — the claimer must actively choose to pay.
export function composeClaimCta(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'claim_cta_malformed' };
  }
  const offerVerdict = checkClaimOfferSet(input.offer_set);
  if (!offerVerdict.ok) return { ok: false, refusal: offerVerdict.refusal };
  const routeVerdict = checkFreeClaimRoute(input.free_route);
  if (!routeVerdict.ok) return { ok: false, refusal: routeVerdict.refusal };
  const preselected = input.preselected_tier ?? null;
  if (preselected !== null && !CLAIM_TIERS.includes(preselected)) {
    return { ok: false, refusal: 'claim_cta_malformed' };
  }
  if (PAID_TIERS.includes(preselected)) {
    return { ok: false, refusal: 'paid_tier_preselected' };
  }
  const controls = input.controls;
  if (!controls || typeof controls !== 'object' || Array.isArray(controls)) {
    return { ok: false, refusal: 'claim_cta_malformed' };
  }
  for (const name of Object.keys(controls)) {
    if (!CTA_CONTROLS.includes(name)) {
      return { ok: false, refusal: 'claim_cta_malformed' };
    }
  }
  if (controls.tier_choice !== true) {
    return { ok: false, refusal: 'claim_cta_malformed' };
  }
  if (controls.assistance_request !== true) {
    return { ok: false, refusal: 'cta_control_missing' };
  }
  const offerSet = input.offer_set;
  return {
    ok: true,
    cta: {
      schema_version: 1,
      kind: 'claim-cta',
      chrome_id: CLAIM_CHROME_ID,
      workspace_id: offerSet.workspace_id,
      lead_ref: offerSet.lead_ref,
      pricing_config_version: offerSet.pricing_config_version,
      artifact_id: offerSet.artifact_id,
      bundle_sha256: offerSet.bundle_sha256,
      offers: offerSet.offers,
      free_route: input.free_route.steps,
      preselected_tier: preselected,
      controls: { tier_choice: true, assistance_request: true }
    }
  };
}
