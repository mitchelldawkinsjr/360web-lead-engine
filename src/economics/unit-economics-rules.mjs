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
// Four exactness disciplines run through every family, each born
// of review: money is integer micro-USD end to end, so a US$99.50
// payment and a US$0.50 partial refund are exact, never refused
// for wearing cents; every id and reference is a primitive string
// before any pattern is read, so a JSON array holding an id or an
// object that cannot stringify refuses as a malformed record
// instead of matching by coercion or throwing; every instant
// carries an explicit timezone, is a real local calendar date and
// clock reading validated before the timezone offset is applied —
// JavaScript's parser normalizes impossible dates, a November 31
// into December 1, and a normalized impossible date would move a
// settlement across a reporting boundary instead of failing
// validation — and normalizes to the epoch millisecond before any
// hashing or period math, so Z and +00:00 are one fact, never two,
// and no period membership ever depends on the host's clock; and
// every measure is a safe integer checked through every sum and
// product, so an unsafe input refuses at its own gate and an
// arithmetic overflow refuses by its own name rather than report a
// figure that serializes to null. A fifth discipline carries
// history honestly: the settlement window closes with the period,
// but its paid orders stay matchable — a later refund or
// recurring agreement names them through workspace-scoped prior
// settlement context, with prior refunds already spent against
// the order's own cap, and none of that history ever counts as
// this period's gross revenue. The match is temporal as well as by
// name: the settlement's own canonical instant is retained with
// its amount, so a refund or recurring attachment dated before the
// settlement it names — current or prior — refuses by the match's
// own name instead of moving money backwards across the window or
// counting attachment before the order was paid. A sixth discipline
// carries identity honestly: the operator-recorded families' entry
// id is the occurrence's own stable identity — kind, workspace,
// lead, channel or activity, occurrence id — and the recorded
// instant never enters the key; validated and canonicalized, its
// one job is period membership, so two independent operators
// logging the same activity for the same lead at the same instant
// are two occurrences with two ids and both count, never one
// identity whose second spelling overwrites the first or refuses.
// A seventh discipline carries revisions honestly: every appended
// record of an identity is a revision whose own stable identity is
// its operator-assigned revision id — never the content it asserts
// — and a correction binds through its supersedes field to the
// current effective revision, supersedes it in append order and is
// counted in its family's corrections line, the last appended
// revision being the only measurement any total aggregates. A
// replayed revision — a revision id the workspace's log already
// carries, the effective one verbatim, a stale superseded spelling
// or an append act replayed onto another occurrence — refuses
// record_duplicate, and a correction whose binding names anything
// but the current effective revision refuses
// revision_unmatched rather than fork the history. Because the
// identity lives in the id and not in the measurement, a
// correction may honestly restore a value the log once carried:
// US$0.30 corrected to US$0.45 and corrected back to US$0.30 is
// three append acts under three revision ids, never a refused
// replay of the first. An eighth discipline resolves before it
// selects: the operator-recorded families' append-only log is
// resolved whole — shape, workspace, replay and binding — and only
// then does the reporting window read each occurrence's effective
// instant, because a correction may carry an occurrence across a
// period boundary. A send recorded December 31 and corrected to
// January 1 is January's send alone: the December rollup handed
// the full log resolves it and reports nothing for it, the
// January rollup counts it exactly once with its correction, and
// the two adjacent months can never both count the same send —
// or refuse the log that would prove it.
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
// second channel is a schema_version bump, never a widening. Every
// send carries its own stable occurrence id, assigned once by the
// recording operator — the identity two independent sends never
// share, however alike their recorded instants.
export const OUTREACH_COST_KIND = 'outreach-cost-record';
export const OUTREACH_COST_FIELDS = [
  'schema_version', 'kind', 'entry_id', 'workspace_id', 'lead_ref', 'channel',
  'occurrence_id', 'revision_id', 'supersedes', 'messages', 'cost_micro_usd',
  'occurred_at', 'recorded_by'
];
export const OUTREACH_CHANNELS = ['email'];
// §2 The occurrence id — the send's or the session's own stable
// identity, the one field two independent events sharing an
// instant never share. Assigned once by the recording operator and
// frozen in shape like every sibling id: a three-letter prefix and
// twenty lowercase hex.
export const OCCURRENCE_ID_PATTERN = /^ocr_[0-9a-f]{20}$/;
// §2 The revision id — the append act's own stable identity, the
// one field a replay can never shed and a restoring correction can
// never reuse. Assigned once by the recording operator for each
// appended record and frozen in the sibling shape: a three-letter
// prefix and twenty lowercase hex. It never enters the natural key,
// so a correction recomputes the identity it corrects instead of
// minting a second occurrence; and it never derives from the
// measured values, so a correction that restores a superseded
// spelling is a new act under a new id, never a refused replay.
export const REVISION_ID_PATTERN = /^rev_[0-9a-f]{20}$/;

// §2 The support time record — this contract's own family. Time is
// minutes, never money: a cost field riding a time record refuses
// as overprivileged, because minutes become dollars only through
// the declared rate, an estimate the rollup must disclose. The
// activity vocabulary is closed and covers the pilot operator's
// whole burden — preparing outreach, following up, helping an
// owner through the free claim, and delivering paid work. Every
// session carries its own stable occurrence id, assigned once by
// the recording operator — the identity two independent operators
// timing the same activity for the same lead at the same instant
// never share.
export const SUPPORT_TIME_KIND = 'support-time-record';
export const SUPPORT_TIME_FIELDS = [
  'schema_version', 'kind', 'entry_id', 'workspace_id', 'lead_ref', 'activity',
  'occurrence_id', 'revision_id', 'supersedes', 'minutes', 'occurred_at', 'recorded_by'
];
export const SUPPORT_ACTIVITIES = ['outreach_prep', 'follow_up', 'claim_help', 'paid_service_delivery'];

// §2 The paid order settlement — the 360Web → Lead Engine service
// order event the ownership boundaries froze (order id, claim
// reference, service code, amount, status), projected onto the
// fields revenue needs. Money is integer micro-USD: the pilot's
// actual US$99.50 payment and US$0.50 partial refund are exact
// here, and only a settled, paid, positive-amount order is
// revenue — an expression of intent (a pending order, the free
// claim, a zero amount) refuses by its own name.
export const SETTLEMENT_KIND = 'paid-order-settlement-record';
export const SETTLEMENT_FIELDS = [
  'kind', 'order_id', 'workspace_id', 'claim_ref', 'service', 'amount_micro_usd', 'status', 'settled_at'
];
export const ORDER_STATUSES = ['pending', 'settled'];

// §2 The refund and the recurring attachment — the orders module's
// own records (platform workstream), frozen here only as the
// rollup's input shapes. A refund must name an order settled in
// this rollup or carried as its prior settlement context, and
// cumulative refunds across periods may never exceed what that
// order paid; an attachment must name a paid order from the same
// two homes, because recurring attachment is measured per paid
// order. Neither carries a price or an interval: the commercial
// terms of recurring services are 360Web Solutions' own, and Lead
// Engine measures attachment, not terms.
export const REFUND_KIND = 'order-refund-record';
export const REFUND_FIELDS = ['kind', 'refund_id', 'order_id', 'workspace_id', 'amount_micro_usd', 'refunded_at'];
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
// and needs a fixture re-freeze. arithmetic_overflow is the
// exact-arithmetic gate's own name: inputs that each pass their
// own safe-integer gates may still leave the safe range together,
// and a figure that cannot be computed exactly refuses rather
// than report an Infinity that serializes to null.
// revision_unmatched is the revision binding's own name: a
// correction that names, as the revision it supersedes, anything
// but the occurrence's current effective revision — a revision
// the log never carried, a revision a correction already
// superseded, or a second original for an occurrence whose log
// already has one — refuses instead of forking an append-only
// history, the exact confusion the refund and attachment matches
// refuse under their own names.
export const REFUSAL_CODES = [
  'rollup_malformed', 'record_malformed', 'record_overprivileged',
  'record_workspace_mismatch', 'record_out_of_period', 'record_duplicate',
  'revision_unmatched', 'settlement_not_paid', 'refund_unmatched',
  'refund_exceeds_revenue', 'attachment_unpaid', 'assumption_malformed',
  'assumption_overprivileged', 'assumption_basis_misclaimed',
  'assumption_forbidden', 'assumption_missing', 'rate_invalid',
  'arithmetic_overflow'
];

const HEX64_PATTERN = /^[0-9a-f]{64}$/;
// An id or reference must be a primitive string before any pattern
// is read. A JSON value that merely stringifies to a valid id — an
// array holding it, an object whose toString is null — refuses as a
// malformed record: it never matches by coercion, never reaches
// the identity-keyed deduplication maps, and never throws.
const matchesPattern = (value, pattern) => typeof value === 'string' && pattern.test(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

// An instant is an RFC 3339 date-time carrying an explicit timezone
// — Z or a ±HH:MM offset. A zone-less timestamp means something
// different on every host, so it refuses as malformed before any
// period math or hashing reads it; fractions stop at the
// millisecond, the epoch millisecond being this contract's own
// time resolution.
export const INSTANT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
// Parse the local calendar and clock components ourselves so
// Date.parse's normalization cannot roll an impossible date across
// a reporting boundary (2026-11-31 reads as December 1, 24:00 as
// the next day, and Date.UTC would even map a year below 100 onto
// 1900). Once every component is proven real — month, day (the
// month's own end, leap rule included), hour, minute, second and
// offset, ±23:59 the grammar's own limit — the same Date.parse
// every sibling contract reads computes the epoch, with nothing
// left to normalize. One parser serves every path that reads an
// instant: record timestamps, period bounds, and the canonical
// millisecond the natural keys hash.
const parseStrictInstantMs = (value) => {
  if (typeof value !== 'string' || !INSTANT_PATTERN.test(value)) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day > dim) return null;
  if (m[8] !== 'Z'
    && (Number(m[8].slice(1, 3)) > 23 || Number(m[8].slice(4, 6)) > 59)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};
const isStrictInstant = (value) => parseStrictInstantMs(value) !== null;
// The canonical instant is the epoch millisecond: equivalent
// spellings (Z and +00:00) normalize to one value before any
// natural key is hashed, so the same fact recorded twice under
// equivalent offsets recomputes one entry id and the duplicate
// guard fires — and period membership never varies with the host.
const canonicalInstantMs = (value) => parseStrictInstantMs(value);
const isHumanOperator = (value) => isNonEmptyString(value)
  && !NON_HUMAN_REVIEWERS.includes(value.trim().toLowerCase());

// Safe integers only, and checked arithmetic all the way through.
// Number.isInteger would admit 1e308, whose products are Infinity
// and whose JSON serialization is null; a measure that cannot be
// held exactly refuses instead — unsafe inputs at their own gates,
// and any sum or product that leaves the safe range as
// arithmetic_overflow.
const addExact = (a, b) => {
  const sum = a + b;
  return Number.isSafeInteger(sum) ? sum : null;
};
const mulExact = (a, b) => {
  const product = a * b;
  return Number.isSafeInteger(product) ? product : null;
};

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
// the kind, the workspace, the lead, the channel or activity and
// the occurrence id — the send's or the session's own stable
// identity (the activity contract's own derivation, this family's
// own). Neither the measured values, nor the recorded instant,
// nor the revision's own identity enter the key: a corrected cost,
// an adjusted minute count, a re-dated spelling and even a
// restoring correction under a brand-new revision id all recompute
// the identity they correct, so an appended revision supersedes by
// identity instead of minting a second fact, and only the
// effective measurement — the last appended revision of an
// identity — ever aggregates. The recorded instant keeps one job:
// validated on the canonical clock, it places the record in its
// reporting period, never identifies it — so two independent
// operators logging the same activity for the same lead at the
// same instant are two occurrences with two entry ids and both
// count, and one send replayed under an equivalent offset
// recomputes one entry id and refuses by construction.
const outreachNaturalKey = (record) => [
  record.kind, record.workspace_id, record.lead_ref, record.channel,
  record.occurrence_id
].join('\u0000');
const supportNaturalKey = (record) => [
  record.kind, record.workspace_id, record.lead_ref, record.activity,
  record.occurrence_id
].join('\u0000');

// §2 A revision's own stable identity is the operator-assigned
// revision id, never the content it asserts: two records of one
// identity carrying the same revision id are one append act handed
// twice, whatever spelling the second copy wears, and a record
// carrying a revision id the workspace's log already holds — the
// effective revision verbatim, a stale superseded spelling, or a
// revision act replayed onto another occurrence — refuses
// record_duplicate. The supersedes field binds the correction to
// the revision it replaces: null on the original — an occurrence's
// log carries exactly one root — and the superseded revision's own
// revision id on a correction, which must be the occurrence's
// current effective revision at append time. A binding that names
// anything else — a revision the log never carried, a revision a
// later correction already superseded, or a second root for a
// logged occurrence — refuses revision_unmatched rather than fork
// the history. Because identity lives in the id and not in the
// content, a correction may honestly restore a value the log once
// carried: a US$0.30 send corrected to the channel's actual
// US$0.45 and corrected back to US$0.30 is three append acts under
// three revision ids, never a refused replay of the first.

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
  if (record.schema_version !== 1 || !matchesPattern(record.entry_id, HEX64_PATTERN)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isNonEmptyString(record.workspace_id) || !isNonEmptyString(record.lead_ref)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!OUTREACH_CHANNELS.includes(record.channel)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!matchesPattern(record.occurrence_id, OCCURRENCE_ID_PATTERN)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!matchesPattern(record.revision_id, REVISION_ID_PATTERN)
    || (record.supersedes !== null && !matchesPattern(record.supersedes, REVISION_ID_PATTERN))) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!Number.isSafeInteger(record.messages) || record.messages < 1) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!Number.isSafeInteger(record.cost_micro_usd) || record.cost_micro_usd < 0) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isStrictInstant(record.occurred_at)) {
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
  if (record.schema_version !== 1 || !matchesPattern(record.entry_id, HEX64_PATTERN)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isNonEmptyString(record.workspace_id) || !isNonEmptyString(record.lead_ref)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!SUPPORT_ACTIVITIES.includes(record.activity)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!matchesPattern(record.occurrence_id, OCCURRENCE_ID_PATTERN)) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!matchesPattern(record.revision_id, REVISION_ID_PATTERN)
    || (record.supersedes !== null && !matchesPattern(record.supersedes, REVISION_ID_PATTERN))) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!Number.isSafeInteger(record.minutes) || record.minutes < 1) {
    return { ok: false, refusal: 'record_malformed' };
  }
  if (!isStrictInstant(record.occurred_at)) {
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
    || !isStrictInstant(set.declared_at)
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
    // A rate must be a safe integer: an integral double outside
    // the safe range is not an exact rate, and every figure it
    // would price would be a lie.
    if (typeof entry.value !== 'number' || !Number.isSafeInteger(entry.value)) {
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

// §4 The settlement field gate, shared by the period's own
// settlements and its prior settlement context: shape before
// values, primitive-string ids, explicit-timezone instants, a paid
// tier, settled status and a positive whole-micro-USD amount. The
// first refusal wins, and the caller names where the record fell
// out of its own window.
const settlementFieldRefusal = (record) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return 'record_malformed';
  }
  if (record.kind !== SETTLEMENT_KIND) {
    return 'record_malformed';
  }
  if (!hasExactFields(record, SETTLEMENT_FIELDS)) {
    return shapeRefusal(record, SETTLEMENT_FIELDS, 'record_malformed', 'record_overprivileged');
  }
  if (!matchesPattern(record.order_id, ORDER_ID_PATTERN)
    || !matchesPattern(record.claim_ref, CLAIM_ID_PATTERN)
    || !isNonEmptyString(record.workspace_id)
    || !ORDER_STATUSES.includes(record.status)
    || !Number.isSafeInteger(record.amount_micro_usd)
    || !isStrictInstant(record.settled_at)) {
    return 'record_malformed';
  }
  if (record.service === 'free') {
    return 'settlement_not_paid';
  }
  if (!PAID_TIERS.includes(record.service)) {
    return 'record_malformed';
  }
  if (record.status !== 'settled') {
    return 'settlement_not_paid';
  }
  if (record.amount_micro_usd < 1) {
    return 'settlement_not_paid';
  }
  return null;
};

// §4 The refund field gate, shared by the period's own refunds and
// the prior refunds that carry the cumulative cap forward.
const refundFieldRefusal = (record) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return 'record_malformed';
  }
  if (record.kind !== REFUND_KIND) {
    return 'record_malformed';
  }
  if (!hasExactFields(record, REFUND_FIELDS)) {
    return shapeRefusal(record, REFUND_FIELDS, 'record_malformed', 'record_overprivileged');
  }
  if (!matchesPattern(record.refund_id, REFUND_ID_PATTERN)
    || !matchesPattern(record.order_id, ORDER_ID_PATTERN)
    || !isNonEmptyString(record.workspace_id)
    || !Number.isSafeInteger(record.amount_micro_usd) || record.amount_micro_usd < 1
    || !isStrictInstant(record.refunded_at)) {
    return 'record_malformed';
  }
  return null;
};

// §4 rollupEconomics — the period rollup. One workspace, one
// half-open period [from, to), the record families the seven
// quantities root in, and the workspace-scoped prior settlement
// context that keeps the period's closed history matchable.
// Guards in order; the first refusal wins: the input's own shape,
// the assumption set's own gate and workspace, then each record
// family — shape and workspace for all; for the point-in-time
// families (generation, settlements, prior settlements, refunds,
// prior refunds, attachments) the window and duplicates too; for
// the operator-recorded families (outreach, support) the whole
// append-only log is resolved first — shape, workspace, revision
// replay and revision binding — and only then does the window
// select, reading each occurrence's effective instant, because a
// correction may carry an occurrence across a reporting boundary —
// then the refunds' and attachments' bindings to in-scope or prior
// settlements, and last the arithmetic itself, which refuses
// arithmetic_overflow rather than compute a figure it cannot hold
// exactly. No record is silently dropped: a record outside the
// workspace or its own window refuses rather than quietly narrows
// the truth, a record handed twice refuses rather than double
// counts, and an occurrence whose effective revision sits outside
// the window is not dropped — it is the next window's own fact,
// reported there exactly once, the same log resolving to the same
// answer in both. The output's every line carries the basis it was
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
    || !isStrictInstant(period.from) || !isStrictInstant(period.to)
    || !(canonicalInstantMs(period.from) < canonicalInstantMs(period.to))) {
    return { ok: false, refusal: 'rollup_malformed' };
  }
  const lists = ['generation_records', 'outreach_cost_records', 'support_time_records',
    'settlements', 'prior_settlements', 'refunds', 'prior_refunds', 'recurring_attachments'];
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
  const periodFromMs = canonicalInstantMs(period.from);
  const periodToMs = canonicalInstantMs(period.to);
  const inPeriod = (instant) => {
    const at = canonicalInstantMs(instant);
    return at !== null && at >= periodFromMs && at < periodToMs;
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
      || !isNonEmptyString(record.lead_ref) || !isStrictInstant(record.generated_at)
      || !Number.isSafeInteger(record.cost_micro_usd) || record.cost_micro_usd < 0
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
    const summed = addExact(generationCost.cost_micro_usd, record.cost_micro_usd);
    if (summed === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    generationCost.cost_micro_usd = summed;
  }

  // The outreach cost facts: what the channel charged, per send. The
  // list is an append-only log, and it is resolved before any
  // period is applied: the entry id is the occurrence's own stable
  // identity, every appended record of an identity is a revision
  // whose own stable identity is its operator-assigned revision id,
  // and the last appended revision — bound through supersedes to
  // the revision it replaces — is the effective measurement, the
  // only one any total aggregates. A correction may re-date the
  // occurrence, so the window is read after resolution, on the
  // effective revision's own instant: a send recorded December 31
  // and corrected to January 1 belongs to January alone, and the
  // December rollup that is handed the whole log resolves it, sees
  // the effective instant outside its window, and reports nothing
  // for it — never refuses a log it can resolve, never counts a
  // superseded spelling. Both adjacent months reading the same log
  // therefore count the send exactly once between them, entries
  // and corrections travelling together with the occurrence they
  // belong to. A revision id the workspace's log already carries
  // refuses record_duplicate — the effective revision verbatim, a
  // stale superseded spelling, a revision act replayed onto
  // another occurrence — and a binding that names anything but the
  // occurrence's current effective revision refuses
  // revision_unmatched instead of forking the history. One send
  // corrected is one send, never two.
  const outreach = { messages: 0, cost_micro_usd: 0, entries: 0, corrections: 0 };
  const outreachLog = new Map();
  const seenOutreachRevisionIds = new Set();
  for (const record of input.outreach_cost_records) {
    const verdict = checkOutreachCostRecord(record);
    if (!verdict.ok) {
      return { ok: false, refusal: verdict.refusal };
    }
    if (verdict.record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (seenOutreachRevisionIds.has(verdict.record.revision_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    const occurrence = outreachLog.get(verdict.record.entry_id);
    if (!occurrence) {
      if (verdict.record.supersedes !== null) {
        return { ok: false, refusal: 'revision_unmatched' };
      }
      outreachLog.set(verdict.record.entry_id, {
        effective: verdict.record,
        effectiveRevisionId: verdict.record.revision_id,
        corrections: 0
      });
    } else {
      if (verdict.record.supersedes === null
        || verdict.record.supersedes !== occurrence.effectiveRevisionId) {
        return { ok: false, refusal: 'revision_unmatched' };
      }
      occurrence.corrections += 1;
      occurrence.effective = verdict.record;
      occurrence.effectiveRevisionId = verdict.record.revision_id;
    }
    seenOutreachRevisionIds.add(verdict.record.revision_id);
  }
  for (const occurrence of outreachLog.values()) {
    if (!inPeriod(occurrence.effective.occurred_at)) {
      continue;
    }
    outreach.entries += 1;
    outreach.corrections += occurrence.corrections;
    const messages = addExact(outreach.messages, occurrence.effective.messages);
    if (messages === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    outreach.messages = messages;
    const cost = addExact(outreach.cost_micro_usd, occurrence.effective.cost_micro_usd);
    if (cost === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    outreach.cost_micro_usd = cost;
  }

  // The support time facts: minutes, and only minutes. The same
  // log discipline as the sends: the list is resolved before any
  // period is applied, every appended record of an identity is a
  // revision carrying its own operator-assigned revision id, a
  // correction binds through supersedes to the current effective
  // revision, and the effective session — the last appended — is
  // the only measurement the burden aggregates. The window reads
  // the effective revision's own instant after resolution: a
  // session recorded December 31 and corrected to January 1 is
  // January's session alone, and the December rollup handed the
  // whole log reports nothing for it rather than refuse a log it
  // can resolve or count superseded minutes into the burden the
  // scale-up gate exists to see. A revision id the workspace's log
  // already carries refuses record_duplicate, and a binding that
  // names anything but the current effective revision refuses
  // revision_unmatched.
  const support = { entries: 0, minutes: 0, corrections: 0 };
  const supportLog = new Map();
  const seenSupportRevisionIds = new Set();
  for (const record of input.support_time_records) {
    const verdict = checkSupportTimeRecord(record);
    if (!verdict.ok) {
      return { ok: false, refusal: verdict.refusal };
    }
    if (verdict.record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (seenSupportRevisionIds.has(verdict.record.revision_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    const occurrence = supportLog.get(verdict.record.entry_id);
    if (!occurrence) {
      if (verdict.record.supersedes !== null) {
        return { ok: false, refusal: 'revision_unmatched' };
      }
      supportLog.set(verdict.record.entry_id, {
        effective: verdict.record,
        effectiveRevisionId: verdict.record.revision_id,
        corrections: 0
      });
    } else {
      if (verdict.record.supersedes === null
        || verdict.record.supersedes !== occurrence.effectiveRevisionId) {
        return { ok: false, refusal: 'revision_unmatched' };
      }
      occurrence.corrections += 1;
      occurrence.effective = verdict.record;
      occurrence.effectiveRevisionId = verdict.record.revision_id;
    }
    seenSupportRevisionIds.add(verdict.record.revision_id);
  }
  for (const occurrence of supportLog.values()) {
    if (!inPeriod(occurrence.effective.occurred_at)) {
      continue;
    }
    support.entries += 1;
    support.corrections += occurrence.corrections;
    const minutes = addExact(support.minutes, occurrence.effective.minutes);
    if (minutes === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    support.minutes = minutes;
  }

  // The revenue facts: settled, paid, positive-amount orders only.
  // An expression of intent — a pending order, the free claim, a
  // zero amount — is not revenue and refuses by its own name. The
  // settlement's canonical instant is retained beside its amount,
  // because the refunds and recurring agreements that name this
  // order must match it in time, not only by id: a November refund
  // against a December payment is not money back, and refusing it
  // is what keeps a same-window settlement from being reached
  // backwards.
  const revenue = {
    paid_orders: 0, gross_micro_usd: 0, refund_count: 0, refunds_micro_usd: 0
  };
  const settledAmounts = new Map();
  for (const record of input.settlements) {
    const refusal = settlementFieldRefusal(record);
    if (refusal !== null) {
      return { ok: false, refusal };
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
    settledAmounts.set(record.order_id, {
      amount: record.amount_micro_usd,
      settledAtMs: canonicalInstantMs(record.settled_at)
    });
    revenue.paid_orders += 1;
    const gross = addExact(revenue.gross_micro_usd, record.amount_micro_usd);
    if (gross === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    revenue.gross_micro_usd = gross;
  }

  // The prior settlement context: the workspace's own paid orders
  // settled before this period opened, carried so a later refund
  // or recurring agreement can still name its own money. Context
  // only — none of it is this period's gross revenue, and an order
  // settled inside the period belongs to the settlements slot, so
  // supplying it here refuses as out of period.
  const priorSettledAmounts = new Map();
  for (const record of input.prior_settlements) {
    const refusal = settlementFieldRefusal(record);
    if (refusal !== null) {
      return { ok: false, refusal };
    }
    if (record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!(canonicalInstantMs(record.settled_at) < periodFromMs)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    if (settledAmounts.has(record.order_id) || priorSettledAmounts.has(record.order_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    priorSettledAmounts.set(record.order_id, {
      amount: record.amount_micro_usd,
      settledAtMs: canonicalInstantMs(record.settled_at)
    });
  }

  // The prior refunds: money already returned before this period
  // opened, carried forward into the cumulative cap so a January
  // refund cannot cross what December's order had left to return.
  // They were reported in their own period and are never
  // re-reported here — re-reporting would double-count money back
  // — and each still binds to its settlement in time: a prior
  // refund dated before the prior settlement it names never had
  // money to return.
  const refundedPerOrder = new Map();
  const seenRefunds = new Set();
  for (const record of input.prior_refunds) {
    const refusal = refundFieldRefusal(record);
    if (refusal !== null) {
      return { ok: false, refusal };
    }
    if (record.workspace_id !== input.workspace_id) {
      return { ok: false, refusal: 'record_workspace_mismatch' };
    }
    if (!(canonicalInstantMs(record.refunded_at) < periodFromMs)) {
      return { ok: false, refusal: 'record_out_of_period' };
    }
    const priorSettled = priorSettledAmounts.get(record.order_id);
    if (!priorSettled) {
      return { ok: false, refusal: 'refund_unmatched' };
    }
    // The match is temporal as well as by name: the prior
    // settlement's own instant travels with it, and a refund dated
    // before the money it names settled has no settlement to
    // match at its own instant — it refuses as unmatched however
    // far back both records sit.
    if (!(canonicalInstantMs(record.refunded_at) >= priorSettled.settledAtMs)) {
      return { ok: false, refusal: 'refund_unmatched' };
    }
    if (seenRefunds.has(record.refund_id)) {
      return { ok: false, refusal: 'record_duplicate' };
    }
    const cumulative = addExact(refundedPerOrder.get(record.order_id) ?? 0, record.amount_micro_usd);
    if (cumulative === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    if (cumulative > priorSettled.amount) {
      return { ok: false, refusal: 'refund_exceeds_revenue' };
    }
    seenRefunds.add(record.refund_id);
    refundedPerOrder.set(record.order_id, cumulative);
  }

  // The refund facts: each names an order settled in this rollup
  // or carried as its prior settlement context — settled, the past
  // tense being the teeth: no later than the refund's own instant
  // — and cumulative refunds across periods may never exceed what
  // that order paid. A refund is money back in the period it was
  // issued — it counts against this period's net whatever period
  // its order settled in, and a period that only returned money
  // reports an honestly negative net. A refund is money back,
  // never a site taken back — the ownership boundaries' own
  // no-ownership-loss line.
  for (const record of input.refunds) {
    const refusal = refundFieldRefusal(record);
    if (refusal !== null) {
      return { ok: false, refusal };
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
    const settled = settledAmounts.get(record.order_id) || priorSettledAmounts.get(record.order_id);
    if (!settled) {
      return { ok: false, refusal: 'refund_unmatched' };
    }
    // Temporal here too: a November refund naming a December
    // payment has no settlement at its own instant, so it refuses
    // as unmatched instead of cutting net revenue before the
    // order was paid — a settlement dated inside the window can
    // no longer be reached backwards from inside the same window.
    if (!(canonicalInstantMs(record.refunded_at) >= settled.settledAtMs)) {
      return { ok: false, refusal: 'refund_unmatched' };
    }
    const cumulative = addExact(refundedPerOrder.get(record.order_id) ?? 0, record.amount_micro_usd);
    if (cumulative === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    if (cumulative > settled.amount) {
      return { ok: false, refusal: 'refund_exceeds_revenue' };
    }
    seenRefunds.add(record.refund_id);
    refundedPerOrder.set(record.order_id, cumulative);
    revenue.refund_count += 1;
    const refunded = addExact(revenue.refunds_micro_usd, record.amount_micro_usd);
    if (refunded === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    revenue.refunds_micro_usd = refunded;
  }

  // The recurring attachment facts. The cohort is explicit: an
  // agreement attached inside this period — attached_at in
  // [from, to) — naming a paid order settled in this period or
  // carried as its prior settlement context, and settled no later
  // than the agreement's own attached_at, because attachment is
  // measured per order already paid; an agreement naming anything
  // else is 360Web Solutions' own fact, not this
  // funnel's. The agreement count is kept separate from the order
  // count: two agreements on one order are two agreements on one
  // order, never a 200% attachment rate. The rate's numerator is
  // the distinct in-period paid orders an agreement was attached
  // to; attachments carried on prior-context orders are reported
  // in attached_prior_orders, never silently dropped and never
  // folded into a rate whose denominator is this period's own paid
  // orders.
  let attached = 0;
  const attachedOrderIds = new Set();
  const attachedPriorOrderIds = new Set();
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
    if (!matchesPattern(record.agreement_id, AGREEMENT_ID_PATTERN)
      || !matchesPattern(record.order_id, ORDER_ID_PATTERN)
      || !isNonEmptyString(record.workspace_id)
      || !isStrictInstant(record.attached_at)) {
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
    const settled = settledAmounts.get(record.order_id) || priorSettledAmounts.get(record.order_id);
    if (!settled) {
      return { ok: false, refusal: 'attachment_unpaid' };
    }
    // Attachment is measured per paid order, and paid is a moment,
    // not just a name: an agreement attached in November to an
    // order paid in December names an order that was not paid at
    // its own instant, so it refuses as unpaid instead of counting
    // attachment before the money arrived. An agreement naming a
    // prior-context order can never predate it — the context's
    // settlements all precede the period, and the agreement is
    // attached inside it.
    if (!(canonicalInstantMs(record.attached_at) >= settled.settledAtMs)) {
      return { ok: false, refusal: 'attachment_unpaid' };
    }
    seenAgreements.add(record.agreement_id);
    attached += 1;
    if (settledAmounts.has(record.order_id)) {
      attachedOrderIds.add(record.order_id);
    } else {
      attachedPriorOrderIds.add(record.order_id);
    }
  }

  // The arithmetic, all exact integer, all deterministic, every
  // step checked: an intermediate or output that leaves the safe
  // integer range refuses arithmetic_overflow rather than report a
  // figure that serializes to null. Observed lines come only from
  // records; estimated lines come only from the declared rates
  // applied to observed quantities; the margin consumes both and
  // says so.
  const netMicroUsd = addExact(revenue.gross_micro_usd, -revenue.refunds_micro_usd);
  if (netMicroUsd === null) {
    return { ok: false, refusal: 'arithmetic_overflow' };
  }
  const rates = Object.fromEntries(assumptionSet.entries.map((entry) => [entry.name, entry.value]));
  const supportCostMicroUsd = mulExact(support.minutes, rates.support_rate_micro_usd_per_minute);
  if (supportCostMicroUsd === null) {
    return { ok: false, refusal: 'arithmetic_overflow' };
  }
  const outreachEstimateMicroUsd = mulExact(outreach.messages, rates.outreach_rate_micro_usd_per_message);
  if (outreachEstimateMicroUsd === null) {
    return { ok: false, refusal: 'arithmetic_overflow' };
  }
  let directCostsMicroUsd = addExact(generationCost.cost_micro_usd, outreach.cost_micro_usd);
  if (directCostsMicroUsd === null) {
    return { ok: false, refusal: 'arithmetic_overflow' };
  }
  directCostsMicroUsd = addExact(directCostsMicroUsd, supportCostMicroUsd);
  if (directCostsMicroUsd === null) {
    return { ok: false, refusal: 'arithmetic_overflow' };
  }
  const marginMicroUsd = addExact(netMicroUsd, -directCostsMicroUsd);
  if (marginMicroUsd === null) {
    return { ok: false, refusal: 'arithmetic_overflow' };
  }
  let marginSharePct = null;
  if (netMicroUsd > 0) {
    const shareNumerator = mulExact(marginMicroUsd, 100);
    if (shareNumerator === null) {
      return { ok: false, refusal: 'arithmetic_overflow' };
    }
    marginSharePct = Math.floor(shareNumerator / netMicroUsd);
  }
  const attachmentRateNumerator = mulExact(attachedOrderIds.size, 10000);
  if (attachmentRateNumerator === null) {
    return { ok: false, refusal: 'arithmetic_overflow' };
  }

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
        corrections: outreach.corrections,
        messages: outreach.messages,
        cost_micro_usd: outreach.cost_micro_usd,
        basis: 'observed'
      },
      support: {
        entries: support.entries,
        corrections: support.corrections,
        minutes: support.minutes,
        basis: 'observed'
      },
      revenue: {
        paid_orders: revenue.paid_orders,
        gross_micro_usd: revenue.gross_micro_usd,
        refund_count: revenue.refund_count,
        refunds_micro_usd: revenue.refunds_micro_usd,
        net_micro_usd: netMicroUsd,
        basis: 'observed'
      },
      recurring_attachment: {
        attached,
        attached_orders: attachedOrderIds.size,
        attached_prior_orders: attachedPriorOrderIds.size,
        paid_orders: revenue.paid_orders,
        attachment_rate_permyriad: revenue.paid_orders > 0
          ? Math.floor(attachmentRateNumerator / revenue.paid_orders)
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
        net_revenue_micro_usd: netMicroUsd,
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
