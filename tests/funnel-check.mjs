import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FUNNEL_RULES_VERSION,
  FUNNEL_STAGES,
  PARALLEL_BRANCH,
  STAGE_PREDECESSORS,
  ENTRY_KIND,
  ENTRY_ENVELOPE_FIELDS,
  STAGE_BINDING_FIELDS,
  COST_OBSERVATION_KIND,
  COST_SCOPES,
  COST_BASIS_VALUES,
  COST_OBSERVATION_FIELDS,
  INSTANT_PATTERN,
  LEAD_ID_PATTERN,
  REFUSAL_CODES,
  COST_REFUSAL_CODES,
  funnelEntryId,
  checkStageEntry,
  checkCostObservation,
  projectCohort
} from '../src/funnel/funnel-rules.mjs';
import { PAID_TIERS, CLAIM_TIERS } from '../src/claim/claim-cta-rules.mjs';
import { QUALIFYING_TYPES } from '../src/notifications/notification-rules.mjs';

// Freezes the funnel metrics contract (docs/contracts/FUNNEL-METRICS.md)
// against its fictional fixture,
// tests/fixtures/funnel/funnel-metrics.json. The rules live in
// src/funnel/funnel-rules.mjs (pure, offline; its only imports are
// node:crypto's deterministic primitives and the two sibling
// contracts' own frozen vocabularies — the claim CTA's paid tiers and
// the notifications contract's qualifying set) so the contract cannot
// drift from its rehearsal. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the nine
//      discovered rows and their sources are the lead-query seed's
//      own, the roofing chain's qualification, G3 root and manual
//      send are the seed's own audit rows, the full-chain lead's
//      claim, verification, import, publication and paid order are
//      the claim family's own frozen records (owner-verification,
//      direct-download and lifecycle-events fixtures), and the
//      second workspace's row and the ghost-business key are the
//      seed's own, kept for the refusal cases that prove the
//      workspace wall and the cohort boundary,
//   3. verifies the milestone's own teeth: the ten names in the
//      milestone's own order with paid assistance as the parallel
//      branch; every denominator a floored integer ppm of observed
//      rows, never a rounded percentage; every per-lead cost an
//      integer floor plus its carried remainder, null on an empty
//      denominator; both parallel-branch directions rehearsed (a
//      free publication and assistance mid-journey); an order read
//      under two roots counted once — the branch counts distinct
//      order_ids, never roots; spend on a source with no lead
//      staying visible; a cohort lead's trailing outreach spend
//      past the window's close counting — the window bounds
//      discovery only; and an estimate never dividing,
//   4. replays the whole canonical input twice over — every entry and
//      observation duplicated byte for byte, then a tampered root
//      replay — and requires byte-identical output, so
//      deduplication is by construction, first occurrence wins,
//   5. replays the refusal table and requires every verdict to
//      reproduce exactly — an invented field, an invented stage, an
//      inherited property name that is not a stage either, a raw
//      visit, a free-riding order, an unverified claim, another
//      workspace's row, a pre-window discovery, a lead the window
//      never admitted, a contacted entry with no approved artifact
//      behind it, an activity before the first contact, an invented
//      cost field, a generation-scoped observation, an estimate,
//      another workspace's spend, pre-window discovery spend and
//      outreach spend for a lead the window never admitted,
//   6. verifies the module's surface: exactly the frozen imports and
//      exports, and no fetch-, send- or render-shaped export — the
//      module decides, the dashboard renders,
//   7. requires every frozen refusal code (all 16), all nine stages
//      plus the parallel branch, and both paid kinds to be rehearsed,
//      so no dead vocabulary can accrete, and replays every table a
//      second time requiring byte-identical output.
// A fixture change fails the pin until it is updated deliberately
// with the full fixture diff in the pull request (AGENTS.md freeze
// policy; never re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a
// live cost ledger, a provisioned observation source or a rendered
// dashboard; the ledger's producer is the contract's open point 2 and
// per-deploy evidence is G7's job — and it contacts nobody,
// provisions nothing and publishes nothing.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'funnel', 'funnel-metrics.json');
const modulePath = path.join(root, 'src', 'funnel', 'funnel-rules.mjs');
const seedPath = path.join(root, 'tests', 'fixtures', 'lead-query', 'seed.sql');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const ovFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'owner-verification.json');
const ddFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'direct-download.json');
const lifecycleFixturePath = path.join(root, 'tests', 'fixtures', 'events', 'lifecycle-events.json');
const contractDocPath = path.join(root, 'docs', 'contracts', 'FUNNEL-METRICS.md');
const leadStoreDocPath = path.join(root, 'docs', 'contracts', 'LEAD-STORE-AND-LIFECYCLE.md');
const approvalDocPath = path.join(root, 'docs', 'contracts', 'GENERATION-APPROVAL.md');
const outreachDocPath = path.join(root, 'docs', 'contracts', 'OUTREACH-DRAFTS-AND-COMPLIANCE.md');
const activityDocPath = path.join(root, 'docs', 'contracts', 'PREVIEW-ACTIVITY-EVENTS.md');
const notificationsDocPath = path.join(root, 'docs', 'contracts', 'NOTIFICATIONS-AND-FOLLOW-UP.md');
const ovDocPath = path.join(root, 'docs', 'contracts', 'OWNER-VERIFICATION-AND-CLAIM-BINDING.md');
const lifecycleEventsDocPath = path.join(root, 'docs', 'contracts', 'CONSENTED-LIFECYCLE-EVENTS.md');
const ctaDocPath = path.join(root, 'docs', 'contracts', 'CLAIM-CTA-AND-TIER-OFFERS.md');
const gatesDocPath = path.join(root, 'docs', 'architecture', 'LIFECYCLE-AND-REVIEW-GATES.md');
const adr3Path = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const adr4Path = path.join(root, 'docs', 'adr', '0004-human-review-gates-and-manual-outreach.md');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change
// fails this line until the pin is updated deliberately (AGENTS.md
// freeze policy).
const FIXTURE_SHA256 = '8d40a653fe56926722d5d4db9c652a0dbf25ade4e8a2548b083f8e9577a9d09b';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const ovFixture = JSON.parse(fs.readFileSync(ovFixturePath, 'utf8'));
const ddFixture = JSON.parse(fs.readFileSync(ddFixturePath, 'utf8'));
const lifecycleFixture = JSON.parse(fs.readFileSync(lifecycleFixturePath, 'utf8'));
const canonical = fixture.canonical;
const expected = canonical.expected;
const seedSql = fs.readFileSync(seedPath, 'utf8');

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

// Frozen contract constants (FUNNEL-METRICS §1–§5).
if (FUNNEL_RULES_VERSION !== 1) fail('FUNNEL_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(FUNNEL_STAGES) !== JSON.stringify([
  'discovered', 'qualified', 'generated', 'approved', 'contacted',
  'engaged', 'claimed', 'imported', 'published'
])) fail('FUNNEL_STAGES drifted from the milestone\'s own nine names, in the milestone\'s own order');
if (PARALLEL_BRANCH !== 'paid_assistance') {
  fail('PARALLEL_BRANCH drifted from the milestone\'s own parallel branch name');
}
if (stableStringify(STAGE_PREDECESSORS) !== stableStringify({
  qualified: 'discovered',
  generated: 'qualified',
  approved: 'generated',
  contacted: 'approved',
  engaged: 'contacted',
  claimed: 'engaged',
  imported: 'claimed',
  published: 'imported',
  paid_assistance: 'claimed'
})) fail('STAGE_PREDECESSORS drifted from the frozen order table');
// The order table covers exactly the ordered stages plus the parallel
// branch, and every predecessor is itself a frozen name.
if (JSON.stringify(Object.keys(STAGE_PREDECESSORS).sort()) !== JSON.stringify(
  [...FUNNEL_STAGES.slice(1), PARALLEL_BRANCH].sort())) {
  fail('the order table must cover exactly the nine stages\' successors plus the parallel branch');
}
for (const [stage, predecessor] of Object.entries(STAGE_PREDECESSORS)) {
  if (!FUNNEL_STAGES.includes(predecessor)) {
    fail('a predecessor must be a frozen stage name: ' + stage + ' -> ' + predecessor);
  }
}
if (ENTRY_KIND !== 'funnel-stage-entry' || COST_OBSERVATION_KIND !== 'funnel-cost-observation') {
  fail('the entry and observation kinds drifted from the frozen literals');
}
if (JSON.stringify(ENTRY_ENVELOPE_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'lead_id', 'stage',
  'occurred_at', 'root_ref'
])) fail('ENTRY_ENVELOPE_FIELDS drifted from the frozen envelope allowlist');
if (stableStringify(STAGE_BINDING_FIELDS) !== stableStringify({
  discovered: ['source_url'],
  qualified: [],
  generated: ['artifact_id', 'cost_micro_usd'],
  approved: ['artifact_id'],
  contacted: [],
  engaged: ['activity_type'],
  claimed: ['claim_ref', 'verification_ref'],
  imported: ['claim_ref'],
  published: ['claim_ref'],
  paid_assistance: ['order_id', 'claim_ref', 'service']
})) fail('STAGE_BINDING_FIELDS drifted from the frozen per-stage binding allowlists');
if (JSON.stringify(COST_SCOPES) !== JSON.stringify(['discovery', 'outreach'])) {
  fail('COST_SCOPES drifted from the frozen two — generation spend rides the entries');
}
if (JSON.stringify(COST_BASIS_VALUES) !== JSON.stringify(['observed'])) {
  fail('COST_BASIS_VALUES drifted: observed only, an estimate never divides');
}
if (JSON.stringify(COST_OBSERVATION_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'observation_id', 'scope',
  'basis', 'amount_micro_usd', 'observed_at', 'source_url', 'lead_id'
])) fail('COST_OBSERVATION_FIELDS drifted from the frozen observation allowlist');
if (!INSTANT_PATTERN.test('2026-11-20T09:05:00.000Z')
  || INSTANT_PATTERN.test('2026-11-20T09:05:00Z')
  || INSTANT_PATTERN.test('2026-11-20T09:05:00.000+00:00')
  || INSTANT_PATTERN.test('2026-11-20 09:05:00.000Z')) {
  fail('INSTANT_PATTERN must be exact ISO-8601 UTC with milliseconds, never parsed loose');
}
if (!LEAD_ID_PATTERN.test('mi:harbor light repair:hastings')
  || LEAD_ID_PATTERN.test('mi:only') || LEAD_ID_PATTERN.test('mi::hastings')
  || LEAD_ID_PATTERN.test('harbor:light')) {
  fail('LEAD_ID_PATTERN must be the store\'s own provisional key shape, read strictly');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'cohort_malformed', 'entry_malformed', 'entry_stage_unknown',
  'entry_not_qualifying', 'entry_unpaid_service', 'entry_unverified_claim',
  'entry_workspace_mismatch', 'entry_window_mismatch', 'entry_not_in_cohort',
  'entry_out_of_order'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');
if (JSON.stringify(COST_REFUSAL_CODES) !== JSON.stringify([
  'cost_malformed', 'cost_scope_unknown', 'cost_basis_estimated',
  'cost_workspace_mismatch', 'cost_window_mismatch', 'cost_not_in_cohort'
])) fail('COST_REFUSAL_CODES drifted from the frozen cost refusal vocabulary');

// The allowlists are the minimize-data teeth, asserted structurally:
// no field of any shape this contract freezes can name a contact
// channel, a credential or a price. The one deliberate url is the
// public source_url — attribution rides it and nothing identity-shaped
// rides anything.
for (const [name, allowlist] of [
  ['ENTRY_ENVELOPE_FIELDS', ENTRY_ENVELOPE_FIELDS],
  ...Object.entries(STAGE_BINDING_FIELDS).map(([stage, fields]) =>
    ['STAGE_BINDING_FIELDS.' + stage, fields])
]) {
  for (const field of allowlist) {
    if (/(email|phone|contact|channel|credential|token|secret|password|session|cookie|price|amount|address)/i.test(field)) {
      fail(name + ' must never carry a channel-, credential- or price-shaped field: ' + field);
    }
  }
}
for (const field of COST_OBSERVATION_FIELDS) {
  if (/(email|phone|contact|channel|credential|token|secret|password|session|cookie|price)/i.test(field)) {
    fail('COST_OBSERVATION_FIELDS must never carry a channel-, credential- or price-shaped field: ' + field);
  }
}
// source_url is the one permitted url, and it is permitted exactly
// where attribution needs it: discovered bindings and discovery-scope
// observations.
if (!STAGE_BINDING_FIELDS.discovered.includes('source_url')
  || !COST_OBSERVATION_FIELDS.includes('source_url')) {
  fail('source_url must stay the frozen public attribution binding');
}

// 1. Fixture envelope. The workspace is the claim family's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'funnel-metrics-fixture') fail('fixture.kind must be funnel-metrics-fixture');
if (!INSTANT_PATTERN.test(fixture.frozen_at)) {
  fail('fixture.frozen_at is not the frozen instant form: ' + fixture.frozen_at);
}
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');
if (fixture.workspace_id !== manifest.workspace_id
  || fixture.workspace_id !== ovFixture.workspace_id
  || fixture.workspace_id !== lifecycleFixture.workspace_id) {
  fail('fixture.workspace_id must be the claim family\'s own frozen workspace');
}
const { cohort_from: cohortFrom, cohort_to: cohortTo } = canonical.cohort;
if (!INSTANT_PATTERN.test(cohortFrom) || !INSTANT_PATTERN.test(cohortTo)
  || !(Date.parse(cohortFrom) < Date.parse(cohortTo))) {
  fail('the canonical cohort window must be the frozen instant form, half-open and strictly ordered');
}

// 2. Provenance: every entry and observation is marked seed_story or
// hypothetical, exactly one flag, with a note — a continuation past a
// frozen seed is named, never smuggled.
const provenanceByRoot = new Map(canonical.provenance.map((row) => [row.root_ref, row]));
for (const entry of canonical.entries) {
  const row = provenanceByRoot.get(entry.root_ref);
  if (!row) fail('every canonical entry needs a provenance row: ' + entry.root_ref);
  if (row.seed_story === row.hypothetical) {
    fail('a provenance row must mark exactly one of seed_story or hypothetical: ' + entry.root_ref);
  }
  if (typeof row.note !== 'string' || !row.note) {
    fail('a provenance row must carry its note: ' + entry.root_ref);
  }
}
for (const observation of canonical.cost_observations) {
  const row = provenanceByRoot.get(observation.observation_id);
  if (!row) fail('every cost observation needs a provenance row: ' + observation.observation_id);
  if (row.seed_story !== false || row.hypothetical !== true) {
    fail('a cost observation is rehearsal data and must be marked hypothetical: ' + observation.observation_id);
  }
}
if (provenanceByRoot.size !== canonical.entries.length + canonical.cost_observations.length) {
  fail('the provenance rows must cover exactly the entries and observations');
}

// 3. Canonical shape: every entry and observation passes its own
// gate, every natural key is distinct, and the vocabulary used is the
// imported vocabularies', never a restatement.
const entryIds = new Set();
const stagesUsed = new Set();
for (const entry of canonical.entries) {
  const verdict = checkStageEntry(entry);
  if (!verdict.ok) fail('a canonical entry refuses its own gate: ' + entry.root_ref + ' -> ' + verdict.refusal);
  if (entry.workspace_id !== fixture.workspace_id) {
    fail('a canonical entry must be scoped to the fixture\'s own workspace: ' + entry.root_ref);
  }
  if (!INSTANT_PATTERN.test(entry.occurred_at)) {
    fail('a canonical entry instant must be the frozen form: ' + entry.root_ref);
  }
  const id = funnelEntryId(entry);
  if (entryIds.has(id)) fail('two canonical entries share a natural key — the fixture cannot dedupe its own story');
  entryIds.add(id);
  stagesUsed.add(entry.stage);
  if (entry.stage === 'discovered'
    && !(Date.parse(cohortFrom) <= Date.parse(entry.occurred_at)
      && Date.parse(entry.occurred_at) < Date.parse(cohortTo))) {
    fail('a canonical discovered root must sit inside the cohort window: ' + entry.root_ref);
  }
  if (entry.stage === 'engaged' && !QUALIFYING_TYPES.includes(entry.activity_type)) {
    fail('a canonical engaged entry must ride the imported qualifying set: ' + entry.root_ref);
  }
  if (entry.stage === 'paid_assistance' && !PAID_TIERS.includes(entry.service)) {
    fail('a canonical paid entry must ride the imported paid tiers: ' + entry.root_ref);
  }
  if (entry.stage === 'claimed') {
    if (!/^claim_[0-9a-f]{20}$/.test(entry.claim_ref) || !/^ovr_[0-9a-f]{20}$/.test(entry.verification_ref)) {
      fail('a canonical claimed entry must bind the claim family\'s own id shapes: ' + entry.root_ref);
    }
  }
  if ((entry.stage === 'paid_assistance') && !/^ord_[0-9a-f]{20}$/.test(entry.order_id)) {
    fail('a canonical paid entry must bind the orders family\'s own id shape: ' + entry.root_ref);
  }
}
for (const observation of canonical.cost_observations) {
  const verdict = checkCostObservation(observation);
  if (!verdict.ok) fail('a canonical observation refuses its own gate: ' + observation.observation_id + ' -> ' + verdict.refusal);
  // The window bounds discovery only: a discovery observation sits
  // inside it like a discovered entry, while an outreach observation
  // is bound by its cohort lead and may sit at any instant.
  if (observation.scope === 'discovery'
    && !(Date.parse(cohortFrom) <= Date.parse(observation.observed_at)
      && Date.parse(observation.observed_at) < Date.parse(cohortTo))) {
    fail('a canonical discovery observation must sit inside the cohort window: ' + observation.observation_id);
  }
  if (observation.scope === 'outreach'
    && !canonical.entries.some((e) =>
      e.stage === 'discovered' && e.lead_id === observation.lead_id)) {
    fail('a canonical outreach observation must bind a cohort lead: ' + observation.observation_id);
  }
}
// The accepted late-outreach case, rehearsed and pinned: the window
// bounds discovery only, so a cohort lead's trailing outreach spend
// — observed after cohort_to — counts, and the frozen outreach
// total must include it.
const trailingOutreach = canonical.cost_observations.filter((o) =>
  o.scope === 'outreach' && Date.parse(cohortTo) <= Date.parse(o.observed_at));
if (trailingOutreach.length === 0) {
  fail('the canonical story must rehearse accepted late outreach: the window bounds discovery only, and a cohort lead\'s own trailing outreach spend counts');
}
const canonicalOutreachSum = canonical.cost_observations
  .filter((o) => o.scope === 'outreach')
  .reduce((sum, o) => sum + o.amount_micro_usd, 0);
// The whole funnel is rehearsed on the accepted side: all nine stages
// plus the parallel branch, and both paid kinds.
for (const stage of [...FUNNEL_STAGES, PARALLEL_BRANCH]) {
  if (!stagesUsed.has(stage)) fail('the canonical story must rehearse every stage: ' + stage);
}
const paidServicesUsed = canonical.entries
  .filter((e) => e.stage === PARALLEL_BRANCH).map((e) => e.service);
for (const kind of PAID_TIERS) {
  if (!paidServicesUsed.includes(kind)) {
    fail('the canonical story must purchase under both paid kinds: ' + kind);
  }
}

// 4. Seed cross-reads: the store family's own rows, read back
// strictly. The lifecycle audit rows and the lead rows are parsed
// from the seed's own SQL text, the outreach check's own discipline.
const lifecycleRows = new Map();
const lifecycleRowRe = /\('([^']+)', '(tr_[^']+)', '(mi:[^']+)', (NULL|'[^']*'), '([a-z_]+)', '([^']*)', '([^']*)', '([^']+)'\)/g;
for (const [, ws, transitionId, lead, fromState, toState, reason, , at] of seedSql.matchAll(lifecycleRowRe)) {
  lifecycleRows.set(transitionId, {
    ws,
    lead,
    from: fromState === 'NULL' ? null : fromState.replace(/^'|'$/g, ''),
    to: toState,
    reason,
    at
  });
}
const leadRowsByWorkspace = new Map();
const leadRowRe = /\('([^']+)', '(mi:[^']+)', '[^']*', '[^']*', '[^']*', '[^']*', '([^']*)',/g;
for (const [, ws, lead, sourceUrl] of seedSql.matchAll(leadRowRe)) {
  leadRowsByWorkspace.set(ws + '\u0000' + lead, sourceUrl);
}
const seedSourceOf = (ws, lead) => leadRowsByWorkspace.get(ws + '\u0000' + lead);
for (const entry of canonical.entries) {
  if (!entry.root_ref.startsWith('tr_')) continue;
  if (provenanceByRoot.get(entry.root_ref).seed_story !== true) continue;
  const row = lifecycleRows.get(entry.root_ref);
  if (!row) fail('a seed-story entry root must be the seed\'s own audit row: ' + entry.root_ref);
  if (row.ws !== entry.workspace_id || row.lead !== entry.lead_id || row.at !== entry.occurred_at) {
    fail('a seed-story entry drifted from the seed\'s own row: ' + entry.root_ref);
  }
}
for (const entry of canonical.entries) {
  if (entry.stage !== 'discovered') continue;
  const source = seedSourceOf(entry.workspace_id, entry.lead_id);
  if (source !== entry.source_url) {
    fail('a discovered entry\'s source must be the seed\'s own lead row source: ' + entry.lead_id);
  }
}
// The store's own teeth, read back: qualification is the review
// admission, the roofing G3 is the site_approved row, and the
// roofing contact is the manual send.
const roofingQualified = lifecycleRows.get('tr_hlr2_05');
if (!roofingQualified || roofingQualified.from !== 'needs_review'
  || roofingQualified.to !== 'review') {
  fail('the seed\'s own needs_review to review transition is the qualification root');
}
const roofingApproved = lifecycleRows.get('tr_hlr2_06');
if (!roofingApproved || roofingApproved.from !== 'review'
  || roofingApproved.to !== 'site_approved') {
  fail('the seed\'s own review to site_approved transition is the G3 root');
}
const roofingSent = lifecycleRows.get('tr_hlr2_09');
if (!roofingSent || roofingSent.from !== 'approved' || roofingSent.to !== 'sent'
  || !roofingSent.reason.includes('sent manually outside the system')) {
  fail('the seed\'s own approved to sent row is the manual-send root');
}
// The workspace wall and the cohort boundary rehearse on the seed's
// own rows: the second workspace's separate lead, and the ghost
// business key that never became a lead row.
const secondWorkspaceRow = lifecycleRows.get('tr_w2_01');
const SECOND_WORKSPACE = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52';
if (!secondWorkspaceRow || secondWorkspaceRow.ws !== SECOND_WORKSPACE
  || secondWorkspaceRow.lead !== 'mi:harbor light repair:hastings'
  || secondWorkspaceRow.at !== '2026-11-29T09:00:00.000Z') {
  fail('the seed must carry the second workspace\'s own discovered row');
}
const suppressionStart = seedSql.indexOf('INSERT INTO suppression');
const suppressionBlock = seedSql.slice(suppressionStart, seedSql.indexOf(';', suppressionStart));
if (!suppressionBlock.includes("'mi:ghost business:hastings'")) {
  fail('the seed must carry the ghost-business suppression row the boundary cases read');
}
for (const c of fixture.projection_cases) {
  if (c.expected_refusal === 'entry_workspace_mismatch') {
    const entry = c.input.entries[0];
    if (entry.workspace_id !== secondWorkspaceRow.ws
      || entry.lead_id !== secondWorkspaceRow.lead
      || entry.root_ref !== 'tr_w2_01'
      || entry.occurred_at !== secondWorkspaceRow.at
      || entry.source_url !== seedSourceOf(SECOND_WORKSPACE, 'mi:harbor light repair:hastings')) {
      fail('the workspace-mismatch case must be the seed\'s own second-workspace row, verbatim');
    }
  }
  if (c.expected_refusal === 'cost_not_in_cohort' || c.expected_refusal === 'entry_not_in_cohort') {
    const named = JSON.stringify(c.input).includes('mi:ghost business:hastings');
    if (!named) {
      fail('the cohort-boundary cases must read the seed\'s own ghost-business key: ' + c.name);
    }
  }
}

// 5. Claim-family cross-reads: the full-chain lead's late stages are
// the claim family's own frozen records, field for field.
const repairEntries = canonical.entries.filter((e) =>
  e.lead_id === ovFixture.canonical.verification.lead_ref);
if (repairEntries.length === 0) fail('the canonical story must carry the claim family\'s own lead');
const claimedEntry = repairEntries.find((e) => e.stage === 'claimed');
if (!claimedEntry
  || claimedEntry.claim_ref !== ddFixture.canonical.claim.claim_id
  || claimedEntry.verification_ref !== ovFixture.canonical.verification.owner_ref
  || claimedEntry.occurred_at !== ovFixture.canonical.verification.completed_at) {
  fail('the canonical claimed entry must be the claim family\'s own claim bound to its own completed verification');
}
for (const generated of repairEntries.filter((e) => e.stage === 'generated')) {
  if (generated.artifact_id !== ddFixture.canonical.claim.artifact_id) {
    fail('the canonical generated entries must bind the claim family\'s own claim artifact');
  }
}
const lifecycleEvent = (type) =>
  lifecycleFixture.canonical.expected_events.find((e) => e.type === type);
for (const [stage, type] of [['imported', 'site.imported'], ['published', 'site.published']]) {
  const event = lifecycleEvent(type);
  const entry = repairEntries.find((e) => e.stage === stage);
  if (!entry || entry.root_ref !== event.event_id
    || entry.occurred_at !== event.occurred_at || entry.claim_ref !== event.claim_ref) {
    fail('the canonical ' + stage + ' entry must be the lifecycle events fixture\'s own ' + type + ' event, verbatim');
  }
}
const order = lifecycleFixture.canonical.order;
const paidEntry = repairEntries.find((e) => e.stage === PARALLEL_BRANCH);
if (!paidEntry || paidEntry.order_id !== order.order_id
  || paidEntry.claim_ref !== order.claim_ref || paidEntry.service !== order.service
  || paidEntry.occurred_at !== order.purchased_at) {
  fail('the canonical paid entry must be the lifecycle events fixture\'s own canonical order, field for field');
}

// 6. The expected projection: the module's own output, frozen, then
// re-derived in this check from the expected's own numbers so the
// freeze is self-consistent arithmetic, never an echo.
const canonicalInput = () => ({
  workspace_id: fixture.workspace_id,
  cohort_from: cohortFrom,
  cohort_to: cohortTo,
  entries: canonical.entries,
  cost_observations: canonical.cost_observations
});
const canonicalVerdict = projectCohort(canonicalInput());
if (!canonicalVerdict.ok) {
  fail('the canonical cohort refuses: ' + canonicalVerdict.refusal);
}
if (stableStringify(canonicalVerdict.funnel) !== stableStringify(expected)) {
  fail('the canonical projection drifted from the frozen expected projection:\n'
    + '  produced: ' + stableStringify(canonicalVerdict.funnel) + '\n'
    + '  expected: ' + stableStringify(expected));
}
const funnel = expected;
const perLeadRecompute = (totalMicroUsd, leadCount) => leadCount === 0 ? null : {
  amount_micro_usd: Math.floor(totalMicroUsd / leadCount),
  remainder_micro_usd: totalMicroUsd % leadCount
};
if (funnel.denominator !== funnel.leads.length || funnel.denominator < 1) {
  fail('the denominator must be exactly the cohort\'s lead rows');
}
if (JSON.stringify(Object.keys(funnel.stages)) !== JSON.stringify(FUNNEL_STAGES)) {
  fail('the expected stages must be exactly the milestone\'s own nine, in order');
}
let previousCount = null;
for (const stage of FUNNEL_STAGES) {
  const row = funnel.stages[stage];
  if (row.lead_count < 1) fail('the canonical story must carry leads at every stage: ' + stage);
  if (row.entry_count < row.lead_count) {
    fail('entry_count must count every root while lead_count counts leads once: ' + stage);
  }
  if (row.of_denominator_ppm !== Math.floor((row.lead_count * 1000000) / funnel.denominator)) {
    fail('of_denominator_ppm must be the floored integer ppm, never a rounded rate: ' + stage);
  }
  if (stage === 'discovered') {
    if (row.of_previous_ppm !== null || row.step_ms_median !== null) {
      fail('discovered has no predecessor and no step');
    }
  } else {
    if (row.of_previous_ppm !== Math.floor((row.lead_count * 1000000) / previousCount)) {
      fail('of_previous_ppm must be the floored integer ppm of the predecessor stage: ' + stage);
    }
    if (!Number.isInteger(row.step_ms_median) || row.step_ms_median < 0) {
      fail('step_ms_median must be the floored lower-middle median, an integer: ' + stage);
    }
  }
  if (previousCount !== null && row.lead_count > previousCount) {
    fail('the order table makes stage lead counts non-increasing down the funnel: ' + stage);
  }
  if (row.first_at_earliest > row.first_at_latest) {
    fail('a stage\'s earliest first-at cannot sit after its latest: ' + stage);
  }
  previousCount = row.lead_count;
}
const paidLeads = funnel.leads.filter((l) => l.paid !== null);
const publishedLeads = funnel.leads.filter((l) => l.stages.published !== undefined);
if (funnel.parallel.paid_assistance.lead_count !== paidLeads.length
  || funnel.parallel.paid_assistance.order_count !== paidLeads.reduce((sum, l) => sum + l.paid.order_count, 0)) {
  fail('the parallel branch must count paid leads and their orders exactly');
}
// The branch counts distinct order_ids, never roots: the canonical
// story must rehearse an order read back under a second root, and
// the frozen branch must count that order once.
const canonicalOrders = new Map();
for (const entry of canonical.entries.filter((e) => e.stage === PARALLEL_BRANCH)) {
  canonicalOrders.set(entry.order_id, (canonicalOrders.get(entry.order_id) ?? 0) + 1);
}
if (![...canonicalOrders.values()].some((roots) => roots > 1)) {
  fail('the canonical story must rehearse an order read under two roots — the branch counts distinct order_ids, never roots');
}
if (funnel.parallel.paid_assistance.order_count !== canonicalOrders.size) {
  fail('order_count must be distinct order_ids: an order read under two roots is one order, never two');
}
for (const [kind, count] of Object.entries(funnel.parallel.paid_assistance.services)) {
  if (!PAID_TIERS.includes(kind) || count < 1) {
    fail('the parallel branch services must be the imported paid kinds, purchased: ' + kind);
  }
}
if (Object.values(funnel.parallel.paid_assistance.services).reduce((a, b) => a + b, 0)
  !== funnel.parallel.paid_assistance.order_count) {
  fail('the services counts must sum to the order count');
}
if (funnel.parallel.free_publications !== publishedLeads.filter((l) => l.paid === null).length
  || funnel.parallel.paid_without_publication !== paidLeads.filter((l) => l.stages.published === undefined).length) {
  fail('the parallel branch\'s own teeth must count both directions exactly');
}
if (funnel.parallel.free_publications < 1 || funnel.parallel.paid_without_publication < 1) {
  fail('the canonical story must rehearse both parallel-branch directions: a free publication and assistance mid-journey');
}
for (const lead of funnel.leads) {
  if (!lead.stages.discovered) fail('every cohort lead row must carry its discovered instant');
  for (const stage of Object.keys(lead.stages)) {
    if (!FUNNEL_STAGES.includes(stage)) {
      fail('a lead row stage must be a frozen stage name: ' + stage);
    }
  }
  if (lead.paid !== null) {
    for (const kind of lead.paid.services) {
      if (!PAID_TIERS.includes(kind)) {
        fail('a lead\'s paid services must be the imported paid kinds: ' + kind);
      }
    }
  }
}
for (let index = 1; index < funnel.leads.length; index += 1) {
  const a = funnel.leads[index - 1];
  const b = funnel.leads[index];
  if (a.stages.discovered > b.stages.discovered
    || (a.stages.discovered === b.stages.discovered && a.lead_id > b.lead_id)) {
    fail('the lead rows must stay sorted by first discovery, then lead id');
  }
}
if (funnel.costs.total_micro_usd !== funnel.costs.discovery_micro_usd
  + funnel.costs.generation_micro_usd + funnel.costs.outreach_micro_usd) {
  fail('the cost total must be the three scopes\' own sum');
}
if (stableStringify(funnel.costs.per_qualified_lead) !== stableStringify(
  perLeadRecompute(funnel.costs.discovery_micro_usd, funnel.stages.qualified.lead_count))) {
  fail('per_qualified_lead must be observed discovery spend over the qualified leads, floored with its remainder');
}
if (stableStringify(funnel.costs.per_generated_lead) !== stableStringify(
  perLeadRecompute(funnel.costs.discovery_micro_usd + funnel.costs.generation_micro_usd,
    funnel.stages.generated.lead_count))) {
  fail('per_generated_lead must be discovery plus generation spend over the generated leads, floored with its remainder');
}
if (stableStringify(funnel.costs.per_paid_lead) !== stableStringify(
  perLeadRecompute(funnel.costs.discovery_micro_usd + funnel.costs.generation_micro_usd
    + funnel.costs.outreach_micro_usd, funnel.parallel.paid_assistance.lead_count))) {
  fail('per_paid_lead must be all observed spend over the paid leads, floored with its remainder');
}
if (canonicalOutreachSum !== funnel.costs.outreach_micro_usd) {
  fail('the outreach total must be every cohort lead\'s every observation, trailing spend past the window\'s close included');
}
// Attribution: one row per source — every cohort lead's own source
// and every source with observed discovery spend.
const attributionSources = funnel.attribution.map((row) => row.source_url);
for (const lead of funnel.leads) {
  if (!attributionSources.includes(lead.source_url)) {
    fail('every cohort lead\'s own source must carry an attribution row: ' + lead.source_url);
  }
}
for (const observation of canonical.cost_observations) {
  if (observation.scope === 'discovery' && !attributionSources.includes(observation.source_url)) {
    fail('every source with observed discovery spend must carry an attribution row: ' + observation.source_url);
  }
}
if (funnel.attribution.reduce((sum, row) => sum + row.denominator, 0) !== funnel.denominator) {
  fail('the attribution denominators must sum to the cohort denominator');
}
if (funnel.attribution.reduce((sum, row) => sum + row.costs.discovery_micro_usd, 0)
  !== funnel.costs.discovery_micro_usd
  || funnel.attribution.reduce((sum, row) => sum + row.costs.generation_micro_usd, 0)
  !== funnel.costs.generation_micro_usd
  || funnel.attribution.reduce((sum, row) => sum + row.costs.outreach_micro_usd, 0)
  !== funnel.costs.outreach_micro_usd) {
  fail('the attribution rows\' costs must sum to the cohort\'s own totals');
}
for (let index = 1; index < funnel.attribution.length; index += 1) {
  if (funnel.attribution[index - 1].source_url > funnel.attribution[index].source_url) {
    fail('the attribution rows must stay sorted by source');
  }
}
let spendWithoutLead = false;
for (const row of funnel.attribution) {
  for (const [stage, count] of Object.entries(row.stage_lead_counts)) {
    if (!FUNNEL_STAGES.includes(stage) || count > row.denominator) {
      fail('an attribution row\'s stage counts must be frozen stage names within its own denominator');
    }
  }
  if (stableStringify(row.costs.per_qualified_lead) !== stableStringify(
    perLeadRecompute(row.costs.discovery_micro_usd, row.stage_lead_counts.qualified ?? 0))) {
    fail('an attribution row\'s per_qualified_lead must divide its own spend over its own qualified leads');
  }
  if (stableStringify(row.costs.per_generated_lead) !== stableStringify(
    perLeadRecompute(row.costs.discovery_micro_usd + row.costs.generation_micro_usd,
      row.stage_lead_counts.generated ?? 0))) {
    fail('an attribution row\'s per_generated_lead must divide its own spend over its own generated leads');
  }
  if (stableStringify(row.costs.per_paid_lead) !== stableStringify(
    perLeadRecompute(row.costs.discovery_micro_usd + row.costs.generation_micro_usd
      + row.costs.outreach_micro_usd, row.paid_lead_count))) {
    fail('an attribution row\'s per_paid_lead must divide its own spend over its own paid leads');
  }
  if (row.denominator === 0 && row.costs.discovery_micro_usd > 0) spendWithoutLead = true;
}
if (!spendWithoutLead) {
  fail('the canonical story must keep spend on a source with no lead visible — a row, never a silent drop');
}

// 7. Deduplication by construction: the whole canonical input
// replayed verbatim, then a tampered root replay, must both reproduce
// the frozen projection byte for byte — first occurrence wins, and
// dedup precedes the order table.
const replayVerdict = projectCohort({
  ...canonicalInput(),
  entries: [...canonical.entries, ...canonical.entries],
  cost_observations: [...canonical.cost_observations, ...canonical.cost_observations]
});
if (!replayVerdict.ok
  || stableStringify(replayVerdict.funnel) !== stableStringify(expected)) {
  fail('a full verbatim replay must dedupe to the byte-identical projection');
}
const tamperedReplay = canonical.entries.find((e) => e.root_ref === 'gen_hlr_01');
const tamperedVerdict = projectCohort({
  ...canonicalInput(),
  entries: [...canonical.entries,
    { ...tamperedReplay, occurred_at: '2026-11-23T09:00:00.000Z' }]
});
if (!tamperedVerdict.ok
  || stableStringify(tamperedVerdict.funnel) !== stableStringify(expected)) {
  fail('a replayed root with a tampered instant must be a no-op: dedup by the natural key precedes the order table');
}

// 8. The refusal table. Marker resolution first; the first refusal
// wins within the sweep that fires it, and the index is the frozen
// one.
const requireMarked = (c) => {
  if (c.seed_story !== true && c.hypothetical !== true) {
    fail('a projection case must be marked seed_story or hypothetical: ' + (c.name || '(unnamed)'));
  }
  if (typeof c.note !== 'string' || !c.note) {
    fail('a projection case must carry a note: ' + (c.name || '(unnamed)'));
  }
};
const resolveEntries = (listed) => listed.flatMap((item) =>
  item === 'canonical' ? canonical.entries : [item]);
const resolveCosts = (listed) =>
  listed === undefined ? [] : listed.flatMap((item) =>
    item === 'canonical_costs' ? canonical.cost_observations : [item]);
const runCase = (c) => {
  requireMarked(c);
  return projectCohort({
    workspace_id: c.input.workspace_id ?? fixture.workspace_id,
    cohort_from: c.input.cohort_from ?? cohortFrom,
    cohort_to: c.input.cohort_to ?? cohortTo,
    entries: resolveEntries(c.input.entries),
    cost_observations: resolveCosts(c.input.cost_observations)
  });
};
const firedRefusals = new Set();
const caseOutputs = [];
for (const c of fixture.projection_cases) {
  const verdict = runCase(c);
  if (verdict.ok) fail((c.name || 'case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
  if (!REFUSAL_CODES.includes(verdict.refusal)
    && !COST_REFUSAL_CODES.includes(verdict.refusal)) {
    fail((c.name || 'case') + ': uncontracted refusal code ' + verdict.refusal);
  }
  if (verdict.refusal !== c.expected_refusal) {
    fail((c.name || 'case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
  }
  if (c.expected_entry_index !== undefined && verdict.entry_index !== c.expected_entry_index) {
    fail((c.name || 'case') + ': expected entry_index ' + c.expected_entry_index + ', got ' + verdict.entry_index);
  }
  if (c.expected_cost_index !== undefined && verdict.cost_index !== c.expected_cost_index) {
    fail((c.name || 'case') + ': expected cost_index ' + c.expected_cost_index + ', got ' + verdict.cost_index);
  }
  firedRefusals.add(verdict.refusal);
  caseOutputs.push(stableStringify(verdict));
}

// 9. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary
// the contract must not carry — all sixteen codes, once each at
// least.
const allCodes = [...REFUSAL_CODES, ...COST_REFUSAL_CODES];
const unfired = allCodes.filter((code) => !firedRefusals.has(code));
if (unfired.length > 0) fail('refusal codes never rehearsed: ' + unfired.join(', '));
if (allCodes.length !== 16) fail('the frozen refusal vocabulary is exactly sixteen codes');

// 10. Determinism: the second pass must be byte-identical — the
// canonical projection, the replays and every refusal case.
const secondPass = [];
secondPass.push(stableStringify(projectCohort(canonicalInput())));
secondPass.push(stableStringify(projectCohort({
  ...canonicalInput(),
  entries: [...canonical.entries, ...canonical.entries],
  cost_observations: [...canonical.cost_observations, ...canonical.cost_observations]
})));
secondPass.push(stableStringify(projectCohort({
  ...canonicalInput(),
  entries: [...canonical.entries,
    { ...tamperedReplay, occurred_at: '2026-11-23T09:00:00.000Z' }]
})));
for (const c of fixture.projection_cases) secondPass.push(stableStringify(runCase(c)));
const firstPass = [stableStringify(canonicalVerdict), stableStringify(replayVerdict),
  stableStringify(tamperedVerdict), ...caseOutputs];
for (let index = 0; index < firstPass.length; index += 1) {
  if (firstPass[index] !== secondPass[index]) {
    fail('rehearsal ' + index + ' is not replay-stable across two identical passes');
  }
}

// 11. Module surface: exactly the frozen imports and exports, and no
// render- or transport-shaped export — the module decides, the
// dashboard renders.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^;]*?from\s'[^']*';/g),
  (m) => m[0].trim());
const importSpecifiers = importLines.map((line) => /from\s'([^']*)'/.exec(line)[1]);
if (JSON.stringify(importSpecifiers.sort()) !== JSON.stringify([
  '../claim/claim-cta-rules.mjs',
  '../notifications/notification-rules.mjs',
  'node:crypto'
].sort())) fail('the rules module\'s imports drifted from the frozen surface: the two sibling contracts\' own vocabularies, plus node:crypto\'s deterministic primitives, and nothing else');
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'checkCostObservation', 'checkStageEntry', 'funnelEntryId', 'projectCohort'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'COST_BASIS_VALUES', 'COST_OBSERVATION_FIELDS', 'COST_OBSERVATION_KIND',
  'COST_REFUSAL_CODES', 'COST_SCOPES', 'ENTRY_ENVELOPE_FIELDS', 'ENTRY_KIND',
  'FUNNEL_RULES_VERSION', 'FUNNEL_STAGES', 'INSTANT_PATTERN', 'LEAD_ID_PATTERN',
  'PARALLEL_BRANCH', 'REFUSAL_CODES', 'STAGE_BINDING_FIELDS', 'STAGE_PREDECESSORS'
].sort())) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of exportedFunctions.concat(exportedConstants)) {
  if (/(fetch|send|mail|dispatch|emit(?!ter)|post|publish|notify|charge|purchase|provision|deploy|repo|account|signup|callback|render|draw|display)/i.test(name)) {
    fail('no render- or transport-shaped export may exist in the module surface — the module decides, the dashboard renders: ' + name);
  }
}

// 12. The boundary lines this contract imports are still in their
// owning documents, and the contract's own milestone words are its
// own.
for (const [file, marker] of [
  [contractDocPath, 'paid assistance (parallel branch, not required for publication)'],
  [contractDocPath, 'Cohort denominators, event timestamps, attribution, deduplication and cost per generated/qualified/paid'],
  [contractDocPath, 'do not\nassume conversion rates or fabricate revenue targets'],
  [contractDocPath, 'distinguish estimates from observed\nmeasurements'],
  [contractDocPath, 'node tests/funnel-check.mjs'],
  [leadStoreDocPath, 'Every lead enters the store as `discovered`'],
  [leadStoreDocPath, 'append-only lifecycle audit'],
  [approvalDocPath, 'per-attempt `cost_micro_usd`'],
  [approvalDocPath, 'cumulative recorded cost across all attempts'],
  [outreachDocPath, 'The manual send, lead lifecycle states, G4\'s human ownership'],
  [activityDocPath, 'a link visit is never confirmed identity'],
  [notificationsDocPath, '`likely_human_interaction`, `return_visit`, `pricing_view`'],
  [ovDocPath, 'No link alone grants ownership'],
  [lifecycleEventsDocPath, '`site.imported`'],
  [lifecycleEventsDocPath, '`site.published`'],
  [lifecycleEventsDocPath, '`service.purchased`'],
  [ctaDocPath, 'the free claim is not a price, it is the product'],
  [gatesDocPath, 'G3 Site approval'],
  [gatesDocPath, 'Did the customer authorize publication?'],
  [adr3Path, 'optional L&O import'],
  [adr4Path, 'the system prepares at most one draft per manual execution']
]) {
  if (!docIncludes(fs.readFileSync(file, 'utf8'), marker)) {
    fail('a boundary this contract imports is gone from its owning document: ' + marker + ' ('
      + path.relative(root, file) + ')');
  }
}
// The imported vocabularies are the owning contracts' own, never
// restated: the paid kinds are the claim CTA's tiers, and the free
// tier is the product — the canonical story never purchases it.
if (JSON.stringify(PAID_TIERS) !== JSON.stringify(CLAIM_TIERS.filter((t) => t !== 'free'))) {
  fail('the paid kinds must stay the claim CTA contract\'s own paid tiers');
}
if (paidServicesUsed.includes('free') || !CLAIM_TIERS.includes('free')) {
  fail('the canonical story must never purchase the free tier — the free claim is the product, never a purchase');
}

console.log('PASS: ' + funnel.denominator + ' cohort leads projected across all nine stages and the parallel branch ('
  + canonical.entries.length + ' stage entries, '
  + canonical.cost_observations.length + ' observed cost observations), the full-chain lead\'s claim, verification, import, publication and paid order are the claim family\'s own frozen records, the discovered rows and their sources are the seed\'s own, every aggregate re-derived from the frozen expected\'s own numbers (floored integer ppm denominators, lower-middle floored step medians, integer per-lead divisions with carried remainders, both parallel-branch directions rehearsed, an order read under two roots counted once, spend without a lead staying visible, trailing outreach spend past the window\'s close counting because the window bounds discovery only), a verbatim double replay and a tampered root replay reproduce the projection byte for byte, '
  + fixture.projection_cases.length + ' refusal cases rehearse all '
  + allCodes.length + ' refusal codes (a raw visit, a free-riding order, an unverified claim, another workspace\'s row, a pre-window discovery, a lead the window never admitted, an entry out of order both ways, an inherited property name that is not a stage, a generation-scoped observation, an estimate that never divides, and spend the cohort cannot attribute), all across 2 identical passes; the module\'s surface imports only the two sibling contracts\' own vocabularies plus node:crypto, and cannot fetch, render or publish anything');
