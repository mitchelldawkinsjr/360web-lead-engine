// Executable rules for docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md
// (schema_version: 1). The first M5 bullet: guided/done-for-you
// requests, consultation tracking, manual order/payment/fulfilment
// status, configurable price history and optional service offers —
// with actual paid transactions tracked separately from expressions of
// intent, and no paid checkout integration at all until the owner
// approves one (§6): payments arrive out-of-band and an operator
// records them. Every order is born through acceptServiceOrder, the
// mandatory acceptance gate: the initial unpaid snapshot exists only
// if the workspace's own price history carries the in-force price and
// version the order freezes (§4's attribution), so a price someone
// typed in is never born at all — and the money path (the unpaid →
// paid transition and the purchase projection) re-verifies that same
// attribution, so an unattributed order can never be marked paid and
// never project a purchase, however shape-valid its records are. The
// transaction carries two distinct instants: paid_at is the actual
// paid moment (when the money moved), recorded_at is the operator's
// entry (when the record was made), and the money always precedes its
// own entry. The paid transition freezes the transaction's id and
// actual paid moment onto the order snapshot (paid_transaction_ref,
// paid_at), and the purchase projection reads those frozen facts only,
// verifying the presented transaction against them — a substituted
// transaction, or a doctored copy under the frozen id with a shifted
// moment, can never move the reported paid instant.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Service requests, consultation records and their
// transitions, order snapshots and their manual updates, price
// histories, payment transactions and the purchase projection arrive
// as plain records and read back a verdict with a stable refusal code.
// The operator-facing flows and tests/orders-check.mjs import this
// same module so the contract cannot drift from its enforcement — the
// role src/claim/claim-cta-rules.mjs plays for the first M4 bullet.
//
// The imports are the sibling contracts' own frozen vocabularies and
// patterns, imported so a disagreement cannot arise: the paid tier
// vocabulary and the assistance id pattern are the CTA contract's own;
// the claim id pattern is the direct download contract's own; the
// order id pattern and the purchase root's field list are the
// lifecycle events contract's own — the projection this module builds
// is that contract's root, never a second shape. node:crypto is not
// needed: nothing here is signed or digested; the records are the
// pipeline's own data, behind authenticated origins the platform
// workstream owns.
//
// Layering: the CTA contract owns the offers, the free route and the
// assistance ask this module takes over from; the verification and
// download contracts own what an order presupposes; the activity
// contract owns the serve-time family this module's consultation
// record sits beside; the events contract owns the vocabulary the
// purchase projection feeds; the pricing config module owns the store
// whose history rows §4 reads; the funnel and reporting workstreams
// own every view — they read the transaction family only, never the
// intents. The module decides; the runtime records and displays.

import { PAID_TIERS, ASSISTANCE_ID_PATTERN } from '../claim/claim-cta-rules.mjs';
import { CLAIM_ID_PATTERN } from '../claim/direct-download-rules.mjs';
import { ORDER_ID_PATTERN, ORDER_ROOT_FIELDS } from '../events/lifecycle-events-rules.mjs';

export const ORDERS_RULES_VERSION = 1;

// §1 The service request: guided/done-for-you intent, its own record.
// The service vocabulary is the CTA contract's own paid tiers,
// imported — the free claim is the product, not a service request.
export const SERVICE_REQUEST_ID_PATTERN = /^srq_[0-9a-f]{20}$/;
export const SERVICE_REQUEST_FIELDS = [
  'schema_version', 'kind', 'request_id', 'workspace_id', 'lead_ref',
  'service', 'requested_at', 'claim_ref'
];

// §2 Consultation tracking: the closed status vocabulary, its frozen
// transition table, and the conditional appointment slot. A talk is
// never a note and never a gate — the allowlist is the whole of it.
export const CONSULTATION_ID_PATTERN = /^con_[0-9a-f]{20}$/;
export const CONSULTATION_FIELDS = [
  'schema_version', 'kind', 'consultation_id', 'workspace_id', 'lead_ref',
  'claim_ref', 'assistance_ref', 'status', 'scheduled_for', 'status_at'
];
export const CONSULTATION_STATUSES = ['requested', 'scheduled', 'held', 'cancelled', 'declined'];
export const CONSULTATION_TRANSITIONS = {
  requested: ['scheduled', 'cancelled'],
  scheduled: ['held', 'cancelled'],
  held: ['declined'],
  cancelled: [],
  declined: []
};

// §3 The order: three manual status tracks with their own closed
// vocabularies and frozen transition tables. The payment track is
// special — unpaid → paid fires only with a recorded §5 transaction
// whose offer §4 attributes to the workspace's own configuration, and
// the transition freezes that transaction's id and actual paid moment
// onto the snapshot (paid_transaction_ref, paid_at), where both are
// immutable forever after: the order's payment state and the money
// that moved it — id and moment together — are one binding, never a
// coincidence of matching fields.
export const SERVICE_ORDER_FIELDS = [
  'schema_version', 'kind', 'order_id', 'workspace_id', 'lead_ref',
  'claim_ref', 'request_ref', 'service', 'accepted_price_usd',
  'pricing_config_version', 'accepted_at',
  'order_status', 'payment_status', 'fulfilment_status', 'status_changed_at',
  'paid_transaction_ref', 'paid_at'
];
export const ORDER_STATUS_VALUES = ['open', 'cancelled'];
export const PAYMENT_STATUS_VALUES = ['unpaid', 'paid'];
export const FULFILMENT_STATUS_VALUES = ['not_started', 'in_progress', 'delivered', 'cancelled'];
export const ORDER_STATUS_TRANSITIONS = { open: ['cancelled'], cancelled: [] };
export const PAYMENT_STATUS_TRANSITIONS = { unpaid: ['paid'], paid: [] };
export const FULFILMENT_STATUS_TRANSITIONS = {
  not_started: ['in_progress', 'cancelled'],
  in_progress: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: []
};

// §5 The paid transaction: the only record that says money moved, and
// it says so because a named operator recorded it. The two instants
// are distinct by design — paid_at is the actual paid moment, the
// instant the money moved and the moment the purchase projects;
// recorded_at is the operator's entry, the audit instant the record
// was made — and the money always precedes its own entry, so a
// delayed entry (a transfer received yesterday, entered today) keeps
// both truths. The reference is a non-url string checked as its
// normalized (trimmed) value — no checkout link can ever ride this
// record, prefixed whitespace included.
export const TRANSACTION_ID_PATTERN = /^txn_[0-9a-f]{20}$/;
export const PAYMENT_TRANSACTION_FIELDS = [
  'schema_version', 'kind', 'transaction_id', 'workspace_id', 'order_id',
  'amount_usd', 'reference', 'recorded_by', 'paid_at', 'recorded_at'
];
const URL_REFERENCE_PATTERN = /^https?:\/\//i;

// §4 The price history: the row the pricing config module appends and
// the attribution invariant every order must survive. The free claim
// has no price row — the free claim is the product. The introductory
// pair is conditional (the CTA offer's own shape): absent means not
// introductory; present means true with a higher standard price.
export const PRICE_HISTORY_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'service', 'price_usd',
  'introductory', 'standard_price_usd', 'pricing_config_version', 'effective_from'
];

// The purchase projection's kind literal — the lifecycle events
// contract's own root kind, built over that contract's own field
// list. Internal, not exported: the check cross-validates the
// projection against the events contract's own emission gate, so the
// kind cannot drift without failing it.
const PURCHASE_ROOT_KIND = 'paid-service-order-record';

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'service_request_malformed', 'service_request_overprivileged', 'service_unknown',
  'consultation_record_malformed', 'consultation_record_overprivileged',
  'consultation_status_unknown', 'consultation_transition_malformed',
  'consultation_transition_unknown',
  'service_order_malformed', 'service_order_overprivileged', 'order_status_unknown',
  'order_update_malformed', 'order_transition_unknown', 'order_not_paid',
  'payment_before_acceptance', 'payment_after_entry', 'payment_after_transition',
  'payment_transaction_malformed', 'payment_transaction_overprivileged',
  'payment_reference_is_url', 'payment_order_mismatch', 'payment_amount_mismatch',
  'payment_transaction_mismatch',
  'price_history_malformed', 'price_history_conflict', 'price_not_in_history',
  'order_reference_unresolved'
];

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const hasExactFields = (record, allowlist) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const keys = Object.keys(record);
  if (keys.length !== allowlist.length) return false;
  return keys.every((key) => allowlist.includes(key));
};
const hasNoExtraFields = (record, allowlist) =>
  Object.keys(record).every((key) => allowlist.includes(key));

// §1 recordServiceRequest — guided/done-for-you intent, its own
// record. The allowlist is the whole of it: a request is an
// expression of intent, never a quote and never a payment, so no
// price, checkout url or channel may ride it. Guards in order; the
// first refusal wins.
export function recordServiceRequest(request = {}) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return { ok: false, refusal: 'service_request_malformed' };
  }
  if (request.schema_version !== 1 || request.kind !== 'service-request-record') {
    return { ok: false, refusal: 'service_request_malformed' };
  }
  if (!hasNoExtraFields(request, SERVICE_REQUEST_FIELDS)) {
    return { ok: false, refusal: 'service_request_overprivileged' };
  }
  if (!hasExactFields(request, SERVICE_REQUEST_FIELDS)) {
    return { ok: false, refusal: 'service_request_malformed' };
  }
  if (!SERVICE_REQUEST_ID_PATTERN.test(request.request_id)
    || !isNonEmptyString(request.workspace_id) || !isNonEmptyString(request.lead_ref)
    || !isoInstant(request.requested_at)
    || !(request.claim_ref === null || CLAIM_ID_PATTERN.test(request.claim_ref))) {
    return { ok: false, refusal: 'service_request_malformed' };
  }
  // The service kinds are the CTA contract's own paid tiers: the free
  // claim is the product, not a request, and a fourth kind is an
  // invented offer the CTA would never have displayed.
  if (!PAID_TIERS.includes(request.service)) {
    return { ok: false, refusal: 'service_unknown' };
  }
  return { ok: true, record: { ...request } };
}

// §2 recordConsultation — the talk, recorded: closed status
// vocabulary, the conditional appointment slot, and nothing else. The
// conversation stays outside — a note, transcript or price riding the
// record is overreach.
export function recordConsultation(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'consultation_record_malformed' };
  }
  if (record.schema_version !== 1 || record.kind !== 'consultation-record') {
    return { ok: false, refusal: 'consultation_record_malformed' };
  }
  if (!hasNoExtraFields(record, CONSULTATION_FIELDS)) {
    return { ok: false, refusal: 'consultation_record_overprivileged' };
  }
  if (!hasExactFields(record, CONSULTATION_FIELDS)) {
    return { ok: false, refusal: 'consultation_record_malformed' };
  }
  if (!CONSULTATION_ID_PATTERN.test(record.consultation_id)
    || !isNonEmptyString(record.workspace_id) || !isNonEmptyString(record.lead_ref)
    || !(record.claim_ref === null || CLAIM_ID_PATTERN.test(record.claim_ref))
    || !(record.assistance_ref === null || ASSISTANCE_ID_PATTERN.test(record.assistance_ref))
    || !isoInstant(record.status_at)) {
    return { ok: false, refusal: 'consultation_record_malformed' };
  }
  if (!CONSULTATION_STATUSES.includes(record.status)) {
    return { ok: false, refusal: 'consultation_status_unknown' };
  }
  // The appointment time lives on the scheduled snapshot and nowhere
  // else: required when scheduled, refused anywhere else.
  if (record.status === 'scheduled' ? !isoInstant(record.scheduled_for)
    : record.scheduled_for !== null) {
    return { ok: false, refusal: 'consultation_record_malformed' };
  }
  return { ok: true, record: { ...record } };
}

// §2 checkConsultationTransition — the frozen table is the only path.
// Both snapshots answer to the record validator first; identity and
// the immutable link fields never move; the clock always advances; a
// pair outside the table refuses — a skipped step, a no-op, a
// transition out of a terminal status.
export function checkConsultationTransition(previous, next) {
  const before = recordConsultation(previous);
  if (!before.ok) return before;
  const after = recordConsultation(next);
  if (!after.ok) return after;
  if (previous.consultation_id !== next.consultation_id
    || previous.workspace_id !== next.workspace_id
    || previous.lead_ref !== next.lead_ref
    || previous.claim_ref !== next.claim_ref
    || previous.assistance_ref !== next.assistance_ref
    || Date.parse(next.status_at) <= Date.parse(previous.status_at)) {
    return { ok: false, refusal: 'consultation_transition_malformed' };
  }
  if (!CONSULTATION_TRANSITIONS[previous.status].includes(next.status)) {
    return { ok: false, refusal: 'consultation_transition_unknown' };
  }
  return { ok: true, record: { ...next } };
}

// §3 recordServiceOrder — the paid service's spine: the request it
// came from, the claim it serves, the offer it froze (service, price,
// config version, instant — immutable forever after), and three
// manual status tracks. An order without a claim cannot exist: the
// paid tiers launch a claimed artifact, and the events contract's
// purchase root requires one.
export function recordServiceOrder(order = {}) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) {
    return { ok: false, refusal: 'service_order_malformed' };
  }
  if (order.schema_version !== 1 || order.kind !== 'service-order-record') {
    return { ok: false, refusal: 'service_order_malformed' };
  }
  if (!hasNoExtraFields(order, SERVICE_ORDER_FIELDS)) {
    return { ok: false, refusal: 'service_order_overprivileged' };
  }
  if (!hasExactFields(order, SERVICE_ORDER_FIELDS)) {
    return { ok: false, refusal: 'service_order_malformed' };
  }
  if (!ORDER_ID_PATTERN.test(order.order_id)
    || !isNonEmptyString(order.workspace_id) || !isNonEmptyString(order.lead_ref)
    || !CLAIM_ID_PATTERN.test(order.claim_ref)
    || !SERVICE_REQUEST_ID_PATTERN.test(order.request_ref)
    || !isPositiveInteger(order.accepted_price_usd)
    || !isNonEmptyString(order.pricing_config_version)
    || !isoInstant(order.accepted_at)
    || !isoInstant(order.status_changed_at)
    || !(order.paid_transaction_ref === null
      || TRANSACTION_ID_PATTERN.test(order.paid_transaction_ref))
    || !(order.paid_at === null || isoInstant(order.paid_at))) {
    return { ok: false, refusal: 'service_order_malformed' };
  }
  if (!PAID_TIERS.includes(order.service)) {
    return { ok: false, refusal: 'service_unknown' };
  }
  if (!ORDER_STATUS_VALUES.includes(order.order_status)
    || !PAYMENT_STATUS_VALUES.includes(order.payment_status)
    || !FULFILMENT_STATUS_VALUES.includes(order.fulfilment_status)) {
    return { ok: false, refusal: 'order_status_unknown' };
  }
  // The payment binding is structural, and the pairing is the whole of
  // it: a paid order names exactly the one transaction its paid
  // transition froze and carries exactly the moment that
  // transaction's money moved, and an unpaid order carries neither —
  // no payment, no binding, and no binding without its recorded money.
  if ((order.payment_status === 'paid') !== (order.paid_transaction_ref !== null)
    || (order.payment_status === 'paid') !== (order.paid_at !== null)) {
    return { ok: false, refusal: 'service_order_malformed' };
  }
  return { ok: true, order: { ...order } };
}

// §3 acceptServiceOrder — the mandatory birth gate: the only way an
// order comes into existence. The acceptance is the initial unpaid
// snapshot itself — open, unpaid, not started, no payment binding,
// its own clock at or after the acceptance it records — and §4's
// attribution is a precondition of the birth, never an after-the-fact
// audit: the row in force for the order's service at the accepted
// instant must carry exactly the price and the config version the
// order freezes, from the order's own workspace's history. An order
// the module cannot attribute to its workspace's configuration is a
// price someone typed in, and it is never born at all — and the money
// path (the paid transition and the purchase projection) re-verifies
// the same attribution, so even a shape-valid unattributed snapshot
// that somehow reached storage can never be marked paid and never
// project a purchase. Its references resolve too: the request and the
// claim it names must be records in the order's own workspace log
// (records.requests, records.claims — the download gate's own
// discipline), the request a valid one for this lead, this service and
// this claim, the claim this lead's own. A well-formed id that names
// nothing — or names another workspace's record — refuses
// order_reference_unresolved: no order is born attributed to a claim or
// request that does not exist.
export function acceptServiceOrder(order, history, records = null) {
  const checked = recordServiceOrder(order);
  if (!checked.ok) return checked;
  if (order.order_status !== 'open'
    || order.payment_status !== 'unpaid'
    || order.fulfilment_status !== 'not_started'
    || order.paid_transaction_ref !== null
    || order.paid_at !== null
    || Date.parse(order.status_changed_at) < Date.parse(order.accepted_at)) {
    return { ok: false, refusal: 'service_order_malformed' };
  }
  const attribution = checkServiceOfferPrice(order, history);
  if (!attribution.ok) return attribution;
  const requests = Array.isArray(records?.requests) ? records.requests : [];
  const claims = Array.isArray(records?.claims) ? records.claims : [];
  const request = requests.find((r) => r && r.request_id === order.request_ref
    && r.workspace_id === order.workspace_id);
  if (!request || !recordServiceRequest(request).ok
    || request.lead_ref !== order.lead_ref
    || request.service !== order.service
    || !(request.claim_ref === null || request.claim_ref === order.claim_ref)) {
    return { ok: false, refusal: 'order_reference_unresolved' };
  }
  const claim = claims.find((c) => c && typeof c === 'object' && c.claim_id === order.claim_ref
    && c.workspace_id === order.workspace_id);
  if (!claim || claim.lead_ref !== order.lead_ref) {
    return { ok: false, refusal: 'order_reference_unresolved' };
  }
  return { ok: true, order: { ...order } };
}

// §5 recordPaymentTransaction — the only record that says money
// moved, recorded by a named operator because it moved out-of-band.
// The reference names the evidence; a url shape refuses its own
// refusal, checked on the normalized (trimmed) value — no checkout
// link can ever ride this record, and prefixed whitespace cannot
// smuggle one past the gate.
export function recordPaymentTransaction(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'payment_transaction_malformed' };
  }
  if (record.schema_version !== 1 || record.kind !== 'payment-transaction-record') {
    return { ok: false, refusal: 'payment_transaction_malformed' };
  }
  if (!hasNoExtraFields(record, PAYMENT_TRANSACTION_FIELDS)) {
    return { ok: false, refusal: 'payment_transaction_overprivileged' };
  }
  if (!hasExactFields(record, PAYMENT_TRANSACTION_FIELDS)) {
    return { ok: false, refusal: 'payment_transaction_malformed' };
  }
  if (!TRANSACTION_ID_PATTERN.test(record.transaction_id)
    || !isNonEmptyString(record.workspace_id)
    || !ORDER_ID_PATTERN.test(record.order_id)
    || !isPositiveInteger(record.amount_usd)
    || !isNonEmptyString(record.reference)
    || !isNonEmptyString(record.recorded_by)
    || !isoInstant(record.paid_at)
    || !isoInstant(record.recorded_at)) {
    return { ok: false, refusal: 'payment_transaction_malformed' };
  }
  if (URL_REFERENCE_PATTERN.test(record.reference.trim())) {
    return { ok: false, refusal: 'payment_reference_is_url' };
  }
  // The money precedes its own entry: the operator records what
  // already happened, so the actual paid moment can never fall after
  // the record that reports it.
  if (Date.parse(record.paid_at) > Date.parse(record.recorded_at)) {
    return { ok: false, refusal: 'payment_after_entry' };
  }
  return { ok: true, record: { ...record } };
}

// §3 checkOrderUpdate — one manual act moves one track. The offer and
// identity fields are immutable (a price or service edit through an
// update is tampering, not an update); exactly one of the three
// tracks moves; the track's own frozen table decides the pair; and the
// payment track moves only with a passing §5 transaction bound to
// this order whose offer §4 attributes to the workspace's own
// configuration — an intent can never mark an order paid, and neither
// can a typed-in price. The paid transition, and only it, freezes
// the transaction's id and actual paid moment onto the snapshot;
// through every other act the frozen pair is as immutable as the
// offer.
export function checkOrderUpdate(previous, next, transaction = null, history = null) {
  const before = recordServiceOrder(previous);
  if (!before.ok) return before;
  const after = recordServiceOrder(next);
  if (!after.ok) return after;
  if (previous.order_id !== next.order_id
    || previous.workspace_id !== next.workspace_id
    || previous.lead_ref !== next.lead_ref
    || previous.claim_ref !== next.claim_ref
    || previous.request_ref !== next.request_ref
    || previous.service !== next.service
    || previous.accepted_price_usd !== next.accepted_price_usd
    || previous.pricing_config_version !== next.pricing_config_version
    || previous.accepted_at !== next.accepted_at
    || Date.parse(next.status_changed_at) <= Date.parse(previous.status_changed_at)) {
    return { ok: false, refusal: 'order_update_malformed' };
  }
  const tracks = {
    order_status: ORDER_STATUS_TRANSITIONS,
    payment_status: PAYMENT_STATUS_TRANSITIONS,
    fulfilment_status: FULFILMENT_STATUS_TRANSITIONS
  };
  const moved = Object.keys(tracks).filter((track) => previous[track] !== next[track]);
  if (moved.length !== 1) {
    // A no-op is not an update, and two tracks moving at once is two
    // acts recorded as one — the audit trail stays one act per row.
    return { ok: false, refusal: 'order_update_malformed' };
  }
  const track = moved[0];
  if (!tracks[track][previous[track]].includes(next[track])) {
    return { ok: false, refusal: 'order_transition_unknown' };
  }
  if (track === 'payment_status') {
    if (!transaction) {
      // The separation with its own name: nothing but a recorded
      // transaction can move the payment track.
      return { ok: false, refusal: 'order_not_paid' };
    }
    // The money path is closed to unattributed orders: the offer
    // being paid must be the workspace's own configured offer,
    // resolved by §4 against the workspace's validated history — a
    // shape-valid order at a price no row ever carried refuses here,
    // whatever its transaction says.
    const attribution = checkFrozenOffer(previous, history);
    if (!attribution.ok) return attribution;
    const paid = recordPaymentTransaction(transaction);
    if (!paid.ok) return paid;
    if (paid.record.order_id !== previous.order_id
      || paid.record.workspace_id !== previous.workspace_id) {
      return { ok: false, refusal: 'payment_order_mismatch' };
    }
    // The transition freezes the transaction's id and actual paid
    // moment onto the snapshot: the order's payment state and the
    // money that moved it — id and moment together — become one
    // binding, and a snapshot naming any other transaction, or any
    // other moment, is not the act that happened.
    if (next.paid_transaction_ref !== paid.record.transaction_id
      || next.paid_at !== paid.record.paid_at) {
      return { ok: false, refusal: 'payment_transaction_mismatch' };
    }
    if (paid.record.amount_usd !== previous.accepted_price_usd) {
      return { ok: false, refusal: 'payment_amount_mismatch' };
    }
    // A payment at or before the acceptance it pays for is out of
    // order: the money moves after the offer exists.
    if (Date.parse(paid.record.paid_at) <= Date.parse(previous.accepted_at)) {
      return { ok: false, refusal: 'payment_before_acceptance' };
    }
    // The operator records the money, then the order follows it: the
    // entry is at or before the act that marked the order paid,
    // never after it.
    if (Date.parse(paid.record.recorded_at) > Date.parse(next.status_changed_at)) {
      return { ok: false, refusal: 'payment_after_transition' };
    }
  } else {
    // The payment binding moves only with the payment track: an edit
    // to the frozen pair through any other act is tampering, not an
    // update.
    if (previous.paid_transaction_ref !== next.paid_transaction_ref
      || previous.paid_at !== next.paid_at) {
      return { ok: false, refusal: 'order_update_malformed' };
    }
    // A transaction riding a non-payment update pays no track.
    if (transaction !== null) {
      return { ok: false, refusal: 'order_update_malformed' };
    }
  }
  return { ok: true, order: { ...next } };
}

// §4 checkPriceHistory — the rows the pricing config module appends:
// one workspace, paid services only, positive configured prices, the
// introductory pair in the CTA offer's own shape, and no two rows for
// the same service at the same effective instant — an ambiguous
// history cannot resolve.
export function checkPriceHistory(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, refusal: 'price_history_malformed' };
  }
  let workspaceId = null;
  const seen = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || row.schema_version !== 1 || row.kind !== 'price-history-record'
      || !hasNoExtraFields(row, PRICE_HISTORY_FIELDS)
      || !isNonEmptyString(row.workspace_id)
      || !isPositiveInteger(row.price_usd)
      || !isNonEmptyString(row.pricing_config_version)
      || !isoInstant(row.effective_from)
      || !PAID_TIERS.includes(row.service)) {
      return { ok: false, refusal: 'price_history_malformed' };
    }
    // The introductory pair is conditional, the CTA offer's own shape:
    // absent means not introductory; present means true with a higher
    // standard price. The pair arrives together or not at all.
    if (row.introductory !== undefined) {
      if (row.introductory !== true || !isPositiveInteger(row.standard_price_usd)
        || row.standard_price_usd <= row.price_usd) {
        return { ok: false, refusal: 'price_history_malformed' };
      }
    } else if ('standard_price_usd' in row) {
      return { ok: false, refusal: 'price_history_malformed' };
    }
    if (workspaceId === null) workspaceId = row.workspace_id;
    if (row.workspace_id !== workspaceId) {
      return { ok: false, refusal: 'price_history_malformed' };
    }
    const key = row.service + '|' + Date.parse(row.effective_from);
    if (seen.has(key)) {
      return { ok: false, refusal: 'price_history_conflict' };
    }
    seen.set(key, true);
  }
  return { ok: true };
}

// §4 checkServiceOfferPrice — attribution is the tooth: the row in
// force for the order's service at the accepted instant must carry
// exactly the price and the config version the order froze, or the
// order is a price someone typed in and the module refuses it. The
// birth gate calls it before an order exists and the money path calls
// it again before money can move or project — it is a precondition
// of both, never a separate optional audit.
export function checkServiceOfferPrice(order, history) {
  const checkedOrder = recordServiceOrder(order);
  if (!checkedOrder.ok) return checkedOrder;
  const checkedHistory = checkPriceHistory(history);
  if (!checkedHistory.ok) return checkedHistory;
  // One history is one workspace (checkPriceHistory's own invariant);
  // attribution additionally requires that workspace to be the order's
  // own — another workspace's configuration can never attribute this
  // order's price, however well a row matches. The refusal is the
  // attribution one: from this order's side, the foreign row does not
  // exist.
  if (history[0].workspace_id !== order.workspace_id) {
    return { ok: false, refusal: 'price_not_in_history' };
  }
  let inForce = null;
  for (const row of history) {
    if (row.service !== order.service) continue;
    if (Date.parse(row.effective_from) > Date.parse(order.accepted_at)) continue;
    if (inForce === null
      || Date.parse(row.effective_from) > Date.parse(inForce.effective_from)) {
      inForce = row;
    }
  }
  if (inForce === null
    || inForce.price_usd !== order.accepted_price_usd
    || inForce.pricing_config_version !== order.pricing_config_version) {
    return { ok: false, refusal: 'price_not_in_history' };
  }
  return { ok: true, row: { ...inForce } };
}

// §4 checkFrozenOffer — the money path's attribution. The birth gate
// resolved the row in force at acceptance; after birth the offer is
// frozen, so the money path asks only whether the frozen offer is still
// the workspace's own configured row: a row for the order's service
// carrying exactly its price and config version, in force at or before
// the accepted instant. The history is append-only, so that row never
// disappears — a later row (even one effective at the accepted instant
// itself) cannot unpay or unproject an order already accepted, while a
// typed-in price, a version never configured or a foreign history still
// refuses price_not_in_history. Internal: the export surface is frozen.
function checkFrozenOffer(order, history) {
  const checkedOrder = recordServiceOrder(order);
  if (!checkedOrder.ok) return checkedOrder;
  const checkedHistory = checkPriceHistory(history);
  if (!checkedHistory.ok) return checkedHistory;
  if (history[0].workspace_id !== order.workspace_id) {
    return { ok: false, refusal: 'price_not_in_history' };
  }
  const frozen = history.find((row) => row.service === order.service
    && row.price_usd === order.accepted_price_usd
    && row.pricing_config_version === order.pricing_config_version
    && Date.parse(row.effective_from) <= Date.parse(order.accepted_at));
  if (!frozen) return { ok: false, refusal: 'price_not_in_history' };
  return { ok: true, row: { ...frozen } };
}

// §5 projectServicePurchase — the purchase projects from the money,
// never the intent: only an order whose payment status is paid,
// whose offer §4 attributes to the workspace's own configuration,
// projected only from the transaction the paid transition froze —
// and every fact the projection consumes is a frozen fact: the root's
// purchased_at is the actual paid moment the transition froze onto
// the snapshot (paid_at), the transaction's own paid moment verified
// against it on every replay. A substituted transaction, or a
// doctored copy under the frozen id with a shifted moment, refuses
// here — the reported paid instant cannot move after the transition,
// not even by a second. The root is the lifecycle events contract's
// own shape, built over that contract's own field list — the
// projection this module freezes is the root service.purchased
// takes, never a second shape.
export function projectServicePurchase(order, transaction, history = null) {
  const checkedOrder = recordServiceOrder(order);
  if (!checkedOrder.ok) return checkedOrder;
  if (order.payment_status !== 'paid') {
    // However long the intent side has existed, an unpaid order
    // projects nothing.
    return { ok: false, refusal: 'order_not_paid' };
  }
  // The money path is closed to unattributed orders here too: the
  // frozen offer must be the workspace's own configured offer, or the
  // purchase refuses however well everything else matches.
  const attribution = checkFrozenOffer(order, history);
  if (!attribution.ok) return attribution;
  const paid = recordPaymentTransaction(transaction);
  if (!paid.ok) return paid;
  if (paid.record.order_id !== order.order_id
    || paid.record.workspace_id !== order.workspace_id) {
    return { ok: false, refusal: 'payment_order_mismatch' };
  }
  // The projection reads the order's frozen facts only: the id and
  // the actual paid moment the paid transition froze are the one
  // transaction whose money this is, and the presented transaction is
  // verified against them, never trusted.
  if (paid.record.transaction_id !== order.paid_transaction_ref
    || paid.record.paid_at !== order.paid_at) {
    return { ok: false, refusal: 'payment_transaction_mismatch' };
  }
  if (paid.record.amount_usd !== order.accepted_price_usd) {
    return { ok: false, refusal: 'payment_amount_mismatch' };
  }
  if (Date.parse(order.paid_at) <= Date.parse(order.accepted_at)) {
    return { ok: false, refusal: 'payment_before_acceptance' };
  }
  // The money moved at or before the act that marked the order paid:
  // an entry after the snapshot's own act is inconsistent with the
  // very transition that froze the transaction.
  if (Date.parse(paid.record.recorded_at) > Date.parse(order.status_changed_at)) {
    return { ok: false, refusal: 'payment_after_transition' };
  }
  const root = {};
  for (const field of ORDER_ROOT_FIELDS) {
    if (field === 'kind') root.kind = PURCHASE_ROOT_KIND;
    else if (field === 'purchased_at') root.purchased_at = order.paid_at;
    else root[field] = order[field];
  }
  return { ok: true, root };
}
