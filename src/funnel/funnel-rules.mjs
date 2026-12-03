// Funnel metrics rules (docs/contracts/FUNNEL-METRICS.md, revision 1).
//
// Pure, offline decision module for the M5 dashboard funnel:
// discovered → qualified → generated → approved → contacted → engaged →
// claimed → imported → published, with paid assistance as a parallel
// branch that is never required for publication. The module projects
// one cohort's funnel from stage entries that are the owning
// contracts' own frozen records — the lead store's lifecycle audit
// rows, the artifact generation records, the preview activity events,
// the claim family's records and the consented lifecycle events — and
// it never fetches, renders or displays anything: the module decides,
// the dashboard renders.
//
// Its imports are exactly the landed sibling contracts' own frozen
// vocabularies (the claim CTA's paid tiers; the notifications
// contract's qualifying activity set, itself derived from the preview
// activity contract's own family) plus node:crypto's deterministic
// primitives for the entry ids. Nothing else: no clock, no randomness,
// no state, no filesystem, no network.

import { createHash } from 'node:crypto';
import { PAID_TIERS } from '../claim/claim-cta-rules.mjs';
import { QUALIFYING_TYPES } from '../notifications/notification-rules.mjs';

export const FUNNEL_RULES_VERSION = 1;

// The milestone's own nine stages, in the milestone's own order. The
// vocabulary is closed: a tenth sequential stage is a schema_version
// bump, never a widening.
export const FUNNEL_STAGES = [
  'discovered', 'qualified', 'generated', 'approved', 'contacted',
  'engaged', 'claimed', 'imported', 'published'
];

// The parallel branch. It is deliberately NOT a stage: it never gates
// publication and publication never gates it. Its frozen predecessor
// is 'claimed' only because the paid order record binds a claim.
export const PARALLEL_BRANCH = 'paid_assistance';

// The order rule's own table: every stage's frozen predecessor. The
// funnel's monotonicity is exactly this map and nothing more — paid
// assistance constrains nothing past its claim, so a publication
// without a purchase and a purchase without a publication are both
// legal rows.
export const STAGE_PREDECESSORS = {
  qualified: 'discovered',
  generated: 'qualified',
  approved: 'generated',
  contacted: 'approved',
  engaged: 'contacted',
  claimed: 'engaged',
  imported: 'claimed',
  published: 'imported',
  paid_assistance: 'claimed'
};

export const ENTRY_KIND = 'funnel-stage-entry';

// The entry envelope is an allowlist, not a denylist: an invented
// field is malformed by absence of permission, the frozen-shape
// discipline of the sibling contracts.
export const ENTRY_ENVELOPE_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'lead_id', 'stage',
  'occurred_at', 'root_ref'
];

// Per-stage binding allowlists. Each binding names the owning record
// the entry projects: the lifecycle transition (root_ref alone), the
// artifact generation (artifact_id and its own cost), the qualifying
// activity (activity_type), the verified claim (claim and verification
// refs), the consented lifecycle events (claim_ref), the paid order
// (order, claim and the paid kind). No binding ever carries a contact
// channel, a credential, a token or a price: attribution rides the
// public source_url only.
export const STAGE_BINDING_FIELDS = {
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
};

export const COST_OBSERVATION_KIND = 'funnel-cost-observation';

// Observed spend only. Generation spend never rides an observation:
// it is the artifact generation record's own cost_micro_usd, carried
// on every generated entry. The ledger that produces these
// observations is the cost-reporting workstream's.
export const COST_SCOPES = ['discovery', 'outreach'];

// The estimates boundary: the funnel divides observed spend only. An
// estimated amount is the reporting contract's concern and refuses
// here — the pilot's own "distinguish estimates from observed
// measurements" line, made executable at the division.
export const COST_BASIS_VALUES = ['observed'];

export const COST_OBSERVATION_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'observation_id', 'scope',
  'basis', 'amount_micro_usd', 'observed_at', 'source_url', 'lead_id'
];

// The frozen instant form is the owning fixtures' own: exact ISO-8601
// UTC with milliseconds. A looser form is malformed, never parsed.
export const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// The store's own provisional key shape, read strictly: two
// non-empty segments. The (workspace_id, lead_id) pair is the store's
// dedupe boundary and this projection's too.
export const LEAD_ID_PATTERN = /^mi:.+:.+$/;

export const REFUSAL_CODES = [
  'cohort_malformed',
  'entry_malformed',
  'entry_stage_unknown',
  'entry_not_qualifying',
  'entry_unpaid_service',
  'entry_unverified_claim',
  'entry_workspace_mismatch',
  'entry_window_mismatch',
  'entry_not_in_cohort',
  'entry_out_of_order'
];

export const COST_REFUSAL_CODES = [
  'cost_malformed',
  'cost_scope_unknown',
  'cost_basis_estimated',
  'cost_workspace_mismatch',
  'cost_window_mismatch',
  'cost_not_in_cohort'
];

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isInstant = (value) =>
  typeof value === 'string' && INSTANT_PATTERN.test(value)
  && Number.isFinite(Date.parse(value));
const isNonNegativeInteger = (value) =>
  Number.isInteger(value) && value >= 0;

// The entry's id is the SHA-256 of its own natural key — the
// workspace, the lead, the stage and the root record — U+0000-joined,
// the deterministic-id discipline the activity and lifecycle event
// families already froze. An identical replay produces a
// byte-identical id and the projection dedupes by construction.
export function funnelEntryId(entry) {
  return createHash('sha256')
    .update([entry.workspace_id, entry.lead_id, entry.stage, entry.root_ref]
      .join('\u0000'), 'utf8')
    .digest('hex');
}

// The per-entry shape gate, pure and context-free: envelope shape,
// the closed stage vocabulary, and the per-stage binding guards. The
// contextual guards (workspace, window, cohort membership, order)
// are projectCohort's own, in its own documented sweep order.
//
// Guard order; the first refusal wins:
//   1. entry_malformed      envelope or binding shape (allowlists)
//   2. entry_stage_unknown  the closed vocabulary
//   3. entry_not_qualifying  engaged only: raw_visit is a scanner-like
//                            GET, not engagement
//   4. entry_unpaid_service  paid only: the free claim is the product,
//                            never a purchase
//   5. entry_unverified_claim claimed only: no link alone grants
//                            ownership; the verification record binds
export function checkStageEntry(entry) {
  if (!isPlainObject(entry)) return { ok: false, refusal: 'entry_malformed' };
  if (entry.schema_version !== 1 || entry.kind !== ENTRY_KIND) {
    return { ok: false, refusal: 'entry_malformed' };
  }
  // The stage must be an own property before any binding list is
  // read: an inherited name ('constructor', 'toString') resolves on
  // a plain map read and its value is not iterable, so the
  // own-check is the vocabulary gate's own precondition — an
  // inherited name is an unknown stage, never a TypeError.
  const stageIsOwn = Object.hasOwn(STAGE_BINDING_FIELDS, entry.stage);
  const bindingFields = stageIsOwn ? STAGE_BINDING_FIELDS[entry.stage] : [];
  const allowed = new Set([...ENTRY_ENVELOPE_FIELDS, ...bindingFields]);
  for (const field of Object.keys(entry)) {
    if (!allowed.has(field)) return { ok: false, refusal: 'entry_malformed' };
  }
  for (const field of ENTRY_ENVELOPE_FIELDS) {
    if (!(field in entry)) return { ok: false, refusal: 'entry_malformed' };
  }
  if (typeof entry.workspace_id !== 'string' || entry.workspace_id.length === 0
    || entry.workspace_id !== entry.workspace_id.toLowerCase()) {
    return { ok: false, refusal: 'entry_malformed' };
  }
  if (typeof entry.lead_id !== 'string' || !LEAD_ID_PATTERN.test(entry.lead_id)) {
    return { ok: false, refusal: 'entry_malformed' };
  }
  if (typeof entry.root_ref !== 'string' || entry.root_ref.length === 0) {
    return { ok: false, refusal: 'entry_malformed' };
  }
  if (!isInstant(entry.occurred_at)) return { ok: false, refusal: 'entry_malformed' };
  if (!stageIsOwn) {
    return { ok: false, refusal: 'entry_stage_unknown' };
  }
  for (const field of STAGE_BINDING_FIELDS[entry.stage]) {
    // Two bindings have their own guards, never this loop's string
    // shape: cost_micro_usd is the one integer binding — the
    // generation record's own cost — guarded directly below, and
    // verification_ref is the one binding whose absence is its own
    // refusal (guard 5 below), because an unverified claim is a
    // semantic failure, never a shape failure.
    if (field === 'cost_micro_usd' || field === 'verification_ref') continue;
    const value = entry[field];
    if (typeof value !== 'string' || value.length === 0) {
      return { ok: false, refusal: 'entry_malformed' };
    }
  }
  if (entry.stage === 'generated'
    && !isNonNegativeInteger(entry.cost_micro_usd)) {
    return { ok: false, refusal: 'entry_malformed' };
  }
  if (entry.stage === 'engaged' && !QUALIFYING_TYPES.includes(entry.activity_type)) {
    return { ok: false, refusal: 'entry_not_qualifying' };
  }
  if (entry.stage === 'paid_assistance' && !PAID_TIERS.includes(entry.service)) {
    return { ok: false, refusal: 'entry_unpaid_service' };
  }
  if (entry.stage === 'claimed'
    && (typeof entry.verification_ref !== 'string'
      || entry.verification_ref.length === 0)) {
    return { ok: false, refusal: 'entry_unverified_claim' };
  }
  return { ok: true };
}

// The cost observation gate, same discipline. Guard order; the first
// refusal wins:
//   1. cost_malformed       envelope or binding shape
//   2. cost_scope_unknown   discovery | outreach only — generation
//                           spend rides the generated entries
//   3. cost_basis_estimated observed only — estimates never divide
export function checkCostObservation(observation) {
  if (!isPlainObject(observation)) return { ok: false, refusal: 'cost_malformed' };
  if (observation.schema_version !== 1
    || observation.kind !== COST_OBSERVATION_KIND) {
    return { ok: false, refusal: 'cost_malformed' };
  }
  for (const field of Object.keys(observation)) {
    if (!COST_OBSERVATION_FIELDS.includes(field)) {
      return { ok: false, refusal: 'cost_malformed' };
    }
  }
  for (const field of COST_OBSERVATION_FIELDS) {
    // source_url and lead_id are the scope's own conditional bindings:
    // present exactly when the scope requires them, enforced by the
    // per-scope guards below — never unconditionally, or the
    // discovery observation could never carry its source alone.
    if (field === 'source_url' || field === 'lead_id') continue;
    if (!(field in observation)) return { ok: false, refusal: 'cost_malformed' };
  }
  if (typeof observation.workspace_id !== 'string'
    || observation.workspace_id.length === 0
    || observation.workspace_id !== observation.workspace_id.toLowerCase()) {
    return { ok: false, refusal: 'cost_malformed' };
  }
  if (typeof observation.observation_id !== 'string'
    || observation.observation_id.length === 0) {
    return { ok: false, refusal: 'cost_malformed' };
  }
  if (!isInstant(observation.observed_at)) return { ok: false, refusal: 'cost_malformed' };
  if (!isNonNegativeInteger(observation.amount_micro_usd)) {
    return { ok: false, refusal: 'cost_malformed' };
  }
  if (!COST_SCOPES.includes(observation.scope)) {
    return { ok: false, refusal: 'cost_scope_unknown' };
  }
  if (!COST_BASIS_VALUES.includes(observation.basis)) {
    return { ok: false, refusal: 'cost_basis_estimated' };
  }
  // The scope's binding is present exactly when its scope requires it
  // — the outreach draft record's own conditional discipline. A
  // discovery observation binds its source; carrying a lead binding
  // too is overreach, and vice versa: the wrong binding present at
  // all refuses.
  if (observation.scope === 'discovery') {
    if ('lead_id' in observation) return { ok: false, refusal: 'cost_malformed' };
    if (typeof observation.source_url !== 'string' || observation.source_url.length === 0) {
      return { ok: false, refusal: 'cost_malformed' };
    }
  }
  if (observation.scope === 'outreach') {
    if ('source_url' in observation) return { ok: false, refusal: 'cost_malformed' };
    if (typeof observation.lead_id !== 'string' || !LEAD_ID_PATTERN.test(observation.lead_id)) {
      return { ok: false, refusal: 'cost_malformed' };
    }
  }
  return { ok: true };
}

const ppmFloor = (count, denominator) =>
  denominator === 0 ? null : Math.floor((count * 1000000) / denominator);
const perLead = (totalMicroUsd, leadCount) => leadCount === 0 ? null : {
  amount_micro_usd: Math.floor(totalMicroUsd / leadCount),
  remainder_micro_usd: totalMicroUsd % leadCount
};
// The lower-middle median, floored: deterministic, no averaging — the
// honest median an even-count cohort can reproduce byte for byte.
const lowerMiddleMedian = (values) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};
const earliest = (entries) => {
  let best = null;
  for (const entry of entries) {
    if (best === null || entry.occurred_at < best.occurred_at
      || (entry.occurred_at === best.occurred_at && entry.root_ref < best.root_ref)) {
      best = entry;
    }
  }
  return best;
};
// The parallel branch counts distinct order_ids, never roots: the
// same order read back under a second root is one order — the
// commercial fact is the order, while the entry's natural key is
// the root. First occurrence in input order wins, the entry dedup's
// own discipline.
const distinctOrders = (paidEntries) => {
  const seenOrderIds = new Set();
  const orders = [];
  for (const paid of paidEntries) {
    if (seenOrderIds.has(paid.order_id)) continue;
    seenOrderIds.add(paid.order_id);
    orders.push(paid);
  }
  return orders;
};

// The projection. Two sweeps, both in input order; the first refusal
// wins within the sweep that fires it, and sweep one completes before
// sweep two begins:
//   sweep one (per entry, input order): the shape gate above, then
//     6. entry_workspace_mismatch — the entry is another workspace's
//     7. entry_window_mismatch  — discovered only: the cohort is the
//                                discovery window by definition
//   sweep two (per surviving entry, input order):
//     8. entry_not_in_cohort — a later stage of a lead the window
//                              never admitted
//     9. entry_out_of_order  — the predecessor table: the predecessor
//                              stage entry must exist and its first
//                              instant must not be later (equal is
//                              legal; the store's own chains may share
//                              a minute)
//   then costs, in input order:
//     the cost gate above, then cost_workspace_mismatch,
//     cost_window_mismatch (discovery only: the window bounds
//     discovery, so a discovery observation outside it is another
//     cohort's ledger) and cost_not_in_cohort (an outreach
//     observation for a lead the window never admitted — spend the
//     caller cannot attribute to this cohort refuses rather than
//     silently dividing over it). An outreach observation for a
//     cohort lead counts at any instant, trailing spend past
//     cohort_to included, because the window bounds discovery only
//     and the lead is the spend's own binding.
//
// Deduplication is by the entry's own natural key (workspace, lead,
// stage, root_ref): a replayed root is a no-op, byte-identical, and
// the first occurrence in input order is the record — the ledger's
// own order is the rule. Earliest occurred_at and the root_ref
// tie-break are the stage-instant rule, never the dedup rule. A
// lead enters a stage once, however many qualifying roots it has;
// regeneration costs still sum, one root at a time.
export function projectCohort(input) {
  if (!isPlainObject(input)) return { ok: false, refusal: 'cohort_malformed' };
  const { workspace_id, cohort_from, cohort_to } = input;
  if (typeof workspace_id !== 'string' || workspace_id.length === 0
    || workspace_id !== workspace_id.toLowerCase()
    || !isInstant(cohort_from) || !isInstant(cohort_to)
    || !(Date.parse(cohort_from) < Date.parse(cohort_to))) {
    return { ok: false, refusal: 'cohort_malformed' };
  }
  const entries = Array.isArray(input.entries) ? input.entries : null;
  if (entries === null) return { ok: false, refusal: 'cohort_malformed' };
  const costObservations = Array.isArray(input.cost_observations)
    ? input.cost_observations
    : (input.cost_observations === undefined ? [] : null);
  if (costObservations === null) return { ok: false, refusal: 'cohort_malformed' };

  // Sweep one: shape, vocabulary and the pure per-stage guards, then
  // the workspace and the discovery window, all in input order.
  const shaped = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const shape = checkStageEntry(entry);
    if (!shape.ok) return { ok: false, refusal: shape.refusal, entry_index: index };
    if (entry.workspace_id !== workspace_id) {
      return { ok: false, refusal: 'entry_workspace_mismatch', entry_index: index };
    }
    if (entry.stage === 'discovered'
      && !(Date.parse(cohort_from) <= Date.parse(entry.occurred_at)
        && Date.parse(entry.occurred_at) < Date.parse(cohort_to))) {
      return { ok: false, refusal: 'entry_window_mismatch', entry_index: index };
    }
    shaped.push({ entry, index });
  }

  // Dedup by natural key; the first occurrence in input order is the
  // record, so a replayed root changes nothing.
  const seenKeys = new Set();
  const valid = [];
  for (const { entry, index } of shaped) {
    const key = funnelEntryId(entry);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    valid.push({ entry, index });
  }

  // Group every surviving entry per lead per stage, in input order.
  // The projection reads a ledger, not a story: a later stage's root
  // may be recorded before an earlier one, so the guards below check
  // every entry against the complete grouped view, never against
  // whichever entries happened to be processed first.
  const stageGroups = new Map();
  for (const { entry } of valid) {
    if (!stageGroups.has(entry.lead_id)) stageGroups.set(entry.lead_id, new Map());
    const groups = stageGroups.get(entry.lead_id);
    if (!groups.has(entry.stage)) groups.set(entry.stage, []);
    groups.get(entry.stage).push(entry);
  }

  // The cohort: leads with at least one in-window discovered root —
  // every surviving discovered root is in-window by the sweep-one
  // guard. First entry wins attribution: the earliest discovered
  // root's own source_url is the lead's source, the store's own
  // column.
  const leads = new Map();
  for (const [leadId, groups] of stageGroups) {
    const discoveredEntries = groups.get('discovered');
    if (!discoveredEntries || discoveredEntries.length === 0) continue;
    leads.set(leadId, {
      lead_id: leadId,
      source_url: earliest(discoveredEntries).source_url,
      stages: groups
    });
  }

  // Sweep two: cohort membership and the order table, in input order,
  // every entry checked against the complete grouped view.
  for (const { entry, index } of valid) {
    if (entry.stage === 'discovered') continue;
    const lead = leads.get(entry.lead_id);
    if (!lead) {
      return { ok: false, refusal: 'entry_not_in_cohort', entry_index: index };
    }
    const predecessor = STAGE_PREDECESSORS[entry.stage];
    const predecessorEntries = lead.stages.get(predecessor);
    if (!predecessorEntries || predecessorEntries.length === 0) {
      return { ok: false, refusal: 'entry_out_of_order', entry_index: index };
    }
    const predecessorFirst = earliest(predecessorEntries);
    if (Date.parse(predecessorFirst.occurred_at) > Date.parse(entry.occurred_at)) {
      return { ok: false, refusal: 'entry_out_of_order', entry_index: index };
    }
  }

  // Costs, in input order: the observation gate, then the workspace,
  // then each scope's own cohort binding. The window bounds discovery
  // only — the contract's own late-discovery line — so a discovery
  // observation must sit inside it, while an outreach observation is
  // bound by its cohort lead: the lead's own trailing spend past
  // cohort_to counts, never refuses, exactly as the lead's later
  // stages do. A discovery observation for a source with no cohort
  // lead is legal and stays visible — spend with no yield is a row,
  // never a silent drop.
  const discoveryCosts = [];
  const outreachCosts = [];
  for (let index = 0; index < costObservations.length; index += 1) {
    const observation = costObservations[index];
    const shape = checkCostObservation(observation);
    if (!shape.ok) return { ok: false, refusal: shape.refusal, cost_index: index };
    if (observation.workspace_id !== workspace_id) {
      return { ok: false, refusal: 'cost_workspace_mismatch', cost_index: index };
    }
    if (observation.scope === 'discovery'
      && !(Date.parse(cohort_from) <= Date.parse(observation.observed_at)
        && Date.parse(observation.observed_at) < Date.parse(cohort_to))) {
      return { ok: false, refusal: 'cost_window_mismatch', cost_index: index };
    }
    if (observation.scope === 'outreach' && !leads.has(observation.lead_id)) {
      return { ok: false, refusal: 'cost_not_in_cohort', cost_index: index };
    }
    (observation.scope === 'discovery' ? discoveryCosts : outreachCosts).push(observation);
  }

  // Aggregation. Per lead and stage: the first entry is the stage's
  // timestamp; the root count is the stage's own entry count, so a
  // regeneration shows without ever counting a lead twice.
  const leadRows = [];
  for (const lead of leads.values()) {
    const stages = {};
    for (const stage of FUNNEL_STAGES) {
      const stageEntries = lead.stages.get(stage);
      if (!stageEntries || stageEntries.length === 0) continue;
      stages[stage] = earliest(stageEntries).occurred_at;
    }
    const paidEntries = lead.stages.get(PARALLEL_BRANCH) ?? [];
    const orders = distinctOrders(paidEntries);
    const services = [];
    for (const order of orders) {
      if (!services.includes(order.service)) services.push(order.service);
    }
    leadRows.push({
      lead_id: lead.lead_id,
      source_url: lead.source_url,
      stages,
      paid: orders.length === 0 ? null : {
        first_at: earliest(paidEntries).occurred_at,
        order_count: orders.length,
        services
      }
    });
  }
  leadRows.sort((a, b) =>
    a.stages.discovered < b.stages.discovered ? -1
      : a.stages.discovered > b.stages.discovered ? 1
        : a.lead_id < b.lead_id ? -1 : a.lead_id > b.lead_id ? 1 : 0);

  const denominator = leads.size;
  const stages = {};
  let previousCount = null;
  for (const stage of FUNNEL_STAGES) {
    let count = 0;
    let entryCount = 0;
    let firstAtEarliest = null;
    let firstAtLatest = null;
    const stepDurations = [];
    const predecessor = STAGE_PREDECESSORS[stage];
    for (const lead of leads.values()) {
      const stageEntries = lead.stages.get(stage);
      if (!stageEntries || stageEntries.length === 0) continue;
      count += 1;
      entryCount += stageEntries.length;
      const firstAt = earliest(stageEntries).occurred_at;
      if (firstAtEarliest === null || firstAt < firstAtEarliest) firstAtEarliest = firstAt;
      if (firstAtLatest === null || firstAt > firstAtLatest) firstAtLatest = firstAt;
      if (stage !== 'discovered') {
        const predecessorFirst = earliest(lead.stages.get(predecessor)).occurred_at;
        stepDurations.push(Date.parse(firstAt) - Date.parse(predecessorFirst));
      }
    }
    stages[stage] = {
      lead_count: count,
      entry_count: entryCount,
      first_at_earliest: firstAtEarliest,
      first_at_latest: firstAtLatest,
      step_ms_median: lowerMiddleMedian(stepDurations),
      of_denominator_ppm: ppmFloor(count, denominator),
      of_previous_ppm: previousCount === null ? null : ppmFloor(count, previousCount)
    };
    previousCount = count;
  }

  const paidLeads = leadRows.filter((row) => row.paid !== null);
  const publishedLeads = leadRows.filter((row) => row.stages.published !== undefined);
  const servicesCount = {};
  let orderCount = 0;
  let paidFirstAtEarliest = null;
  let paidFirstAtLatest = null;
  for (const lead of leads.values()) {
    const paidEntries = lead.stages.get(PARALLEL_BRANCH) ?? [];
    const orders = distinctOrders(paidEntries);
    orderCount += orders.length;
    for (const order of orders) {
      servicesCount[order.service] = (servicesCount[order.service] ?? 0) + 1;
    }
    if (paidEntries.length > 0) {
      const firstAt = earliest(paidEntries).occurred_at;
      if (paidFirstAtEarliest === null || firstAt < paidFirstAtEarliest) paidFirstAtEarliest = firstAt;
      if (paidFirstAtLatest === null || firstAt > paidFirstAtLatest) paidFirstAtLatest = firstAt;
    }
  }
  const parallel = {
    paid_assistance: {
      lead_count: paidLeads.length,
      order_count: orderCount,
      first_at_earliest: paidFirstAtEarliest,
      first_at_latest: paidFirstAtLatest,
      services: servicesCount
    },
    // The parallel branch's own teeth, measured: a publication with
    // no purchase is the free route and a purchase with no
    // publication is assistance mid-journey — both are rows, never
    // errors, because paid never gates publication.
    free_publications: publishedLeads.filter((row) => row.paid === null).length,
    paid_without_publication: paidLeads.filter((row) => row.stages.published === undefined).length
  };

  // Costs. Discovery spend is every observation in the window,
  // including sources that yielded no lead. Generation spend is the
  // generation records' own cost, every deduped root once. Outreach
  // spend is every observation, each cohort lead's own — trailing
  // spend past the window's close included, because the window
  // bounds discovery only. All integer micro-USD; the per-lead
  // divisions carry their remainders rather than round.
  const discoveryBySource = new Map();
  let discoveryTotal = 0;
  const seenCostIds = new Set();
  for (const observation of discoveryCosts) {
    if (seenCostIds.has(observation.observation_id)) continue;
    seenCostIds.add(observation.observation_id);
    discoveryTotal += observation.amount_micro_usd;
    discoveryBySource.set(observation.source_url,
      (discoveryBySource.get(observation.source_url) ?? 0) + observation.amount_micro_usd);
  }
  let generationTotal = 0;
  const outreachByLead = new Map();
  let outreachTotal = 0;
  for (const observation of outreachCosts) {
    if (seenCostIds.has(observation.observation_id)) continue;
    seenCostIds.add(observation.observation_id);
    outreachTotal += observation.amount_micro_usd;
    outreachByLead.set(observation.lead_id,
      (outreachByLead.get(observation.lead_id) ?? 0) + observation.amount_micro_usd);
  }
  for (const lead of leads.values()) {
    for (const entry of lead.stages.get('generated') ?? []) {
      generationTotal += entry.cost_micro_usd;
    }
  }

  // Attribution: one row per source — every cohort lead's own source
  // and every source with observed discovery spend, so spend without
  // a lead stays visible. The row's costs are scoped to the source's
  // own leads; its rates divide those costs only.
  const sourceRows = new Map();
  const sourceRow = (sourceUrl) => {
    if (!sourceRows.has(sourceUrl)) {
      sourceRows.set(sourceUrl, {
        source_url: sourceUrl,
        denominator: 0,
        stage_lead_counts: {},
        paid_lead_count: 0,
        discovery_micro_usd: 0,
        generation_micro_usd: 0,
        outreach_micro_usd: 0,
        leads: []
      });
    }
    return sourceRows.get(sourceUrl);
  };
  for (const lead of leads.values()) {
    const row = sourceRow(lead.source_url);
    row.denominator += 1;
    row.leads.push(lead);
    for (const entry of lead.stages.get('generated') ?? []) {
      row.generation_micro_usd += entry.cost_micro_usd;
    }
    row.outreach_micro_usd += outreachByLead.get(lead.lead_id) ?? 0;
    if ((lead.stages.get(PARALLEL_BRANCH) ?? []).length > 0) row.paid_lead_count += 1;
    for (const stage of FUNNEL_STAGES) {
      if ((lead.stages.get(stage) ?? []).length === 0) continue;
      row.stage_lead_counts[stage] = (row.stage_lead_counts[stage] ?? 0) + 1;
    }
  }
  // A source's discovery spend is the source's own, added once per
  // row whether or not the window admitted any of its leads.
  for (const [sourceUrl, spend] of discoveryBySource) {
    sourceRow(sourceUrl).discovery_micro_usd = spend;
  }
  const attribution = [...sourceRows.values()].sort((a, b) =>
    a.source_url < b.source_url ? -1 : a.source_url > b.source_url ? 1 : 0)
    .map((row) => ({
      source_url: row.source_url,
      denominator: row.denominator,
      stage_lead_counts: row.stage_lead_counts,
      paid_lead_count: row.paid_lead_count,
      costs: {
        discovery_micro_usd: row.discovery_micro_usd,
        generation_micro_usd: row.generation_micro_usd,
        outreach_micro_usd: row.outreach_micro_usd,
        per_qualified_lead: perLead(row.discovery_micro_usd, row.stage_lead_counts.qualified ?? 0),
        per_generated_lead: perLead(
          row.discovery_micro_usd + row.generation_micro_usd,
          row.stage_lead_counts.generated ?? 0),
        per_paid_lead: perLead(
          row.discovery_micro_usd + row.generation_micro_usd + row.outreach_micro_usd,
          row.paid_lead_count)
      }
    }));

  const costs = {
    discovery_micro_usd: discoveryTotal,
    generation_micro_usd: generationTotal,
    outreach_micro_usd: outreachTotal,
    total_micro_usd: discoveryTotal + generationTotal + outreachTotal,
    // Costs accrued up to and including each stage's own work,
    // divided by the leads that reached it. Spend before
    // qualification is discovery spend; generation adds the
    // artifacts' own costs; outreach adds the draft spend. A stage
    // no lead reached reports null, never a division by zero.
    per_qualified_lead: perLead(discoveryTotal, stages.qualified.lead_count),
    per_generated_lead: perLead(discoveryTotal + generationTotal, stages.generated.lead_count),
    per_paid_lead: perLead(
      discoveryTotal + generationTotal + outreachTotal, parallel.paid_assistance.lead_count)
  };

  return {
    ok: true,
    funnel: {
      workspace_id,
      cohort_from,
      cohort_to,
      denominator,
      stages,
      parallel,
      attribution,
      costs,
      leads: leadRows
    }
  };
}
