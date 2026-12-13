// AC-003 acceptance foundation — rejected output cannot become contactable.
//
// The acceptance line is "rejected output cannot be contacted". The runtime
// face is exercised by ac-003.rejected-not-contactable.test.mjs once the M2
// approval and outreach routes land. This file runs today over the exported
// approval rules the routes must call, generalizing the decision table with
// seeded properties:
//
//   outreach-eligible iff approval_state == "approved" AND qa_result == "pass"
//
// Every other state, including a rejected version and an "approved" record
// whose QA result is not a pass, fails closed. The retry cap and $5 budget
// are proven as properties too, because a rejected attempt must not open a
// path around them.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  APPROVAL_STATES,
  BUDGET_MICRO_USD_PER_LEAD,
  DECISIONS,
  MAX_ATTEMPTS_PER_LEAD,
  NON_HUMAN_REVIEWERS,
  authorizeRegeneration,
  decide,
  outreachEligible,
} from '../../../../src/approval/approval-rules.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import { DECIDED_AT, REVIEWER, withOutboundGuard } from '../../../../tests/helpers/m2-fixture.mjs';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const QA_RESULTS = ['pass', 'fail'];

const versionOf = (approvalState, qaResult, hash = HASH_A) => ({
  approval_state: approvalState,
  qa_result: qaResult,
  bundle_zip_sha256: hash,
});

const decisionOf = (overrides = {}) => ({
  decision: 'approve',
  reviewer: REVIEWER,
  decided_at: DECIDED_AT,
  bundle_zip_sha256: HASH_A,
  ...overrides,
});

test('AC-003 (property): only an approved, QA-passed version is outreach-eligible', () => {
  forAll(
    'AC-003: eligibility is approved + QA pass and nothing else',
    { seed: 20261227, cases: 200 },
    [gen.pick(APPROVAL_STATES), gen.pick(QA_RESULTS), gen.pick([HASH_A, HASH_B])],
    (approvalState, qaResult, hash) => {
      const expected = approvalState === 'approved' && qaResult === 'pass';
      assert.equal(outreachEligible(versionOf(approvalState, qaResult, hash)), expected);
    },
  );
});

test('AC-003 (property): a rejected or revoked version can never be approved or contacted', () => {
  const closed = ['rejected', 'revoked'];
  forAll(
    'AC-003: closed states refuse approval and stay ineligible',
    { seed: 20261228, cases: 160 },
    [gen.pick(closed), gen.pick(QA_RESULTS), gen.pick([HASH_A, HASH_B])],
    (approvalState, qaResult, decisionHash) => {
      const result = decide(versionOf(approvalState, qaResult), decisionOf({ bundle_zip_sha256: decisionHash }));
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'already_decided');
      assert.equal(outreachEligible(versionOf(result.state ?? approvalState, qaResult)), false);
    },
  );
});

test('AC-003 (property): every non-human reviewer is refused before any state rule', () => {
  forAll(
    'AC-003: automation cannot decide',
    { seed: 20261229, cases: 160 },
    [gen.pick(NON_HUMAN_REVIEWERS), gen.pick(APPROVAL_STATES), gen.pick(DECISIONS), gen.pick(QA_RESULTS)],
    (reviewer, approvalState, decision, qaResult) => {
      const result = decide(
        versionOf(approvalState, qaResult),
        decisionOf({ decision, reviewer, reason: 'attempted self-approval' }),
        { attempts: 1, spent_micro_usd: 0 },
      );
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'decision_requires_human', `${reviewer} must never decide`);
    },
  );
});

test('AC-003 (property): approval requires a QA pass and the exact stored bytes', () => {
  forAll(
    'AC-003: approve is gated by QA and the byte pin',
    { seed: 20261230, cases: 200 },
    [gen.pick(QA_RESULTS), gen.pick([HASH_A, HASH_B]), gen.bool()],
    (qaResult, decisionHash, storedHashA) => {
      const storedHash = storedHashA ? HASH_A : HASH_B;
      const result = decide(
        versionOf('draft', qaResult, storedHash),
        decisionOf({ bundle_zip_sha256: decisionHash }),
      );
      if (qaResult !== 'pass') {
        assert.equal(result.refusal, 'approve_requires_qa_pass');
      } else if (decisionHash !== storedHash) {
        assert.equal(result.refusal, 'hash_mismatch');
      } else {
        assert.equal(result.ok, true);
        assert.equal(result.state, 'approved');
        assert.equal(outreachEligible({ approval_state: result.state, qa_result: qaResult }), true);
      }
    },
  );
});

test('AC-003 (property): a rejection is terminal for the version and never mints eligibility', () => {
  forAll(
    'AC-003: reject moves an open version to rejected',
    { seed: 20261231, cases: 120 },
    [gen.pick(['draft', 'qa_failed']), gen.pick(QA_RESULTS)],
    (approvalState, qaResult) => {
      const result = decide(
        versionOf(approvalState, qaResult),
        decisionOf({ decision: 'reject', reason: 'Wrong city in the footer.' }),
      );
      assert.equal(result.ok, true);
      assert.equal(result.state, 'rejected');
      assert.equal(outreachEligible({ approval_state: result.state, qa_result: qaResult }), false);

      const retry = decide(versionOf(result.state, qaResult), decisionOf({ decision: 'approve' }));
      assert.equal(retry.refusal, 'already_decided');
    },
  );
});

test('AC-003 (property): regeneration is capped at five attempts and five dollars, cap first', () => {
  forAll(
    'AC-003: the retry gate is bounded and ordered',
    { seed: 20261232, cases: 250 },
    [gen.int(0, 8), gen.int(0, 6000000)],
    (attempts, spentMicroUsd) => {
      const result = authorizeRegeneration({ attempts, spent_micro_usd: spentMicroUsd });
      if (attempts >= MAX_ATTEMPTS_PER_LEAD) {
        assert.equal(result.ok, false);
        assert.equal(result.refusal, 'cap_exhausted', 'the cap binds before the budget');
      } else if (spentMicroUsd >= BUDGET_MICRO_USD_PER_LEAD) {
        assert.equal(result.ok, false);
        assert.equal(result.refusal, 'budget_exhausted');
      } else {
        assert.equal(result.ok, true);
        assert.equal(result.next_attempt, attempts + 1);
      }
    },
  );
});

test('AC-003 (property): an approved version regenerated stays approved and eligible', () => {
  forAll(
    'AC-003: an approved version survives a regeneration request',
    { seed: 20261233, cases: 80 },
    [gen.int(1, MAX_ATTEMPTS_PER_LEAD - 1), gen.int(0, BUDGET_MICRO_USD_PER_LEAD - 1)],
    (attempts, spentMicroUsd) => {
      const result = decide(
        versionOf('approved', 'pass'),
        decisionOf({ decision: 'regenerate', reason: 'Try a stronger licensed hero.' }),
        { attempts, spent_micro_usd: spentMicroUsd },
      );
      assert.equal(result.ok, true);
      assert.equal(result.state, 'approved');
      assert.equal(outreachEligible({ approval_state: result.state, qa_result: 'pass' }), true);
    },
  );
});

test('AC-003 (property): a decision without a durable instant or a required reason is refused', () => {
  forAll(
    'AC-003: the decision record must be complete',
    { seed: 20261234, cases: 120 },
    [gen.pick(['approve', 'reject', 'regenerate', 'revoke']), gen.pick(['', 'not-an-instant', undefined])],
    (decision, decidedAt) => {
      const missingReason = decision !== 'approve';
      const result = decide(
        versionOf('draft', 'pass'),
        decisionOf({
          decision,
          decided_at: decidedAt,
          ...(missingReason ? {} : { reason: 'Recorded human decision.' }),
        }),
        { attempts: 1, spent_micro_usd: 0 },
      );
      assert.equal(result.ok, false);
      if (missingReason) assert.equal(result.refusal, 'reason_required');
      else assert.equal(result.refusal, 'decided_at_required');
    },
  );
});

test('AC-003: an invalid lineage is refused instead of authorizing an unbounded retry', () => {
  for (const lineage of [null, {}, { attempts: -1, spent_micro_usd: 0 }, { attempts: 1, spent_micro_usd: -1 }, { attempts: 1.5, spent_micro_usd: 0 }]) {
    assert.deepEqual(authorizeRegeneration(lineage), { ok: false, refusal: 'invalid_lineage' });
  }
});

test('AC-003: the outbound-call guard records and refuses a non-loopback contact attempt', async () => {
  const guarded = await withOutboundGuard({ allow: ['http://127.0.0.1'] }, async () => {
    await assert.rejects(
      fetch('https://provider.example.invalid/contact'),
      /outbound call refused/,
      'a provider call must be refused, not sent',
    );
  });
  assert.equal(guarded.attempts.length, 1);
  assert.equal(guarded.attempts[0].transport, 'fetch');
  assert.match(guarded.attempts[0].target, /^https:\/\/provider\.example\.invalid\/contact$/);
});
