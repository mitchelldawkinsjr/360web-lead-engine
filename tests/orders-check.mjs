import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ORDERS_RULES_VERSION,
  SERVICE_REQUEST_ID_PATTERN,
  SERVICE_REQUEST_FIELDS,
  CONSULTATION_ID_PATTERN,
  CONSULTATION_FIELDS,
  CONSULTATION_STATUSES,
  CONSULTATION_TRANSITIONS,
  SERVICE_ORDER_FIELDS,
  ORDER_STATUS_VALUES,
  PAYMENT_STATUS_VALUES,
  FULFILMENT_STATUS_VALUES,
  ORDER_STATUS_TRANSITIONS,
  PAYMENT_STATUS_TRANSITIONS,
  FULFILMENT_STATUS_TRANSITIONS,
  TRANSACTION_ID_PATTERN,
  PAYMENT_TRANSACTION_FIELDS,
  PRICE_HISTORY_FIELDS,
  REFUSAL_CODES,
  recordServiceRequest,
  recordConsultation,
  checkConsultationTransition,
  recordServiceOrder,
  acceptServiceOrder,
  checkOrderUpdate,
  recordPaymentTransaction,
  checkPriceHistory,
  checkServiceOfferPrice,
  projectServicePurchase
} from '../src/orders/orders-rules.mjs';
import { PAID_TIERS } from '../src/claim/claim-cta-rules.mjs';
import { projectEvent } from '../src/events/lifecycle-events-rules.mjs';

// Freezes the service orders and paid tracking contract
// (docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md) against its
// fictional fixture, tests/fixtures/orders/orders.json. The rules live
// in src/orders/orders-rules.mjs (pure, offline; its imports are the
// sibling contracts' own frozen vocabularies — the claim CTA's paid
// tiers and assistance pattern, the direct-download claim pattern, the
// lifecycle events order pattern and purchase-root fields — imported so
// a disagreement cannot arise) so the contract cannot drift from its
// enforcement — the role src/claim/claim-cta-rules.mjs plays for the
// first M4 bullet. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the harbor light
//      claim family's own manifest workspace, the claim CTA fixture's
//      own configured prices and pricing config version, the
//      lifecycle-events fixture's own canonical purchase root (the
//      canonical guided order IS that root, field for field, and the
//      projection must pass that contract's own emission gate and
//      reproduce its own canonical service.purchased event, id
//      included), the canonical birth through the acceptance gate
//      (and the typed-in price that must refuse it), the canonical
//      paid snapshot's frozen transaction id and paid moment (the
//      unpaid → paid transition binds exactly the recorded
//      transaction's id and actual paid moment, the projection reads
//      those frozen facts only, and a doctored copy under the frozen
//      id with a shifted moment must refuse — the reported paid
//      instant is not movable, not even by a second), the canonical
//      chronology (paid_at at or before recorded_at, recorded_at at
//      or before the paid act — the two instants the transaction keeps
//      distinct), and ADR 0003's own decision lines,
//   3. replays the service request, consultation record, consultation
//      transition, order record, order acceptance, order update,
//      payment transaction, price history, price attribution and
//      projection tables and
//      requires every verdict to reproduce exactly,
//   4. verifies the module's export surface: exactly the frozen names,
//      the three sibling imports, and no charge-, checkout- or
//      provider-shaped export at all — the module structurally cannot
//      collect a payment, which is §6's whole point,
//   5. requires every frozen refusal code, consultation status and
//      transition, order/payment/fulfilment status and transition, and
//      both paid kinds on the accepted side of every table to be
//      rehearsed, so no dead vocabulary can accrete,
//   6. replays every table a second time and requires byte-identical
//      output.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// payment, a real consultation, a live pricing store or a checkout of
// any kind; per-deploy payment evidence is G7's and the owner's. A
// green run charges nothing, calls nobody, and books nothing — the
// module has no such path, and the milestone's checkout gate stays
// closed by construction.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'orders', 'orders.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const claimCtaPath = path.join(root, 'tests', 'fixtures', 'claim', 'claim-cta.json');
const eventsPath = path.join(root, 'tests', 'fixtures', 'events', 'lifecycle-events.json');
const adrPath = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const modulePath = path.join(root, 'src', 'orders', 'orders-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = 'f5c6d6a1d0cf3ad3b697d6d86d563548bb257de44cad5d89f47a104af696eb47';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (SERVICE-ORDERS-AND-PAID-TRACKING §1–§5).
if (ORDERS_RULES_VERSION !== 1) fail('orders-rules ORDERS_RULES_VERSION drifted from the contract revision');
if (String(SERVICE_REQUEST_ID_PATTERN) !== String(/^srq_[0-9a-f]{20}$/)) {
  fail('SERVICE_REQUEST_ID_PATTERN drifted from the frozen id pattern');
}
if (JSON.stringify(SERVICE_REQUEST_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'request_id', 'workspace_id', 'lead_ref',
  'service', 'requested_at', 'claim_ref'
])) fail('SERVICE_REQUEST_FIELDS drifted from the frozen record allowlist');
if (String(CONSULTATION_ID_PATTERN) !== String(/^con_[0-9a-f]{20}$/)) {
  fail('CONSULTATION_ID_PATTERN drifted from the frozen id pattern');
}
if (JSON.stringify(CONSULTATION_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'consultation_id', 'workspace_id', 'lead_ref',
  'claim_ref', 'assistance_ref', 'status', 'scheduled_for', 'status_at'
])) fail('CONSULTATION_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(CONSULTATION_STATUSES) !== JSON.stringify([
  'requested', 'scheduled', 'held', 'cancelled', 'declined'
])) fail('CONSULTATION_STATUSES drifted from the frozen status vocabulary');
if (JSON.stringify(CONSULTATION_TRANSITIONS) !== JSON.stringify({
  requested: ['scheduled', 'cancelled'],
  scheduled: ['held', 'cancelled'],
  held: ['declined'],
  cancelled: [],
  declined: []
})) fail('CONSULTATION_TRANSITIONS drifted from the frozen transition table');
if (JSON.stringify(SERVICE_ORDER_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'order_id', 'workspace_id', 'lead_ref',
  'claim_ref', 'request_ref', 'service', 'accepted_price_usd',
  'pricing_config_version', 'accepted_at',
  'order_status', 'payment_status', 'fulfilment_status', 'status_changed_at',
  'paid_transaction_ref', 'paid_at'
])) fail('SERVICE_ORDER_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(ORDER_STATUS_VALUES) !== JSON.stringify(['open', 'cancelled'])) {
  fail('ORDER_STATUS_VALUES drifted from the frozen status vocabulary');
}
if (JSON.stringify(PAYMENT_STATUS_VALUES) !== JSON.stringify(['unpaid', 'paid'])) {
  fail('PAYMENT_STATUS_VALUES drifted from the frozen status vocabulary — refunds are a schema_version bump, never a silent fifth value');
}
if (JSON.stringify(FULFILMENT_STATUS_VALUES) !== JSON.stringify([
  'not_started', 'in_progress', 'delivered', 'cancelled'
])) fail('FULFILMENT_STATUS_VALUES drifted from the frozen status vocabulary');
if (JSON.stringify(ORDER_STATUS_TRANSITIONS) !== JSON.stringify({ open: ['cancelled'], cancelled: [] })) {
  fail('ORDER_STATUS_TRANSITIONS drifted from the frozen transition table');
}
if (JSON.stringify(PAYMENT_STATUS_TRANSITIONS) !== JSON.stringify({ unpaid: ['paid'], paid: [] })) {
  fail('PAYMENT_STATUS_TRANSITIONS drifted from the frozen transition table');
}
if (JSON.stringify(FULFILMENT_STATUS_TRANSITIONS) !== JSON.stringify({
  not_started: ['in_progress', 'cancelled'],
  in_progress: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: []
})) fail('FULFILMENT_STATUS_TRANSITIONS drifted from the frozen transition table');
if (String(TRANSACTION_ID_PATTERN) !== String(/^txn_[0-9a-f]{20}$/)) {
  fail('TRANSACTION_ID_PATTERN drifted from the frozen id pattern');
}
if (JSON.stringify(PAYMENT_TRANSACTION_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'transaction_id', 'workspace_id', 'order_id',
  'amount_usd', 'reference', 'recorded_by', 'paid_at', 'recorded_at'
])) fail('PAYMENT_TRANSACTION_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(PRICE_HISTORY_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'service', 'price_usd',
  'introductory', 'standard_price_usd', 'pricing_config_version', 'effective_from'
])) fail('PRICE_HISTORY_FIELDS drifted from the frozen row allowlist');
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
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
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// 1. Fixture envelope. The workspace is the claim-bundle fixture's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'orders-fixture') fail('fixture.kind must be orders-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');

// 2. Cross-reads: the harbor light claim family's own records, the CTA
// fixture's own configured prices, and the lifecycle events fixture's
// own canonical purchase root and event.
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const claimCta = JSON.parse(fs.readFileSync(claimCtaPath, 'utf8'));
const events = JSON.parse(fs.readFileSync(eventsPath, 'utf8'));
const adr = fs.readFileSync(adrPath, 'utf8');
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
const canonical = fixture.canonical;
if (canonical.service_request.claim_ref !== events.canonical.claim.claim_id) {
  fail('the canonical service request must link the events fixture\'s own claim');
}
if (canonical.consultation_requested.assistance_ref !== events.canonical.assistance.assistance_id) {
  fail('the canonical consultation must link the events fixture\'s own assistance ask');
}
if (canonical.transaction.paid_at !== events.canonical.order.purchased_at) {
  fail('the canonical transaction\'s paid moment must be the events fixture\'s own purchased moment');
}
if (canonical.order_paid.paid_transaction_ref !== canonical.transaction.transaction_id) {
  fail('the canonical paid snapshot must freeze the canonical transaction\'s id');
}
if (canonical.order_paid.paid_at !== canonical.transaction.paid_at) {
  fail('the canonical paid snapshot must freeze the canonical transaction\'s paid moment');
}
if (Date.parse(canonical.transaction.paid_at) > Date.parse(canonical.transaction.recorded_at)) {
  fail('the canonical paid moment cannot follow its own operator entry');
}
if (Date.parse(canonical.transaction.recorded_at) > Date.parse(canonical.order_paid.status_changed_at)) {
  fail('the canonical entry cannot follow the act that marked the order paid');
}
const ctaSet = claimCta.canonical.offer_set;
if (ctaSet.pricing_config_version !== canonical.order_open.pricing_config_version) {
  fail('the canonical order must freeze the claim CTA fixture\'s own pricing config version');
}
const ctaByTier = {};
for (const offer of ctaSet.offers) ctaByTier[offer.tier] = offer;
const historyByService = {};
for (const row of canonical.price_history) {
  if (!(row.service in historyByService)) historyByService[row.service] = [];
  historyByService[row.service].push(row);
}
for (const tier of PAID_TIERS) {
  if (!historyByService[tier]) fail('the canonical history must carry a row for the paid tier: ' + tier);
}
const guidedRow = historyByService.guided.find((row) => row.price_usd === 99);
if (!guidedRow || guidedRow.pricing_config_version !== ctaSet.pricing_config_version
  || guidedRow.price_usd !== ctaByTier.guided.price_usd
  || canonical.order_open.accepted_price_usd !== ctaByTier.guided.price_usd) {
  fail('the canonical guided price row and order must carry the CTA fixture\'s own $99');
}
const doneRow = historyByService.done_for_you[0];
if (doneRow.price_usd !== ctaByTier.done_for_you.price_usd
  || doneRow.introductory !== true
  || doneRow.standard_price_usd !== ctaByTier.done_for_you.standard_price_usd) {
  fail('the canonical done-for-you price row must carry the CTA fixture\'s own $299 introductory / $399 standard');
}
for (const marker of ['($99)', '$299 introductory', '$399',
  'Keep pricing configurable and versioned per workspace',
  'never removes the customer\'s website']) {
  if (!adr.includes(marker)) {
    fail('ADR 0003 no longer carries its own decision line: ' + marker);
  }
}
const eventsPurchasedEvent = events.canonical.expected_events.find((e) => e.type === 'service.purchased');
if (!eventsPurchasedEvent) fail('the events fixture must still carry its canonical service.purchased event');

// 3. Module surface: pure, offline, and structurally unable to charge,
// book or collect anything — §6's teeth on the code itself.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^\n]*?from\s'[^']*';/g),
  (m) => m[0].trim());
if (importLines.length !== 3
  || !/^import \{ PAID_TIERS, ASSISTANCE_ID_PATTERN \} from '\.\.\/claim\/claim-cta-rules\.mjs';$/.test(importLines[0])
  || !/^import \{ CLAIM_ID_PATTERN \} from '\.\.\/claim\/direct-download-rules\.mjs';$/.test(importLines[1])
  || !/^import \{ ORDER_ID_PATTERN, ORDER_ROOT_FIELDS \} from '\.\.\/events\/lifecycle-events-rules\.mjs';$/.test(importLines[2])) {
  fail('the rules module must import exactly the sibling contracts\' own vocabularies: the CTA\'s paid tiers and assistance pattern, the direct-download claim pattern, the events order pattern and root fields — and nothing else');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'acceptServiceOrder', 'checkConsultationTransition', 'checkOrderUpdate',
  'checkPriceHistory', 'checkServiceOfferPrice', 'projectServicePurchase',
  'recordConsultation', 'recordPaymentTransaction', 'recordServiceOrder',
  'recordServiceRequest'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'CONSULTATION_FIELDS', 'CONSULTATION_ID_PATTERN', 'CONSULTATION_STATUSES',
  'CONSULTATION_TRANSITIONS', 'FULFILMENT_STATUS_TRANSITIONS',
  'FULFILMENT_STATUS_VALUES', 'ORDERS_RULES_VERSION', 'ORDER_STATUS_TRANSITIONS',
  'ORDER_STATUS_VALUES', 'PAYMENT_STATUS_TRANSITIONS', 'PAYMENT_STATUS_VALUES',
  'PAYMENT_TRANSACTION_FIELDS', 'PRICE_HISTORY_FIELDS', 'REFUSAL_CODES',
  'SERVICE_ORDER_FIELDS', 'SERVICE_REQUEST_FIELDS', 'SERVICE_REQUEST_ID_PATTERN',
  'TRANSACTION_ID_PATTERN'
])) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of [...exportedFunctions, ...exportedConstants]) {
  if (/(charge|checkout|stripe|paypal|billing|refund|card_|_card)/i.test(name)) {
    fail('no charge-, checkout- or provider-shaped export may exist in the module surface: ' + name);
  }
  if (/\b(fetch|send|post|deliver|notify)\b/i.test(name)) {
    fail('no transport-shaped export may exist in the module surface: ' + name);
  }
}

// The canonical story passes its own rules, end to end on one clock:
// the ask, the talk, the request, the offer, the payment, the
// fulfilment — and the purchase projects the events fixture's own root.
if (!recordServiceRequest(canonical.service_request).ok) {
  fail('the canonical service request refuses its own check: ' + recordServiceRequest(canonical.service_request).refusal);
}
for (const name of ['consultation_requested', 'consultation_scheduled', 'consultation_held']) {
  if (!recordConsultation(canonical[name]).ok) {
    fail('the canonical consultation ' + name + ' refuses its own check');
  }
}
if (!checkConsultationTransition(canonical.consultation_requested, canonical.consultation_scheduled).ok
  || !checkConsultationTransition(canonical.consultation_scheduled, canonical.consultation_held).ok) {
  fail('the canonical consultation story must walk the frozen table in order');
}
for (const name of ['order_open', 'order_paid', 'order_in_progress', 'order_delivered']) {
  if (!recordServiceOrder(canonical[name]).ok) {
    fail('the canonical order snapshot ' + name + ' refuses its own check');
  }
}
// The claim the birth gate resolves is the events fixture's own claim.
if (JSON.stringify(fixture.acceptance_records.claims) !== JSON.stringify([events.canonical.claim])) {
  fail('the acceptance claim log must be the lifecycle events fixture\'s own canonical claim');
}
const canonicalRecords = { claims: fixture.acceptance_records.claims, requests: [canonical.service_request] };
const acceptance = acceptServiceOrder(canonical.order_open, canonical.price_history, canonicalRecords);
if (!acceptance.ok) {
  fail('the canonical order must be born through the acceptance gate: ' + acceptance.refusal);
}
if (!recordPaymentTransaction(canonical.transaction).ok) {
  fail('the canonical transaction refuses its own check');
}
if (!checkOrderUpdate(canonical.order_open, canonical.order_paid, canonical.transaction, canonical.price_history).ok
  || !checkOrderUpdate(canonical.order_paid, canonical.order_in_progress).ok
  || !checkOrderUpdate(canonical.order_in_progress, canonical.order_delivered).ok) {
  fail('the canonical order story must walk its three manual tracks in order');
}
if (!checkPriceHistory(canonical.price_history).ok) {
  fail('the canonical price history refuses its own check');
}
const attribution = checkServiceOfferPrice(canonical.order_open, canonical.price_history);
if (!attribution.ok) {
  fail('the canonical order must attribute to its own history: ' + attribution.refusal);
}
if (attribution.row.price_usd !== 99) {
  fail('the canonical attribution must resolve the $99 row in force at acceptance, not the superseded $129 row');
}
// The money path's regression teeth, hard-coded beside the canonical
// story so the findings stay rehearsed even if a fixture case is ever
// dropped: a typed-in price is never born, never paid, never
// projected; and a doctored copy of the frozen transaction under its
// own id, moment shifted one second earlier, cannot move the reported
// paid instant.
if (acceptServiceOrder({ ...canonical.order_open, claim_ref: 'claim_0000000000000000000a' },
  canonical.price_history, canonicalRecords).refusal !== 'order_reference_unresolved') {
  fail('an order naming a claim that does not exist must refuse order_reference_unresolved');
}
// A later price row, even one effective at the accepted instant, never
// unpays or unprojects an order already accepted.
if (!checkOrderUpdate(canonical.order_open, canonical.order_paid, canonical.transaction,
  fixture.repriced_price_history).ok
  || !projectServicePurchase(canonical.order_paid, canonical.transaction, fixture.repriced_price_history).ok) {
  fail('a retroactive price row must not invalidate an accepted order\'s paid transition or projection');
}
if (acceptServiceOrder(fixture.twins.typed_price_order_open, canonical.price_history, canonicalRecords).ok
  || checkOrderUpdate(fixture.twins.typed_price_order_open, fixture.twins.typed_price_order_paid,
    fixture.twins.typed_price_transaction, canonical.price_history).ok
  || projectServicePurchase(fixture.twins.typed_price_order_paid, fixture.twins.typed_price_transaction,
    canonical.price_history).ok) {
  fail('a typed-in price must refuse acceptance, the paid transition and the projection alike');
}
const doctoredMoment = { ...canonical.transaction, paid_at: '2026-12-02T18:19:59.000Z' };
if (projectServicePurchase(canonical.order_paid, doctoredMoment, canonical.price_history).ok) {
  fail('a doctored copy under the frozen id with a shifted moment must refuse the projection');
}
const projection = projectServicePurchase(canonical.order_paid, canonical.transaction, canonical.price_history);
if (!projection.ok) {
  fail('the canonical purchase projection refuses its own check: ' + projection.refusal);
}
if (JSON.stringify(projection.root) !== JSON.stringify(canonical.purchase_root)) {
  fail('the canonical projection must reproduce the fixture\'s own frozen root');
}
if (JSON.stringify(projection.root) !== JSON.stringify(events.canonical.order)) {
  fail('the canonical projection must be the lifecycle events fixture\'s own canonical purchase root, field for field');
}
const emission = projectEvent({ type: 'service.purchased', order: projection.root });
if (!emission.ok) {
  fail('the events contract\'s own emission gate refused the canonical projection: ' + emission.refusal);
}
if (JSON.stringify(emission.event) !== JSON.stringify(eventsPurchasedEvent)) {
  fail('the canonical projection must project the events fixture\'s own canonical service.purchased event, id included');
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const stableStringify = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
};
const resolveRecord = (value, defaultKey) => {
  if (typeof value !== 'string') return value;
  if (value === 'canonical') {
    if (!(defaultKey in canonical)) fail('no canonical default record: ' + defaultKey);
    return canonical[defaultKey];
  }
  const record = canonical[value] ?? fixture.twins[value];
  if (!record) fail('unknown record reference: ' + value);
  return record;
};
const resolveTransaction = (value) => resolveRecord(value, 'transaction');
const resolveOrder = (value) => resolveRecord(value, 'order_open');
const resolveHistory = (value) => {
  if (typeof value !== 'string') return value;
  if (value === 'repriced') return fixture.repriced_price_history;
  if (value !== 'canonical') fail('unknown history reference: ' + value);
  return canonical.price_history;
};
// The workspace's own claim and request logs the birth gate resolves
// references against; request entries may name fixture records.
const resolveRecords = (value) => ({
  claims: value.claims,
  requests: value.requests.map((r) => resolveRecord(r))
});
const acceptanceRecords = resolveRecords(fixture.acceptance_records);
const firedRefusals = new Set();
const okConsultationStatuses = new Set();
const okConsultationPairs = new Set();
const okOrderStatuses = new Set();
const okPaymentStatuses = new Set();
const okFulfilmentStatuses = new Set();
const okOrderPairs = { order_status: new Set(), payment_status: new Set(), fulfilment_status: new Set() };
const okRequestServices = new Set();
const okOrderServices = new Set();
const okProjectionServices = new Set();
const requireMarked = (c, tableName) => {
  if (c.seed_story !== true && c.hypothetical !== true) {
    fail((tableName || 'case') + ' must be marked seed_story or hypothetical: ' + (c.name || '(unnamed)'));
  }
  if (typeof c.note !== 'string' || !c.note) {
    fail((tableName || 'case') + ' must carry a note: ' + (c.name || '(unnamed)'));
  }
};
const expectRefusal = (verdict, c, tableName) => {
  if (verdict.ok) fail((c.name || tableName) + ': expected refusal ' + c.expected_refusal + ', got a pass');
  if (verdict.refusal !== c.expected_refusal) {
    fail((c.name || tableName) + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
  }
  if (!REFUSAL_CODES.includes(verdict.refusal)) {
    fail((c.name || tableName) + ': uncontracted refusal code ' + verdict.refusal);
  }
  firedRefusals.add(verdict.refusal);
};

const runServiceRequestCase = (c) => {
  requireMarked(c, 'service request case');
  return recordServiceRequest(resolveRecord(c.record, 'service_request'));
};
const runConsultationRecordCase = (c) => {
  requireMarked(c, 'consultation record case');
  return recordConsultation(resolveRecord(c.record, 'consultation_requested'));
};
const runConsultationTransitionCase = (c) => {
  requireMarked(c, 'consultation transition case');
  return checkConsultationTransition(resolveRecord(c.previous), resolveRecord(c.next));
};
const runOrderRecordCase = (c) => {
  requireMarked(c, 'order record case');
  return recordServiceOrder(resolveOrder(c.order));
};
const historyArg = (c) => (c.history === undefined ? null : resolveHistory(c.history));
const runOrderAcceptanceCase = (c) => {
  requireMarked(c, 'order acceptance case');
  const records = c.records === undefined ? acceptanceRecords : resolveRecords(c.records);
  return acceptServiceOrder(resolveOrder(c.order), historyArg(c), records);
};
const runOrderUpdateCase = (c) => {
  requireMarked(c, 'order update case');
  const previous = resolveOrder(c.previous);
  const next = resolveOrder(c.next);
  const transaction = c.transaction === undefined ? null : resolveTransaction(c.transaction);
  return { verdict: checkOrderUpdate(previous, next, transaction, historyArg(c)), previous, next };
};
const runPaymentTransactionCase = (c) => {
  requireMarked(c, 'payment transaction case');
  return recordPaymentTransaction(resolveRecord(c.record, 'transaction'));
};
const runPriceHistoryCase = (c) => {
  requireMarked(c, 'price history case');
  return checkPriceHistory(resolveHistory(c.history));
};
const runPriceAttributionCase = (c) => {
  requireMarked(c, 'price attribution case');
  return checkServiceOfferPrice(resolveOrder(c.order), resolveHistory(c.history));
};
const runProjectionCase = (c) => {
  requireMarked(c, 'projection case');
  return projectServicePurchase(resolveOrder(c.order), resolveTransaction(c.transaction), historyArg(c));
};
const tables = [
  [fixture.service_request_cases, runServiceRequestCase, 'service request'],
  [fixture.consultation_record_cases, runConsultationRecordCase, 'consultation record'],
  [fixture.consultation_transition_cases, runConsultationTransitionCase, 'consultation transition'],
  [fixture.order_record_cases, runOrderRecordCase, 'order record'],
  [fixture.order_acceptance_cases, runOrderAcceptanceCase, 'order acceptance'],
  [fixture.order_update_cases, runOrderUpdateCase, 'order update'],
  [fixture.payment_transaction_cases, runPaymentTransactionCase, 'payment transaction'],
  [fixture.price_history_cases, runPriceHistoryCase, 'price history'],
  [fixture.price_attribution_cases, runPriceAttributionCase, 'price attribution'],
  [fixture.projection_cases, runProjectionCase, 'projection']
];

const outputs = [];
const okCounts = {};
for (const [cases, run, label] of tables) {
  okCounts[label] = 0;
  for (const c of cases) {
    const outcome = run(c);
    const verdict = outcome.verdict ?? outcome;
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      okCounts[label] += 1;
      if (label === 'service request') {
        okRequestServices.add(resolveRecord(c.record, 'service_request').service);
        if (c.expected_record
          && stableStringify(verdict.record) !== stableStringify(c.expected_record)) {
          fail((c.name || 'service request case') + ': record mismatch:\n'
            + '  produced: ' + stableStringify(verdict.record) + '\n'
            + '  expected: ' + stableStringify(c.expected_record));
        }
      }
      if (label === 'consultation record') {
        okConsultationStatuses.add(resolveRecord(c.record, 'consultation_requested').status);
      }
      if (label === 'consultation transition') {
        const previous = resolveRecord(c.previous);
        const next = resolveRecord(c.next);
        okConsultationStatuses.add(previous.status);
        okConsultationStatuses.add(next.status);
        okConsultationPairs.add(previous.status + '→' + next.status);
      }
      if (label === 'order record') {
        const order = resolveOrder(c.order);
        okOrderStatuses.add(order.order_status);
        okPaymentStatuses.add(order.payment_status);
        okFulfilmentStatuses.add(order.fulfilment_status);
        okOrderServices.add(order.service);
        if (c.expected_order) {
          const expectedOrder = resolveOrder(c.expected_order);
          if (stableStringify(verdict.order) !== stableStringify(expectedOrder)) {
            fail((c.name || 'order record case') + ': order mismatch:\n'
              + '  produced: ' + stableStringify(verdict.order) + '\n'
              + '  expected: ' + stableStringify(expectedOrder));
          }
        }
      }
      if (label === 'order acceptance') {
        const order = resolveOrder(c.order);
        okOrderStatuses.add(order.order_status);
        okPaymentStatuses.add(order.payment_status);
        okFulfilmentStatuses.add(order.fulfilment_status);
        okOrderServices.add(order.service);
        if (c.expected_order) {
          const expectedOrder = resolveOrder(c.expected_order);
          if (stableStringify(verdict.order) !== stableStringify(expectedOrder)) {
            fail((c.name || 'order acceptance case') + ': order mismatch:\n'
              + '  produced: ' + stableStringify(verdict.order) + '\n'
              + '  expected: ' + stableStringify(expectedOrder));
          }
        }
      }
      if (label === 'order update') {
        for (const status of [outcome.previous.order_status, outcome.next.order_status]) okOrderStatuses.add(status);
        for (const status of [outcome.previous.payment_status, outcome.next.payment_status]) okPaymentStatuses.add(status);
        for (const status of [outcome.previous.fulfilment_status, outcome.next.fulfilment_status]) okFulfilmentStatuses.add(status);
        for (const track of Object.keys(okOrderPairs)) {
          if (outcome.previous[track] !== outcome.next[track]) {
            okOrderPairs[track].add(outcome.previous[track] + '→' + outcome.next[track]);
          }
        }
        if (c.expected_order) {
          const expectedOrder = resolveOrder(c.expected_order);
          if (stableStringify(verdict.order) !== stableStringify(expectedOrder)) {
            fail((c.name || 'order update case') + ': order mismatch:\n'
              + '  produced: ' + stableStringify(verdict.order) + '\n'
              + '  expected: ' + stableStringify(expectedOrder));
          }
        }
      }
      if (label === 'payment transaction') {
        if (c.expected_record
          && stableStringify(verdict.record) !== stableStringify(c.expected_record)) {
          fail((c.name || 'payment transaction case') + ': record mismatch:\n'
            + '  produced: ' + stableStringify(verdict.record) + '\n'
            + '  expected: ' + stableStringify(c.expected_record));
        }
      }
      if (label === 'price attribution') {
        if (c.expected_row
          && stableStringify(verdict.row) !== stableStringify(c.expected_row)) {
          fail((c.name || 'price attribution case') + ': row mismatch:\n'
            + '  produced: ' + stableStringify(verdict.row) + '\n'
            + '  expected: ' + stableStringify(c.expected_row));
        }
      }
      if (label === 'projection') {
        okProjectionServices.add(resolveOrder(c.order).service);
        if (c.expected_root
          && stableStringify(verdict.root) !== stableStringify(c.expected_root)) {
          fail((c.name || 'projection case') + ': root mismatch:\n'
            + '  produced: ' + stableStringify(verdict.root) + '\n'
            + '  expected: ' + stableStringify(c.expected_root));
        }
      }
    } else {
      expectRefusal(verdict, c, label + ' case');
    }
    outputs.push(stableStringify(verdict));
  }
}

// 4. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run] of tables) {
  for (const c of cases) {
    const outcome = run(c);
    secondPass.push(stableStringify(outcome.verdict ?? outcome));
  }
}
for (let index = 0; index < outputs.length; index += 1) {
  if (outputs[index] !== secondPass[index]) {
    fail('case ' + index + ' is not replay-stable across two identical passes');
  }
}

// 5. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary the
// contract must not carry.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unshownConsultationStatuses = CONSULTATION_STATUSES.filter((status) => !okConsultationStatuses.has(status));
if (unshownConsultationStatuses.length > 0) {
  fail('consultation statuses never shown in an ok case: ' + unshownConsultationStatuses.join(', '));
}
const unwalkedConsultationPairs = [];
for (const [from, tos] of Object.entries(CONSULTATION_TRANSITIONS)) {
  for (const to of tos) {
    if (!okConsultationPairs.has(from + '→' + to)) unwalkedConsultationPairs.push(from + '→' + to);
  }
}
if (unwalkedConsultationPairs.length > 0) {
  fail('consultation transitions never walked in an ok case: ' + unwalkedConsultationPairs.join(', '));
}
const unshownOrderStatuses = ORDER_STATUS_VALUES.filter((status) => !okOrderStatuses.has(status));
if (unshownOrderStatuses.length > 0) {
  fail('order statuses never shown in an ok case: ' + unshownOrderStatuses.join(', '));
}
const unshownPaymentStatuses = PAYMENT_STATUS_VALUES.filter((status) => !okPaymentStatuses.has(status));
if (unshownPaymentStatuses.length > 0) {
  fail('payment statuses never shown in an ok case: ' + unshownPaymentStatuses.join(', '));
}
const unshownFulfilmentStatuses = FULFILMENT_STATUS_VALUES.filter((status) => !okFulfilmentStatuses.has(status));
if (unshownFulfilmentStatuses.length > 0) {
  fail('fulfilment statuses never shown in an ok case: ' + unshownFulfilmentStatuses.join(', '));
}
const trackTables = {
  order_status: ORDER_STATUS_TRANSITIONS,
  payment_status: PAYMENT_STATUS_TRANSITIONS,
  fulfilment_status: FULFILMENT_STATUS_TRANSITIONS
};
const unwalkedOrderPairs = [];
for (const [track, table] of Object.entries(trackTables)) {
  for (const [from, tos] of Object.entries(table)) {
    for (const to of tos) {
      if (!okOrderPairs[track].has(from + '→' + to)) unwalkedOrderPairs.push(track + ': ' + from + '→' + to);
    }
  }
}
if (unwalkedOrderPairs.length > 0) {
  fail('order track transitions never walked in an ok case: ' + unwalkedOrderPairs.join(', '));
}
const unrequestedServices = PAID_TIERS.filter((tier) => !okRequestServices.has(tier));
if (unrequestedServices.length > 0) fail('paid kinds never requested in an ok case: ' + unrequestedServices.join(', '));
const unorderedServices = PAID_TIERS.filter((tier) => !okOrderServices.has(tier));
if (unorderedServices.length > 0) fail('paid kinds never ordered in an ok case: ' + unorderedServices.join(', '));
const unprojectedServices = PAID_TIERS.filter((tier) => !okProjectionServices.has(tier));
if (unprojectedServices.length > 0) fail('paid kinds never projected in an ok case: ' + unprojectedServices.join(', '));

console.log('PASS: ' + okCounts['service request'] + ' service request(s) recorded — guided and done-for-you intents, standalone included ('
  + (fixture.service_request_cases.length - okCounts['service request']) + ' refused, prices and checkout urls rejected on the intent side), '
  + okCounts['consultation record'] + ' consultation record(s) and ' + okCounts['consultation transition'] + ' transition(s) walking requested → scheduled → held with cancelled and declined rehearsed ('
  + (fixture.consultation_record_cases.length - okCounts['consultation record']) + ' records and '
  + (fixture.consultation_transition_cases.length - okCounts['consultation transition']) + ' transitions refused — notes, prices, skipped steps, no-ops and terminal exits included), '
  + okCounts['order record'] + ' order snapshot(s) at frozen accepted prices ('
  + (fixture.order_record_cases.length - okCounts['order record']) + ' refused — checkout urls, unknown statuses, free-riding orders and half-bound paid snapshots included), '
  + okCounts['order acceptance'] + ' order(s) born through the acceptance gate, attributed to the workspace\'s own configuration before the first snapshot exists ('
  + (fixture.order_acceptance_cases.length - okCounts['order acceptance']) + ' refused — typed-in prices, mid-life snapshots, clockless births and missing histories included), '
  + okCounts['order update'] + ' manual order update(s) moving one track at a time across order, payment and fulfilment ('
  + (fixture.order_update_cases.length - okCounts['order update']) + ' refused — the intent-marked-paid sin, typed-in prices on the money path, cross-order and substituted transactions, amount mismatches, shifted frozen moments, early money, late entries, tampering and multi-track updates included), '
  + okCounts['payment transaction'] + ' payment transaction(s) recorded by a named operator, their paid moments kept distinct from their entries ('
  + (fixture.payment_transaction_cases.length - okCounts['payment transaction']) + ' refused — url references, providers, cards and money after its own entry rejected), '
  + okCounts['price history'] + ' price histor(y/ies) with ' + okCounts['price attribution'] + ' attributed order(s) ('
  + (fixture.price_history_cases.length - okCounts['price history']) + ' and '
  + (fixture.price_attribution_cases.length - okCounts['price attribution']) + ' refused — conflicts, free rows and unattributable prices included), '
  + okCounts['projection'] + ' purchase projection(s) from the money side only, every fact a frozen fact ('
  + (fixture.projection_cases.length - okCounts['projection']) + ' refused — unpaid orders, unattributed orders, substituted transactions, shifted moments, early money and late entries projecting nothing), the canonical root reproducing the lifecycle events fixture\'s own canonical purchase and its own emission gate accepting it, all '
  + REFUSAL_CODES.length + ' refusal codes, ' + CONSULTATION_STATUSES.length + ' consultation statuses with all '
  + Object.values(CONSULTATION_TRANSITIONS).flat().length + ' transitions, and every order, payment and fulfilment status and transition rehearsed across 2 identical passes; the module surface imports only the sibling contracts\' own vocabularies and cannot charge, checkout or collect anything');
