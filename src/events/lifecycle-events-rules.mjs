// Executable rules for docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md
// (schema_version: 1). The sixth M4 bullet: the proposed minimal
// consented lifecycle events — claim.completed, site.imported,
// onboarding.started, assistance.requested, launch.approved,
// site.published, service.purchased — signed and authenticated,
// versioned, idempotent delivery with retry/replay protection, minimal
// data (referral ids only), and no provider credentials anywhere.
// Mock initially: this module and its frozen fixture are the whole
// implementation until L&O confirms actual delivery and counter
// support at sign-off.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Root records, consumed-exchange bindings, delivery
// credentials, delivery envelopes and receiver ledgers arrive as
// plain records and read back an event projection or a verdict with a
// stable refusal code. The two products' serve-time flows and
// tests/lifecycle-events-check.mjs import this same module so the
// contract cannot drift from its enforcement — the role
// src/events/preview-activity-rules.mjs plays for the third M3
// bullet.
//
// The imports are the sibling contracts' own frozen vocabularies and
// validators, imported so a disagreement cannot arise to lose (the
// claim CTA module's own one-import discipline, extended to every
// shared vocabulary): the tier vocabulary, the assistance id pattern
// and the assistance-record validator are the CTA contract's own; the
// exchange id pattern is the claim-exchange contract's; the
// staged-import and approval shapes and the two import doors are the
// L&O import contract's; the claim and owner-ref patterns are the
// direct download contract's (the owning contracts' own, records §3,
// verification §1); the verification-record validator is the owner
// verification contract's own — a root its gate would refuse never
// projects here. node:crypto supplies only deterministic primitives —
// createHash for the natural-key event ids (the activity contract's
// own id derivation) and createHmac for the delivery signature check
// — no clock, no randomness, no state.
//
// Layering: every root record this module projects is another
// contract's own freeze — the verification and claim records
// (owner verification; artifact and claim records), the assistance
// record (claim CTA §3), the staged import, the G6 approval snapshot
// and the authorized launch (L&O import), and the consumed exchange
// binding (claim exchange §5). The orders module owns the paid order
// record service.purchased projects; this contract freezes only the
// projection, never the order. The launch outcome event is the
// handoff contract's own §5 freeze and stays; this vocabulary is its
// proposed refinement, not its replacement. The internal activity
// family (preview activity events) never crosses the boundary and is
// untouched. The receivers' ledgers, key stores and counters are the
// platform workstream's; the module decides, the runtime delivers.

import { createHash, createHmac } from 'node:crypto';
import {
  CLAIM_TIERS, PAID_TIERS,
  ASSISTANCE_ID_PATTERN, recordAssistanceRequest
} from '../claim/claim-cta-rules.mjs';
import { EXCHANGE_ID_PATTERN } from '../claim/claim-exchange-rules.mjs';
import {
  IMPORT_SOURCES, STAGED_IMPORT_FIELDS, APPROVAL_FIELDS
} from '../claim/lo-import-rules.mjs';
import { CLAIM_ID_PATTERN, OWNER_REF_PATTERN } from '../claim/direct-download-rules.mjs';
import { recordOwnerVerification } from '../claim/owner-verification-rules.mjs';

export const LIFECYCLE_EVENT_RULES_VERSION = 1;

// §1 The frozen vocabulary: the milestone's own seven names, in the
// milestone's own order, dotted so no record can ever be confused
// with the internal activity family's snake_case vocabulary. A type
// outside this list cannot be projected or delivered — no consumer
// can invent a `hot_lead` kind the contract never froze.
export const LIFECYCLE_EVENT_TYPES = [
  'claim.completed', 'site.imported', 'onboarding.started',
  'assistance.requested', 'launch.approved', 'site.published',
  'service.purchased'
];

// §1 The two emission sides. Lead Engine owns the claim-side moments
// (the claim's completion, the explicit assistance ask, the paid
// order); L&O owns the journey's moments (the staged import, the
// onboarding start, the explicit G6 approval, the launch job's
// completion). Each type rides its own side's credential only — a
// direction mismatch is a refusal with its own name, the delivery
// mirror of the claim exchange's audience binding.
export const LE_EMITTER_TYPES = ['claim.completed', 'assistance.requested', 'service.purchased'];
export const LO_EMITTER_TYPES = ['site.imported', 'onboarding.started', 'launch.approved', 'site.published'];
export const DELIVERY_DIRECTIONS = ['lead-engine-to-lo', 'lo-to-lead-engine'];
export const DIRECTION_BY_TYPE = {
  'claim.completed': 'lead-engine-to-lo',
  'assistance.requested': 'lead-engine-to-lo',
  'service.purchased': 'lead-engine-to-lo',
  'site.imported': 'lo-to-lead-engine',
  'onboarding.started': 'lo-to-lead-engine',
  'launch.approved': 'lo-to-lead-engine',
  'site.published': 'lo-to-lead-engine'
};

// §2 The record and delivery kinds, one each — a second shape for
// either is a schema_version bump, never a silent widening.
export const EVENT_KIND = 'lifecycle-event-record';
export const DELIVERY_KIND = 'lifecycle-event-delivery';

// §3 The delivery route: one POST-only literal, hosted by each
// product at its own authenticated origin. Nothing identity-shaped
// ever rides a URL at this boundary — the sealed-shaped discipline
// the claim exchange froze for its two bridge routes.
export const DELIVERY_ROUTE = '/v1/lifecycle-events/deliver';

// §3 The replay window: a delivery's signature is fresh for 600
// seconds. Inside the window a retry is an answer (idempotent, the
// ledger dedupes); past it a replay refuses. The emitter that has not
// seen an acknowledgement re-signs with a fresh delivered_at, and a
// captured delivery is dead after the window — the webhook mirror of
// the exchange token's own 60-second single-use life, scaled to
// retry-paced delivery.
export const DELIVERY_FRESHNESS_SECONDS = 600;

// §2 The event record allowlist: envelope plus per-type context, and
// nothing else is carried, ever. The teeth are the allowlist, not a
// denylist that could forget a field: provider credentials, account
// or repository ids, channel values, message bodies, prices, urls,
// session ids and lead identity are all refused by absence from the
// frozen field sets — the milestone's "minimal data, referral IDs, no
// provider credentials" made structural.
export const EVENT_ENVELOPE_FIELDS = [
  'schema_version', 'kind', 'event_id', 'type', 'workspace_id', 'occurred_at'
];
export const CONTEXT_FIELDS_BY_TYPE = {
  'claim.completed': ['claim_ref', 'tier'],
  'site.imported': ['claim_ref', 'bundle_sha256'],
  'onboarding.started': ['claim_ref', 'bundle_sha256'],
  'assistance.requested': ['assistance_ref', 'claim_ref'],
  'launch.approved': ['claim_ref', 'bundle_sha256'],
  'site.published': ['claim_ref', 'bundle_sha256'],
  'service.purchased': ['claim_ref', 'service']
};

// §1/§3 The emission root shapes. Every one is the owning contract's
// own freeze, imported where a sibling module exports it and checked
// against the owning fixture where it does not. The claim root is the
// canonical claim record's own ten fields (the owner verification and
// direct download fixtures' own); the delivery evidence is the two
// delivery gates' own logs projected — the direct download's repeatable
// gate or the claim exchange's consumed delivery; the binding is the
// consumed exchange's own referral (claim, workspace, artifact and
// content), the only root that can name a workspace for an L&O-side
// moment; the order is the orders module's record, frozen here only as
// the projection's input shape; the launch is the L&O import
// contract's own authorized-launch projection.
export const CLAIM_ROOT_FIELDS = [
  'claim_id', 'workspace_id', 'lead_ref', 'owner_ref', 'tier',
  'artifact_id', 'bundle_sha256', 'iat', 'exp', 'state'
];
export const DELIVERY_EVIDENCE_VIAS = ['direct_download', 'exchange_delivery'];
export const DELIVERY_EVIDENCE_FIELDS = [
  'kind', 'claim_id', 'workspace_id', 'bundle_sha256', 'via', 'delivered_at'
];
export const CONSUMED_EXCHANGE_BINDING_FIELDS = [
  'kind', 'exchange_id', 'claim_id', 'workspace_id', 'artifact_id', 'bundle_sha256'
];
export const ORDER_ID_PATTERN = /^ord_[0-9a-f]{20}$/;
export const ORDER_ROOT_FIELDS = [
  'kind', 'order_id', 'workspace_id', 'claim_ref', 'service', 'purchased_at'
];
export const LAUNCH_ROOT_FIELDS = ['v', 'kind', 'bundle_sha256'];

// §3 The delivery envelope and credential allowlists. The credential
// is the receiver's own key-store read resolved from the presented
// bearer token — one delivery credential per workspace per direction,
// provisioned and rotated by operators (the ingestion contract's own
// discipline: the token authenticates a workflow, not a human, and the
// workspace comes from the credential, never from the body).
export const DELIVERY_ENVELOPE_FIELDS = [
  'schema_version', 'kind', 'event', 'delivered_at', 'signature'
];
export const DELIVERY_CREDENTIAL_FIELDS = ['direction', 'workspace_id', 'key'];

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'event_type_unknown', 'event_root_malformed',
  'claim_unverified', 'claim_tier_unchosen', 'claim_undelivered',
  'event_unbound', 'event_content_mismatch', 'service_not_paid',
  'event_record_malformed', 'event_record_overprivileged',
  'delivery_route_forbidden', 'delivery_malformed', 'delivery_overprivileged',
  'delivery_unauthenticated', 'delivery_direction_mismatch', 'delivery_stale'
];

const HEX64_PATTERN = /^[0-9a-f]{64}$/;
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isFiniteInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

// The sealed-shape discipline shared by every record here: the
// presented record must be an object carrying exactly the frozen
// field set — shape before values, so an invented field refuses
// before it can imply anything.
const hasExactFields = (record, allowlist) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const keys = Object.keys(record);
  if (keys.length !== allowlist.length) return false;
  for (const field of allowlist) {
    if (!(field in record)) return false;
  }
  for (const key of keys) {
    if (!allowlist.includes(key)) return false;
  }
  return true;
};

// §2 The event id is the SHA-256 of the natural key — the workspace,
// the type, the instant, and the type's context values — so an
// identical replay produces byte-identical records and the receiver's
// ledger dedupes by construction (the activity contract's own
// derivation, dotted family's own).
const naturalKey = (event) => [
  event.workspace_id, event.type, event.occurred_at,
  ...CONTEXT_FIELDS_BY_TYPE[event.type].map((field) => {
    const value = event[field];
    return value === null || value === undefined ? '' : String(value);
  })
].join('\u0000');

export function lifecycleEventId(event) {
  return createHash('sha256').update(naturalKey(event), 'utf8').digest('hex');
}

// §3 The canonical bytes the delivery signature covers: a positional
// array — the schema version, the delivery kind, the event's own
// binding fields and the context values in the frozen order — so the
// emitter's runtime and the receiver's gate compute the identical
// bytes without sharing code (the bundle digest formula's own
// discipline). The signature itself is HMAC-SHA256 under the
// direction's delivery key: signed by the emitter, recomputed here at
// the counter.
export function canonicalDeliveryBytes(event, deliveredAt) {
  // A type outside the frozen vocabulary has no context slots — the
  // record gate refuses it before any signature is read, so the bytes
  // stay defined rather than crashing on adversarial input.
  const contextFields = CONTEXT_FIELDS_BY_TYPE[event?.type] ?? [];
  return JSON.stringify([
    1, DELIVERY_KIND, event.event_id, event.type, event.workspace_id,
    event.occurred_at, deliveredAt,
    ...contextFields.map((field) => event[field] ?? null)
  ]);
}

const buildEvent = (type, workspaceId, occurredAt, context) => {
  const event = {
    schema_version: 1,
    kind: EVENT_KIND,
    event_id: '',
    type,
    workspace_id: workspaceId,
    occurred_at: occurredAt,
    ...context
  };
  event.event_id = lifecycleEventId(event);
  return event;
};

// §1/§2 The consumed-exchange binding gate: the referral that names a
// workspace for an L&O-side moment. One shape, one kind, the owning
// patterns — a moment that cannot present it is unbound and crosses
// nothing.
const checkBinding = (binding) => hasExactFields(binding, CONSUMED_EXCHANGE_BINDING_FIELDS)
  && binding.kind === 'consumed-exchange-binding'
  && EXCHANGE_ID_PATTERN.test(binding.exchange_id)
  && CLAIM_ID_PATTERN.test(binding.claim_id)
  && isNonEmptyString(binding.workspace_id)
  && isNonEmptyString(binding.artifact_id)
  && HEX64_PATTERN.test(binding.bundle_sha256);

// §2 checkEventRecord — the one validator both emission and delivery
// answer to, so a record this contract would not have built can never
// enter a delivery the gate accepts. Shape before values; the
// allowlist is the minimize-data teeth; the id must recompute from the
// record's own natural key, so a replay is idempotent and tampering is
// detectable.
export function checkEventRecord(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  if (typeof record.type !== 'string' || !LIFECYCLE_EVENT_TYPES.includes(record.type)) {
    return { ok: false, refusal: 'event_type_unknown' };
  }
  const allowlist = [...EVENT_ENVELOPE_FIELDS, ...CONTEXT_FIELDS_BY_TYPE[record.type]];
  if (!hasExactFields(record, allowlist)) {
    // An invented field is overprivileged — a provider credential, an
    // account id, a url, a price riding the record refuses by name;
    // a missing one is malformed.
    const keys = Object.keys(record);
    const extra = keys.filter((key) => !allowlist.includes(key));
    if (extra.length > 0 || keys.length > allowlist.length) {
      return { ok: false, refusal: 'event_record_overprivileged' };
    }
    return { ok: false, refusal: 'event_record_malformed' };
  }
  if (record.schema_version !== 1 || record.kind !== EVENT_KIND) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  if (!HEX64_PATTERN.test(record.event_id ?? '')) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  if (!isNonEmptyString(record.workspace_id) || !isFiniteInstant(record.occurred_at)) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  for (const field of CONTEXT_FIELDS_BY_TYPE[record.type]) {
    const value = record[field];
    if (field === 'claim_ref' && record.type === 'assistance.requested') {
      // Nullable by the owning record's own design: an owner may ask
      // for help before, during or after claiming.
      if (value !== null && !CLAIM_ID_PATTERN.test(value ?? '')) {
        return { ok: false, refusal: 'event_record_malformed' };
      }
    } else if (field === 'claim_ref') {
      if (!CLAIM_ID_PATTERN.test(value ?? '')) {
        return { ok: false, refusal: 'event_record_malformed' };
      }
    } else if (field === 'assistance_ref') {
      if (!ASSISTANCE_ID_PATTERN.test(value ?? '')) {
        return { ok: false, refusal: 'event_record_malformed' };
      }
    } else if (field === 'tier') {
      if (!CLAIM_TIERS.includes(value)) {
        return { ok: false, refusal: 'event_record_malformed' };
      }
    } else if (field === 'service') {
      if (!PAID_TIERS.includes(value)) {
        return { ok: false, refusal: 'event_record_malformed' };
      }
    } else if (field === 'bundle_sha256') {
      if (!HEX64_PATTERN.test(value ?? '')) {
        return { ok: false, refusal: 'event_record_malformed' };
      }
    }
  }
  // Determinism: the natural key must recompute the id, so a tampered
  // id or a tampered field is caught by the difference.
  if (record.event_id !== lifecycleEventId(record)) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  return { ok: true, event: { ...record } };
}

// §1 projectEvent — the emission gate. Root records arrive from the
// gates that already validated them; this module re-checks shape
// because the projection is standalone, then projects the event from
// the root's own values — never echoing unverified input. Guards in
// order; the first refusal wins. An event is emitted only from a
// moment the owner's own explicit act produced: no verification, no
// tier choice, no delivery, no consumed exchange, no explicit
// approval, no paid order — no event. Declining an offer or a
// moment that cannot name its workspace emits nothing at all.
export function projectEvent(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'event_root_malformed' };
  }
  const type = input.type;
  if (typeof type !== 'string' || !LIFECYCLE_EVENT_TYPES.includes(type)) {
    return { ok: false, refusal: 'event_type_unknown' };
  }

  if (type === 'claim.completed') {
    const claim = input.claim;
    const verification = input.verification;
    const delivery = input.delivery;
    // The verification root answers to its own contract's validator,
    // imported — a record that gate would refuse never projects here,
    // and the conditional reviewed_by pairing is that module's own.
    if (!recordOwnerVerification(verification).ok) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    if (!hasExactFields(claim, CLAIM_ROOT_FIELDS)
      || !CLAIM_ID_PATTERN.test(claim.claim_id ?? '')
      || !OWNER_REF_PATTERN.test(claim.owner_ref ?? '')
      || !isNonEmptyString(claim.workspace_id) || !isNonEmptyString(claim.artifact_id)
      || !HEX64_PATTERN.test(claim.bundle_sha256 ?? '')
      || !hasExactFields(delivery, DELIVERY_EVIDENCE_FIELDS)
      || delivery.kind !== 'claim-delivery-evidence'
      || !HEX64_PATTERN.test(delivery.bundle_sha256 ?? '')
      || !isFiniteInstant(delivery.delivered_at)) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    // The claim is the verified owner's own: the verification record
    // must bind this claimant and this workspace, and must precede the
    // moment — a completion before its proof is not a completion.
    if (verification.workspace_id !== claim.workspace_id
      || verification.owner_ref !== claim.owner_ref
      || Date.parse(verification.completed_at) > Date.parse(delivery.delivered_at)) {
      return { ok: false, refusal: 'claim_unverified' };
    }
    // The choice: the tier is the claim record's own frozen
    // vocabulary — a claim without a chosen tier is not complete.
    if (!CLAIM_TIERS.includes(claim.tier)) {
      return { ok: false, refusal: 'claim_tier_unchosen' };
    }
    // The delivery: this claim, this workspace, through one of the two
    // frozen doors — the direct download gate or a consumed exchange.
    if (delivery.claim_id !== claim.claim_id
      || delivery.workspace_id !== claim.workspace_id
      || !DELIVERY_EVIDENCE_VIAS.includes(delivery.via)) {
      return { ok: false, refusal: 'claim_undelivered' };
    }
    // The content: the delivered bytes are the claim's own binding —
    // a changed digest under the same claim is tampering, not a
    // delivery.
    if (delivery.bundle_sha256 !== claim.bundle_sha256) {
      return { ok: false, refusal: 'event_content_mismatch' };
    }
    return {
      ok: true,
      event: buildEvent(type, claim.workspace_id, delivery.delivered_at, {
        claim_ref: claim.claim_id,
        tier: claim.tier
      })
    };
  }

  if (type === 'assistance.requested') {
    const record = input.record;
    // The root answers to the CTA contract's own validator, imported —
    // a tier, a price, a contact channel or any invented field riding
    // it refused that contract's gate as overprivileged and refuses
    // this projection as a root that gate would never have recorded.
    if (!recordAssistanceRequest(record).ok) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    return {
      ok: true,
      event: buildEvent(type, record.workspace_id, record.requested_at, {
        assistance_ref: record.assistance_id,
        claim_ref: record.claim_ref
      })
    };
  }

  if (type === 'service.purchased') {
    const order = input.order;
    if (!hasExactFields(order, ORDER_ROOT_FIELDS)
      || order.kind !== 'paid-service-order-record'
      || !ORDER_ID_PATTERN.test(order.order_id ?? '')
      || !CLAIM_ID_PATTERN.test(order.claim_ref ?? '')
      || !isNonEmptyString(order.workspace_id)
      || !isFiniteInstant(order.purchased_at)) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    // The free claim is not a purchase — it is the product (ADR 0003);
    // a free-riding order is a contradiction the funnel must never
    // record.
    if (order.service === 'free') {
      return { ok: false, refusal: 'service_not_paid' };
    }
    if (!PAID_TIERS.includes(order.service)) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    return {
      ok: true,
      event: buildEvent(type, order.workspace_id, order.purchased_at, {
        claim_ref: order.claim_ref,
        service: order.service
      })
    };
  }

  if (type === 'site.imported') {
    const staged = input.staged;
    const binding = input.binding;
    if (!hasExactFields(staged, STAGED_IMPORT_FIELDS)
      || staged.kind !== 'lo-staged-import'
      || !HEX64_PATTERN.test(staged.bundle_sha256 ?? '')
      || !IMPORT_SOURCES.includes(staged.source)
      || !isFiniteInstant(input.occurred_at)) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    // The manual door's moment cannot name a workspace — no consumed
    // exchange binds it — so it crosses nothing: the fallback door's
    // journey is L&O's own, exactly as declining the offer is not an
    // event. Only the consented exchange door's journey projects.
    if (staged.source !== 'exchange_delivery' || !checkBinding(binding)) {
      return { ok: false, refusal: 'event_unbound' };
    }
    // The staged content is the delivered content — the L&O import
    // contract's own preservation line, cross-checked at the
    // projection.
    if (staged.bundle_sha256 !== binding.bundle_sha256) {
      return { ok: false, refusal: 'event_content_mismatch' };
    }
    return {
      ok: true,
      event: buildEvent(type, binding.workspace_id, input.occurred_at, {
        claim_ref: binding.claim_id,
        bundle_sha256: staged.bundle_sha256
      })
    };
  }

  if (type === 'onboarding.started') {
    const binding = input.binding;
    if (!isFiniteInstant(input.occurred_at)) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    if (!checkBinding(binding)) {
      return { ok: false, refusal: 'event_unbound' };
    }
    return {
      ok: true,
      event: buildEvent(type, binding.workspace_id, input.occurred_at, {
        claim_ref: binding.claim_id,
        bundle_sha256: binding.bundle_sha256
      })
    };
  }

  if (type === 'launch.approved') {
    const approval = input.approval;
    const binding = input.binding;
    if (!hasExactFields(approval, APPROVAL_FIELDS)
      || approval.kind !== 'lo-publication-approval'
      || approval.v !== 1
      || !HEX64_PATTERN.test(approval.bundle_sha256 ?? '')
      || !isFiniteInstant(input.occurred_at)) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    // The explicit act itself: an unmarked or false approval is not the
    // G6 moment — the L&O import contract's own gate would not have
    // authorized publication on it, and this projection does not
    // either.
    if (approval.approved !== true) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    if (!checkBinding(binding)) {
      return { ok: false, refusal: 'event_unbound' };
    }
    // The approval binds the previewed content — which must be the
    // delivered content, the preservation line again.
    if (approval.bundle_sha256 !== binding.bundle_sha256) {
      return { ok: false, refusal: 'event_content_mismatch' };
    }
    return {
      ok: true,
      event: buildEvent(type, binding.workspace_id, input.occurred_at, {
        claim_ref: binding.claim_id,
        bundle_sha256: approval.bundle_sha256
      })
    };
  }

  if (type === 'site.published') {
    const launch = input.launch;
    const binding = input.binding;
    if (!hasExactFields(launch, LAUNCH_ROOT_FIELDS)
      || launch.kind !== 'lo-launch-authorized'
      || launch.v !== 1
      || !HEX64_PATTERN.test(launch.bundle_sha256 ?? '')
      || !isFiniteInstant(input.occurred_at)) {
      return { ok: false, refusal: 'event_root_malformed' };
    }
    if (!checkBinding(binding)) {
      return { ok: false, refusal: 'event_unbound' };
    }
    // The published content is the approved content — one identity
    // across the journey, asserted at the last projection too.
    if (launch.bundle_sha256 !== binding.bundle_sha256) {
      return { ok: false, refusal: 'event_content_mismatch' };
    }
    return {
      ok: true,
      event: buildEvent(type, binding.workspace_id, input.occurred_at, {
        claim_ref: binding.claim_id,
        bundle_sha256: launch.bundle_sha256
      })
    };
  }

  // Unreachable: the vocabulary check above admits only the seven.
  return { ok: false, refusal: 'event_type_unknown' };
}

// §3 authorizeDelivery — the receiver's counter. One frozen route,
// one credential per workspace per direction, one signature over the
// canonical bytes, one freshness window, one ledger: the delivery is
// authenticated (the credential is the receiver's own key-store read,
// and the workspace comes from it, never from the body), signed (the
// HMAC recomputed here over the identical canonical bytes), versioned
// (schema_version on both shapes), idempotent (the ledger answers a
// retry with the same event and first false, never a duplicate row)
// and replay-protected (a delivery past its window refuses, whatever
// the ledger says). Guards in order; the first refusal wins.
export function authorizeDelivery(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'delivery_malformed' };
  }
  // The frozen route: POST only, the literal as-is, never a query
  // string — nothing identity-shaped rides a URL at this boundary.
  if (input.method !== 'POST'
    || typeof input.route !== 'string'
    || input.route.includes('?')
    || input.route !== DELIVERY_ROUTE) {
    return { ok: false, refusal: 'delivery_route_forbidden' };
  }
  // The credential: the receiver's own resolved read for the
  // presented bearer token. A token that resolves to nothing, or a
  // malformed read, is unauthenticated — the delivery never falls back
  // to trusting the envelope's own workspace claim.
  const credential = input.credential;
  if (credential === null || credential === undefined
    || !hasExactFields(credential, DELIVERY_CREDENTIAL_FIELDS)
    || !DELIVERY_DIRECTIONS.includes(credential.direction)
    || !isNonEmptyString(credential.workspace_id)
    || !HEX64_PATTERN.test(credential.key ?? '')) {
    return { ok: false, refusal: 'delivery_unauthenticated' };
  }
  // The envelope: exactly the frozen fields — an invented field riding
  // the delivery refuses overprivileged before it can imply anything.
  const delivered = input.delivered;
  if (!delivered || typeof delivered !== 'object' || Array.isArray(delivered)) {
    return { ok: false, refusal: 'delivery_malformed' };
  }
  {
    const keys = Object.keys(delivered);
    if (keys.length > DELIVERY_ENVELOPE_FIELDS.length
      || keys.some((key) => !DELIVERY_ENVELOPE_FIELDS.includes(key))) {
      return { ok: false, refusal: 'delivery_overprivileged' };
    }
    if (!hasExactFields(delivered, DELIVERY_ENVELOPE_FIELDS)) {
      return { ok: false, refusal: 'delivery_malformed' };
    }
  }
  if (delivered.schema_version !== 1 || delivered.kind !== DELIVERY_KIND
    || !isFiniteInstant(delivered.delivered_at)
    || !HEX64_PATTERN.test(delivered.signature ?? '')) {
    return { ok: false, refusal: 'delivery_malformed' };
  }
  // The event: the one validator both sides answer to. A record this
  // contract would not have built — unknown type, invented field,
  // tampered id — refuses here with its own code.
  const eventVerdict = checkEventRecord(delivered.event);
  if (!eventVerdict.ok) {
    return { ok: false, refusal: eventVerdict.refusal };
  }
  const event = eventVerdict.event;
  // The tenant binding: the workspace comes from the credential,
  // never from the body — a credential for another workspace's events
  // is not this delivery's authority, whatever the envelope claims.
  if (credential.workspace_id !== event.workspace_id) {
    return { ok: false, refusal: 'delivery_unauthenticated' };
  }
  // The direction binding: each type rides its own side's credential
  // only — an L&O-side event cannot arrive on Lead Engine's
  // credential, and no re-signing moves it.
  if (credential.direction !== DIRECTION_BY_TYPE[event.type]) {
    return { ok: false, refusal: 'delivery_direction_mismatch' };
  }
  // The signature: HMAC-SHA256 over the canonical bytes under the
  // direction's delivery key, recomputed here — the emitter signed the
  // identical formula or the delivery is not authentic.
  const expectedSignature = createHmac('sha256', credential.key)
    .update(canonicalDeliveryBytes(event, delivered.delivered_at), 'utf8')
    .digest('hex');
  if (expectedSignature !== delivered.signature) {
    return { ok: false, refusal: 'delivery_unauthenticated' };
  }
  // The replay window: the signature is fresh for 600 seconds, strict
  // [delivered_at, delivered_at + window), no skew allowance. Inside
  // it a retry is an answer; past it a captured delivery is dead, and
  // a re-signed fresh delivery of the same event is idempotent — the
  // ledger, not the window, decides first-ness.
  const now = input.now;
  if (!Number.isInteger(now)) {
    return { ok: false, refusal: 'delivery_malformed' };
  }
  const deliveredAtSec = Math.floor(Date.parse(delivered.delivered_at) / 1000);
  if (now < deliveredAtSec || now >= deliveredAtSec + DELIVERY_FRESHNESS_SECONDS) {
    return { ok: false, refusal: 'delivery_stale' };
  }
  // Idempotency: the receiver's own ledger, keyed by the event's own
  // deterministic id within the workspace. A first delivery appends
  // one row; a retry answers with the same event and the original
  // acceptance's own instant, never a second row — duplicates are
  // refused by construction, exactly as ingestion and the exchange
  // log refuse them.
  const ledger = input.ledger;
  if (!Array.isArray(ledger)) {
    return { ok: false, refusal: 'delivery_malformed' };
  }
  const prior = ledger.find((entry) => entry && typeof entry === 'object'
    && !Array.isArray(entry)
    && entry.event_id === event.event_id
    && entry.workspace_id === event.workspace_id)
    ?? null;
  if (prior) {
    return { ok: true, first: false, event: { ...event }, accepted_at: prior.accepted_at };
  }
  return {
    ok: true,
    first: true,
    event: { ...event },
    accepted_at: new Date(now * 1000).toISOString()
  };
}
