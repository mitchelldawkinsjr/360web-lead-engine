// AC-001/AC-002 behavior over HTTP for owner verification and claim binding
// (M4 workstream B).
//
// These are this slice's own acceptance regressions, not the milestone suite.
// The milestone suite in test/m4 stays skipped until every M4 slice has
// landed and the wiring stream registers the routes in src/server.mjs (its
// claim/download cases start from the direct-download surface owned by
// another stream). The behaviors those cases assert for this slice are
// asserted here over the same HTTP edge, the same file-backed SQLite store
// and the same fictional M4 fixture, so the two cannot drift.
//
// Acceptance lines this slice owns:
//
//   AC-001 "verified owner obtains exact ZIP" — before any ZIP can be served,
//          only a passing verification record in this workspace may bind the
//          claim the download route resolves; no link, visit, session or
//          foreign tenant verifies an owner.
//   AC-001 "imported bytes match approved preview" — the claim binds one
//          immutable artifact version (artifact_id + bundle_sha256), so the
//          bytes a later import or preview resolves can never be swapped
//          under the same claim.
//   AC-002 "unauthorized/expired/replayed claims cannot access artifacts" —
//          an expired or replayed verification proof yields no record, and a
//          claim attempt without one refuses owner_unverified.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  TOKENS,
  authorizeClaim,
  buildClaimAttempt,
  buildLinkVisitVerification,
  codeOf,
  completeChallenge,
  countRows,
  issueChallenge,
  seedLead,
  withOwnerApi,
} from './support.mjs';
import {
  ARTIFACT_ID,
  BUNDLE_SHA256,
  WORKSPACE_A,
  WORKSPACE_B,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { CLAIM_TABLE, VERIFICATION_TABLE } from '../../src/implement-owner/tables.mjs';

const claimIdOf = (body) => body?.claim_id ?? body?.claim?.claim_id ?? body?.binding?.claim_id;
const idempotentOf = (body) => body?.idempotent ?? body?.binding?.idempotent;

const insertVerification = (db, workspaceId, record) => db.prepare(`
  INSERT INTO ${VERIFICATION_TABLE}
    (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at,
     reviewed_by, actor, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'fixture', ?)
`).run(
  workspaceId, record.owner_ref, record.lead_ref, record.method,
  record.channel_kind, record.completed_at, record.reviewed_by ?? null,
  record.completed_at,
);

test('AC-001: only a verified owner binds the claim; a link, a visit and a foreign tenant verify nobody', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);

    // No record at all: the claim never gets past verification.
    const unverified = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId }));
    assert.equal(unverified.status, 403);
    assert.equal(unverified.body.error, 'owner_unverified');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);

    // A visiting link is engagement, not ownership, even when its row exists.
    const linkVisit = buildLinkVisitVerification({ lead_ref: leadId });
    insertVerification(db, WORKSPACE_A, linkVisit);
    const linkOnly = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: linkVisit.owner_ref,
    }));
    assert.equal(linkOnly.status, 403);
    assert.equal(linkOnly.body.error, 'owner_unverified');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);

    // A passing record in another workspace verifies nothing here.
    const foreignOwner = 'ovr_42424242424242424242';
    insertVerification(db, WORKSPACE_B, {
      owner_ref: foreignOwner,
      lead_ref: leadId,
      method: 'email_challenge',
      channel_kind: 'public_email',
      completed_at: '2026-12-02T11:45:00.000Z',
    });
    const foreign = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: foreignOwner,
    }));
    assert.equal(foreign.status, 403);
    assert.equal(foreign.body.error, 'owner_unverified');

    // The verified owner's email challenge is the passing record.
    const issued = await issueChallenge(call, leadId);
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    const completed = await completeChallenge(call, {
      challenge_id: issued.body.challenge.challenge_id,
      code: codeOf(issued.body.prepared_message),
    });
    assert.equal(completed.status, 201, JSON.stringify(completed.body));
    assert.equal(completed.body.verification.method, 'email_challenge');

    const challengeOwner = issued.body.challenge.owner_ref;
    assert.match(challengeOwner, /^ovr_[0-9a-f]{20}$/);
    const authorized = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: challengeOwner,
    }));
    assert.equal(authorized.status, 201, JSON.stringify(authorized.body));
    assert.equal(authorized.body.claim.owner_ref, challengeOwner);
    assert.equal(authorized.body.claim.lead_ref, leadId);
    assert.equal(authorized.body.claim.workspace_id, WORKSPACE_A);
    assert.equal(authorized.body.claim.state, 'minted');
  }));

test('AC-001: the binding is idempotent on workspace, claimant and immutable version, and a changed digest refuses', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const issued = await issueChallenge(call, leadId);
    assert.equal((await completeChallenge(call, {
      challenge_id: issued.body.challenge.challenge_id,
      code: codeOf(issued.body.prepared_message),
    })).status, 201);

    const attempt = buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: issued.body.challenge.owner_ref,
    });
    const first = await authorizeClaim(call, attempt);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const claimId = claimIdOf(first.body);
    assert.equal(first.body.claim.artifact_id, ARTIFACT_ID);
    assert.equal(first.body.claim.bundle_sha256, BUNDLE_SHA256);

    const replay = await authorizeClaim(call, attempt);
    assert.equal(replay.status, 200);
    assert.equal(claimIdOf(replay.body), claimId);
    assert.equal(idempotentOf(replay.body), true);
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 1,
      'the triple mints one claim, never a duplicate');

    // The immutable version cannot be silently re-pointed: the same artifact
    // id with other bytes is tampering, not a new version.
    const changed = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: issued.body.challenge.owner_ref,
      bundle_sha256: 'a'.repeat(64),
    }));
    assert.equal(changed.status, 409);
    assert.equal(changed.body.error, 'claim_binding_mismatch');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 1);

    // The tenant is authoritative, never the body or a foreign token.
    const foreignToken = await authorizeClaim(call, attempt, TOKENS.otherAdmin);
    assert.equal(foreignToken.status, 403);
    assert.equal(foreignToken.body.error, 'workspace_mismatch');
    const crossTenant = await authorizeClaim(call, { ...attempt, workspace_id: WORKSPACE_B });
    assert.equal(crossTenant.status, 403);
    assert.equal(crossTenant.body.error, 'workspace_mismatch');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_B), 0);
  }));

test('AC-002: an expired or replayed verification proof cannot bind a claim', () =>
  withOwnerApi(async ({ call, db, clock }) => {
    const leadId = await seedLead(call);

    // Expired: no record is written, so the claim refuses owner_unverified.
    const expired = await issueChallenge(call, leadId);
    clock.advanceSeconds(15 * 60 + 1);
    const late = await completeChallenge(call, {
      challenge_id: expired.body.challenge.challenge_id,
      code: codeOf(expired.body.prepared_message),
    });
    assert.equal(late.status, 410);
    assert.equal(late.body.error, 'challenge_expired');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
    assert.equal((await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId }))).body.error,
      'owner_unverified');

    // In time: the completion is recorded once; a replay spends nothing new.
    const fresh = await issueChallenge(call, leadId);
    const completed = await completeChallenge(call, {
      challenge_id: fresh.body.challenge.challenge_id,
      code: codeOf(fresh.body.prepared_message),
    });
    assert.equal(completed.status, 201);
    const replay = await completeChallenge(call, {
      challenge_id: fresh.body.challenge.challenge_id,
      code: codeOf(fresh.body.prepared_message),
    });
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error, 'challenge_already_used');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 1,
      'a replayed completion never doubles the verification record');

    const authorized = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: fresh.body.challenge.owner_ref,
    }));
    assert.equal(authorized.status, 201, JSON.stringify(authorized.body));
    assert.equal(authorized.body.claim.owner_ref, fresh.body.challenge.owner_ref);
  }));

test('AC-002: a locked challenge verifies nobody and no claim is bound', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const issued = await issueChallenge(call, leadId);
    const right = codeOf(issued.body.prepared_message);
    const wrong = right === '000000' ? '000001' : '000000';

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await completeChallenge(call, {
        challenge_id: issued.body.challenge.challenge_id,
        code: wrong,
      });
      assert.ok(response.status === 403 || response.status === 409, JSON.stringify(response.body));
    }
    const locked = await completeChallenge(call, {
      challenge_id: issued.body.challenge.challenge_id,
      code: right,
    });
    assert.equal(locked.status, 409);
    assert.equal(locked.body.error, 'challenge_locked');
    assert.equal(countRows(db, VERIFICATION_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);

    const refused = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId }));
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error, 'owner_unverified');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
  }));
