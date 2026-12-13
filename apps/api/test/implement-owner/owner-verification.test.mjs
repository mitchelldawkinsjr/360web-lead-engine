// Owner verification through the real HTTP surface (M4).
//
// Proves the milestone bullet's verification half: the email challenge targets
// the business's verified public email, manual review names its human, a link
// or engagement visit verifies nobody, and nothing can send the challenge.
// Every expected value comes from the shared fictional M4 fixture or is
// recomputed here; no real contact, token or address is used.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ADMIN_ACTOR,
  TOKENS,
  buildLinkVisitVerification,
  buildManualReview,
  buildVerification,
  codeOf,
  completeChallenge,
  countRows,
  issueChallenge,
  recordVerification,
  seedLead,
  withOwnerApi,
} from './support.mjs';
import { WORKSPACE_A, WORKSPACE_B } from '../../../../tests/helpers/m4-fixture.mjs';
import { CHALLENGE_TABLE, VERIFICATION_TABLE } from '../../src/implement-owner/tables.mjs';

test('an email challenge targets the verified public business email; the code is prepared, never stored or sent', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);

    const response = await issueChallenge(call, leadId);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const { challenge, prepared_message: message } = response.body;

    assert.equal(challenge.channel_kind, 'public_email');
    assert.match(challenge.challenge_id, /^chl_[0-9a-f]{20}$/);
    assert.match(challenge.owner_ref, /^ovr_[0-9a-f]{20}$/, 'the claimant reference is generated, never chosen by a link');
    assert.equal(challenge.lead_ref, leadId);
    assert.equal(challenge.state, 'issued');
    assert.equal(challenge.attempts_remaining, 5);

    assert.equal(message.kind, 'owner-verification-challenge-message');
    assert.equal(message.to, 'crew@harborlightrepair.example.invalid', 'the challenge goes to the verified public email');
    assert.equal(message.channel_kind, 'public_email');
    assert.ok(!/https?:\/\//i.test(message.body), 'the challenge is a code, never a link');
    const code = codeOf(message);
    assert.match(code, /^\d{6}$/);

    // At rest: the digest, not the code. No column carries the clear code, and
    // the module has no send path at all.
    const row = db.prepare(
      `SELECT * FROM ${CHALLENGE_TABLE} WHERE workspace_id = ? AND challenge_id = ?`,
    ).get(WORKSPACE_A, challenge.challenge_id);
    assert.match(row.code_sha256, /^[0-9a-f]{64}$/);
    assert.notEqual(row.code_sha256, code);
    assert.ok(!JSON.stringify(row).includes(code), 'the clear code is never stored in any column');
    const columns = db.prepare(`PRAGMA table_info(${CHALLENGE_TABLE})`).all().map((column) => column.name);
    assert.ok(!columns.includes('code'), 'there is no clear-code column');
  }));

test('completing with the emailed code records an email_challenge verification exactly once', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const issued = await issueChallenge(call, leadId);
    const { challenge, prepared_message: message } = issued.body;

    const completed = await completeChallenge(call, {
      challenge_id: challenge.challenge_id,
      code: codeOf(message),
    });
    assert.equal(completed.status, 201, JSON.stringify(completed.body));
    const verification = completed.body.verification;
    assert.equal(verification.kind, 'owner-verification-record');
    assert.equal(verification.method, 'email_challenge');
    assert.equal(verification.channel_kind, 'public_email');
    assert.equal(verification.workspace_id, WORKSPACE_A);
    assert.equal(verification.lead_ref, leadId);
    assert.equal(verification.owner_ref, challenge.owner_ref);
    assert.equal('reviewed_by' in verification, false, 'an email challenge names no reviewer');
    assert.ok(Date.parse(verification.completed_at) >= Date.parse(challenge.issued_at));

    const replay = await completeChallenge(call, { challenge_id: challenge.challenge_id, code: codeOf(message) });
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error, 'challenge_already_used');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 1, 'one completion, one record');

    const row = db.prepare(
      `SELECT state, attempts_used FROM ${CHALLENGE_TABLE} WHERE workspace_id = ? AND challenge_id = ?`,
    ).get(WORKSPACE_A, challenge.challenge_id);
    assert.equal(row.state, 'completed');
    assert.equal(row.attempts_used, 0, 'the correct code spends no attempt');
  }));

test('a wrong code spends an attempt; five wrong codes lock the challenge; the right code then refuses', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const issued = await issueChallenge(call, leadId);
    const { challenge, prepared_message: message } = issued.body;
    const right = codeOf(message);
    const wrong = right === '000000' ? '000001' : '000000';

    for (const remaining of [4, 3, 2, 1]) {
      const attempt = await completeChallenge(call, { challenge_id: challenge.challenge_id, code: wrong });
      assert.equal(attempt.status, 403);
      assert.equal(attempt.body.error, 'challenge_code_invalid');
      assert.equal(attempt.body.attempts_remaining, remaining);
    }
    const fifth = await completeChallenge(call, { challenge_id: challenge.challenge_id, code: wrong });
    assert.equal(fifth.status, 409);
    assert.equal(fifth.body.error, 'challenge_locked');
    assert.equal(fifth.body.attempts_remaining, 0);

    const afterLock = await completeChallenge(call, { challenge_id: challenge.challenge_id, code: right });
    assert.equal(afterLock.status, 409);
    assert.equal(afterLock.body.error, 'challenge_locked');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 0, 'a locked challenge verifies nobody');
  }));

test('an expired challenge refuses and writes no verification record', () =>
  withOwnerApi(async ({ call, db, clock }) => {
    const leadId = await seedLead(call);
    const issued = await issueChallenge(call, leadId);
    clock.advanceSeconds(15 * 60 + 1);

    const response = await completeChallenge(call, {
      challenge_id: issued.body.challenge.challenge_id,
      code: codeOf(issued.body.prepared_message),
    });
    assert.equal(response.status, 410);
    assert.equal(response.body.error, 'challenge_expired');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
  }));

test('a public channel withdrawn between issuance and completion closes the challenge too', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const issued = await issueChallenge(call, leadId);

    db.prepare('UPDATE lead SET contact_verified = ? WHERE workspace_id = ? AND lead_id = ?')
      .run('no', WORKSPACE_A, leadId);

    const response = await completeChallenge(call, {
      challenge_id: issued.body.challenge.challenge_id,
      code: codeOf(issued.body.prepared_message),
    });
    assert.equal(response.status, 422, 'authorization is re-read at completion, not trusted from issuance');
    assert.equal(response.body.error, 'verification_channel_unknown');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
  }));

test('a challenge issued in one workspace is invisible to another tenant', () =>
  withOwnerApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const issued = await issueChallenge(call, leadId);
    const code = codeOf(issued.body.prepared_message);

    const foreign = await completeChallenge(
      call,
      { challenge_id: issued.body.challenge.challenge_id, code },
      TOKENS.otherAdmin,
    );
    assert.equal(foreign.status, 404, 'a foreign challenge id resolves nothing');
    assert.equal(foreign.body.error, 'challenge_not_found');

    const foreignIssue = await issueChallenge(call, leadId, TOKENS.otherAdmin);
    assert.equal(foreignIssue.status, 422, 'the lead is not in the other workspace');
  }));

test('manual review names its human; the strict method pairing is enforced by the pure rules', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);

    const review = buildManualReview({ lead_ref: leadId, reviewed_by: ADMIN_ACTOR });
    const stored = await recordVerification(call, review);
    assert.equal(stored.status, 201, JSON.stringify(stored.body));
    assert.equal(stored.body.verification.method, 'manual_review');
    assert.equal(stored.body.verification.reviewed_by, ADMIN_ACTOR, 'the named human is the authenticated operator');
    assert.equal(stored.body.verification.workspace_id, WORKSPACE_A);

    const anonymous = await recordVerification(call, buildManualReview({ lead_ref: leadId, reviewed_by: undefined, owner_ref: 'ovr_aaaaaaaaaaaaaaaaaaaa' }));
    assert.equal(anonymous.status, 422);
    assert.equal(anonymous.body.error, 'manual_review_without_reviewer');

    const judged = await recordVerification(call, {
      ...buildVerification({ lead_ref: leadId, owner_ref: 'ovr_bbbbbbbbbbbbbbbbbbbb' }),
      reviewed_by: 'operator:fixture',
    });
    assert.equal(judged.status, 422, 'an email challenge carrying a reviewer refuses by shape');
    assert.equal(judged.body.error, 'verification_record_malformed');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 1);
  }));

test('a link visit, engagement type, channel value or extra evidence never verifies an owner', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);

    const linkVisit = buildLinkVisitVerification({ lead_ref: leadId });
    const link = await recordVerification(call, linkVisit);
    assert.equal(link.status, 422, 'a link visit is not a verification method');
    assert.equal(link.body.error, 'verification_method_unknown');

    const engagement = await recordVerification(call, {
      ...buildVerification({ lead_ref: leadId }),
      method: 'likely_human_interaction',
    });
    assert.equal(engagement.status, 422);
    assert.equal(engagement.body.error, 'verification_method_unknown');

    const withAddress = await recordVerification(call, {
      ...buildVerification({ lead_ref: leadId }),
      public_email: 'crew@harborlightrepair.example.invalid',
    });
    assert.equal(withAddress.status, 422, 'the channel value never rides the record');
    assert.equal(withAddress.body.error, 'verification_record_overprivileged');

    const withLink = await recordVerification(call, {
      ...buildVerification({ lead_ref: leadId }),
      preview_token: 'plink_1a2b3c4d5e6f7a8b9c0d',
    });
    assert.equal(withLink.status, 422);
    assert.equal(withLink.body.error, 'verification_record_overprivileged');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
  }));

test('a body workspace is never trusted and a lead without a verified public email cannot verify', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);

    const review = (overrides) => buildManualReview({ reviewed_by: ADMIN_ACTOR, ...overrides });
    const foreign = await recordVerification(call, review({
      workspace_id: WORKSPACE_B,
      lead_ref: leadId,
    }));
    assert.equal(foreign.status, 403, 'the workspace comes from the bearer token, never the body');
    assert.equal(foreign.body.error, 'workspace_mismatch');
    assert.equal(countRows(db, VERIFICATION_TABLE), 0);

    const durable = review({ lead_ref: leadId, owner_ref: 'ovr_eeeeeeeeeeeeeeeeeeee' });
    assert.equal((await recordVerification(call, durable)).status, 201);

    // The public contact contract makes public_email usable only when
    // contact_verified is 'yes'. Withdraw that judgment: a new verification
    // has no authorized channel, while the durable record still replays.
    db.prepare('UPDATE lead SET public_email = ?, contact_verified = ? WHERE workspace_id = ? AND lead_id = ?')
      .run('hello@cedarridge.example.invalid', 'no', WORKSPACE_A, leadId);
    const refused = await recordVerification(call, review({
      lead_ref: leadId,
      owner_ref: 'ovr_cccccccccccccccccccc',
    }));
    assert.equal(refused.status, 422, 'no verified public email means no authorized channel');
    assert.equal(refused.body.error, 'verification_channel_unknown');

    const replay = await recordVerification(call, durable);
    assert.equal(replay.status, 200, 'the append-only record is durable across a withdrawal');
    assert.equal(replay.body.idempotent, true);

    const unknownLead = await recordVerification(call, review({
      lead_ref: 'mi:missing business:nowhere',
      owner_ref: 'ovr_dddddddddddddddddddd',
    }));
    assert.equal(unknownLead.status, 422);
    assert.equal(unknownLead.body.error, 'verification_record_malformed');
  }));

test('the verification routes are admin-only; ingest scope and anonymous callers refuse', () =>
  withOwnerApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const body = { challenge: { lead_ref: leadId } };

    const anonymous = await call('POST', '/v1/claims/challenges', { body });
    assert.equal(anonymous.status, 401);
    const ingest = await call('POST', '/v1/claims/challenges', { token: TOKENS.ingest, body });
    assert.equal(ingest.status, 403);
    const verification = await call('POST', '/v1/claims/verifications', {
      token: TOKENS.ingest,
      body: { verification: buildVerification({ lead_ref: leadId }) },
    });
    assert.equal(verification.status, 403);
  }));
