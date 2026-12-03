import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LIFECYCLE_EVENT_RULES_VERSION,
  LIFECYCLE_EVENT_TYPES,
  LE_EMITTER_TYPES,
  LO_EMITTER_TYPES,
  DIRECTION_BY_TYPE,
  DELIVERY_DIRECTIONS,
  EVENT_KIND,
  DELIVERY_KIND,
  DELIVERY_ROUTE,
  DELIVERY_FRESHNESS_SECONDS,
  EVENT_ENVELOPE_FIELDS,
  CONTEXT_FIELDS_BY_TYPE,
  CLAIM_ROOT_FIELDS,
  DELIVERY_EVIDENCE_FIELDS,
  DELIVERY_EVIDENCE_VIAS,
  CONSUMED_EXCHANGE_BINDING_FIELDS,
  ORDER_ROOT_FIELDS,
  ORDER_ID_PATTERN,
  LAUNCH_ROOT_FIELDS,
  DELIVERY_ENVELOPE_FIELDS,
  DELIVERY_CREDENTIAL_FIELDS,
  REFUSAL_CODES,
  projectEvent,
  checkEventRecord,
  authorizeDelivery,
  canonicalDeliveryBytes,
  lifecycleEventId
} from '../src/events/lifecycle-events-rules.mjs';
import { CLAIM_TIERS, PAID_TIERS } from '../src/claim/claim-cta-rules.mjs';

// Freezes the consented lifecycle events contract
// (docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md) against its fictional
// fixture, tests/fixtures/events/lifecycle-events.json. The rules live
// in src/events/lifecycle-events-rules.mjs (pure, offline; its only
// imports are node:crypto's deterministic primitives and the sibling
// contracts' own frozen vocabularies and validators) so the contract
// cannot drift from its rehearsal — the role
// src/claim/lo-import-rules.mjs plays for the fifth M4 bullet. The
// check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the canonical claim
//      is the direct-download fixture's own, the verification record is
//      the owner-verification fixture's own, the assistance record is
//      the claim-cta fixture's own canonical case, the consumed
//      exchange binding is the claim-exchange fixture's own canonical
//      exchange record's values, the staged import, the approval and
//      the authorized launch are the lo-import fixture's own, and the
//      whole funnel is one story on one clock — verified before the
//      claim, delivered, onboarded, imported, approved, published,
//      asked and purchased in that order,
//   3. verifies the milestone's own teeth: the seven dotted names are
//      exactly the five owning contracts' deferral lines' own names;
//      every canonical event id recomputes from its own natural key;
//      every signature in the fixture is a real HMAC-SHA256 under a
//      named rehearsal key over the module's own canonical bytes —
//      except the one deliberately tampered digit; and no frozen
//      allowlist carries a url-, channel-, account- or
//      credential-shaped field,
//   4. asserts the owning documents still carry their boundary lines:
//      the five deferrals that named this workstream and their
//      confirm-the-mapping open points, the handoff contract's own
//      launch-outcome freeze (this vocabulary is its proposed
//      refinement, never its silent deletion), the activity
//      contract's never-identity line and its internal
//      claim-started/completed vocabulary, the ingestion contract's
//      credential discipline, the lifecycle's G6 question, the
//      ownership boundaries' free-claim line and ADR 0003's optional
//      L&O import,
//   5. replays the emission and delivery tables and requires every
//      verdict to reproduce exactly — the manual door's unbound
//      moment crosses nothing, an unverified, unchosen or undelivered
//      claim completes nothing, a free order is not a purchase, a
//      cross-workspace or cross-direction credential delivers
//      nothing, a tampered signature, id or record refuses, a replay
//      past its window is stale, and a fresh retry answers idempotent
//      with the original acceptance's own instant,
//   6. verifies the module's surface: exactly the frozen imports and
//      exports, and no fetch-, send- or delivery-shaped export — the
//      module decides, the runtime delivers,
//   7. requires every frozen refusal code, all seven types, both
//      directions, both delivery doors and both paid kinds to be
//      rehearsed, so no dead vocabulary can accrete, and replays every
//      table a second time requiring byte-identical output.
// A fixture change fails the pin until it is updated deliberately with
// the full fixture diff in the pull request (AGENTS.md freeze policy;
// never re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal — the milestone's own "mock initially"
// posture. A green run says nothing about L&O's live counter, a
// provisioned key, a live ledger, or a delivered webhook; actual L&O
// support is the contract's open point 1 and per-deploy evidence is
// G7's job — and it contacts nobody, provisions nothing and publishes
// nothing.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'events', 'lifecycle-events.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const handoffFixturePath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'claim-handoff.json');
const ovFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'owner-verification.json');
const ddFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'direct-download.json');
const ctaFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'claim-cta.json');
const exchangeFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'claim-exchange.json');
const loFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'lo-import.json');
const ctaDocPath = path.join(root, 'docs', 'contracts', 'CLAIM-CTA-AND-TIER-OFFERS.md');
const ovDocPath = path.join(root, 'docs', 'contracts', 'OWNER-VERIFICATION-AND-CLAIM-BINDING.md');
const exchangeDocPath = path.join(root, 'docs', 'contracts', 'VERSIONED-CLAIM-EXCHANGE.md');
const ddDocPath = path.join(root, 'docs', 'contracts', 'DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md');
const loDocPath = path.join(root, 'docs', 'contracts', 'LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md');
const handoffDocPath = path.join(root, 'docs', 'contracts', 'SITE-BUNDLE-AND-CLAIM-HANDOFF.md');
const activityDocPath = path.join(root, 'docs', 'contracts', 'PREVIEW-ACTIVITY-EVENTS.md');
const ingestionDocPath = path.join(root, 'docs', 'contracts', 'N8N-INGESTION-AND-CUTOVER.md');
const lifecycleDocPath = path.join(root, 'docs', 'architecture', 'LIFECYCLE-AND-REVIEW-GATES.md');
const ownershipDocPath = path.join(root, 'docs', 'architecture', 'OWNERSHIP-BOUNDARIES.md');
const adrPath = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const modulePath = path.join(root, 'src', 'events', 'lifecycle-events-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change
// fails this line until the pin is updated deliberately (AGENTS.md
// freeze policy).
const FIXTURE_SHA256 = 'e7071f7b9d8ce13f2737c8ea67ce957babc9ac0990109bd5f651526d832a4ae5';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const handoffFixture = JSON.parse(fs.readFileSync(handoffFixturePath, 'utf8'));
const ovFixture = JSON.parse(fs.readFileSync(ovFixturePath, 'utf8'));
const ddFixture = JSON.parse(fs.readFileSync(ddFixturePath, 'utf8'));
const ctaFixture = JSON.parse(fs.readFileSync(ctaFixturePath, 'utf8'));
const exchangeFixture = JSON.parse(fs.readFileSync(exchangeFixturePath, 'utf8'));
const loFixture = JSON.parse(fs.readFileSync(loFixturePath, 'utf8'));
const ticket = handoffFixture.ticket.claims;
const canonical = fixture.canonical;
const eventsByType = Object.fromEntries(canonical.expected_events.map((e) => [e.type, e]));

const stableStringify = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
};
const docIncludes = (text, marker) =>
  text.replace(/\s+/g, ' ').includes(marker.replace(/\s+/g, ' '));

// Frozen contract constants (CONSENTED-LIFECYCLE-EVENTS §1–§3).
if (LIFECYCLE_EVENT_RULES_VERSION !== 1) fail('LIFECYCLE_EVENT_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(LIFECYCLE_EVENT_TYPES) !== JSON.stringify([
  'claim.completed', 'site.imported', 'onboarding.started',
  'assistance.requested', 'launch.approved', 'site.published', 'service.purchased'
])) fail('LIFECYCLE_EVENT_TYPES drifted from the milestone\'s own seven names, in the milestone\'s own order');
if (JSON.stringify(LE_EMITTER_TYPES.sort()) !== JSON.stringify(['assistance.requested', 'claim.completed', 'service.purchased'].sort())
  || JSON.stringify(LO_EMITTER_TYPES.sort()) !== JSON.stringify(['launch.approved', 'onboarding.started', 'site.imported', 'site.published'].sort())
  || JSON.stringify([...LE_EMITTER_TYPES, ...LO_EMITTER_TYPES].sort()) !== JSON.stringify([...LIFECYCLE_EVENT_TYPES].sort())) {
  fail('the emission sides must partition the seven types exactly');
}
if (JSON.stringify(DELIVERY_DIRECTIONS) !== JSON.stringify(['lead-engine-to-lo', 'lo-to-lead-engine'])) {
  fail('DELIVERY_DIRECTIONS drifted from the frozen two');
}
for (const type of LIFECYCLE_EVENT_TYPES) {
  if (!DELIVERY_DIRECTIONS.includes(DIRECTION_BY_TYPE[type])) {
    fail('every type must carry a frozen direction: ' + type);
  }
  if ((LE_EMITTER_TYPES.includes(type) && DIRECTION_BY_TYPE[type] !== 'lead-engine-to-lo')
    || (LO_EMITTER_TYPES.includes(type) && DIRECTION_BY_TYPE[type] !== 'lo-to-lead-engine')) {
    fail('a type\'s direction must match its emitter side: ' + type);
  }
}
if (EVENT_KIND !== 'lifecycle-event-record' || DELIVERY_KIND !== 'lifecycle-event-delivery') {
  fail('the record and delivery kinds drifted from the frozen literals');
}
if (DELIVERY_ROUTE !== '/v1/lifecycle-events/deliver') {
  fail('DELIVERY_ROUTE drifted from the frozen POST-only counter literal');
}
if (DELIVERY_FRESHNESS_SECONDS !== 600) {
  fail('DELIVERY_FRESHNESS_SECONDS drifted from the frozen replay window');
}
if (JSON.stringify(EVENT_ENVELOPE_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'event_id', 'type', 'workspace_id', 'occurred_at'
])) fail('EVENT_ENVELOPE_FIELDS drifted from the frozen envelope allowlist');
if (stableStringify(CONTEXT_FIELDS_BY_TYPE) !== stableStringify({
  'claim.completed': ['claim_ref', 'tier'],
  'site.imported': ['claim_ref', 'bundle_sha256'],
  'onboarding.started': ['claim_ref', 'bundle_sha256'],
  'assistance.requested': ['assistance_ref', 'claim_ref'],
  'launch.approved': ['claim_ref', 'bundle_sha256'],
  'site.published': ['claim_ref', 'bundle_sha256'],
  'service.purchased': ['claim_ref', 'service']
})) fail('CONTEXT_FIELDS_BY_TYPE drifted from the frozen per-type context allowlists');
if (JSON.stringify(CLAIM_ROOT_FIELDS) !== JSON.stringify([
  'claim_id', 'workspace_id', 'lead_ref', 'owner_ref', 'tier',
  'artifact_id', 'bundle_sha256', 'iat', 'exp', 'state'
])) fail('CLAIM_ROOT_FIELDS drifted from the canonical claim record\'s own field set');
if (JSON.stringify(DELIVERY_EVIDENCE_FIELDS) !== JSON.stringify([
  'kind', 'claim_id', 'workspace_id', 'bundle_sha256', 'via', 'delivered_at'
])) fail('DELIVERY_EVIDENCE_FIELDS drifted from the frozen delivery-evidence allowlist');
if (JSON.stringify(DELIVERY_EVIDENCE_VIAS) !== JSON.stringify(['direct_download', 'exchange_delivery'])) {
  fail('DELIVERY_EVIDENCE_VIAS drifted from the two frozen delivery doors');
}
if (JSON.stringify(CONSUMED_EXCHANGE_BINDING_FIELDS) !== JSON.stringify([
  'kind', 'exchange_id', 'claim_id', 'workspace_id', 'artifact_id', 'bundle_sha256'
])) fail('CONSUMED_EXCHANGE_BINDING_FIELDS drifted from the frozen binding allowlist');
if (!ORDER_ID_PATTERN.test('ord_5e7a2c9b4d1f8a3e6b0c') || ORDER_ID_PATTERN.test('ord_short')
  || ORDER_ID_PATTERN.test('5e7a2c9b4d1f8a3e6b0c')) {
  fail('ORDER_ID_PATTERN must be the ord_<20 lowercase hex> pattern');
}
if (JSON.stringify(ORDER_ROOT_FIELDS) !== JSON.stringify([
  'kind', 'order_id', 'workspace_id', 'claim_ref', 'service', 'purchased_at'
])) fail('ORDER_ROOT_FIELDS drifted from the frozen order projection allowlist');
if (JSON.stringify(LAUNCH_ROOT_FIELDS) !== JSON.stringify(['v', 'kind', 'bundle_sha256'])) {
  fail('LAUNCH_ROOT_FIELDS drifted from the L&O import contract\'s own launch projection field set');
}
if (JSON.stringify(DELIVERY_ENVELOPE_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'event', 'delivered_at', 'signature'
])) fail('DELIVERY_ENVELOPE_FIELDS drifted from the frozen delivery envelope allowlist');
if (JSON.stringify(DELIVERY_CREDENTIAL_FIELDS) !== JSON.stringify(['direction', 'workspace_id', 'key'])) {
  fail('DELIVERY_CREDENTIAL_FIELDS drifted from the frozen credential allowlist');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'event_type_unknown', 'event_root_malformed',
  'claim_unverified', 'claim_tier_unchosen', 'claim_undelivered',
  'event_unbound', 'event_content_mismatch', 'service_not_paid',
  'event_record_malformed', 'event_record_overprivileged',
  'delivery_route_forbidden', 'delivery_malformed', 'delivery_overprivileged',
  'delivery_unauthenticated', 'delivery_direction_mismatch', 'delivery_stale'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// The minimize-data teeth, asserted structurally over the frozen
// allowlists themselves: no field of any shape this contract freezes
// can name a place to fetch from, a channel, an account, a repository,
// a session or a credential — the milestone's "minimal data, referral
// IDs, no provider credentials" is the field sets themselves.
for (const [name, allowlist] of [
  ['EVENT_ENVELOPE_FIELDS', EVENT_ENVELOPE_FIELDS],
  ['CLAIM_ROOT_FIELDS', CLAIM_ROOT_FIELDS],
  ['DELIVERY_EVIDENCE_FIELDS', DELIVERY_EVIDENCE_FIELDS],
  ['CONSUMED_EXCHANGE_BINDING_FIELDS', CONSUMED_EXCHANGE_BINDING_FIELDS],
  ['ORDER_ROOT_FIELDS', ORDER_ROOT_FIELDS],
  ['LAUNCH_ROOT_FIELDS', LAUNCH_ROOT_FIELDS],
  ['DELIVERY_ENVELOPE_FIELDS', DELIVERY_ENVELOPE_FIELDS],
  ['DELIVERY_CREDENTIAL_FIELDS', DELIVERY_CREDENTIAL_FIELDS]
]) {
  for (const field of allowlist) {
    if (/(url|uri|href|link|address|email|phone|channel|session|cookie|repo|account|deploy|credential|token|secret)/i.test(field)) {
      fail(name + ' must never carry a url-, channel-, account- or credential-shaped field: ' + field);
    }
  }
}
for (const type of Object.keys(CONTEXT_FIELDS_BY_TYPE)) {
  for (const field of CONTEXT_FIELDS_BY_TYPE[type]) {
    if (/(url|uri|href|link|address|email|phone|channel|session|cookie|repo|account|deploy|credential|token|secret|price)/i.test(field)) {
      fail('the context of ' + type + ' must never carry an identity-, grant- or price-shaped field: ' + field);
    }
  }
}

// 1. Fixture envelope. The workspace is the claim family's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'lifecycle-events-fixture') fail('fixture.kind must be lifecycle-events-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
for (const keyName of ['key_lead_engine_to_lo', 'key_lo_to_lead_engine', 'key_not_provisioned']) {
  if (!/^[0-9a-f]{64}$/.test(fixture.rehearsal[keyName] ?? '')) {
    fail('rehearsal key ' + keyName + ' must be a fictional 64-hex constant');
  }
}

// 2. Cross-reads: every canonical root is the owning fixture's own,
// and the funnel is one story on one clock.
if (stableStringify(canonical.verification) !== stableStringify(ovFixture.canonical.verification)) {
  fail('the canonical verification record must be the owner-verification fixture\'s own, field for field');
}
if (stableStringify(canonical.claim) !== stableStringify(ddFixture.canonical.claim)) {
  fail('the canonical claim must be the direct-download fixture\'s own tier-carrying claim, field for field');
}
const ctaAssistance = ctaFixture.assistance_cases.find((c) => c.expected === 'ok'
  && c.record.claim_ref === ticket.claim_id);
if (!ctaAssistance) {
  fail('the claim-cta fixture must still carry its canonical linked assistance case');
}
if (stableStringify(canonical.assistance) !== stableStringify(ctaAssistance.record)) {
  fail('the canonical assistance record must be the claim-cta fixture\'s own canonical case, field for field');
}
const exchangeRecord = exchangeFixture.canonical.exchange;
if (canonical.binding.kind !== 'consumed-exchange-binding'
  || canonical.binding.exchange_id !== exchangeRecord.exchange_id
  || canonical.binding.claim_id !== exchangeRecord.claim_id
  || canonical.binding.workspace_id !== exchangeRecord.workspace_id
  || canonical.binding.artifact_id !== exchangeRecord.artifact_id
  || canonical.binding.bundle_sha256 !== exchangeRecord.bundle_sha256) {
  fail('the canonical binding must be the claim-exchange fixture\'s own consumed exchange record\'s values');
}
if (canonical.staged && stableStringify(canonical.staged) !== stableStringify(loFixture.canonical.staged)) {
  fail('the canonical staged import must be the lo-import fixture\'s own, field for field');
}
if (stableStringify(canonical.manual_staged) !== stableStringify(loFixture.canonical.manual_staged)) {
  fail('the canonical manual staged import must be the lo-import fixture\'s own — the fallback door\'s own record');
}
if (stableStringify(canonical.approval) !== stableStringify(loFixture.canonical.approval)) {
  fail('the canonical approval must be the lo-import fixture\'s own canonical act, field for field');
}
if (stableStringify(canonical.launch) !== stableStringify(loFixture.canonical.expected_launch)) {
  fail('the canonical launch must be the lo-import fixture\'s own expected launch projection');
}
if (canonical.delivery_evidence.claim_id !== ticket.claim_id
  || canonical.delivery_evidence.workspace_id !== ticket.workspace_id
  || canonical.delivery_evidence.bundle_sha256 !== ticket.bundle_sha256
  || canonical.delivery_evidence.via !== 'direct_download') {
  fail('the canonical delivery evidence must bind the handoff ticket\'s own claim, workspace and content through the direct download');
}
if (canonical.exchange_delivery_evidence.via !== 'exchange_delivery'
  || Math.floor(Date.parse(canonical.exchange_delivery_evidence.delivered_at) / 1000) !== exchangeRecord.redeemed_at) {
  fail('the exchange door\'s delivery instant must be the claim-exchange fixture\'s own canonical redeemed_at');
}
if (!ORDER_ID_PATTERN.test(canonical.order.order_id)
  || canonical.order.claim_ref !== ticket.claim_id
  || canonical.order.workspace_id !== ticket.workspace_id
  || !PAID_TIERS.includes(canonical.order.service)) {
  fail('the canonical order must bind the ticket\'s own claim in this workspace under a paid kind');
}
// The funnel is one story on one clock: verified before the claim,
// delivered, onboarded, imported, approved, the ask, published, and
// the purchase after it all.
const chain = [
  ['the verification', canonical.verification.completed_at],
  ['the claim delivery', canonical.delivery_evidence.delivered_at],
  ['the onboarding start', canonical.moments.onboarding_started_at],
  ['the staged import', canonical.moments.imported_at],
  ['the explicit approval', canonical.moments.approved_at],
  ['the assistance ask', canonical.assistance.requested_at],
  ['the publication', canonical.moments.published_at],
  ['the purchase', canonical.order.purchased_at]
];
for (let index = 1; index < chain.length; index += 1) {
  if (!(Date.parse(chain[index - 1][1]) < Date.parse(chain[index][1]))) {
    fail('the canonical funnel\'s clock is out of order between ' + chain[index - 1][0] + ' and ' + chain[index][0]);
  }
}

// 3. The canonical events: exactly the seven, each a record this
// contract's own validator admits, each id recomputing from its own
// natural key, each context value cross-read from its root, and the
// whole set pinned to the milestone's own order.
if (canonical.expected_events.map((e) => e.type).join(',') !== LIFECYCLE_EVENT_TYPES.join(',')) {
  fail('the canonical expected events must be the seven types in the milestone\'s own order');
}
for (const event of canonical.expected_events) {
  const verdict = checkEventRecord(event);
  if (!verdict.ok) {
    fail('a canonical event refuses its own record gate: ' + event.type + ' -> ' + verdict.refusal);
  }
  if (event.event_id !== lifecycleEventId(event)) {
    fail('a canonical event id does not recompute from its own natural key: ' + event.type);
  }
  if (event.workspace_id !== manifest.workspace_id) {
    fail('a canonical event must be scoped to the claim family\'s own workspace: ' + event.type);
  }
}
if (eventsByType['claim.completed'].claim_ref !== ticket.claim_id
  || eventsByType['claim.completed'].tier !== canonical.claim.tier
  || eventsByType['claim.completed'].occurred_at !== canonical.delivery_evidence.delivered_at) {
  fail('the canonical claim.completed must project the ticket\'s own claim, the claim\'s own tier, at the delivery\'s own instant');
}
if (eventsByType['assistance.requested'].assistance_ref !== canonical.assistance.assistance_id
  || eventsByType['assistance.requested'].claim_ref !== canonical.assistance.claim_ref
  || eventsByType['assistance.requested'].occurred_at !== canonical.assistance.requested_at) {
  fail('the canonical assistance.requested must project the assistance record\'s own values');
}
if (eventsByType['service.purchased'].claim_ref !== canonical.order.claim_ref
  || eventsByType['service.purchased'].service !== canonical.order.service
  || eventsByType['service.purchased'].occurred_at !== canonical.order.purchased_at) {
  fail('the canonical service.purchased must project the order\'s own values');
}
for (const [type, sourceName] of [
  ['site.imported', 'staged'],
  ['onboarding.started', 'binding'],
  ['launch.approved', 'approval'],
  ['site.published', 'launch']
]) {
  if (eventsByType[type].claim_ref !== canonical.binding.claim_id
    || eventsByType[type].bundle_sha256 !== canonical[sourceName].bundle_sha256) {
    fail('the canonical ' + type + ' must project the consumed exchange\'s own claim and the journey record\'s own content');
  }
}

// The canonical deliveries: real signatures under the named rehearsal
// keys, over the module's own canonical bytes.
const realSignatureKeys = [
  fixture.rehearsal.key_lead_engine_to_lo,
  fixture.rehearsal.key_lo_to_lead_engine,
  fixture.rehearsal.key_not_provisioned
];
const isRealSignature = (envelope) => realSignatureKeys.some((k) =>
  createHmac('sha256', k)
    .update(canonicalDeliveryBytes(envelope.event, envelope.delivered_at), 'utf8')
    .digest('hex') === envelope.signature);
for (const [name, envelope] of [
  ['claim_delivery', canonical.claim_delivery],
  ['retry_delivery', canonical.retry_delivery],
  ['publish_delivery', canonical.publish_delivery]
]) {
  if (stableStringify(envelope.event) !== stableStringify(eventsByType[
    name === 'publish_delivery' ? 'site.published' : 'claim.completed'])) {
    fail('the canonical ' + name + ' must deliver the canonical event of its own type');
  }
  if (!isRealSignature(envelope)) {
    fail('the canonical ' + name + ' signature is not the real HMAC under a named rehearsal key');
  }
}
if (canonical.accepted_ledger_entry.event_id !== eventsByType['claim.completed'].event_id
  || canonical.accepted_ledger_entry.workspace_id !== manifest.workspace_id
  || !Number.isFinite(Date.parse(canonical.accepted_ledger_entry.accepted_at))) {
  fail('the canonical accepted ledger entry must key the canonical claim.completed event in this workspace');
}

// The milestone's own teeth: the seven dotted names are exactly the
// names the owning contracts' deferral lines froze. Each type must
// still be named by the contract that deferred it here.
const deferredTexts = [
  fs.readFileSync(ctaDocPath, 'utf8'),
  fs.readFileSync(ovDocPath, 'utf8'),
  fs.readFileSync(exchangeDocPath, 'utf8'),
  fs.readFileSync(ddDocPath, 'utf8'),
  fs.readFileSync(loDocPath, 'utf8')
].join('\n');
for (const type of LIFECYCLE_EVENT_TYPES) {
  if (!deferredTexts.includes('`' + type + '`')) {
    fail('the owning contracts must still name the deferred event type in their deferral lines: ' + type);
  }
}

// 4. The cross-contract facts, asserted against the owning documents'
// own frozen text — the deferrals this workstream exists to answer,
// the M2 launch-outcome freeze it must not silently delete, and the
// disciplines its credential, notice and funnel mirror.
for (const [file, marker] of [
  [ctaDocPath, 'the claim-side roots of the M4 events workstream'],
  [ctaDocPath, 'The assistance request\'s event mapping'],
  [ovDocPath, '`claim.completed` and the events vocabulary | M4 events workstream (the records here are the roots)'],
  [exchangeDocPath, '`site.imported` and the events vocabulary | M4 events workstream (a consumed exchange is a root)'],
  [exchangeDocPath, 'The exchange\'s event mapping'],
  [ddDocPath, 'The lifecycle events vocabulary | M4 events workstream (the delivery is a root)'],
  [ddDocPath, 'The delivery\'s event mapping'],
  [ddDocPath, 'Declining the offer is not an event'],
  [loDocPath, 'The lifecycle events vocabulary and this journey\'s event mapping | M4 events workstream (open point 5)'],
  [loDocPath, 'The journey\'s event mapping'],
  [handoffDocPath, 'L&O emits the launch outcome event (§5)'],
  [activityDocPath, 'a link visit is never confirmed identity'],
  [activityDocPath, 'claim started/completed'],
  [ingestionDocPath, 'workspace comes from the token, never from the body'],
  [ingestionDocPath, 'The token authenticates a workflow, not a human'],
  [lifecycleDocPath, 'Did the customer authorize publication?'],
  [ownershipDocPath, 'The free claim is never gated'],
  [adrPath, 'optional L&O import']
]) {
  if (!docIncludes(fs.readFileSync(file, 'utf8'), marker)) {
    fail('a boundary this contract imports is gone from its owning document: ' + marker + ' (' + file + ')');
  }
}
// The handoff fixture's own launch outcome event stays frozen — this
// contract's site.published is a proposed refinement of that M2
// event, never its deletion.
if (handoffFixture.launch_outcome_event.type !== 'launch_outcome'
  || handoffFixture.launch_outcome_event.status !== 'launched') {
  fail('the handoff fixture must still carry the M2 launch_outcome event this contract refines');
}

// 5. Module surface: exactly the frozen imports and exports, and no
// delivery-shaped export — the module decides, the runtime delivers.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^;]*?from\s'[^']*';/g),
  (m) => m[0].trim());
const importSpecifiers = importLines.map((line) => /from\s'([^']*)'/.exec(line)[1]);
if (JSON.stringify(importSpecifiers.sort()) !== JSON.stringify([
  '../claim/claim-cta-rules.mjs',
  '../claim/claim-exchange-rules.mjs',
  '../claim/direct-download-rules.mjs',
  '../claim/lo-import-rules.mjs',
  '../claim/owner-verification-rules.mjs',
  'node:crypto'
].sort())) fail('the rules module\'s imports drifted from the frozen surface: the sibling contracts\' own vocabularies and validators, plus node:crypto\'s deterministic primitives, and nothing else');
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'authorizeDelivery', 'canonicalDeliveryBytes', 'checkEventRecord',
  'lifecycleEventId', 'projectEvent'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'CLAIM_ROOT_FIELDS', 'CONSUMED_EXCHANGE_BINDING_FIELDS', 'CONTEXT_FIELDS_BY_TYPE',
  'DELIVERY_CREDENTIAL_FIELDS', 'DELIVERY_DIRECTIONS', 'DELIVERY_ENVELOPE_FIELDS',
  'DELIVERY_FRESHNESS_SECONDS', 'DELIVERY_KIND', 'DELIVERY_ROUTE',
  'DELIVERY_EVIDENCE_FIELDS', 'DELIVERY_EVIDENCE_VIAS', 'DIRECTION_BY_TYPE',
  'EVENT_ENVELOPE_FIELDS', 'EVENT_KIND', 'LAUNCH_ROOT_FIELDS',
  'LE_EMITTER_TYPES', 'LIFECYCLE_EVENT_RULES_VERSION', 'LIFECYCLE_EVENT_TYPES',
  'LO_EMITTER_TYPES', 'ORDER_ID_PATTERN', 'ORDER_ROOT_FIELDS', 'REFUSAL_CODES'
].sort())) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of exportedFunctions.concat(exportedConstants)) {
  // The frozen surface above already pins the decision vocabulary —
  // authorizeDelivery is the counter's own decision, the DELIVERY_*
  // constants are its frozen shapes, and the EMITTER sides are the
  // vocabulary's own names. What may never appear is a transport verb:
  // the module decides (authorizes, checks, projects, derives); the
  // runtime delivers.
  if (/(fetch|send|mail|dispatch|emit(?!ter)|post|publish|notify|charge|purchase|provision|deploy|repo|account|signup|callback)/i.test(name)) {
    fail('no transport-shaped export may exist in the module surface — the module decides, the runtime delivers: ' + name);
  }
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const firedRefusals = new Set();
const okEmissionTypes = new Set();
const okDeliveryDirections = new Set();
const okDeliveryVias = new Set();
const okServices = new Set();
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

// 6. The emission table: projectEvent over the resolved root slots.
// Marker strings cross-read the canonical section so the fixture
// cannot drift from the family's own story.
const emissionMarkers = {
  canonical_claim: canonical.claim,
  canonical_verification: canonical.verification,
  canonical_delivery_evidence: canonical.delivery_evidence,
  canonical_exchange_evidence: canonical.exchange_delivery_evidence,
  canonical_assistance: canonical.assistance,
  canonical_order: canonical.order,
  canonical_staged: canonical.staged,
  canonical_manual_staged: canonical.manual_staged,
  canonical_approval: canonical.approval,
  canonical_launch: canonical.launch,
  canonical_binding: canonical.binding
};
const resolveEmissionInput = (input) => {
  const out = {};
  for (const [slot, value] of Object.entries(input)) {
    if (typeof value === 'string' && value.startsWith('moment:')) {
      const moment = canonical.moments[value.slice('moment:'.length)];
      if (!moment) fail('unknown moment marker: ' + value);
      out[slot] = moment;
    } else if (typeof value === 'string' && value in emissionMarkers) {
      out[slot] = emissionMarkers[value];
    } else {
      out[slot] = value;
    }
  }
  return out;
};
const resolveExpectedEvent = (value) => {
  if (typeof value === 'string' && value.startsWith('canonical_event:')) {
    const event = eventsByType[value.slice('canonical_event:'.length)];
    if (!event) fail('unknown canonical event marker: ' + value);
    return event;
  }
  return value;
};

// 7. The delivery table: authorizeDelivery over the resolved counter
// input. Credentials resolve from the fixture's own rehearsal keys;
// the ledger marker keys the canonical accepted entry.
const deliveryMarkers = {
  'canonical_delivery:claim.completed': canonical.claim_delivery,
  'canonical_delivery:site.published': canonical.publish_delivery,
  canonical_retry_delivery: canonical.retry_delivery
};
const resolveCredential = (value) => {
  if (value === null) return null;
  if (value === 'credential_le') {
    return { direction: 'lead-engine-to-lo', workspace_id: fixture.workspace_id, key: fixture.rehearsal.key_lead_engine_to_lo };
  }
  if (value === 'credential_lo') {
    return { direction: 'lo-to-lead-engine', workspace_id: fixture.workspace_id, key: fixture.rehearsal.key_lo_to_lead_engine };
  }
  return value;
};
const resolveDelivered = (value) => {
  if (typeof value === 'string' && value in deliveryMarkers) return deliveryMarkers[value];
  if (value && typeof value === 'object' && !Array.isArray(value)
    && typeof value.event === 'string' && value.event.startsWith('canonical_event:')) {
    const event = eventsByType[value.event.slice('canonical_event:'.length)];
    if (!event) fail('unknown canonical event marker: ' + value.event);
    return { ...value, event };
  }
  return value;
};
const resolveLedger = (value) => (value ?? []).map((entry) => {
  if (entry === 'canonical_acceptance:claim.completed') return canonical.accepted_ledger_entry;
  fail('unknown ledger marker: ' + entry);
});
const hasLedger = (c) => c.ledger !== undefined;
const runDeliveryCase = (c) => {
  requireMarked(c, 'delivery case');
  const input = {
    method: c.method,
    route: c.route,
    now: c.now,
    credential: resolveCredential(c.credential),
    delivered: resolveDelivered(c.delivered)
  };
  if (hasLedger(c)) input.ledger = resolveLedger(c.ledger);
  // Every inline envelope's signature must be a real HMAC under a
  // named rehearsal key — except the one deliberately tampered case,
  // whose signature must differ from the real one in exactly its
  // last hex digit.
  const delivered = input.delivered;
  if (delivered && typeof delivered === 'object' && !deliveryMarkers[c.delivered]
    && typeof delivered.signature === 'string') {
    if (c.name.includes('tampered signature')) {
      const real = createHmac('sha256', input.credential.key)
        .update(canonicalDeliveryBytes(delivered.event, delivered.delivered_at), 'utf8')
        .digest('hex');
      if (delivered.signature === real
        || delivered.signature.slice(0, -1) !== real.slice(0, -1)) {
        fail('the tampered-signature case must differ from the real HMAC in exactly its last hex digit');
      }
    } else if (!isRealSignature(delivered)) {
      fail('an inline delivery signature is not the real HMAC under a named rehearsal key: ' + c.name);
    }
  }
  return authorizeDelivery(input);
};

const tables = [
  [fixture.emission_cases, (c) => {
    requireMarked(c, 'emission case');
    return projectEvent(resolveEmissionInput(c.input));
  }, 'emission'],
  [fixture.delivery_cases, runDeliveryCase, 'delivery']
];

const outputs = [];
let emissionOk = 0;
let deliveryOk = 0;
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const verdict = run(c);
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      if (label === 'emission') {
        emissionOk += 1;
        okEmissionTypes.add(c.input.type);
        if (c.input.type === 'claim.completed') okDeliveryVias.add(resolveEmissionInput(c.input).delivery.via);
        if (c.input.type === 'service.purchased') okServices.add(resolveEmissionInput(c.input).order.service);
        const expected = resolveExpectedEvent(c.expected_event);
        if (!checkEventRecord(expected).ok) {
          fail((c.name || 'emission case') + ': the expected event itself refuses the record gate');
        }
        if (stableStringify(verdict.event) !== stableStringify(expected)) {
          fail((c.name || 'emission case') + ': event projection mismatch:\n'
            + '  produced: ' + stableStringify(verdict.event) + '\n'
            + '  expected: ' + stableStringify(expected));
        }
      } else {
        deliveryOk += 1;
        okDeliveryDirections.add(verdict.event ? DIRECTION_BY_TYPE[verdict.event.type] : '(none)');
        if (verdict.first !== c.expected_first) {
          fail((c.name || 'delivery case') + ': expected first=' + c.expected_first + ', got first=' + verdict.first);
        }
        if (verdict.first === false
          && verdict.accepted_at !== canonical.accepted_ledger_entry.accepted_at) {
          fail((c.name || 'delivery case') + ': the retry must answer with the original acceptance\'s own instant');
        }
        if (verdict.first === true
          && verdict.accepted_at !== new Date(c.now * 1000).toISOString()) {
          fail((c.name || 'delivery case') + ': the first acceptance must carry the counter\'s own frozen clock');
        }
      }
    } else {
      expectRefusal(verdict, c, label + ' case');
    }
    outputs.push(stableStringify(verdict));
  }
}

// 8. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run] of tables) {
  for (const c of cases) {
    secondPass.push(stableStringify(run(c)));
  }
}
for (let index = 0; index < outputs.length; index += 1) {
  if (outputs[index] !== secondPass[index]) {
    fail('case ' + index + ' is not replay-stable across two identical passes');
  }
}

// 9. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary
// the contract must not carry — every refusal code, all seven types on
// the ok side of the emission table, both directions on the ok side
// of the delivery table, both delivery doors, and both paid kinds.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unemittedTypes = LIFECYCLE_EVENT_TYPES.filter((type) => !okEmissionTypes.has(type));
if (unemittedTypes.length > 0) fail('event types never emitted in an ok case: ' + unemittedTypes.join(', '));
const unrehearsedDirections = DELIVERY_DIRECTIONS.filter((d) => !okDeliveryDirections.has(d));
if (unrehearsedDirections.length > 0) {
  fail('delivery directions never accepted in an ok case: ' + unrehearsedDirections.join(', ')
    + ' — both sides of the boundary rehearse the one mechanism');
}
const unrehearsedVias = DELIVERY_EVIDENCE_VIAS.filter((via) => !okDeliveryVias.has(via));
if (unrehearsedVias.length > 0) {
  fail('delivery doors never completing a claim in an ok case: ' + unrehearsedVias.join(', ')
    + ' — the direct download and the consumed exchange both deliver the claim');
}
const unrehearsedServices = PAID_TIERS.filter((kind) => !okServices.has(kind));
if (unrehearsedServices.length > 0) {
  fail('paid service kinds never purchased in an ok case: ' + unrehearsedServices.join(', '));
}

console.log('PASS: ' + emissionOk + ' event(s) projected from the frozen roots, all seven types rehearsed ('
  + (fixture.emission_cases.length - emissionOk) + ' refused — a foreign or late verification, an unchosen tier, evidence for another claim, an invented door, tampered delivered bytes, a tier riding the assistance record, a free-riding order, an out-of-vocabulary service, the manual door\'s unbound moment, a content mismatch at the import, an approval not marked as the act, a publication without its binding and an invented hot_lead type all rehearsed), '
  + deliveryOk + ' delivery(ies) accepted at the counter, both directions rehearsed ('
  + (fixture.delivery_cases.length - deliveryOk) + ' refused — a stale replay, a future-dated delivery, a tampered signature, a key never provisioned, an unresolved token, a malformed credential, a cross-workspace credential, a cross-direction credential, a GET, a query string, a url riding the envelope, a missing signature, a provider token riding the record, a hot_lead record, a tampered id and a missing ledger read all rehearsed), all '
  + REFUSAL_CODES.length + ' refusal codes rehearsed across 2 identical passes; every canonical event id recomputes from its own natural key, every signature is the real HMAC under a named rehearsal key over the module\'s own canonical bytes, the canonical roots are the owning fixtures\' own records field for field, the funnel is one story on one clock from verification to purchase, the seven dotted names are still the five owning contracts\' own deferral lines, the handoff contract still carries its launch_outcome freeze, the activity contract still carries its never-identity line, and the module\'s surface imports only the sibling contracts\' own vocabularies and validators plus node:crypto, and cannot fetch, deliver or publish anything');
