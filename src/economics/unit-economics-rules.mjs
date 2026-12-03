// Executable rules for docs/contracts/UNIT-ECONOMICS.md
// (schema_version: 1). The third M5 bullet: report generation
// costs, outreach costs, support time, revenue, refunds, recurring
// attachment and contribution margin — and distinguish estimates
// from observed measurements. The distinction is the contract's
// spine: every quantity the rollup reports is either an observed
// measurement rooted in an append-only record family this contract
// can name, or an estimate declared in a versioned assumption set,
// and the two never share a total. An estimate may be a rate of
// cost or time; it may never be an assumed outcome — a conversion
// rate or a revenue target refuses by name, so no rollup this
// module produces can fabricate the pilot's results.
//
// Pure and offline by design: no filesystem, no network, no clock,
// no storage. Cost and time records, order settlements, refunds,
// recurring attachments, assumption sets and period bounds arrive
// as plain records and read back a verdict with a stable refusal
// code, or a rollup whose every line carries the basis it was
// computed from. The dashboard's serve-time flows and
// tests/economics-check.mjs import this same module so the contract
// cannot drift from its enforcement — the role
// src/approval/approval-rules.mjs plays for the M2 approval bullet.
//
// The imports are the sibling contracts' own frozen vocabularies,
// imported so a disagreement cannot arise to lose: the generation
// approval states and the non-human marker list are the approval
// contract's own; the paid service kinds are the claim CTA
// contract's own; the claim id pattern is the direct download
// contract's own; the order id pattern is the consented lifecycle
// events contract's own frozen projection shape. The orders module
// (platform workstream) owns the order, refund and agreement
// records themselves — this module freezes only the projection
// inputs its rollup consumes, exactly the discipline the lifecycle
// events contract froze for service.purchased. node:crypto
// supplies one deterministic primitive: createHash for the
// natural-key entry ids, so a replayed cost fact is byte-identical
// and the rollup's duplicate guard fires by construction.
//
// Layering: the generation cost facts are the storage contract's
// own generation records (cost_micro_usd per attempt, all attempts
// — approved, rejected and QA-failed alike, the approval
// contract's own budget line); the outreach send is manual and
// outside the system (ADR 0004), so its out-of-pocket cost is
// operator-recorded here; the funnel's cohort denominators,
// per-stage cost attribution and cost per lead are the M5 dashboard
// funnel workstream's; the pilot's targets and the scale-up gate
// (G8) are the owner's. The module decides; the platform
// workstream persists and serves.

import { createHash } from 'node:crypto';
import { APPROVAL_STATES, NON_HUMAN_REVIEWERS } from '../approval/approval-rules.mjs';
import { PAID_TIERS } from '../claim/claim-cta-rules.mjs';
import { CLAIM_ID_PATTERN } from '../claim/direct-download-rules.mjs';
import { ORDER_ID_PATTERN } from '../events/lifecycle-events-rules.mjs';

export const UNIT_ECONOMICS_RULES_VERSION = 1;

// §1 The two bases, and only the two. Observed lines are rooted in
// record families; estimate lines are rooted in a declared
// assumption set. No record kind carries a basis field at all —
// records ARE the observations — and only assumption entries carry
// one, and it must be 'estimate'.
export const BASIS_KINDS = ['observed', 'estimate'];

// §4 The rollup's kind and the margin's permanent v1 basis: support
// time is observed in minutes, and minutes become money only
// through a declared rate — an estimate. A margin line may
// therefore never claim an all-observed basis in v1; the estimated
// component is named, not hidden.
export const ROLLUP_KIND = 'unit-economics-rollup';
export const MARGIN_BASIS = 'mixed';
export const ESTIMATED_MARGIN_COMPONENTS = ['support_cost_micro_usd'];

// §2 The generation cost facts: the storage contract's own
// generation record (its §3.3), projected onto exactly the fields
// the rollup consumes. Every attempt counts — approved, rejected,
// QA-failed, draft and revoked alike — because every attempt's
// cost was spent, the approval contract's own budget line.
export const GENERATION_COST_KIND = 'generation-cost-record';
export const GENERATION_COST_FIELDS = [
  'kind', 'workspace_id', 'artifact_id', 'lead_ref', 'generated_at', 'cost_micro_usd', 'approval_state'
];

// §2 The outreach cost record — this contract's own family. The
// send is manual and outside the system (ADR 0004), so the operator
// records what the channel actually charged; the operator's own
// minutes belong to the support time family, never here. The
// channel vocabulary is closed: v1 outreach is email drafts, and a
// second channel is a schema_version bump, never a widening.
export const OUTREACH_COST_KIND = 'outreach-cost-record';
export const OUTREACH_COST_FIELDS = [
  'schema_version', 'kind', 'entry_id', 'workspace_id', 'lead_ref', 'channel',
  'messages', 'cost_micro_usd', 'occurred_at', 'recorded_by'
];
export const OUTREACH_CHANNELS = ['email'];

// §2 The support time record — this contract's own family. Time is
// minutes, never money: a cost field riding a time record refuses
// as overprivileged, because minutes become dollars only through
// the declared rate, an estimate the rollup must disclose. The
// activity vocabulary is closed and covers the pilot operator's
// whole burden — preparing outreach, following up, helping an
// owner through the free claim, and delivering paid work.
export const SUPPORT_TIME_KIND = 'support-time-record';
export const SUPPORT_TIME_FIELDS = [
  'schema_version', 'kind', 'entry_id', 'workspace_id', 'lead_ref', 'activity',
  'minutes', 'occurred_at', 'recorded_by'
];
export const SUPPORT_ACTIVITIES = ['outreach_prep', 'follow_up', 'claim_help', 'paid_service_delivery'];

// §2 The paid order settlement — the 360Web → Lead Engine service
// order event the ownership boundaries froze (order id, claim
// reference, service code, amount, status), projected onto the
// fields revenue needs. The orders module owns the record; only a
// settled, paid, positive-amount order is revenue, and an
// expression of intent — a pending order, the free claim, a zero
// amount — refuses by its own name.
export const SETTLEMENT_KIND = 'paid-order-settlement-record';
export const SETTLEMENT_FIELDS = [
  'kind', 'order_id', 'workspace_id', 'claim_ref', 'service', 'amount_usd', 'status', 'settled_at'
];
export const ORDER_STATUSES = ['pending', 'settled'];

// §2 The refund and the recurring attachment — the orders module's
// own records (platform workstream), frozen here only as the
// rollup's input shapes. A refund must name an order settled
// within the same rollup, and may never exceed it; an attachment
// must name a paid order, because recurring attachment is measured
// per paid order. Neither carries a price or an interval: the
// commercial terms of recurring services are 360Web Solutions'
// own, and Lead Engine measures attachment, not terms.
export const REFUND_KIND = 'order-refund-record';
export const REFUND_FIELDS = ['kind', 'refund_id', 'order_id', 'workspace_id', 'amount_usd', 'refunded_at'];
export const REFUND_ID_PATTERN = /^rfd_[0-9a-f]{20}$/;
export const ATTACHMENT_KIND = 'recurring-attachment-record';
export const ATTACHMENT_FIELDS = ['kind', 'agreement_id', 'order_id', 'workspace_id', 'attached_at'];
export const AGREEMENT_ID_PATTERN = /^agr_[0-9a-f]{20}$/;

// §3 The cost assumption set — the estimates' one home. Versioned
// like pricing configuration (ADR 0003's own discipline), declared
// by a named human, and closed to exactly two rate assumptions.
// The forbidden-name pattern is the pilot bullet's own line made
// executable: an assumption may be a rate of cost or time, never an
// assumed outcome — no conversion rate, no revenue target, no
// forecast may ride an estimate into a rollup that would then
// fabricate the pilot's results.
export const ASSUMPTION_KIND = 'cost-assumption-set';
export const ASSUMPTION_SET_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'assumptions_version',
  'declared_by', 'declared_at', 'entries'
];
export const ASSUMPTION_ENTRY_FIELDS = ['name', 'value', 'basis', 'note'];
export const ASSUMPTION_NAMES = ['support_rate_micro_usd_per_minute', 'outreach_rate_micro_usd_per_message'];
export const FORBIDDEN_ASSUMPTION_NAME_PATTERN =
  /conversion|churn|retention|expected|projected|forecast|target|roi|arr|mrr|revenue|signup/i;

// Stable refusal vocabulary. Adding a code is a contract change
// and needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'rollup_malformed', 'record_malformed', 'record_overprivileged',
  'record_workspace_mismatch', 'record_out_of_period', 'record_duplicate',
  'settlement_not_paid', 'refund_unmatched', 'refund_exceeds_revenue',
  'attachment_unpaid', 'assumption_malformed', 'assumption_overprivileged',
  'assumption_basis_misclaimed', 'assumption_forbidden', 'assumption_missing',
  'rate_invalid'
];

const HEX64_PATTERN = /^[0-9a-f]{64}$/;
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isFiniteInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isHumanOperator = (value) => isNonEmptyString(value)
  && !NON_HUMAN_REVIEWERS.includes(value.trim().toLowerCase());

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
const shapeRefusal = (record, allowlist, malformedCode, overprivilegedCode) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return malformedCode;
  const keys = Object.keys(record);
  const extra = keys.filter((key) => !allowlist.includes(key));
  if (extra.length > 0 || keys.length > allowlist.length) return overprivilegedCode;
  return malformedCode;
};

// §2 The entry id is the SHA-256 of the record's own natural key —
// the kind, the workspace, the lead, the channel or activity, the
// instant and the measured quantity — so an identical replay
// produces a byte-identical record and the rollup's duplicate
// guard fires by construction (the activity contract's own
// derivation, this family's own).
const outreachNaturalKey = (record) => [
  record.kind, record.workspace_id, record.lead_ref, record.channel,
  record.occurred_at, String(record.messages), String(record.cost_micro_usd)
].join('\u0000');
const supportNaturalKey = (record) => [
  record.kind, record.workspace_id, record.lead_ref, record.activity,
  record.occurred_at, String(record.minutes)
].join('\u0000');

export function economicsEntryId(record = {}) {
  if (record.kind === OUTREACH_COST_KIND) {
    return createHash('sha256').update(outreachNaturalKey(record), 'utf8').digest('hex');
  }
  if (record.kind === SUPPORT_TIME_KIND) {
    return createHash('sha256').update(supportNaturalKey(record), 'utf8').digest('hex');
  }
  return '';
}

// §2 checkOutreachCostRecord — the operator-recorded channel cost.
// Shape before values, the id recomputed from the record's own
// natural key, and a human operator's name — an automation marker
// can never record a cost fact.
export function checkOutreachCostRecord(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (record.kind !== OUTREACH_COST_KIND) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!hasExactFields(record, OUTREACH_COST_FIELDS)) {
    return { ok: false, refusal: shapeRefusal(record, OUTREACH_COST_FIELDS, 'record_malformed', 'record_overprivileged') };
  }
  if (record.schema_version !== 1 || !HEX64_PATTERN.test(record.entry_id ?? '')) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isNonEmptyString(record.workspace_id) || !isNonEmptyString(record.lead_ref)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!OUTREACH_CHANNELS.includes(record.channel)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!Number.isInteger(record.messages) || record.messages < 1) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!Number.isInteger(record.cost_micro_usd) || record.cost_micro_usd < 0) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isFiniteInstant(record.occurred_at)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isHumanOperator(record.recorded_by)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (record.entry_id !== economicsEntryId(record)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  return { ok: true, record: { ...record } };
}

// §2 checkSupportTimeRecord — the operator-recorded minutes. Time
// only: no cost field may ride it, because minutes price only
// through the declared rate, and the rollup must say so.
export function checkSupportTimeRecord(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (record.kind !== SUPPORT_TIME_KIND) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!hasExactFields(record, SUPPORT_TIME_FIELDS)) {
    return { ok: false, refusal: shapeRefusal(record, SUPPORT_TIME_FIELDS, 'record_malformed', 'record_overprivileged') };
  }
  if (record.schema_version !== 1 || !HEX64_PATTERN.test(record.entry_id ?? '')) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isNonEmptyString(record.workspace_id) || !isNonEmptyString(record.lead_ref)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!SUPPORT_ACTIVITIES.includes(record.activity)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!Number.isInteger(record.minutes) || record.minutes < 1) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isFiniteInstant(record.occurred_at)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isHumanOperator(record.recorded_by)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (record.entry_id !== economicsEntryId(record)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  return { ok: true, record: { ...record } };
}

// §3 checkAssumptionSet — the estimates' one gate. Guards in order;
// the first refusal wins: a set that is not the frozen shape, an
// entry that is not the frozen four fields, a basis that claims
// 'observed' for a declared belief, a name the pilot bullet forbids
// (an assumed outcome, never a rate of cost or time), a name
// outside the two frozen rates, a value outside its frozen bounds,
// and the two rates the rollup requires, both present. Declared by
// a named human: no automation declares an estimate.
export function checkAssumptionSet(set = {}) {
  if (!set || typeof set !== 'object' || Array.isArray(set)) {
    return { ok: false, refusal: 'assumption_malformed' };
  }
  if (set.kind !== ASSUMPTION_KIND) {
    return { ok: false, refusal: 'assumption_malformed' };
  }
  if (!hasExactFields(set, ASSUMPTION_SET_FIELDS)) {
    return { ok: false, refusal: shapeRefusal(set, ASSUMPTION_SET_FIELDS, 'assumption_malformed', 'assumption_overprivileged') };
  }
  if (set.schema_version !== 1
    || !isNonEmptyString(set.workspace_id)
    || !isNonEmptyString(set.assumptions_version)
    || !isHumanOperator(set.declared_by)
    || !isFiniteInstant(set.declared_at)
    || !Array.isArray(set.entries)) {
    return { ok: false, refusal: 'assumption_malformed' };
  }
  const seen = new Set();
  for (const entry of set.entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, refusal: 'assumption_malformed' };
    }
    if (!hasExactFields(entry, ASSUMPTION_ENTRY_FIELDS)) {
      return { ok: false, refusal: shapeRefusal(entry, ASSUMPTION_ENTRY_FIELDS, 'assumption_malformed', 'assumption_overprivileged') };
    }
    // The distinction's own tooth: an assumption carries its basis,
    // and the basis is 'estimate' — a declared belief may never
    // present itself as a measurement.
    if (entry.basis !== 'estimate') {
      return { ok: false, refusal: 'assumption_basis_misclaimed' };
    }
    if (!isNonEmptyString(entry.name)) {
      return { ok: false, refusal: 'assumption_malformed' };
    }
    // The pilot bullet's own line, made executable before the
    // allowlist can absorb it: an outcome-shaped assumption — a
    // conversion rate, a revenue target, a forecast — refuses by
    // its own name whatever shape it wears.
    if (FORBIDDEN_ASSUMPTION_NAME_PATTERN.test(entry.name)) {
      return { ok: false, refusal: 'assumption_forbidden' };
    }
    if (!ASSUMPTION_NAMES.includes(entry.name)) {
      return { ok: false, refusal: 'assumption_overprivileged' };
    }
    if (!isNonEmptyString(entry.note)) {
      return { ok: false, refusal: 'assumption_malformed' };
    }
    if (typeof entry.value !== 'number' || !Number.isInteger(entry.value)) {
      return { ok: false, refusal: 'rate_invalid' };
    }
    if (entry.name === 'support_rate_micro_usd_per_minute' && entry.value < 1) {
      // A zero support rate would silently erase the support burden
      // the scale-up gate exists to see; the burden stays visible
      // in the observed minutes either way.
      return { ok: false, refusal: 'rate_invalid' };
    }
    if (entry.name === 'outreach_rate_micro_usd_per_message' && entry.value < 0) {
      return { ok: false, refusal: 'rate_invalid' };
    }
    if (seen.has(entry.name)) {
      return { ok: false, refusal: 'assumption_malformed' };
    }
    seen.add(entry.name);
  }
  for (const name of ASSUMPTION_NAMES) {
    if (!seen.has(name)) {
      return { ok: false, refusal: 'assumption_missing' };
    }
  }
  return { ok: true, set: { ...set } };
}

// §4 rollupEconomics — the period rollup. One workspace, one
// half-open period [from, to), and the record families the seven
// quantities root in. Guards in order; the first refusal wins: the
// input's own shape, the assumption set's own gate and workspace,
// then each record family — shape, workspace, period, duplicate —
// then the refunds' and attachments' bindings to in-scope
// settlements. No record is silently dropped: a record outside the
// workspace or the period refuses rather than quietly narrows the
// truth, and a record handed twice refuses rather than double
// counts. The output's every line carries the basis it was
// computed from, and the margin's is 'mixed' in v1, always.
export function rollupEconomics(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'rollup_malformed' };
  }
  if (!isNonEmptyString(input.workspace_id)) {
    return { ok: false, refusal: 'rollup_malformed' };
  }
  const period = input.period;
  if (!period || typeof period !== 'object' || Array.isArray(period)
    || !isFiniteInstant(period.from) || !isFiniteInstant(period.to)
    || !(Date.parse(period.from) < Date.parse(period.to))) {
    return { ok: false, refusal: 'rollup_malformed' };
  }
  const lists = ['generation_records', 'outreach_cost_records', 'support_time_records',
    'settlements', 'refunds', 'recurring_attachments'];
  for (const list of lists) {
    if (!Array.isArray(input[list])) {
      return { ok: false, refusal: 'rollup_malformed' };
    }
  }
  const assumptionVerdict = checkAssumptionSet(input.assumption_set);
  if (!assumptionVerdict.ok) {
    return { ok: false, refusal: assumptionVerdict.refusal };
  }
  const assumptionSet = assumptionVerdict.set;
  if (assumptionSet.workspace_id !== input.workspace_id) {
    return { ok: false, refusal: 'record_workspace_mismatch' };
  }
  const inPeriod = (instant) => {
    const at = Date.parse(instant);
    return at >= Date.parse(period.from) && at < Date.parse(period.to);
  };

  // The generation cost facts: every attempt's recorded cost counts.
  const generationCost = { attempts: 0, cost_micro_usd: 0 };
  const seenArtifacts = new Set();
  for (const record of input.generation_records) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.kind !== GENERATION_COST_KIND) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (!hasExactFields(record, GENERATION_COST_FIELDS)) {
      return { ok: false, refusal: shapeRefusal(record, GENERATION_COST_FIELDS, 'record_malformed', 'record_overprivileged') };
    }
    if (!isNonEmptyString(record.workspace_id) || !isNonEmptyString(record.artifact_id)
      || !isNonEmptyString(record.lead_ref) || !isFiniteInstant(record.generated_at)
      || !Number.isInteger(record.cost_micro_usd) || record.cost_micro_usd < 0
      || !APPROVAL_STATES.includes(record.approval_state)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!inPeriod(record.generated_at)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    if (seenArtifacts.has(record.artifact_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    seenArtifacts.add(record.artifact_id);
    generationCost.attempts += 1;
    generationCost.cost_micro_usd += record.cost_micro_usd;
  }

  // The outreach cost facts: what the channel charged, per send.
  const outreach = { messages: 0, cost_micro_usd: 0, entries: 0 };
  const seenOutreach = new Set();
  for (const record of input.outreach_cost_records) {
    const verdict = checkOutreachCostRecord(record);
    if (!verdict.ok) {
      return { ok: false, refusal: verdict.refusal };
    }
    if (verdict.record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!inPeriod(verdict.record.occurred_at)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    if (seenOutreach.has(verdict.record.entry_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    seenOutreach.add(verdict.record.entry_id);
    outreach.entries += 1;
    outreach.messages += verdict.record.messages;
    outreach.cost_micro_usd += verdict.record.cost_micro_usd;
  }

  // The support time facts: minutes, and only minutes.
  const support = { entries: 0, minutes: 0 };
  const seenSupport = new Set();
  for (const record of input.support_time_records) {
    const verdict = checkSupportTimeRecord(record);
    if (!verdict.ok) {
      return { ok: false, refusal: verdict.refusal };
    }
    if (verdict.record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!inPeriod(verdict.record.occurred_at)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    if (seenSupport.has(verdict.record.entry_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    seenSupport.add(verdict.record.entry_id);
    support.entries += 1;
    support.minutes += verdict.record.minutes;
  }

  // The revenue facts: settled, paid, positive-amount orders only.
  // An expression of intent — a pending order, the free claim, a
  // zero amount — is not revenue and refuses by its own name.
  const revenue = {
    paid_orders: 0, gross_usd: 0, refund_count: 0, refunds_usd: 0
  };
  const settledAmounts = new Map();
  for (const record of input.settlements) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.kind !== SETTLEMENT_KIND) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (!hasExactFields(record, SETTLEMENT_FIELDS)) {
      return { ok: false, refusal: shapeRefusal(record, SETTLEMENT_FIELDS, 'record_malformed', 'record_overprivileged') };
    }
    if (!ORDER_ID_PATTERN.test(record.order_id ?? '')
      || !CLAIM_ID_PATTERN.test(record.claim_ref ?? '')
      || !isNonEmptyString(record.workspace_id)
      || !ORDER_STATUSES.includes(record.status)
      || !Number.isInteger(record.amount_usd)
      || !isFiniteInstant(record.settled_at)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.service === 'free') {
      return { ok: false, refusal: 'settlement_not_paid' };
    }
    if (!PAID_TIERS.includes(record.service)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.status !== 'settled') {
      return { ok: false, refusal: 'settlement_not_paid' };
    }
    if (record.amount_usd < 1) {
      return { ok: false, refusal: 'settlement_not_paid' };
    }
    if (record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!inPeriod(record.settled_at)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    if (settledAmounts.has(record.order_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    settledAmounts.set(record.order_id, record.amount_usd);
    revenue.paid_orders += 1;
    revenue.gross_usd += record.amount_usd;
  }

  // The refund facts: each names an order settled in this same
  // rollup, and together they may never exceed what that order
  // paid. A refund is money back, never a site taken back — the
  // ownership boundaries' own no-ownership-loss line.
  const refundedPerOrder = new Map();
  const seenRefunds = new Set();
  for (const record of input.refunds) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.kind !== REFUND_KIND) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (!hasExactFields(record, REFUND_FIELDS)) {
      return { ok: false, refusal: shapeRefusal(record, REFUND_FIELDS, 'record_malformed', 'record_overprivileged') };
    }
    if (!REFUND_ID_PATTERN.test(record.refund_id ?? '')
      || !ORDER_ID_PATTERN.test(record.order_id ?? '')
      || !isNonEmptyString(record.workspace_id)
      || !Number.isInteger(record.amount_usd) || record.amount_usd < 1
      || !isFiniteInstant(record.refunded_at)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!inPeriod(record.refunded_at)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    if (seenRefunds.has(record.refund_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    if (!settledAmounts.has(record.order_id)) {
      return { ok: false, refusal: 'refund_unmatched' };
    }
    const cumulative = (refundedPerOrder.get(record.order_id) ?? 0) + record.amount_usd;
    if (cumulative > settledAmounts.get(record.order_id)) {
      return { ok: false, refusal: 'refund_exceeds_revenue' };
    }
    seenRefunds.add(record.refund_id);
    refundedPerOrder.set(record.order_id, cumulative);
    revenue.refund_count += 1;
    revenue.refunds_usd += record.amount_usd;
  }

  // The recurring attachment facts: measured per paid order, and
  // only per paid order — an agreement without a settled order in
  // scope is 360Web Solutions' own fact, not this funnel's.
  let attached = 0;
  const seenAgreements = new Set();
  for (const record of input.recurring_attachments) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.kind !== ATTACHMENT_KIND) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (!hasExactFields(record, ATTACHMENT_FIELDS)) {
      return { ok: false, refusal: shapeRefusal(record, ATTACHMENT_FIELDS, 'record_malformed', 'record_overprivileged') };
    }
    if (!AGREEMENT_ID_PATTERN.test(record.agreement_id ?? '')
      || !ORDER_ID_PATTERN.test(record.order_id ?? '')
      || !isNonEmptyString(record.workspace_id)
      || !isFiniteInstant(record.attached_at)) {
      return { ok: false, refusal: 'record_malformed' };
    }
    if (record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!inPeriod(record.attached_at)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    if (seenAgreements.has(record.agreement_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    seenAgreements.add(record.agreement_id);
    if (!settledAmounts.has(record.order_id)) {
      return { ok: false, refusal: 'attachment_unpaid' };
    }
    attached += 1;
  }

  // The arithmetic, all integer, all deterministic. Observed lines
  // come only from records; estimated lines come only from the
  // declared rates applied to observed quantities; the margin
  // consumes both and says so.
  const netUsd = revenue.gross_usd - revenue.refunds_usd;
  const rates = Object.fromEntries(assumptionSet.entries.map((entry) => [entry.name, entry.value]));
  const supportCostMicroUsd = support.minutes * rates.support_rate_micro_usd_per_minute;
  const outreachEstimateMicroUsd = outreach.messages * rates.outreach_rate_micro_usd_per_message;
  const netRevenueMicroUsd = netUsd * 1000000;
  const directCostsMicroUsd = generationCost.cost_micro_usd + outreach.cost_micro_usd + supportCostMicroUsd;
  const marginMicroUsd = netRevenueMicroUsd - directCostsMicroUsd;
  const marginSharePct = netUsd > 0
    ? Math.floor((marginMicroUsd * 100) / netRevenueMicroUsd)
    : null;

  return {
    ok: true,
    rollup: {
      schema_version: 1,
      kind: ROLLUP_KIND,
      workspace_id: input.workspace_id,
      period: { from: period.from, to: period.to },
      generation: {
        attempts: generationCost.attempts,
        cost_micro_usd: generationCost.cost_micro_usd,
        basis: 'observed'
      },
      outreach: {
        entries: outreach.entries,
        messages: outreach.messages,
        cost_micro_usd: outreach.cost_micro_usd,
        basis: 'observed'
      },
      support: {
        entries: support.entries,
        minutes: support.minutes,
        basis: 'observed'
      },
      revenue: {
        paid_orders: revenue.paid_orders,
        gross_usd: revenue.gross_usd,
        refund_count: revenue.refund_count,
        refunds_usd: revenue.refunds_usd,
        net_usd: netUsd,
        basis: 'observed'
      },
      recurring_attachment: {
        attached,
        paid_orders: revenue.paid_orders,
        attachment_rate_permyriad: revenue.paid_orders > 0
          ? Math.floor((attached * 10000) / revenue.paid_orders)
          : null,
        basis: 'observed'
      },
      estimates: {
        assumptions_version: assumptionSet.assumptions_version,
        declared_at: assumptionSet.declared_at,
        support_cost_micro_usd: {
          minutes: support.minutes,
          rate_micro_usd_per_minute: rates.support_rate_micro_usd_per_minute,
          amount_micro_usd: supportCostMicroUsd,
          basis: 'estimate'
        },
        outreach_cost_micro_usd: {
          messages: outreach.messages,
          rate_micro_usd_per_message: rates.outreach_rate_micro_usd_per_message,
          amount_micro_usd: outreachEstimateMicroUsd,
          basis: 'estimate'
        }
      },
      contribution_margin: {
        net_revenue_micro_usd: netRevenueMicroUsd,
        generation_cost_micro_usd: generationCost.cost_micro_usd,
        outreach_cost_micro_usd: outreach.cost_micro_usd,
        support_cost_micro_usd: supportCostMicroUsd,
        direct_costs_micro_usd: directCostsMicroUsd,
        margin_micro_usd: marginMicroUsd,
        margin_share_pct: marginSharePct,
        basis: MARGIN_BASIS,
        estimated_components: [...ESTIMATED_MARGIN_COMPONENTS]
      }
    }
  };
}
