import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UNIT_ECONOMICS_RULES_VERSION,
  BASIS_KINDS,
  ROLLUP_KIND,
  MARGIN_BASIS,
  ESTIMATED_MARGIN_COMPONENTS,
  GENERATION_COST_KIND,
  GENERATION_COST_FIELDS,
  OUTREACH_COST_KIND,
  OUTREACH_COST_FIELDS,
  OUTREACH_CHANNELS,
  OCCURRENCE_ID_PATTERN,
  REVISION_ID_PATTERN,
  SUPPORT_TIME_KIND,
  SUPPORT_TIME_FIELDS,
  SUPPORT_ACTIVITIES,
  SETTLEMENT_KIND,
  SETTLEMENT_FIELDS,
  ORDER_STATUSES,
  REFUND_KIND,
  REFUND_FIELDS,
  REFUND_ID_PATTERN,
  ATTACHMENT_KIND,
  ATTACHMENT_FIELDS,
  AGREEMENT_ID_PATTERN,
  ASSUMPTION_KIND,
  ASSUMPTION_SET_FIELDS,
  ASSUMPTION_ENTRY_FIELDS,
  ASSUMPTION_NAMES,
  FORBIDDEN_ASSUMPTION_NAME_PATTERN,
  INSTANT_PATTERN,
  REFUSAL_CODES,
  economicsEntryId,
  checkOutreachCostRecord,
  checkSupportTimeRecord,
  checkAssumptionSet,
  rollupEconomics
} from '../src/economics/unit-economics-rules.mjs';
import { APPROVAL_STATES, NON_HUMAN_REVIEWERS } from '../src/approval/approval-rules.mjs';
import { PAID_TIERS } from '../src/claim/claim-cta-rules.mjs';

// Freezes the unit economics contract
// (docs/contracts/UNIT-ECONOMICS.md) against its fictional fixture,
// tests/fixtures/economics/unit-economics.json. The rules live in
// src/economics/unit-economics-rules.mjs (pure, offline; its only
// imports are node:crypto's deterministic primitives and the sibling
// contracts' own frozen vocabularies) so the contract cannot drift
// from its rehearsal — the role src/approval/approval-rules.mjs
// plays for the M2 approval bullet. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the canonical
//      workspace, lead, approved artifact and generated instant are
//      the claim-bundle manifest's own; the settlement is the
//      lifecycle-events fixture's own canonical order (order id,
//      claim, service and instant) at ADR 0003's own guided price;
//      the roofing lead's send sits between the outreach fixture's
//      own frozen G4 approval and frozen reply opt-out, recorded by
//      the same frozen operator, whose preparation minutes are that
//      fixture's own prepared instant; and the storage family's
//      generation costs are the artifact fixtures' own frozen
//      records, field for field,
//   3. verifies the whole canonical story is one clock across four
//      frozen fixtures: rejected attempt, approved attempt, the
//      manual send, the claim delivery, the follow-up, the settled
//      order, the claim help, the paid delivery, the refund and the
//      recurring attachment, in that order — and the roofing lead's
//      preparation, G4 approval, send and opt-out, in that order,
//   4. verifies the milestone's own teeth: the two bases are exactly
//      observed and estimate, no record family carries a basis
//      field while every assumption entry must, the forbidden-name
//      guard fires on outcome-shaped assumptions before the
//      allowlist can absorb them and never fires on the two frozen
//      rates, support records carry time only, and no frozen
//      allowlist carries a url-, credential-, account- or
//      price-config-shaped field,
//   5. asserts the owning documents still carry their boundary lines:
//      the approval contract's every-attempt budget line, the storage
//      contract's costs-never-leave line, the lifecycle events
//      contract's orders-module discipline (twice), the ownership
//      boundaries' recurring-agreement line, G8's own question, the
//      outreach contract's system-never-sends line, ADR 0004's
//      manual-send rule, ADR 0003's guided price, and the claim CTA's
//      free-claim-is-not-a-price line,
//   6. replays the assumption, record and rollup tables and requires
//      every verdict to reproduce exactly — a declared belief never
//      poses as a measurement, an assumed conversion or fabricated
//      target refuses by name, automation never records or declares,
//      a pending order, the free claim and a zero amount are not
//      revenue, a refund needs its order in scope and may never cross
//      it, an attachment needs a paid order, cross-workspace,
//      out-of-period and duplicate records refuse rather than
//      quietly narrow or double-count the truth, and the canonical
//      month is honestly red with a null-free attachment rate while
//      the zero-revenue storage month reports zeros and a null rate,
//      never silence,
//   7. verifies the module's surface: exactly the frozen imports and
//      exports, and no transport-shaped export — the module decides,
//      the platform workstream persists and serves,
//   8. requires every frozen refusal code, both bases, both declared
//      rates, the outreach channel, all four support activities, all
//      five approval states and both order statuses to be rehearsed,
//      so no dead vocabulary can accrete, and replays every table a
//      second time requiring byte-identical output.
//   9. rehearses the review fixups' own teeth: money is integer
//      micro-USD end to end (a US$99.50 payment and a US$0.50
//      partial refund report exactly; whole-dollar-only arithmetic
//      would refuse the pilot's actual transaction), every id is a
//      primitive string before any pattern is read (an array
//      holding an order, refund or agreement id, and a JSON object
//      that cannot stringify, refuse instead of matching by
//      coercion or throwing), every instant carries an explicit
//      timezone and normalizes to the epoch millisecond before
//      hashing (one send under Z and +00:00 is one entry, never
//      two; a zone-less instant or period bound refuses), every
//      measure is a safe integer checked through every sum and
//      product (an unsafe rate or minutes refuse at their own
//      gates; a multiplication that leaves the safe range refuses
//      arithmetic_overflow rather than report an Infinity that
//      serializes to null), and a closed period's paid orders stay
//      matchable as workspace-scoped prior settlement context — a
//      January refund and a January attachment name December's
//      order, prior refunds carry the cumulative cap forward, and
//      none of that history counts as the period's own gross
//      revenue. The attachment cohort is explicit: agreements
//      attached in the period naming an in-period or prior
//      settlement, the agreement count kept separate from the
//      distinct-paid-order count the rate divides, and prior-order
//      attachments reported in attached_prior_orders, never folded
//      into the rate.
//   10. rehearses the chronology fixup's own teeth: the local
//      calendar is validated before the timezone offset is
//      applied, so an impossible date refuses at every instant
//      gate — a settlement dated November 31 that JavaScript's
//      parser would have counted as December revenue, a period
//      bound dated February 29 of a century year the 400-year
//      rule does not rescue, an offset past the grammar's own
//      23:59 limit — while a settlement on a real 2028 leap day
//      reports exactly as recorded; and the match a refund or a
//      recurring attachment makes is temporal as well as by name,
//      the settlement's own canonical instant travelling with its
//      amount — a November refund naming a December payment, a
//      November agreement on a December-paid order, and a carried
//      prior refund dated before its prior settlement all refuse
//      by the match's own name instead of moving money backwards
//      across the window or counting attachment before the order
//      was paid.
//   11. rehearses the identity fixup's own teeth: the
//      operator-recorded families' entry id is the send's or the
//      session's own stable identity, measured values never in the
//      key, so an appended correction supersedes by identity and
//      only the effective measurement aggregates — a corrected
//      send and a corrected support session report one entry, the
//      correction counted, the effective cost and the effective
//      minutes in the totals, never two sendings of one send or
//      one session timed twice; an identical replay of what the
//      log already says still refuses record_duplicate; genuinely
//      distinct sends each count; a settlement whose offset
//      minutes leave the grammar refuses at the period's own
//      boundary instead of sliding into the previous period's
//      revenue; and the years 0026 and 1926 — the pair the epoch
//      conversion's two-digit remapping used to collapse into one
//      instant — stay two distinct validated instants, both
//      counting, with each century session's own occurrence id
//      keeping two identities.
//   12. rehearses the occurrence-identity and revision fixup's own
//      teeth: every send and support session carries its own
//      stable occurrence id, and the entry id hashes kind,
//      workspace, lead, channel or activity and that occurrence —
//      never the recorded instant, which keeps only its
//      period-membership job — so two independent events that
//      share one recorded instant (two sends, two operators'
//      sessions, two equal-minute sessions) keep two identities
//      and both count, while a re-dated spelling of one occurrence
//      recomputes the identity it corrects. Corrections are
//      revisions whose own stable identity is the content they
//      assert, so an original followed by its correction and a
//      stale replay of the original refuses record_duplicate in
//      both operator families, never restoring the superseded
//      cost or minutes; and the occurrence id's own gates rehearse
//      too — a human-spelled id outside the frozen shape and an
//      array holding a valid id both refuse as malformed records.
//   13. rehearses the revision-identity and adjacent-period fixup's
//      own teeth: every appended record of an occurrence carries
//      its own operator-assigned revision id — the append act's
//      stable identity, never the content it asserts — and a
//      supersedes binding, null on the original and the superseded
//      revision's own id on a correction, which must name the
//      occurrence's current effective revision at append time. A
//      correction may therefore honestly restore a value the log
//      once carried — US$0.30 corrected to US$0.45 and corrected
//      back to US$0.30 is three append acts under three revision
//      ids reporting the restored cost, never a refused replay of
//      the first — while a replay of any revision id the log
//      already carries still refuses record_duplicate, wherever
//      its timestamp sits and whichever occurrence it is replayed
//      onto, and a broken binding — stale, phantom or a second
//      root — refuses revision_unmatched instead of forking the
//      history. The revision id's own gates rehearse too: a
//      human-spelled id outside the frozen shape and a supersedes
//      binding that is neither null nor a frozen revision id both
//      refuse as malformed records. And the operator-recorded
//      families' append-only log is resolved whole — shape,
//      workspace, replay and binding — before the reporting window
//      reads a single instant, because a correction may carry an
//      occurrence across a period boundary: a send and a session,
//      each corrected from December 31 to January 1, are resolved
//      in both adjacent windows, the original period reporting
//      nothing for the moved occurrence and the corrected period
//      counting it exactly once with its correction — the same
//      full log answering both months, so no adjacent pair of
//      rollups can both count one send or refuse the history that
//      proves where it landed.
// A fixture change fails the pin until it is updated deliberately with
// the full fixture diff in the pull request (AGENTS.md freeze policy;
// never re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal — the milestone's own "mock initially"
// posture. A green run says nothing about a live checkout, a real
// ledger, a declared rate anyone signed, or a support session anyone
// timed; paid checkout integration stays behind the milestone's own
// owner-approval line, and per-deploy evidence is G7's job — and it
// contacts nobody, charges nothing and publishes nothing.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'economics', 'unit-economics.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const lifecycleFixturePath = path.join(root, 'tests', 'fixtures', 'events', 'lifecycle-events.json');
const outreachFixturePath = path.join(root, 'tests', 'fixtures', 'outreach', 'outreach-drafts.json');
const storageArtifactPaths = [
  path.join(root, 'tests', 'fixtures', 'artifacts', 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', 'generation.json'),
  path.join(root, 'tests', 'fixtures', 'artifacts', 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f', 'generation.json')
];
const approvalDocPath = path.join(root, 'docs', 'contracts', 'GENERATION-APPROVAL.md');
const storageDocPath = path.join(root, 'docs', 'contracts', 'ARTIFACT-VERSIONS-AND-STORAGE.md');
const lifecycleDocPath = path.join(root, 'docs', 'contracts', 'CONSENTED-LIFECYCLE-EVENTS.md');
const ownershipDocPath = path.join(root, 'docs', 'architecture', 'OWNERSHIP-BOUNDARIES.md');
const gatesDocPath = path.join(root, 'docs', 'architecture', 'LIFECYCLE-AND-REVIEW-GATES.md');
const outreachDocPath = path.join(root, 'docs', 'contracts', 'OUTREACH-DRAFTS-AND-COMPLIANCE.md');
const ctaDocPath = path.join(root, 'docs', 'contracts', 'CLAIM-CTA-AND-TIER-OFFERS.md');
const adr3Path = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const adr4Path = path.join(root, 'docs', 'adr', '0004-human-review-gates-and-manual-outreach.md');
const modulePath = path.join(root, 'src', 'economics', 'unit-economics-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change
// fails this line until the pin is updated deliberately (AGENTS.md
// freeze policy).
const FIXTURE_SHA256 = '238e305fb8261cb4a593a5f4dfa7f9984a3b7bb36359b70591c6349178c78a97';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const lifecycleFixture = JSON.parse(fs.readFileSync(lifecycleFixturePath, 'utf8'));
const outreachFixture = JSON.parse(fs.readFileSync(outreachFixturePath, 'utf8'));
const storageGenerations = storageArtifactPaths.map((p) => JSON.parse(fs.readFileSync(p, 'utf8')));
const canonical = fixture.canonical;
const storage = fixture.storage_canonical;
const draftStory = outreachFixture.draft_story;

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
const isInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

// Frozen contract constants (UNIT-ECONOMICS §1–§4).
if (UNIT_ECONOMICS_RULES_VERSION !== 1) fail('UNIT_ECONOMICS_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(BASIS_KINDS) !== JSON.stringify(['observed', 'estimate'])) {
  fail('BASIS_KINDS drifted from the two bases the contract froze');
}
if (ROLLUP_KIND !== 'unit-economics-rollup') fail('ROLLUP_KIND drifted from the frozen literal');
if (MARGIN_BASIS !== 'mixed') {
  fail('the margin basis must stay mixed in v1 — an estimated component is named, not hidden');
}
if (JSON.stringify(ESTIMATED_MARGIN_COMPONENTS) !== JSON.stringify(['support_cost_micro_usd'])) {
  fail('ESTIMATED_MARGIN_COMPONENTS drifted from the named estimated component');
}
if (GENERATION_COST_KIND !== 'generation-cost-record') fail('GENERATION_COST_KIND drifted from the frozen literal');
if (JSON.stringify(GENERATION_COST_FIELDS) !== JSON.stringify([
  'kind', 'workspace_id', 'artifact_id', 'lead_ref', 'generated_at', 'cost_micro_usd', 'approval_state'
])) fail('GENERATION_COST_FIELDS drifted from the storage contract\'s own projection allowlist');
if (OUTREACH_COST_KIND !== 'outreach-cost-record') fail('OUTREACH_COST_KIND drifted from the frozen literal');
if (JSON.stringify(OUTREACH_COST_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'entry_id', 'workspace_id', 'lead_ref', 'channel',
  'occurrence_id', 'revision_id', 'supersedes', 'messages', 'cost_micro_usd',
  'occurred_at', 'recorded_by'
])) fail('OUTREACH_COST_FIELDS drifted from the frozen allowlist');
if (JSON.stringify(OUTREACH_CHANNELS) !== JSON.stringify(['email'])) {
  fail('OUTREACH_CHANNELS drifted — v1 is email drafts; a second channel is a schema_version bump, never a widening');
}
if (SUPPORT_TIME_KIND !== 'support-time-record') fail('SUPPORT_TIME_KIND drifted from the frozen literal');
if (JSON.stringify(SUPPORT_TIME_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'entry_id', 'workspace_id', 'lead_ref', 'activity',
  'occurrence_id', 'revision_id', 'supersedes', 'minutes', 'occurred_at', 'recorded_by'
])) fail('SUPPORT_TIME_FIELDS drifted from the frozen allowlist');
if (JSON.stringify(SUPPORT_ACTIVITIES) !== JSON.stringify([
  'outreach_prep', 'follow_up', 'claim_help', 'paid_service_delivery'
])) fail('SUPPORT_ACTIVITIES drifted from the frozen four');
if (SETTLEMENT_KIND !== 'paid-order-settlement-record') fail('SETTLEMENT_KIND drifted from the frozen literal');
if (JSON.stringify(SETTLEMENT_FIELDS) !== JSON.stringify([
  'kind', 'order_id', 'workspace_id', 'claim_ref', 'service', 'amount_micro_usd', 'status', 'settled_at'
])) fail('SETTLEMENT_FIELDS drifted from the frozen projection allowlist');
if (JSON.stringify(ORDER_STATUSES) !== JSON.stringify(['pending', 'settled'])) {
  fail('ORDER_STATUSES drifted from the frozen two');
}
if (REFUND_KIND !== 'order-refund-record') fail('REFUND_KIND drifted from the frozen literal');
if (JSON.stringify(REFUND_FIELDS) !== JSON.stringify([
  'kind', 'refund_id', 'order_id', 'workspace_id', 'amount_micro_usd', 'refunded_at'
])) fail('REFUND_FIELDS drifted from the frozen allowlist');
if (ATTACHMENT_KIND !== 'recurring-attachment-record') fail('ATTACHMENT_KIND drifted from the frozen literal');
if (JSON.stringify(ATTACHMENT_FIELDS) !== JSON.stringify([
  'kind', 'agreement_id', 'order_id', 'workspace_id', 'attached_at'
])) fail('ATTACHMENT_FIELDS drifted from the frozen allowlist');
if (ASSUMPTION_KIND !== 'cost-assumption-set') fail('ASSUMPTION_KIND drifted from the frozen literal');
if (JSON.stringify(ASSUMPTION_SET_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'assumptions_version',
  'declared_by', 'declared_at', 'entries'
])) fail('ASSUMPTION_SET_FIELDS drifted from the frozen allowlist');
if (JSON.stringify(ASSUMPTION_ENTRY_FIELDS) !== JSON.stringify(['name', 'value', 'basis', 'note'])) {
  fail('ASSUMPTION_ENTRY_FIELDS drifted from the frozen four — the name already fixes the unit');
}
if (JSON.stringify(ASSUMPTION_NAMES) !== JSON.stringify([
  'support_rate_micro_usd_per_minute', 'outreach_rate_micro_usd_per_message'
])) fail('ASSUMPTION_NAMES drifted from the two frozen rates');
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'rollup_malformed', 'record_malformed', 'record_overprivileged',
  'record_workspace_mismatch', 'record_out_of_period', 'record_duplicate',
  'revision_unmatched', 'settlement_not_paid', 'refund_unmatched',
  'refund_exceeds_revenue', 'attachment_unpaid', 'assumption_malformed',
  'assumption_overprivileged', 'assumption_basis_misclaimed', 'assumption_forbidden',
  'assumption_missing', 'rate_invalid', 'arithmetic_overflow'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// The distinction's own teeth, asserted structurally over the frozen
// allowlists themselves. No record family carries a basis field —
// records ARE the observations — while the assumption entry's four
// fields include basis, and only there. No record family carries a
// url-, credential-, account- or price-config-shaped field. A
// support session carries time only, never money; an outreach send
// carries its observed cost but never a rate; a settlement carries
// its settled amount but never configured pricing.
for (const [name, allowlist] of [
  ['GENERATION_COST_FIELDS', GENERATION_COST_FIELDS],
  ['OUTREACH_COST_FIELDS', OUTREACH_COST_FIELDS],
  ['SUPPORT_TIME_FIELDS', SUPPORT_TIME_FIELDS],
  ['SETTLEMENT_FIELDS', SETTLEMENT_FIELDS],
  ['REFUND_FIELDS', REFUND_FIELDS],
  ['ATTACHMENT_FIELDS', ATTACHMENT_FIELDS]
]) {
  if (allowlist.includes('basis')) {
    fail(name + ' must never carry a basis field — records are the observations');
  }
  for (const field of allowlist) {
    if (/(url|uri|href|link|address|email|phone|session|cookie|repo|account|deploy|credential|token|secret|price)/i.test(field)) {
      fail(name + ' must never carry a url-, credential-, account- or price-config-shaped field: ' + field);
    }
  }
}
if (!ASSUMPTION_ENTRY_FIELDS.includes('basis')) {
  fail('the assumption entry must carry its basis — a declared belief says what it is');
}
for (const field of SUPPORT_TIME_FIELDS) {
  if (/(cost|price|amount|usd|micro|rate|money)/i.test(field)) {
    fail('a support session carries time only, never money: ' + field);
  }
}
for (const field of OUTREACH_COST_FIELDS) {
  if (/(rate|basis|assumption|estimated)/i.test(field)) {
    fail('an estimate may live only in the assumption set, never on a send: ' + field);
  }
}

// The id patterns and the forbidden-name guard. The two frozen rate
// names must never match the forbidden pattern — a rate of cost or
// time is estimable, an assumed outcome never is.
for (const [pattern, good, bad] of [
  [REFUND_ID_PATTERN, 'rfd_a3f8c2d94e6b1a7f5c0d', 'rfd_short'],
  [AGREEMENT_ID_PATTERN, 'agr_b7d4e6a1c25f84f39d0a', 'agr_short'],
  [OCCURRENCE_ID_PATTERN, 'ocr_a3f8c2d94e6b1a7f5c0d', 'ocr_short'],
  [REVISION_ID_PATTERN, 'rev_a3f8c2d94e6b1a7f5c0d', 'rev_short']
]) {
  if (!pattern.test(good) || pattern.test(bad)) fail('an id pattern drifted from its frozen shape');
}
// The instant grammar: an explicit timezone or no meaning at all. Z
// and an offset are both readable; a zone-less timestamp, a space
// for a separator and a colon-less offset are not — and equivalent
// spellings must normalize to one canonical instant before any
// hashing, so one fact can never count twice. The grammar fixes
// the shape only: the calendar and clock are validated before the
// offset is applied, a discipline the fixture's chronology cases
// rehearse (an impossible November 31 and a non-leap February 29
// refuse; a real leap day, century rule included, reads exactly).
for (const good of [
  '2026-12-02T12:05:00.000Z', '2026-12-02T12:05:00Z', '2026-12-02T12:05:00.5+05:30',
  '2028-02-29T12:05:00Z', '2000-02-29T12:05:00.000+05:30'
]) {
  if (!INSTANT_PATTERN.test(good) || !Number.isFinite(Date.parse(good))) {
    fail('the instant grammar must accept an explicit-timezone date-time: ' + good);
  }
}
for (const bad of [
  '2026-12-02T12:05:00.000', '2026-12-02 12:05:00.000Z', '2026-12-02T12:05:00.000+0000', '2026-12-02'
]) {
  if (INSTANT_PATTERN.test(bad)) fail('the instant grammar must refuse a zone-less or non-canonical instant: ' + bad);
}
for (const forbidden of ['expected_conversion_rate', 'revenue_target_usd', 'forecast_usd', 'signup_rate', 'mrr_per_month']) {
  if (!FORBIDDEN_ASSUMPTION_NAME_PATTERN.test(forbidden)) {
    fail('the forbidden-name guard must refuse an assumed outcome by its own name: ' + forbidden);
  }
}
for (const allowed of ASSUMPTION_NAMES) {
  if (FORBIDDEN_ASSUMPTION_NAME_PATTERN.test(allowed)) {
    fail('a frozen rate of cost or time may never match the forbidden-name pattern: ' + allowed);
  }
}
for (const marker of ['automation', 'bot', 'pipeline']) {
  if (!NON_HUMAN_REVIEWERS.includes(marker)) {
    fail('the automation markers the fixture rehearses must be the approval contract\'s own: ' + marker);
  }
}

// 1. Fixture envelope. The canonical workspace is the claim family's
// own; the storage workspace is the artifact fixtures' own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'unit-economics-fixture') fail('fixture.kind must be unit-economics-fixture');
if (!isInstant(fixture.frozen_at)) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
if (fixture.storage_workspace_id !== storageGenerations[0].workspace_id
  || storageGenerations[1].workspace_id !== fixture.storage_workspace_id) {
  fail('fixture.storage_workspace_id must be the artifact fixtures\' own workspace');
}

// 2. Cross-reads: every canonical root is the owning fixture's own.
if (canonical.assumption_set.workspace_id !== manifest.workspace_id) {
  fail('the canonical assumption set must be declared for the claim family\'s own workspace');
}
const approvedAttempt = canonical.generation_records.find((r) => r.approval_state === 'approved');
const rejectedAttempt = canonical.generation_records.find((r) => r.approval_state === 'rejected');
if (!approvedAttempt || !rejectedAttempt) {
  fail('the canonical story must carry one approved attempt and one rejected first try');
}
if (approvedAttempt.workspace_id !== manifest.workspace_id
  || approvedAttempt.lead_ref !== manifest.lead_ref
  || approvedAttempt.artifact_id !== manifest.artifact_id
  || approvedAttempt.generated_at !== manifest.generated_at) {
  fail('the approved attempt must be the claim-bundle manifest\'s own lead, artifact and instant');
}
if (rejectedAttempt.workspace_id !== manifest.workspace_id
  || rejectedAttempt.lead_ref !== manifest.lead_ref
  || !(Date.parse(rejectedAttempt.generated_at) < Date.parse(approvedAttempt.generated_at))) {
  fail('the rejected first try must be the same lead\'s own earlier attempt');
}
const settlement = canonical.settlements[0];
const lifecycleOrder = lifecycleFixture.canonical.order;
if (settlement.order_id !== lifecycleOrder.order_id
  || settlement.claim_ref !== lifecycleOrder.claim_ref
  || settlement.service !== lifecycleOrder.service
  || settlement.settled_at !== lifecycleOrder.purchased_at
  || settlement.workspace_id !== lifecycleOrder.workspace_id) {
  fail('the canonical settlement must be the lifecycle-events fixture\'s own canonical order, field for field');
}
if (!PAID_TIERS.includes(settlement.service)) {
  fail('the canonical settlement must carry the claim CTA\'s own paid kind');
}
if (settlement.amount_micro_usd !== 99000000) {
  fail('the canonical settlement must carry ADR 0003\'s own guided price in integer micro-USD');
}
if (canonical.refunds[0].order_id !== settlement.order_id
  || canonical.recurring_attachments[0].order_id !== settlement.order_id) {
  fail('the canonical refund and attachment must name the canonical settlement\'s own order');
}
const roofingSend = canonical.outreach_cost_records.find((r) => r.lead_ref === draftStory.lead_ref);
const repairSend = canonical.outreach_cost_records.find((r) => r.lead_ref === manifest.lead_ref);
if (!roofingSend || !repairSend) {
  fail('the canonical sends must be the roofing fixture story\'s own lead and the manifest\'s own lead');
}
if (roofingSend.recorded_by !== draftStory.approved_by
  || draftStory.suppression_row.suppressed_by !== roofingSend.recorded_by) {
  fail('the roofing send must be recorded by the outreach fixture\'s own frozen operator');
}
if (!(Date.parse(draftStory.approved_at) < Date.parse(roofingSend.occurred_at)
  && Date.parse(roofingSend.occurred_at) < Date.parse(draftStory.suppression_row.suppressed_at))) {
  fail('the roofing send must sit between the outreach fixture\'s own frozen G4 approval and frozen reply opt-out');
}
const roofingPrep = canonical.support_time_records.find((r) => r.lead_ref === draftStory.lead_ref
  && r.activity === 'outreach_prep');
if (!roofingPrep || roofingPrep.occurred_at !== draftStory.prepared_at
  || roofingPrep.recorded_by !== draftStory.approved_by) {
  fail('the roofing preparation minutes must be the outreach fixture\'s own prepared instant, recorded by its own operator');
}
if (!(Date.parse(approvedAttempt.generated_at) < Date.parse(repairSend.occurred_at))) {
  fail('the repair-lead send must follow the manifest\'s own approved attempt');
}
// The storage family's generation costs are the artifact fixtures'
// own frozen records, field for field — the storage contract's own
// §3.3 projected onto exactly the rollup's seven fields.
if (storage.generation_records.length !== storageGenerations.length) {
  fail('the storage family must carry exactly the artifact fixtures\' own two attempts');
}
for (let index = 0; index < storageGenerations.length; index += 1) {
  const projected = {
    kind: GENERATION_COST_KIND,
    workspace_id: storageGenerations[index].workspace_id,
    artifact_id: storageGenerations[index].artifact_id,
    lead_ref: storageGenerations[index].lead_ref,
    generated_at: storageGenerations[index].generated_at,
    cost_micro_usd: storageGenerations[index].cost_micro_usd,
    approval_state: storageGenerations[index].approval_state
  };
  if (stableStringify(storage.generation_records[index]) !== stableStringify(projected)) {
    fail('a storage generation record must be the artifact fixture\'s own record, field for field: '
      + storageGenerations[index].artifact_id);
  }
  if (!APPROVAL_STATES.includes(storageGenerations[index].approval_state)) {
    fail('an artifact fixture\'s approval state must be the approval contract\'s own');
  }
  const at = Date.parse(storageGenerations[index].generated_at);
  if (!(at >= Date.parse(storage.period.from) && at < Date.parse(storage.period.to))) {
    fail('the storage period must cover the artifact fixtures\' own attempts');
  }
}
if (storage.assumption_set.workspace_id !== fixture.storage_workspace_id) {
  fail('the storage assumption set must be declared for the artifact fixtures\' own workspace');
}

// 3. The whole canonical story is one clock across four frozen
// fixtures: the repair lead's rejected try, approved attempt, manual
// send, claim delivery, follow-up, settled order, claim help, paid
// delivery, refund and recurring attachment, in that order; the
// roofing lead's preparation, G4 approval, send and opt-out, in that
// order.
const claimHelp = canonical.support_time_records.find((r) => r.activity === 'claim_help');
const paidDelivery = canonical.support_time_records.find((r) => r.activity === 'paid_service_delivery');
const followUp = canonical.support_time_records.find((r) => r.activity === 'follow_up');
const chain = [
  ['the roofing preparation', roofingPrep.occurred_at],
  ['the roofing G4 approval', draftStory.approved_at],
  ['the roofing send', roofingSend.occurred_at],
  ['the roofing reply opt-out', draftStory.suppression_row.suppressed_at],
  ['the rejected first try', rejectedAttempt.generated_at],
  ['the approved attempt', approvedAttempt.generated_at],
  ['the repair-lead send', repairSend.occurred_at],
  ['the claim delivery', lifecycleFixture.canonical.delivery_evidence.delivered_at],
  ['the follow-up', followUp.occurred_at],
  ['the settled order', settlement.settled_at],
  ['the claim help', claimHelp.occurred_at],
  ['the paid delivery', paidDelivery.occurred_at],
  ['the refund', canonical.refunds[0].refunded_at],
  ['the recurring attachment', canonical.recurring_attachments[0].attached_at]
];
for (let index = 1; index < chain.length; index += 1) {
  if (!(Date.parse(chain[index - 1][1]) < Date.parse(chain[index][1]))) {
    fail('the canonical story\'s clock is out of order between ' + chain[index - 1][0] + ' and ' + chain[index][0]);
  }
}

// Every canonical entry id recomputes from its own natural key —
// determinism is the tamper check.
for (const record of [...canonical.outreach_cost_records, ...canonical.support_time_records]) {
  if (record.entry_id !== economicsEntryId(record)) {
    fail('a canonical entry id does not recompute from its own natural key: '
      + record.lead_ref + ' ' + (record.activity ?? record.channel));
  }
}

// The identity fixup's own teeth, asserted structurally: the entry
// id is the occurrence's own stable identity — the kind, workspace,
// lead, channel or activity and occurrence id — so neither the
// measured values nor the recorded instant ever move it: a
// corrected cost, an adjusted minute count and even a re-dated
// spelling all recompute the identity they correct, while two
// independent occurrences never share one id however alike their
// instants, and the years 0026 and 1926 stay two distinct validated
// instants — the pair the epoch conversion's two-digit remapping
// used to collapse — with the clock placing each session in its
// period, never identifying it.
const repairSendIdentity = economicsEntryId(repairSend);
const correctedSend = {
  ...repairSend, messages: repairSend.messages + 1, cost_micro_usd: repairSend.cost_micro_usd + 450000
};
if (economicsEntryId(correctedSend) !== repairSendIdentity) {
  fail('measured values must never enter the entry id — a correction recomputes the identity it corrects');
}
const redatedSend = { ...repairSend, occurred_at: '2026-12-09T09:00:00.000Z' };
if (economicsEntryId(redatedSend) !== repairSendIdentity) {
  fail('the recorded instant must never enter the entry id — a re-dated correction recomputes the identity it corrects, never mints a second send');
}
// The revision fixup's own identity tooth: the append act's own stable
// identity — the operator-assigned revision id and its supersedes
// binding — never enters the natural key either, so a correction under
// a brand-new revision id recomputes the identity it corrects instead
// of minting a second send, however different its measured values.
const boundCorrection = {
  ...repairSend,
  revision_id: 'rev_b4e9d2c8a5f13b7d6e20',
  supersedes: repairSend.revision_id,
  messages: repairSend.messages + 1,
  cost_micro_usd: repairSend.cost_micro_usd + 450000
};
if (economicsEntryId(boundCorrection) !== repairSendIdentity) {
  fail('a revision id must never enter the entry id — a correction under a new revision id recomputes the identity it corrects');
}
if (boundCorrection.supersedes === null || !REVISION_ID_PATTERN.test(boundCorrection.revision_id)) {
  fail('the correction tooth must carry its own frozen-shape revision id and bind to a real one');
}
const secondSend = { ...repairSend, occurrence_id: 'ocr_b4e9d2c8a5f13b7d6e2f' };
if (economicsEntryId(secondSend) === repairSendIdentity) {
  fail('a different occurrence is a different identity — two independent sends must never share one entry id, however alike their instants');
}
if (!(Date.parse('0026-12-02T10:00:00.000Z') < Date.parse('1926-12-02T10:00:00.000Z'))) {
  fail('years 0026 and 1926 are distinct real instants — the two-digit remapping may not collapse the clock readings either');
}
const year0026Session = { ...claimHelp, occurred_at: '0026-12-02T10:00:00.000Z' };
const year1926Session = { ...claimHelp, occurred_at: '1926-12-02T10:00:00.000Z' };
if (economicsEntryId(year0026Session) !== economicsEntryId(year1926Session)) {
  fail('a session re-dated across the centuries is one occurrence — the clock places it, never identifies it');
}
for (const entry of canonical.assumption_set.entries) {
  if (entry.basis !== 'estimate') {
    fail('a canonical assumption entry must wear its own basis: ' + entry.name);
  }
}

// The canonical month's own honesty: the margin is red because
// support time outweighs one net order, and the rollup must report
// it, not hide it; the zero-revenue storage month reports zeros and
// a null attachment rate, never silence.
const canonicalRollup = canonical.expected_rollup;
if (!(canonicalRollup.contribution_margin.margin_micro_usd < 0)
  || canonicalRollup.contribution_margin.basis !== MARGIN_BASIS
  || JSON.stringify(canonicalRollup.contribution_margin.estimated_components) !== JSON.stringify(ESTIMATED_MARGIN_COMPONENTS)) {
  fail('the canonical month must be an honestly red mixed-basis margin with its estimated component named');
}
if (canonicalRollup.revenue.net_micro_usd !== settlement.amount_micro_usd - canonical.refunds[0].amount_micro_usd) {
  fail('the canonical net revenue must be the settled order less its own refund');
}
if (canonicalRollup.recurring_attachment.attachment_rate_permyriad !== 10000
  || canonicalRollup.recurring_attachment.attached !== 1
  || canonicalRollup.recurring_attachment.attached_orders !== 1
  || canonicalRollup.recurring_attachment.attached_prior_orders !== 0) {
  fail('one attachment on one paid order must report a full permyriad rate over one attached order, never a float');
}
const storageRollup = storage.expected_rollup;
if (storageRollup.revenue.net_micro_usd !== 0
  || storageRollup.recurring_attachment.attachment_rate_permyriad !== null
  || storageRollup.recurring_attachment.attached_orders !== 0
  || storageRollup.recurring_attachment.attached_prior_orders !== 0
  || storageRollup.contribution_margin.margin_share_pct !== null
  || storageRollup.contribution_margin.margin_micro_usd !== -2230) {
  fail('the zero-revenue storage month must report zeros, a null rate and a null share, never silence');
}
for (const [section, basis] of [
  [canonicalRollup.generation, 'observed'],
  [canonicalRollup.outreach, 'observed'],
  [canonicalRollup.support, 'observed'],
  [canonicalRollup.revenue, 'observed'],
  [canonicalRollup.recurring_attachment, 'observed'],
  [canonicalRollup.estimates.support_cost_micro_usd, 'estimate'],
  [canonicalRollup.estimates.outreach_cost_micro_usd, 'estimate']
]) {
  if (section.basis !== basis || !BASIS_KINDS.includes(section.basis)) {
    fail('every rollup line must carry its own frozen basis');
  }
}

// 4. The cross-contract facts, asserted against the owning documents'
// own frozen text — the budget line this rollup counts by, the
// costs-never-leave line it keeps internal, the orders-module
// discipline its projections mirror, the recurring-agreement
// boundary its attachment refuses to price, the gate its rollup
// feeds, and the manual-send rule its outreach cost records.
for (const [file, marker] of [
  [approvalDocPath, 'cumulative recorded cost across all attempts — approved, rejected and QA-failed alike'],
  [storageDocPath, 'cost figures never leave this record'],
  [lifecycleDocPath, 'never the order, the price or any payment mechanics'],
  [lifecycleDocPath, 'The paid order record, prices, payment mechanics | orders module (platform workstream)'],
  [ownershipDocPath, 'If it is a paid human service or a recurring agreement, it belongs to 360Web'],
  [gatesDocPath, 'What changed in conversion, cost, or quality?'],
  [outreachDocPath, 'the system never sends.'],
  [adr4Path, 'never sends. No contact-form submission.'],
  [adr3Path, '**Guided launch ($99):** assisted launch.'],
  [ctaDocPath, 'the free claim is not a price, it is the product']
]) {
  if (!docIncludes(fs.readFileSync(file, 'utf8'), marker)) {
    fail('a boundary this contract imports is gone from its owning document: ' + marker + ' (' + file + ')');
  }
}

// 5. Module surface: exactly the frozen imports and exports, and no
// transport-shaped export — the module decides, the platform
// workstream persists and serves.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^;]*?from\s'[^']*';/g),
  (m) => m[0].trim());
const importSpecifiers = importLines.map((line) => /from\s'([^']*)'/.exec(line)[1]);
if (JSON.stringify(importSpecifiers.sort()) !== JSON.stringify([
  '../approval/approval-rules.mjs',
  '../claim/claim-cta-rules.mjs',
  '../claim/direct-download-rules.mjs',
  '../events/lifecycle-events-rules.mjs',
  'node:crypto'
].sort())) fail('the rules module\'s imports drifted from the frozen surface: the sibling contracts\' own frozen vocabularies plus node:crypto\'s deterministic primitives, and nothing else');
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'checkAssumptionSet', 'checkOutreachCostRecord', 'checkSupportTimeRecord',
  'economicsEntryId', 'rollupEconomics'
].sort())) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'AGREEMENT_ID_PATTERN', 'ASSUMPTION_ENTRY_FIELDS', 'ASSUMPTION_KIND', 'ASSUMPTION_NAMES',
  'ASSUMPTION_SET_FIELDS', 'ATTACHMENT_FIELDS', 'ATTACHMENT_KIND', 'BASIS_KINDS',
  'ESTIMATED_MARGIN_COMPONENTS', 'FORBIDDEN_ASSUMPTION_NAME_PATTERN', 'GENERATION_COST_FIELDS',
  'GENERATION_COST_KIND', 'INSTANT_PATTERN', 'MARGIN_BASIS', 'OCCURRENCE_ID_PATTERN',
  'ORDER_STATUSES', 'OUTREACH_CHANNELS', 'OUTREACH_COST_FIELDS', 'OUTREACH_COST_KIND',
  'REFUND_FIELDS', 'REFUND_ID_PATTERN', 'REFUND_KIND', 'REFUSAL_CODES', 'REVISION_ID_PATTERN',
  'ROLLUP_KIND', 'SETTLEMENT_FIELDS', 'SETTLEMENT_KIND', 'SUPPORT_ACTIVITIES',
  'SUPPORT_TIME_FIELDS', 'SUPPORT_TIME_KIND', 'UNIT_ECONOMICS_RULES_VERSION'
].sort())) fail('the module\'s exported constants drifted from the frozen surface');
// The safe-integer discipline, asserted structurally: no measure
// anywhere in the module may pass through Number.isInteger, which
// admits integral doubles outside the safe range and prices them
// into Infinity; every gate and every arithmetic step below runs
// on Number.isSafeInteger with checked sums and products.
if (/Number\.isInteger\(/.test(moduleSource)) {
  fail('no measure may be gated on Number.isInteger — an unsafe integer is not an exact measure');
}
for (const name of exportedFunctions.concat(exportedConstants)) {
  // The frozen surface above already pins the decision vocabulary —
  // the checks are the gates, the constants are the frozen shapes.
  // What may never appear is a transport verb: the module decides;
  // the platform workstream persists and serves.
  if (/(fetch|send|mail|dispatch|emit|post|publish|notify|charge|purchase|provision|deploy|repo|account|signup|callback)/i.test(name)) {
    fail('no transport-shaped export may exist in the module surface — the module decides, the platform workstream serves: ' + name);
  }
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const firedRefusals = new Set();
const okAssumptionNames = new Set();
const okChannels = new Set();
const okActivities = new Set();
const okApprovalStates = new Set();
const seenOrderStatuses = new Set();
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

// 6. The three tables. Marker strings cross-read the canonical and
// storage sections so the fixture cannot drift from the family's own
// story.
const listOwners = {
  canonical: {
    generation_records: canonical.generation_records,
    outreach_cost_records: canonical.outreach_cost_records,
    support_time_records: canonical.support_time_records,
    settlements: canonical.settlements,
    // The prior-context slots resolve the same canonical records by
    // marker: December's order and December's refund are January's
    // context, placed by the slot they sit in.
    prior_settlements: canonical.settlements,
    refunds: canonical.refunds,
    prior_refunds: canonical.refunds,
    recurring_attachments: canonical.recurring_attachments
  },
  storage: {
    generation_records: storage.generation_records,
    outreach_cost_records: [],
    support_time_records: [],
    settlements: [],
    prior_settlements: [],
    refunds: [],
    prior_refunds: [],
    recurring_attachments: []
  }
};
const resolveWorkspaceId = (value) => {
  if (value === 'canonical') return fixture.workspace_id;
  if (value === 'storage') return fixture.storage_workspace_id;
  return value;
};
const resolvePeriod = (value) => {
  if (value === 'canonical') return canonical.period;
  if (value === 'storage') return storage.period;
  return value;
};
const resolveAssumptionSet = (value) => {
  if (value === 'canonical') return canonical.assumption_set;
  if (value === 'storage') return storage.assumption_set;
  return value;
};
const resolveListSlot = (value, name) => {
  if (typeof value === 'string') {
    if ((value === 'canonical' || value === 'storage') && name in listOwners[value]) {
      return listOwners[value][name];
    }
    fail('unknown list marker: ' + value + ' for ' + name);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => {
      if (typeof entry !== 'string') return entry;
      const marker = /^(canonical|storage):(\d+)$/.exec(entry);
      if (!marker || !(name in listOwners[marker[1]])) fail('unknown record marker: ' + entry);
      const record = listOwners[marker[1]][name][Number(marker[2])];
      if (!record) fail('record marker out of range: ' + entry);
      return record;
    });
  }
  fail('uncontracted slot shape for ' + name);
};
const recordLists = {
  outreach: canonical.outreach_cost_records,
  support: canonical.support_time_records
};
const resolveRecordCase = (c) => {
  if (typeof c.record !== 'string') return c.record;
  const marker = /^canonical:(\d+)$/.exec(c.record);
  if (!marker || !(c.family in recordLists)) fail('unknown record marker: ' + c.record);
  const record = recordLists[c.family][Number(marker[1])];
  if (!record) fail('record marker out of range: ' + c.record);
  return record;
};
const runRecordCase = (c) => {
  requireMarked(c, 'record case');
  const record = resolveRecordCase(c);
  const verdict = c.family === 'outreach' ? checkOutreachCostRecord(record) : checkSupportTimeRecord(record);
  return { verdict, record };
};
const runAssumptionCase = (c) => {
  requireMarked(c, 'assumption case');
  const set = c.set === 'canonical' ? canonical.assumption_set : c.set;
  return checkAssumptionSet(set);
};
const runRollupCase = (c) => {
  requireMarked(c, 'rollup case');
  const input = {
    workspace_id: resolveWorkspaceId(c.input.workspace_id),
    period: resolvePeriod(c.input.period),
    assumption_set: resolveAssumptionSet(c.input.assumption_set),
    generation_records: resolveListSlot(c.input.generation_records, 'generation_records'),
    outreach_cost_records: resolveListSlot(c.input.outreach_cost_records, 'outreach_cost_records'),
    support_time_records: resolveListSlot(c.input.support_time_records, 'support_time_records'),
    settlements: resolveListSlot(c.input.settlements, 'settlements'),
    prior_settlements: resolveListSlot(c.input.prior_settlements, 'prior_settlements'),
    refunds: resolveListSlot(c.input.refunds, 'refunds'),
    prior_refunds: resolveListSlot(c.input.prior_refunds, 'prior_refunds'),
    recurring_attachments: resolveListSlot(c.input.recurring_attachments, 'recurring_attachments')
  };
  for (const record of input.generation_records) okApprovalStates.add(record.approval_state);
  for (const record of input.outreach_cost_records) okChannels.add(record.channel);
  for (const record of input.support_time_records) okActivities.add(record.activity);
  for (const record of input.settlements) seenOrderStatuses.add(record.status);
  return rollupEconomics(input);
};
const resolveExpectedRollup = (value) => {
  if (value === 'canonical') return canonical.expected_rollup;
  if (value === 'storage') return storage.expected_rollup;
  return value;
};

const tables = [
  [fixture.assumption_cases, runAssumptionCase, 'assumption'],
  [fixture.record_cases, runRecordCase, 'record'],
  [fixture.rollup_cases, runRollupCase, 'rollup']
];

const outputs = [];
let assumptionOk = 0;
let recordOk = 0;
let rollupOk = 0;
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    if (label === 'record') {
      const { verdict, record } = run(c);
      if (c.expected === 'ok') {
        if (!verdict.ok) fail((c.name || 'record case') + ': unexpected refusal ' + verdict.refusal);
        recordOk += 1;
        if (record.channel) okChannels.add(record.channel);
        if (record.activity) okActivities.add(record.activity);
        if (c.seed_story === true && record.entry_id !== economicsEntryId(record)) {
          fail((c.name || 'record case') + ': a canonical entry id does not recompute from its own natural key');
        }
      } else {
        expectRefusal(verdict, c, 'record case');
      }
      outputs.push(stableStringify(verdict));
    } else if (label === 'assumption') {
      const verdict = run(c);
      if (c.expected === 'ok') {
        if (!verdict.ok) fail((c.name || 'assumption case') + ': unexpected refusal ' + verdict.refusal);
        assumptionOk += 1;
        for (const entry of verdict.set.entries) okAssumptionNames.add(entry.name);
      } else {
        expectRefusal(verdict, c, 'assumption case');
      }
      outputs.push(stableStringify(verdict));
    } else {
      const verdict = run(c);
      if (c.expected_refusal) {
        expectRefusal(verdict, c, 'rollup case');
      } else {
        if (!verdict.ok) fail((c.name || 'rollup case') + ': unexpected refusal ' + verdict.refusal);
        rollupOk += 1;
        const expected = resolveExpectedRollup(c.expected);
        if (stableStringify(verdict.rollup) !== stableStringify(expected)) {
          fail((c.name || 'rollup case') + ': rollup mismatch:\n'
            + '  produced: ' + stableStringify(verdict.rollup) + '\n'
            + '  expected: ' + stableStringify(expected));
        }
      }
      outputs.push(stableStringify(verdict));
    }
  }
}

// The ok rollups' assumption sets rehearse both frozen rates too.
for (const c of fixture.rollup_cases) {
  if (c.expected_refusal) continue;
  const set = resolveAssumptionSet(c.input.assumption_set);
  const verdict = checkAssumptionSet(set);
  if (verdict.ok) {
    for (const entry of verdict.set.entries) okAssumptionNames.add(entry.name);
  }
}

// 7. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const outcome = run(c);
    secondPass.push(stableStringify(label === 'record' ? outcome.verdict : outcome));
  }
}
for (let index = 0; index < outputs.length; index += 1) {
  if (outputs[index] !== secondPass[index]) {
    fail('case ' + index + ' is not replay-stable across two identical passes');
  }
}

// 8. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary
// the contract must not carry — every refusal code, both bases, both
// declared rates, the outreach channel, all four support activities,
// all five approval states and both order statuses.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const undeclaredRates = ASSUMPTION_NAMES.filter((name) => !okAssumptionNames.has(name));
if (undeclaredRates.length > 0) fail('assumption rates never declared in an ok case: ' + undeclaredRates.join(', '));
const unrehearsedChannels = OUTREACH_CHANNELS.filter((channel) => !okChannels.has(channel));
if (unrehearsedChannels.length > 0) fail('outreach channels never recorded in an ok case: ' + unrehearsedChannels.join(', '));
const unrehearsedActivities = SUPPORT_ACTIVITIES.filter((activity) => !okActivities.has(activity));
if (unrehearsedActivities.length > 0) fail('support activities never recorded in an ok case: ' + unrehearsedActivities.join(', '));
const unrehearsedStates = APPROVAL_STATES.filter((state) => !okApprovalStates.has(state));
if (unrehearsedStates.length > 0) {
  fail('approval states never counted in an ok rollup: ' + unrehearsedStates.join(', ')
    + ' — every stored attempt state was spent too');
}
const unrehearsedStatuses = ORDER_STATUSES.filter((status) => !seenOrderStatuses.has(status));
if (unrehearsedStatuses.length > 0) fail('order statuses never rehearsed: ' + unrehearsedStatuses.join(', '));

console.log('PASS: ' + assumptionOk + ' assumption set(s) declared, ' + recordOk + ' record(s) admitted, '
  + rollupOk + ' rollup(s) computed across 2 identical passes ('
  + (fixture.assumption_cases.length - assumptionOk) + ' assumption refusal(s) — a measurement-posing belief, an assumed conversion, a fabricated target, an unfrozen rate, a zero, negative, fractional or unsafe rate, invented fields, a missing rate and automation\'s declaration all rehearsed; '
  + (fixture.record_cases.length - recordOk) + ' record refusal(s) — an estimate riding a record, an out-of-vocabulary channel or activity, empty or unsafe measures, a zone-less instant, tampered ids, an occurrence id outside the frozen shape, an occurrence id that is not a primitive string, a revision id outside the frozen shape, a supersedes binding that is neither null nor a frozen revision id and automation\'s records all rehearsed; '
  + (fixture.rollup_cases.length - rollupOk) + ' rollup refusal(s) — an inverted or zone-less period, cross-workspace records, an out-of-period settlement, a duplicate order, a send under equivalent offsets, a corrected send or session replayed (a revision id the log already carries, the effective one verbatim or the stale original after its correction), a revision id replayed onto another occurrence, a correction binding to a revision its correction already superseded, a correction binding to a revision the log never carried, a second original for a logged occurrence, an unmatched or cap-crossing refund (a prior period\'s refunds carried into the cap), an unpaid attachment, a pending order, the free claim, a zero amount, invented fields, a foreign kind, ids that are not primitive strings, an arithmetic overflow and the assumption gate\'s own refusals at the rollup\'s door all rehearsed), all '
  + REFUSAL_CODES.length + ' refusal codes, both bases, both declared rates, the outreach channel, all four support activities, all five approval states and both order statuses rehearsed; the ok rollups carry money in exact integer micro-USD — a US$99.50 payment with a US$0.50 partial refund, a January refund and a January attachment naming December\'s carried prior settlement, two agreements on one paid order reporting a 10000-permyriad rate over one attached order, and two independent events sharing one recorded instant — two sends, two operators\' sessions and two equal-minute sessions — both counting; the revision teeth rehearse too — a correction restoring a superseded value honestly under a new revision id in both operator families, and a send and a session corrected across the period boundary resolved in both adjacent windows, the original period reporting nothing for the moved occurrence and the corrected period counting it exactly once with its correction; the canonical story is one clock across four frozen fixtures with every entry id recomputing from its occurrence natural key, the measured values, the recorded instant and the revision ids never in it, the canonical month is honestly red at '
  + (canonicalRollup.contribution_margin.margin_micro_usd / 1000000).toFixed(2) + ' USD margin with its estimated component named, the storage cross-reads are the artifact fixtures\' own records field for field, the owning documents still carry their boundary lines, and the module\'s surface imports only the sibling contracts\' own frozen vocabularies plus node:crypto, gates every measure on Number.isSafeInteger, and cannot fetch, send, charge or publish anything');
