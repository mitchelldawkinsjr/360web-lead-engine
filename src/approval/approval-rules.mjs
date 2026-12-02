// Executable rules for docs/contracts/GENERATION-APPROVAL.md
// (schema_version: 1). The human G3 gate between a QA-passed preview and
// outreach eligibility: the approve/reject/regenerate/revoke decision
// table, the outreach-eligibility derivation (a rejected or QA-failed
// version has no state a preview or outreach flow may resolve to), and
// the retry cap and generation budget that bound regeneration.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Callers project a stored generation record to
// { approval_state, qa_result, bundle_zip_sha256 } and a lineage ledger to
// { attempts, spent_micro_usd }; decisions arrive as plain records and
// read back results or refusals with stable codes. The serve-time approval
// flow and tests/approval-check.mjs import this same module so the
// contract cannot drift from its enforcement — the role src/lead-rules.js
// plays for V1 and src/qa/qa-rules.mjs for the QA gate.
//
// Layering: the artifact versions and storage contract owns the stored
// approval states and every stored field (§3.3 of
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md); this module mirrors
// its state set and owns only the transitions, the decision-record
// guards, the eligibility derivation, and the retry/budget gate. The QA
// result itself belongs to the site QA contract. Nothing here restates a
// stored field; a disagreement loses to the storage contract.

export const APPROVAL_RULES_VERSION = 1;

// Mirrors the storage contract §3.3 stored approval states. That contract
// owns the set; keep this copy in sync by contract review, not drift.
export const APPROVAL_STATES = ['draft', 'qa_failed', 'rejected', 'approved', 'revoked'];

// The G3 human decisions this contract freezes. An agent may prepare
// evidence for any of them; it may record none of them.
export const DECISIONS = ['approve', 'reject', 'regenerate', 'revoke'];

// Retry cap and generation budget (contract §5): one attempt per lineage
// ordinal, stored or rejected; every attempt's recorded cost counts, so a
// cap of 5 means at most 4 regenerations after the first attempt.
export const MAX_ATTEMPTS_PER_LEAD = 5;
export const BUDGET_MICRO_USD_PER_LEAD = 5000000; // micro-USD; 1,000,000 = $1.00

// An agent may never decide. Reviewer values that name automation are
// refused fail-closed so no pipeline can self-approve. This is a guard
// against obvious self-approval, not identity proof — accountability for
// the human behind the value lives in the gate UI, outside offline scope.
export const NON_HUMAN_REVIEWERS = [
  'agent', 'automation', 'auto', 'bot', 'pipeline', 'system', 'workflow', 'ai'
];

// Stable refusal vocabulary (contract §3). Adding a code is a contract
// change and needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'unknown_decision', 'decision_requires_human', 'reason_required',
  'decided_at_required', 'unknown_state', 'already_decided',
  'revoke_requires_approved', 'revoked_is_terminal',
  'approve_requires_qa_pass', 'hash_mismatch',
  'invalid_lineage', 'cap_exhausted', 'budget_exhausted'
];

const HEX64 = /^[a-f0-9]{64}$/;

const isHumanReviewer = (reviewer) => {
  const value = typeof reviewer === 'string' ? reviewer.trim().toLowerCase() : '';
  return value !== '' && !NON_HUMAN_REVIEWERS.includes(value);
};

// §4 Outreach eligibility is derived, never stored: only an approved
// version with a recorded QA pass can be contacted. Everything else fails
// closed — including a revoked version and a stored-state invariant
// violation (an "approved" record whose QA result is not a pass), so
// rejected output cannot be contacted by construction.
export function outreachEligible(version) {
  return version?.approval_state === 'approved' && version?.qa_result === 'pass';
}

// §5 The regeneration gate, checked before the attempt: the cap binds
// first, then the budget. Attempts and spent micro-USD are read from the
// lineage's stored generation records; an attempt authorized here may
// overshoot the budget by its own cost, and its recorded cost still
// counts against the next decision.
export function authorizeRegeneration(lineage) {
  if (!lineage
    || !Number.isInteger(lineage.attempts) || lineage.attempts < 0
    || !Number.isInteger(lineage.spent_micro_usd) || lineage.spent_micro_usd < 0) {
    return { ok: false, refusal: 'invalid_lineage' };
  }
  if (lineage.attempts >= MAX_ATTEMPTS_PER_LEAD) return { ok: false, refusal: 'cap_exhausted' };
  if (lineage.spent_micro_usd >= BUDGET_MICRO_USD_PER_LEAD) {
    return { ok: false, refusal: 'budget_exhausted' };
  }
  return { ok: true, next_attempt: lineage.attempts + 1 };
}

// §3 transition table, executable form, in the contract's order. A
// decision that survives every guard returns the version's resulting
// state; a regenerate additionally returns the one attempt it
// authorizes. Anything else is refused with a stable code.
export function decide(version, decision, lineage = null) {
  // 1. Only the four G3 decisions exist; anything else is uncontracted.
  if (!decision || !DECISIONS.includes(decision.decision)) {
    return { ok: false, refusal: 'unknown_decision' };
  }
  // 2. No decision without a human: this precedes every semantic rule, so
  //    an automation marker can never learn which state rule it failed.
  if (!isHumanReviewer(decision.reviewer)) return { ok: false, refusal: 'decision_requires_human' };
  // 3. Rejections, regenerations and revocations are auditable only with
  //    a recorded reason; an approve may carry one but never needs it.
  const reason = typeof decision.reason === 'string' ? decision.reason.trim() : '';
  if (decision.decision !== 'approve' && !reason) return { ok: false, refusal: 'reason_required' };
  // 4. A gate decision is a durable record: who, when, what artifact.
  if (typeof decision.decided_at !== 'string' || !Number.isFinite(Date.parse(decision.decided_at))) {
    return { ok: false, refusal: 'decided_at_required' };
  }
  // 5. The target must carry a stored approval state.
  if (!version || !APPROVAL_STATES.includes(version.approval_state)) {
    return { ok: false, refusal: 'unknown_state' };
  }
  const state = version.approval_state;
  // 6. State preconditions per decision: approve/reject decide an open
  //    version; revoke kills an approved link; regenerate never touches a
  //    revoked one. An approved version stays decidable — revoke or
  //    regenerate — while a rejected or revoked one is closed.
  if (decision.decision === 'revoke') {
    if (state !== 'approved') return { ok: false, refusal: 'revoke_requires_approved' };
  } else if (decision.decision === 'regenerate') {
    if (state === 'revoked') return { ok: false, refusal: 'revoked_is_terminal' };
  } else if (state !== 'draft' && state !== 'qa_failed') {
    return { ok: false, refusal: 'already_decided' };
  }
  // 7. The QA gate is a hard precondition of approval: the recorded QA
  //    result decides, not the state spelling.
  if (decision.decision === 'approve') {
    if (version.qa_result !== 'pass') return { ok: false, refusal: 'approve_requires_qa_pass' };
    // 8. Approval pins the exact bytes (ADR 0004): the decision's hash
    //    must equal the stored version's, and a version with no hash
    //    cannot be approved at all.
    if (typeof version.bundle_zip_sha256 !== 'string' || !HEX64.test(version.bundle_zip_sha256)
      || decision.bundle_zip_sha256 !== version.bundle_zip_sha256) {
      return { ok: false, refusal: 'hash_mismatch' };
    }
    return { ok: true, state: 'approved', decided_at: decision.decided_at };
  }
  if (decision.decision === 'reject') {
    return { ok: true, state: 'rejected', decided_at: decision.decided_at };
  }
  if (decision.decision === 'revoke') {
    return { ok: true, state: 'revoked', decided_at: decision.decided_at };
  }
  // 9. Regeneration is bounded before it is authorized: the current open
  //    version is rejected, while an already-decided version keeps its
  //    recorded outcome — an approved version stays approved (and
  //    eligible) until a newer version is approved or it is revoked.
  const authorization = authorizeRegeneration(lineage);
  if (!authorization.ok) return { ok: false, refusal: authorization.refusal };
  return {
    ok: true,
    state: state === 'draft' || state === 'qa_failed' ? 'rejected' : state,
    decided_at: decision.decided_at,
    authorized_attempt: authorization.next_attempt
  };
}
