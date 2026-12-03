// Executable rules for docs/contracts/SCALE-UP-GATE.md
// (schema_version: 1). The fifth M5 bullet: gate scale-up on owner
// review of real results, cost per acquisition, support burden,
// privacy/compliance and independent L&O acceptance — and no public
// claim that unfinished L&O features are production-ready. The gate
// is fail-closed by construction: an evidence envelope that is
// missing, estimated, self-approved, backdated, out-of-scope,
// unattributed, blocker-carrying or non-independent answers `hold`
// with a stable refusal list, and only an envelope with nothing to
// refuse answers `proceed` — which is only ever the observation that
// the evidence is complete, never an approval. Nothing here can
// approve anything: the module decides whether the five reviews are
// recorded, observed, accepted, in scope and independent — the
// scale-up decision itself stays the owner's act
// (docs/architecture/LIFECYCLE-AND-REVIEW-GATES.md, G7/G8), and an
// agent may prepare this evidence and never approve it.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage, and — per the workstream's own independence rule — no
// imports at all, not even the sibling contracts' modules: the
// funnel, cost reporting, pilot and orders workstreams own the
// machinery this gate reads the frozen outputs of, and the gate
// consumes their numbers as plain evidence records, never re-derives
// them and never imports their code. The milestone's own words are
// the teeth: real results only (§2 — an estimate refuses with its own
// code), cost per acquisition measured against the results record's
// own stage count (§3 — the basis tie), support burden observed (§4),
// privacy/compliance checks that no owner decision can waive around
// (§5), independent L&O acceptance where the acceptor is neither the
// evidence preparer nor the feature implementer (§6), and the public
// claims screen that refuses production-readiness language for any
// L&O feature the acceptance record has not accepted (§7). Every
// review record is scoped to the envelope's own workspace and pilot
// (§1 — the scope tie: a review recorded anywhere else is not this
// envelope's review, whatever its numbers say), person names compare
// through one normalizer so a re-spelled name is the same person, and
// every instant carries its own timezone so no chronology depends on
// the host reading it in local time.
//
// The vocabulary imported by name, never by code: the ten funnel
// stages are the epic's own dashboard-funnel words (discovered →
// qualified → generated → approved → contacted → engaged → claimed →
// imported → published → paid assistance, the last a parallel branch
// not required for publication); the three CPA bases are the epic's
// own (cost per generated/qualified/paid lead); the four privacy
// check kinds map one-to-one onto invariants the contact boundary,
// outreach, preview activity and claim exchange contracts already
// froze — the gate lists them, those contracts own them. The module
// decides; the owner gates.

export const SCALE_GATE_RULES_VERSION = 1;

// The envelope: one workspace, one measured pilot, one named
// preparer, five review records. The preparer assembles evidence; the
// reviews decide. Every review record carries the envelope's own
// workspace_id and the four owner reviews carry its own pilot_id (the
// scope tie below) — approvals recorded for another workspace or
// pilot cannot be replayed against this envelope. The same name may
// never both prepare and review (self_approval below) and an owner
// review may never predate the evidence it reviews
// (review_before_evidence).
export const PILOT_ID_PATTERN = /^pilot_[0-9a-f]{20}$/;
export const SCALE_GATE_EVIDENCE_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'prepared_by', 'prepared_at',
  'results_review', 'cpa_review', 'support_review', 'privacy_review', 'lo_acceptance_review'
];

// §2 The results review: the pilot's own observed counts over the
// epic's ten funnel stages, plus the failures and interviews the
// milestone requires recorded, plus the owner's decision. The
// allowlist is the whole of it: no projection, conversion-rate or
// revenue-target field can ride the record — a projection posing as
// results is exactly what the gate exists to refuse.
export const RESULTS_REVIEW_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'measurement_kind', 'measured',
  'failures_recorded', 'interviews_recorded',
  'owner_decision', 'reviewed_by', 'reviewed_at'
];
export const FUNNEL_STAGES = [
  'discovered', 'qualified', 'generated', 'approved', 'contacted',
  'engaged', 'claimed', 'imported', 'published', 'paid_assistance'
];

// The observed/estimate distinction, the milestone's own: estimates
// are a reporting concept the funnel and cost contracts label; a
// review record at this gate is observed or it is not a review.
export const MEASUREMENT_KINDS = ['observed', 'estimate'];

// §3 The CPA review: measured, never asserted. The basis vocabulary
// is the epic's own three (cost per generated/qualified/paid lead),
// the spend is the reporting contract's own observed total (read
// here, never re-derived), and the acquisitions must be exactly the
// results record's own count for that stage — the cpa_usd_cents
// field is checked against the arithmetic (spend / acquisitions), so
// a typed-in CPA can never sit on top of borrowed counts.
export const CPA_REVIEW_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'measurement_kind', 'basis',
  'spend_usd_cents', 'acquisitions', 'cpa_usd_cents',
  'owner_decision', 'reviewed_by', 'reviewed_at'
];
export const CPA_BASES = ['generated', 'qualified', 'paid'];

// §4 The support review: observed minutes, observed requests, the
// open unresolved tail, and the owner's decision taken with those
// numbers in view.
export const SUPPORT_REVIEW_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'measurement_kind',
  'support_minutes_total', 'support_requests_total', 'open_unresolved',
  'owner_decision', 'reviewed_by', 'reviewed_at'
];

// §5 The privacy/compliance review: the four frozen check kinds, each
// an invariant a landed contract already owns, plus the unresolved
// blockers list. A failed check or an unresolved blocker is not
// owner-waivable: the refusal fires whatever owner_decision says.
export const PRIVACY_REVIEW_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'checks', 'unresolved_blockers',
  'owner_decision', 'reviewed_by', 'reviewed_at'
];
export const PRIVACY_CHECK_FIELDS = ['check', 'outcome'];
export const PRIVACY_BLOCKER_FIELDS = ['description'];
export const PRIVACY_CHECK_KINDS = [
  'contact_boundary',
  'opt_out_suppression',
  'activity_notice_minimization',
  'artifact_minimization'
];
export const PRIVACY_CHECK_OUTCOMES = ['pass', 'fail'];

// §6 The independent L&O acceptance: a named acceptor, one row per
// L&O feature with its own implementer and status. An acceptance of
// nothing is malformed, and independence is structural: the acceptor
// may be neither the evidence preparer nor the implementer of any
// feature row the record carries. The record carries the workspace's
// own workspace_id (§1's scope tie) and is the one review with no
// pilot_id — it accepts features, not one pilot's run of them.
export const LO_ACCEPTANCE_FIELDS = [
  'schema_version', 'kind', 'workspace_id', 'acceptor', 'accepted_at', 'features'
];
export const LO_FEATURE_FIELDS = ['feature', 'status', 'implementer'];
export const LO_FEATURE_STATUSES = ['accepted', 'not_accepted'];

// §7 The public claims screen: a claim record is copy being prepared
// for public use; internal engineering notes are not claim records
// and never pass through it. The readiness vocabulary is frozen and
// small — adding a phrase is a contract change and a fixture
// re-freeze. The screen matches a feature by its declared features
// list or by its exact identifier appearing in the text.
export const PUBLIC_CLAIM_ID_PATTERN = /^clm_[0-9a-f]{20}$/;
export const PUBLIC_CLAIM_FIELDS = [
  'schema_version', 'kind', 'claim_id', 'text', 'features'
];
export const READINESS_PHRASES = [
  'production ready',
  'production-ready',
  'generally available',
  'generally-available',
  'fully operational'
];

// The owner's review decision vocabulary, shared by the four
// owner-reviewed records (results, CPA, support, privacy). A reject
// is a valid, honest record — the gate holds on it.
export const OWNER_DECISIONS = ['accept', 'reject'];

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze. The gate aggregates: every failed review
// contributes its codes and the decision is hold until the list is
// empty; the record validators answer one code each.
export const REFUSAL_CODES = [
  'scale_gate_malformed', 'scale_gate_overprivileged',
  'results_review_malformed', 'results_are_estimates', 'results_not_accepted',
  'cpa_review_malformed', 'cpa_are_estimates', 'cpa_basis_unknown', 'cpa_mismatch',
  'cpa_undefined', 'cpa_basis_mismatch', 'cpa_not_accepted',
  'support_review_malformed', 'support_are_estimates', 'support_not_accepted',
  'privacy_review_malformed', 'privacy_check_unknown', 'privacy_check_missing',
  'privacy_check_failed', 'privacy_blocker_unresolved', 'privacy_not_accepted',
  'lo_acceptance_malformed', 'lo_feature_unaccepted', 'lo_acceptance_not_independent',
  'self_approval', 'review_before_evidence', 'review_scope_mismatch',
  'claim_malformed', 'claim_feature_unknown', 'claim_overstates_feature',
  'claim_unscoped_readiness'
];

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isNonNegativeInteger = (value) => Number.isInteger(value) && value >= 0;

// An instant is an ISO 8601 timestamp carrying its own timezone — Z
// or an explicit numeric offset. A timezone-less value would be read
// in the host's local time and a non-ISO string would be whatever
// Date.parse's implementation-defined fallback makes of it, and
// neither may decide a chronology check (review_before_evidence):
// instants that carry their own reading are the only instants this
// contract records.
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const isoInstant = (value) => typeof value === 'string'
  && ISO_INSTANT_PATTERN.test(value)
  && Number.isFinite(Date.parse(value));

// Person names compare through one normalizer — NFKC, then trim, then
// lower case — wherever identity matters: self_approval, the acceptor
// against the preparer, and the acceptor against an implementer. The
// independence and self-approval rules are about who someone is, not
// about the case or spacing of how a record spelled them, so a
// re-spelled name is the same person.
const normalizeName = (value) => (typeof value === 'string'
  ? value.normalize('NFKC').trim().toLowerCase()
  : value);
const sameName = (a, b) => normalizeName(a) === normalizeName(b);

// §7's readiness phrases match normalized copy, never raw bytes: NFKC,
// then runs of whitespace and Unicode dashes (\s and \p{Pd}) collapse
// to one space, so a double space, a line wrap or a non-breaking
// hyphen asserts exactly what the plainly-spelled phrase asserts — no
// typographical dodge can un-assert readiness.
const normalizeClaimCopy = (value) => (typeof value === 'string'
  ? value.normalize('NFKC').toLowerCase().replace(/[\s\p{Pd}]+/gu, ' ')
  : value);

const hasExactFields = (record, allowlist) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const keys = Object.keys(record);
  if (keys.length !== allowlist.length) return false;
  return keys.every((key) => allowlist.includes(key));
};
const hasNoExtraFields = (record, allowlist) =>
  Object.keys(record).every((key) => allowlist.includes(key));

// §2's measured shape: exactly the epic's ten stages, every count a
// non-negative integer. A missing stage cannot be silently assumed
// and a fractional or negative cohort cannot ride as a measurement.
const isMeasuredStages = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== FUNNEL_STAGES.length) return false;
  if (!keys.every((key) => FUNNEL_STAGES.includes(key))) return false;
  return FUNNEL_STAGES.every((stage) => isNonNegativeInteger(value[stage]));
};

// §2 recordPilotResultsReview — the owner review of real results.
// The record is the pilot's own observed summary (the funnel
// workstream's cohort, timestamp, attribution and dedup machinery
// stays theirs; this gate reads the frozen counts, never rebuilds
// them), the failures and interviews the milestone requires
// recorded, and the owner's decision. An estimate refuses with its
// own code — the milestone's distinction is a refusal, not a note.
export function recordPilotResultsReview(review = {}) {
  if (!review || typeof review !== 'object' || Array.isArray(review)
    || review.schema_version !== 1 || review.kind !== 'pilot-results-review') {
    return { ok: false, refusal: 'results_review_malformed' };
  }
  if (!hasExactFields(review, RESULTS_REVIEW_FIELDS)
    || !isNonEmptyString(review.workspace_id)
    || !PILOT_ID_PATTERN.test(review.pilot_id)
    || !isMeasuredStages(review.measured)
    || !isNonNegativeInteger(review.failures_recorded)
    || !isNonNegativeInteger(review.interviews_recorded)
    || !OWNER_DECISIONS.includes(review.owner_decision)
    || !isNonEmptyString(review.reviewed_by)
    || !isoInstant(review.reviewed_at)) {
    return { ok: false, refusal: 'results_review_malformed' };
  }
  if (!MEASUREMENT_KINDS.includes(review.measurement_kind)) {
    return { ok: false, refusal: 'results_review_malformed' };
  }
  if (review.measurement_kind !== 'observed') {
    return { ok: false, refusal: 'results_are_estimates' };
  }
  return { ok: true, record: { ...review } };
}

// §3 recordCostPerAcquisitionReview — the measured cost per
// acquisition. The basis is one of the epic's own three; the CPA is
// computed from the record's own spend and acquisitions and the
// carried cpa_usd_cents must agree with that arithmetic or refuse —
// a typed-in CPA is exactly the fabrication the milestone forbids.
// Zero acquisitions is a valid, honest record (a pilot that acquired
// nothing on this basis) with a null CPA: undefined, never zero —
// the gate holds on it (cpa_undefined), the record is not malformed.
export function recordCostPerAcquisitionReview(review = {}) {
  if (!review || typeof review !== 'object' || Array.isArray(review)
    || review.schema_version !== 1 || review.kind !== 'cost-per-acquisition-review') {
    return { ok: false, refusal: 'cpa_review_malformed' };
  }
  if (!hasExactFields(review, CPA_REVIEW_FIELDS)
    || !isNonEmptyString(review.workspace_id)
    || !PILOT_ID_PATTERN.test(review.pilot_id)
    || !isNonNegativeInteger(review.spend_usd_cents)
    || !isNonNegativeInteger(review.acquisitions)
    || !(review.cpa_usd_cents === null || isNonNegativeInteger(review.cpa_usd_cents))
    || !OWNER_DECISIONS.includes(review.owner_decision)
    || !isNonEmptyString(review.reviewed_by)
    || !isoInstant(review.reviewed_at)) {
    return { ok: false, refusal: 'cpa_review_malformed' };
  }
  if (!CPA_BASES.includes(review.basis)) {
    return { ok: false, refusal: 'cpa_basis_unknown' };
  }
  if (!MEASUREMENT_KINDS.includes(review.measurement_kind)) {
    return { ok: false, refusal: 'cpa_review_malformed' };
  }
  if (review.measurement_kind !== 'observed') {
    return { ok: false, refusal: 'cpa_are_estimates' };
  }
  const computed = review.acquisitions === 0
    ? null
    : Math.round(review.spend_usd_cents / review.acquisitions);
  if (review.cpa_usd_cents !== computed) {
    return { ok: false, refusal: 'cpa_mismatch' };
  }
  return { ok: true, record: { ...review } };
}

// §4 recordSupportBurdenReview — the measured support burden: total
// minutes, total requests, the open unresolved tail, the owner's
// decision. Observed only; the per-site and per-claim derived views
// belong to the reporting contract, never here.
export function recordSupportBurdenReview(review = {}) {
  if (!review || typeof review !== 'object' || Array.isArray(review)
    || review.schema_version !== 1 || review.kind !== 'support-burden-review') {
    return { ok: false, refusal: 'support_review_malformed' };
  }
  if (!hasExactFields(review, SUPPORT_REVIEW_FIELDS)
    || !isNonEmptyString(review.workspace_id)
    || !PILOT_ID_PATTERN.test(review.pilot_id)
    || !isNonNegativeInteger(review.support_minutes_total)
    || !isNonNegativeInteger(review.support_requests_total)
    || !isNonNegativeInteger(review.open_unresolved)
    || !OWNER_DECISIONS.includes(review.owner_decision)
    || !isNonEmptyString(review.reviewed_by)
    || !isoInstant(review.reviewed_at)) {
    return { ok: false, refusal: 'support_review_malformed' };
  }
  if (!MEASUREMENT_KINDS.includes(review.measurement_kind)) {
    return { ok: false, refusal: 'support_review_malformed' };
  }
  if (review.measurement_kind !== 'observed') {
    return { ok: false, refusal: 'support_are_estimates' };
  }
  return { ok: true, record: { ...review } };
}

// §5 recordPrivacyComplianceReview — the privacy and compliance
// posture the pilot actually ran with. The four check kinds are the
// frozen vocabulary (each an invariant a landed contract already
// owns); an unknown kind refuses its own code; a failed check is a
// valid record — honest data the gate refuses, never a malformed
// one. The blockers list is descriptions only: what is unresolved is
// named in the record and holds the gate; nothing here may carry a
// waiver.
export function recordPrivacyComplianceReview(review = {}) {
  if (!review || typeof review !== 'object' || Array.isArray(review)
    || review.schema_version !== 1 || review.kind !== 'privacy-compliance-review') {
    return { ok: false, refusal: 'privacy_review_malformed' };
  }
  if (!hasExactFields(review, PRIVACY_REVIEW_FIELDS)
    || !isNonEmptyString(review.workspace_id)
    || !PILOT_ID_PATTERN.test(review.pilot_id)
    || !OWNER_DECISIONS.includes(review.owner_decision)
    || !isNonEmptyString(review.reviewed_by)
    || !isoInstant(review.reviewed_at)) {
    return { ok: false, refusal: 'privacy_review_malformed' };
  }
  if (!Array.isArray(review.checks) || review.checks.length === 0
    || !Array.isArray(review.unresolved_blockers)) {
    return { ok: false, refusal: 'privacy_review_malformed' };
  }
  const seenKinds = new Set();
  for (const check of review.checks) {
    if (!check || typeof check !== 'object' || Array.isArray(check)
      || !hasExactFields(check, PRIVACY_CHECK_FIELDS)
      || !PRIVACY_CHECK_OUTCOMES.includes(check.outcome)) {
      return { ok: false, refusal: 'privacy_review_malformed' };
    }
    if (!PRIVACY_CHECK_KINDS.includes(check.check)) {
      return { ok: false, refusal: 'privacy_check_unknown' };
    }
    if (seenKinds.has(check.check)) {
      return { ok: false, refusal: 'privacy_review_malformed' };
    }
    seenKinds.add(check.check);
  }
  for (const blocker of review.unresolved_blockers) {
    if (!blocker || typeof blocker !== 'object' || Array.isArray(blocker)
      || !hasExactFields(blocker, PRIVACY_BLOCKER_FIELDS)
      || !isNonEmptyString(blocker.description)) {
      return { ok: false, refusal: 'privacy_review_malformed' };
    }
  }
  return { ok: true, record: { ...review } };
}

// §6 recordLoAcceptanceReview — the independent Launch & Own
// acceptance. One row per feature with its own named implementer and
// its own status; an acceptance of nothing is malformed (a record
// whose kind says acceptance happened accepts at least one thing);
// the same feature twice is an ambiguity the record refuses. A
// not_accepted row is a valid, honest record — the gate holds on it
// (lo_feature_unaccepted), the record is not malformed.
export function recordLoAcceptanceReview(review = {}) {
  if (!review || typeof review !== 'object' || Array.isArray(review)
    || review.schema_version !== 1 || review.kind !== 'lo-acceptance-review') {
    return { ok: false, refusal: 'lo_acceptance_malformed' };
  }
  if (!hasExactFields(review, LO_ACCEPTANCE_FIELDS)
    || !isNonEmptyString(review.workspace_id)
    || !isNonEmptyString(review.acceptor)
    || !isoInstant(review.accepted_at)) {
    return { ok: false, refusal: 'lo_acceptance_malformed' };
  }
  if (!Array.isArray(review.features) || review.features.length === 0) {
    return { ok: false, refusal: 'lo_acceptance_malformed' };
  }
  const seenFeatures = new Set();
  for (const feature of review.features) {
    if (!feature || typeof feature !== 'object' || Array.isArray(feature)
      || !hasExactFields(feature, LO_FEATURE_FIELDS)
      || !isNonEmptyString(feature.feature)
      || !LO_FEATURE_STATUSES.includes(feature.status)
      || !isNonEmptyString(feature.implementer)) {
      return { ok: false, refusal: 'lo_acceptance_malformed' };
    }
    if (seenFeatures.has(feature.feature)) {
      return { ok: false, refusal: 'lo_acceptance_malformed' };
    }
    seenFeatures.add(feature.feature);
  }
  return { ok: true, record: { ...review } };
}

// §6's structural independence, the half the gate and §7's claim
// screen share: the acceptor may not be the implementer of any
// feature row the acceptance record carries — a builder's acceptance
// of their own work is the acceptance worth least, and the one
// acceptance the gate refuses is the one acceptance that may never
// back a public readiness claim. Names compare through the one
// normalizer, so the implementer row and the acceptor are the same
// person however either was spelled. The gate adds the envelope's own
// half on top (the acceptor may not be the preparer either); the
// screen sees no envelope and holds the record to the half it can
// see.
const acceptorImplementsAnyFeature = (acceptance) => acceptance.features.some(
  (feature) => sameName(feature.implementer, acceptance.acceptor)
);

// §7 recordPublicClaim — the claim record's own shape: an id, the
// copy, and the features the author declares the claim speaks about.
// Internal engineering notes are not claim records and never reach
// this screen; anything recorded here is copy being prepared for
// public use and is screened on that basis.
export function recordPublicClaim(claim = {}) {
  if (!claim || typeof claim !== 'object' || Array.isArray(claim)
    || claim.schema_version !== 1 || claim.kind !== 'public-claim-record') {
    return { ok: false, refusal: 'claim_malformed' };
  }
  if (!hasExactFields(claim, PUBLIC_CLAIM_FIELDS)
    || !PUBLIC_CLAIM_ID_PATTERN.test(claim.claim_id)
    || !isNonEmptyString(claim.text)
    || !Array.isArray(claim.features)
    || !claim.features.every((feature) => isNonEmptyString(feature))) {
    return { ok: false, refusal: 'claim_malformed' };
  }
  return { ok: true, record: { ...claim } };
}

// §7 checkPublicClaim — the screen the milestone's closing words
// freeze: no public claim that unfinished L&O features are
// production-ready. The screen never leans on a non-independent
// acceptance: the record answers to its own §6 validator first, and
// the acceptor-versus-implementer half of §6's independence rule
// applies here too (lo_acceptance_not_independent) — a readiness
// claim may never ride the one acceptance the gate itself would
// refuse. A claim that asserts no production readiness (by the
// frozen phrase list, matched on normalized copy) is always in
// contract — beta, preview and roadmap framings are always allowed.
// A claim that asserts readiness names its scope: every declared
// feature, and every feature whose exact identifier the text carries,
// must be a feature the acceptance record has accepted — an
// unaccepted feature refuses (claim_overstates_feature), a feature no
// acceptance record carries refuses (claim_feature_unknown, the
// strongest form: production readiness requires an acceptance record
// to exist at all). A readiness assertion that names no feature at
// all is a blanket claim: it refuses while any feature in the
// acceptance record is still unaccepted (claim_unscoped_readiness).
export function checkPublicClaim(claim, acceptance) {
  const checked = recordPublicClaim(claim);
  if (!checked.ok) return checked;
  const accepted = recordLoAcceptanceReview(acceptance);
  if (!accepted.ok) return accepted;
  if (acceptorImplementsAnyFeature(accepted.record)) {
    return { ok: false, refusal: 'lo_acceptance_not_independent' };
  }
  const copy = normalizeClaimCopy(checked.record.text);
  const assertsReadiness = READINESS_PHRASES.some(
    (phrase) => copy.includes(normalizeClaimCopy(phrase))
  );
  if (!assertsReadiness) {
    return { ok: true, claim: { ...checked.record } };
  }
  // Feature identifiers match exactly as written in the copy: the
  // frozen identifiers are exact words, and the text-mention rule is
  // about the identifier the copy actually carries — the readiness
  // phrases normalize, the identifier match stays exact.
  const text = checked.record.text.toLowerCase();
  const named = new Set(checked.record.features.map((feature) => feature.trim().toLowerCase()));
  for (const feature of accepted.record.features) {
    if (text.includes(feature.feature.trim().toLowerCase())) {
      named.add(feature.feature.trim().toLowerCase());
    }
  }
  if (named.size > 0) {
    for (const name of named) {
      const row = accepted.record.features.find(
        (feature) => feature.feature.trim().toLowerCase() === name
      );
      if (!row) return { ok: false, refusal: 'claim_feature_unknown' };
      if (row.status !== 'accepted') return { ok: false, refusal: 'claim_overstates_feature' };
    }
    return { ok: true, claim: { ...checked.record } };
  }
  if (accepted.record.features.some((feature) => feature.status !== 'accepted')) {
    return { ok: false, refusal: 'claim_unscoped_readiness' };
  }
  return { ok: true, claim: { ...checked.record } };
}

// §1 evaluateScaleGate — the gate. Fail-closed and aggregate: the
// envelope must be exactly the frozen shape (overreach answers its
// own code), each of the five reviews answers to its own validator,
// and the review-level rules fire on top: every review record must
// carry the envelope's own workspace and the four owner reviews its
// own pilot (the scope tie: approvals recorded for another workspace
// or pilot cannot be replayed against this envelope); the four owner
// reviews must be the owner's (never the preparer's own name, through
// the one name normalizer), must postdate the evidence they review,
// and must be accepted; the CPA must be defined (zero acquisitions on
// the chosen basis is an undefined CPA and holds the gate) and must be
// measured against the results record's own stage count (the basis
// tie: the acquisitions figure is the results record's own number for
// that stage, never a second opinion); the privacy review must carry
// all four frozen check kinds with no failed check and no unresolved
// blocker — whatever the owner's decision says, a failed check is not
// waivable; and the L&O acceptance must be independent (the acceptor
// is neither the preparer nor the implementer of any feature row the
// record carries) with every feature accepted. Every failed rule
// contributes its code to one refusal list — the gate names every
// blocker it holds on — and only an empty list answers proceed.
// Nothing here approves anything: proceed is the evidence being
// complete, and the scale-up decision on top of it stays the owner's
// act.
export function evaluateScaleGate(evidence = {}) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return { ok: false, decision: 'hold', refusals: ['scale_gate_malformed'] };
  }
  if (evidence.schema_version !== 1 || evidence.kind !== 'scale-gate-evidence') {
    return { ok: false, decision: 'hold', refusals: ['scale_gate_malformed'] };
  }
  if (!hasNoExtraFields(evidence, SCALE_GATE_EVIDENCE_FIELDS)) {
    return { ok: false, decision: 'hold', refusals: ['scale_gate_overprivileged'] };
  }
  if (!hasExactFields(evidence, SCALE_GATE_EVIDENCE_FIELDS)
    || !isNonEmptyString(evidence.workspace_id)
    || !PILOT_ID_PATTERN.test(evidence.pilot_id)
    || !isNonEmptyString(evidence.prepared_by)
    || !isoInstant(evidence.prepared_at)) {
    return { ok: false, decision: 'hold', refusals: ['scale_gate_malformed'] };
  }

  const refusals = [];
  const add = (code) => { if (!refusals.includes(code)) refusals.push(code); };

  const results = recordPilotResultsReview(evidence.results_review);
  const cpa = recordCostPerAcquisitionReview(evidence.cpa_review);
  const support = recordSupportBurdenReview(evidence.support_review);
  const privacy = recordPrivacyComplianceReview(evidence.privacy_review);
  const lo = recordLoAcceptanceReview(evidence.lo_acceptance_review);

  if (!results.ok) add(results.refusal);
  if (!cpa.ok) add(cpa.refusal);
  if (!support.ok) add(support.refusal);
  if (!privacy.ok) add(privacy.refusal);
  if (!lo.ok) add(lo.refusal);

  // The scope tie: every review record carries the envelope's own
  // workspace, and the four owner reviews carry its own pilot —
  // owner approvals and an L&O acceptance recorded for another
  // workspace or pilot cannot be replayed against this envelope,
  // whatever their numbers say (every model is scoped by
  // workspace_id; a review from anywhere else is not this envelope's
  // review). The acceptance carries the workspace tie only: it
  // accepts features, not one pilot's run of them.
  const scopedReviews = [
    [results, true],
    [cpa, true],
    [support, true],
    [privacy, true],
    [lo, false]
  ];
  for (const [verdict, carriesPilotId] of scopedReviews) {
    if (!verdict.ok) continue;
    const review = verdict.record;
    if (review.workspace_id !== evidence.workspace_id
      || (carriesPilotId && review.pilot_id !== evidence.pilot_id)) {
      add('review_scope_mismatch');
    }
  }

  // The four owner reviews: the decision is the owner's, the name is
  // the owner's own (never the preparer's, through the one name
  // normalizer — a re-spelled name is the same person, and an agent
  // may prepare evidence and may not approve it), and the review
  // postdates the evidence it reviews.
  const ownerReviews = [
    [results, 'results_not_accepted'],
    [cpa, 'cpa_not_accepted'],
    [support, 'support_not_accepted'],
    [privacy, 'privacy_not_accepted']
  ];
  for (const [verdict, notAccepted] of ownerReviews) {
    if (!verdict.ok) continue;
    const review = verdict.record;
    if (review.owner_decision !== 'accept') add(notAccepted);
    if (sameName(review.reviewed_by, evidence.prepared_by)) add('self_approval');
    if (Date.parse(review.reviewed_at) < Date.parse(evidence.prepared_at)) {
      add('review_before_evidence');
    }
  }

  // The basis tie: the CPA's acquisitions figure is the results
  // record's own count for the basis stage — measured against the
  // same numbers the owner reviewed, never a second opinion. A pilot
  // that acquired nothing on the chosen basis has an undefined CPA:
  // the gate holds on undefined, never on an invented zero.
  if (results.ok && cpa.ok) {
    if (cpa.record.acquisitions === 0) add('cpa_undefined');
    const stage = cpa.record.basis === 'paid' ? 'paid_assistance' : cpa.record.basis;
    if (cpa.record.acquisitions !== results.record.measured[stage]) {
      add('cpa_basis_mismatch');
    }
  }

  // Privacy and compliance: all four frozen kinds present, no failed
  // check, no unresolved blocker — a refusal that fires whatever the
  // owner's decision says. The four invariants are the landed
  // contracts' own; this gate lists them, those contracts own them.
  if (privacy.ok) {
    const present = new Set(privacy.record.checks.map((check) => check.check));
    for (const kind of PRIVACY_CHECK_KINDS) {
      if (!present.has(kind)) add('privacy_check_missing');
    }
    if (privacy.record.checks.some((check) => check.outcome === 'fail')) {
      add('privacy_check_failed');
    }
    if (privacy.record.unresolved_blockers.length > 0) add('privacy_blocker_unresolved');
  }

  // Independent L&O acceptance: every feature the scale-up depends
  // on accepted, and the acceptor independent — neither the
  // preparer of this evidence nor the implementer of any feature row
  // the record carries, both through the one name normalizer. The
  // implementer half is the check §7's claim screen shares. The
  // acceptance may predate the evidence envelope (an independent
  // record is not assembled here); independence is checked against
  // the names it names, however they are spelled.
  if (lo.ok) {
    if (lo.record.features.some((feature) => feature.status !== 'accepted')) {
      add('lo_feature_unaccepted');
    }
    if (sameName(lo.record.acceptor, evidence.prepared_by)
      || acceptorImplementsAnyFeature(lo.record)) {
      add('lo_acceptance_not_independent');
    }
  }

  if (refusals.length > 0) {
    return { ok: false, decision: 'hold', refusals };
  }
  return {
    ok: true,
    decision: 'proceed',
    gate: {
      workspace_id: evidence.workspace_id,
      pilot_id: evidence.pilot_id,
      prepared_by: evidence.prepared_by,
      reviews: ['results', 'cost_per_acquisition', 'support_burden', 'privacy_compliance', 'lo_acceptance'],
      cpa_basis: cpa.record.basis,
      cpa_usd_cents: cpa.record.cpa_usd_cents,
      accepted_features: lo.record.features.length
    }
  };
}
