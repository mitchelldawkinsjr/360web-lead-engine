// Idempotent claim binding through the real HTTP surface (M4).
//
// Proves the milestone bullet's binding half: a verified owner's attempt is
// recorded once at the immutable artifact version, the same workspace +
// claimant + version triple replays to the same claim, a changed digest under
// the same artifact id is tampering, a different version is a different claim,
// and no link, session or foreign tenant verifies anyone.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ADMIN_ACTOR,
  TOKENS,
  authorizeClaim,
  buildClaimAttempt,
  buildLinkVisitVerification,
  buildManualReview,
  buildNextArtifactVersion,
  countRows,
  recordVerification,
  seedArtifactManifest,
  seedLead,
  verifyByChallenge,
  withOwnerApi,
} from './support.mjs';
import {
  ARTIFACT_ID,
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  OWNER_REF,
  WORKSPACE_A,
  WORKSPACE_B,
  purchaseShapedKeys,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { CLAIM_TABLE, VERIFICATION_TABLE } from '../../src/implement-owner/tables.mjs';
import { getClaimRecord, listClaimRecords } from '../../src/implement-owner/owner-verification.mjs';

const claimIdOf = (body) => body?.claim_id ?? body?.claim?.claim_id ?? body?.binding?.claim_id;
const idempotentOf = (body) => body?.idempotent ?? body?.binding?.idempotent ?? body?.claim?.idempotent;

// The email path is the challenge flow only (F-001): the owner_ref is the one
// the challenge generated, never the fixture's.
async function verifiedLead(call) {
  const leadId = await seedLead(call);
  const verification = await verifyByChallenge(call, leadId);
  return { leadId, ownerRef: verification.owner_ref, verification };
}

test('a verified owner authorizes one claim bound to workspace, claimant and immutable version', () =>
  withOwnerApi(async ({ call, db, clock }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const attempt = buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef, workspace_id: WORKSPACE_A });

    const response = await authorizeClaim(call, attempt);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const claimId = claimIdOf(response.body);
    assert.match(claimId, /^claim_[0-9a-f]{20}$/);
    assert.equal(idempotentOf(response.body), false);

    const claim = response.body.claim ?? getClaimRecord(db, WORKSPACE_A, claimId);
    assert.equal(claim.v, 1);
    assert.equal(claim.workspace_id, WORKSPACE_A);
    assert.equal(claim.lead_ref, leadId);
    assert.equal(claim.owner_ref, ownerRef);
    assert.notEqual(ownerRef, OWNER_REF, 'the claimant is the one the challenge generated, not a typed-in id');
    assert.equal(claim.tier, 'free', 'the default is the free claim; prices never ride the record');
    assert.equal(claim.artifact_id, ARTIFACT_ID);
    assert.equal(claim.bundle_sha256, BUNDLE_SHA256);
    assert.equal(claim.state, 'minted', 'the handoff lifecycle\'s first state');
    assert.equal(claim.iat, Math.floor(clock.nowMs() / 1000));
    assert.equal(claim.exp, claim.iat + 24 * 60 * 60, 'the owner-facing lifetime is at most 24 h');
    assert.deepEqual(purchaseShapedKeys(response.body), [], 'no price, payment, checkout or order field');

    const row = db.prepare(`SELECT * FROM ${CLAIM_TABLE} WHERE workspace_id = ? AND claim_id = ?`).get(WORKSPACE_A, claimId);
    assert.equal(row.state, 'minted');
    assert.equal(row.owner_ref, ownerRef);
  }));

test('the same workspace, claimant and immutable version replay to the same claim, never a second one', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const attempt = buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef });

    const first = await authorizeClaim(call, attempt);
    const firstId = claimIdOf(first.body);
    const replay = await authorizeClaim(call, attempt);
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(claimIdOf(replay.body), firstId);
    assert.equal(idempotentOf(replay.body), true, 'the replay is marked idempotent');
    assert.equal(replay.body.binding.idempotent, true);
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 1);

    const concurrent = await Promise.all([authorizeClaim(call, attempt), authorizeClaim(call, attempt)]);
    for (const response of concurrent) {
      assert.ok(response.status === 200 || response.status === 201, JSON.stringify(response.body));
      assert.equal(claimIdOf(response.body), firstId, 'every retry converges on one claim id');
    }
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 1, 'concurrency never duplicates a claim');
  }));

test('a different immutable version is a different claim and the older claim stays addressable', () =>
  withOwnerApi(async ({ call, db, artifactsDir }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const first = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    const firstId = claimIdOf(first.body);

    // The newer version exists in the store for the same lead (F-002).
    const next = buildNextArtifactVersion();
    seedArtifactManifest(artifactsDir, next);
    const newer = await authorizeClaim(call, buildClaimAttempt({
      owner_ref: ownerRef,
      lead_ref: leadId,
      artifact_id: next.artifact_id,
      bundle_sha256: next.bundle_sha256,
    }));
    assert.equal(newer.status, 201, JSON.stringify(newer.body));
    const newerId = claimIdOf(newer.body);
    assert.notEqual(newerId, firstId);
    assert.equal(idempotentOf(newer.body), false, 'a new version is not a replay');

    assert.equal(getClaimRecord(db, WORKSPACE_A, firstId).artifact_id, ARTIFACT_ID, 'the older claim never re-points');
    assert.equal(getClaimRecord(db, WORKSPACE_A, newerId).artifact_id, next.artifact_id);
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 2);
  }));

test('a changed digest under the same artifact id is tampering, not a version, and refuses', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const first = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(first.status, 201);

    const tampered = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: ownerRef,
      artifact_id: ARTIFACT_ID,
      bundle_sha256: 'f'.repeat(64),
    }));
    assert.equal(tampered.status, 409);
    assert.equal(tampered.body.error, 'claim_binding_mismatch');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 1, 'no second claim is born');
  }));

test('the artifact version is immutable across claimants, not only for the first one', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const first = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(first.status, 201, JSON.stringify(first.body));

    // A second verified claimant for the same lead (the contract's open point
    // 3 leaves conflicting claimants to review; it never lets one re-point the
    // immutable version). The digest above is the artifact's; presenting
    // another digest under the same artifact id is tampering whoever presents
    // it.
    const secondOwner = 'ovr_99999999999999999999';
    const review = buildManualReview({ lead_ref: leadId, owner_ref: secondOwner, reviewed_by: ADMIN_ACTOR });
    assert.equal((await recordVerification(call, review)).status, 201);

    const tampered = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: secondOwner,
      bundle_sha256: 'e'.repeat(64),
    }));
    assert.equal(tampered.status, 409, JSON.stringify(tampered.body));
    assert.equal(tampered.body.error, 'claim_binding_mismatch');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 1,
      'a foreign claimant cannot mint a second, contradictory version');

    // The same immutable version is a legitimate second claim for its own
    // claimant: immutability forbids a changed digest, not another owner.
    const sameVersion = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: secondOwner,
    }));
    assert.equal(sameVersion.status, 201, JSON.stringify(sameVersion.body));
    assert.equal(sameVersion.body.claim.bundle_sha256, BUNDLE_SHA256);
    assert.equal(sameVersion.body.claim.owner_ref, secondOwner);
  }));

test('no verification record means owner_unverified — whatever link or portal the claimer arrived through', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);

    const noRecord = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId }));
    assert.equal(noRecord.status, 403);
    assert.equal(noRecord.body.error, 'owner_unverified');

    // A log whose only entry claims a link visit verifies nobody: the refusal
    // is the closed method vocabulary, so it can never become a candidate.
    const linkVisit = buildLinkVisitVerification({ lead_ref: leadId, owner_ref: 'ovr_11111111111111111111' });
    db.prepare(`
      INSERT INTO ${VERIFICATION_TABLE}
        (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at, reviewed_by, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, 'fixture', ?)
    `).run(WORKSPACE_A, linkVisit.owner_ref, leadId, 'link_visit', 'public_email', linkVisit.completed_at, linkVisit.completed_at);

    const linkOnly = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: linkVisit.owner_ref }));
    assert.equal(linkOnly.status, 403);
    assert.equal(linkOnly.body.error, 'owner_unverified');

    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
  }));

test('a foreign workspace or a foreign lead never verifies this claim', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const ownerRef = 'ovr_a1b2c3d4e5f60718293a';

    // A well-formed record for the same owner_ref and lead, in workspace B.
    db.prepare(`
      INSERT INTO ${VERIFICATION_TABLE}
        (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at, reviewed_by, actor, created_at)
      VALUES (?, ?, ?, 'email_challenge', 'public_email', ?, NULL, 'fixture', ?)
    `).run(WORKSPACE_B, ownerRef, leadId, '2026-12-02T11:45:00.000Z', '2026-12-02T11:45:00.000Z');

    const crossTenant = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(crossTenant.status, 403);
    assert.equal(crossTenant.body.error, 'owner_unverified');

    // The same claimant verified for another lead authorizes nothing here.
    const otherLead = 'mi:green ridge landscaping:cedar park';
    db.prepare(`
      INSERT INTO ${VERIFICATION_TABLE}
        (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at, reviewed_by, actor, created_at)
      VALUES (?, ?, ?, 'email_challenge', 'public_email', ?, NULL, 'fixture', ?)
    `).run(WORKSPACE_A, ownerRef, otherLead, '2026-12-02T11:40:00.000Z', '2026-12-02T11:40:00.000Z');

    const otherLeadResponse = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(otherLeadResponse.status, 409);
    assert.equal(otherLeadResponse.body.error, 'claim_binding_mismatch');
  }));

test('the workspace in an attempt is checked against the bearer token before any lookup', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const attempt = buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef });

    const crossTenant = await authorizeClaim(call, attempt, TOKENS.otherAdmin);
    assert.equal(crossTenant.status, 403);
    assert.equal(crossTenant.body.error, 'workspace_mismatch');

    const foreignBody = await authorizeClaim(call, { ...attempt, workspace_id: WORKSPACE_B });
    assert.equal(foreignBody.status, 403);
    assert.equal(foreignBody.body.error, 'workspace_mismatch');

    // The token is authoritative: an attempt may omit the tenant, never
    // contradict it, and the binding still lands in the token's workspace.
    const { workspace_id: _omitted, ...withoutWorkspace } = attempt;
    const inferred = await authorizeClaim(call, withoutWorkspace);
    assert.equal(inferred.status, 201, JSON.stringify(inferred.body));
    assert.equal(inferred.body.claim.workspace_id, WORKSPACE_A);

    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_B), 0);
    assert.deepEqual(listClaimRecords(db, WORKSPACE_B), [], 'the claim log never crosses tenants');
  }));

test('the attempt carries binding only: invented fields, bad shapes and link evidence refuse by shape', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const base = buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef });

    const cases = [
      { ...base, preview_token: 'plink_1a2b3c4d5e6f7a8b9c0d' },
      { ...base, session_id: 'sess_123' },
      { ...base, url: 'https://fetch.example.invalid/bundle.zip' },
      { ...base, bundle_sha256: 'not-a-digest' },
      { ...base, owner_ref: 'ovr_123' },
      { workspace_id: WORKSPACE_A, lead_ref: leadId, artifact_id: ARTIFACT_ID, bundle_sha256: BUNDLE_SHA256 },
    ];
    for (const attempt of cases) {
      const response = await authorizeClaim(call, attempt);
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.equal(response.body.error, 'claim_attempt_malformed');
    }

    const extraTopLevel = await call('POST', '/v1/claims/authorize', {
      token: TOKENS.admin,
      body: { attempt: base, workspace_id: WORKSPACE_A },
    });
    assert.equal(extraTopLevel.status, 400);
    assert.equal(extraTopLevel.body.error, 'claim_attempt_malformed');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
  }));

test('a named manual review for an ambiguous case authorizes the same binding', () =>
  withOwnerApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const review = buildManualReview({ lead_ref: leadId, reviewed_by: ADMIN_ACTOR });
    const stored = await recordVerification(call, review);
    assert.equal(stored.status, 201, JSON.stringify(stored.body));

    const response = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: review.owner_ref }));
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.claim.owner_ref, review.owner_ref);
    assert.equal(response.body.claim.state, 'minted');
  }));

test('the claim binding and its verification survive a restart over the same store', () =>
  withOwnerApi(async ({ call, databasePath }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const first = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    const claimId = claimIdOf(first.body);

    await withOwnerApi(async ({ call: call2, db }) => {
      const replay = await authorizeClaim(call2, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
      assert.equal(replay.status, 200, 'the restarted process replays the same binding');
      assert.equal(claimIdOf(replay.body), claimId);
      assert.equal(idempotentOf(replay.body), true);
      assert.equal(getClaimRecord(db, WORKSPACE_A, claimId).bundle_sha256, BUNDLE_SHA256);
    }, { databasePath });
  }));

test('the claim projection carries the contract fields only, never internal or evidence fields', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const response = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    const claim = response.body.claim;
    assert.deepEqual(Object.keys(claim).sort(), [
      'artifact_id', 'bundle_sha256', 'claim_id', 'exp', 'iat', 'lead_ref',
      'owner_ref', 'state', 'tier', 'v', 'workspace_id',
    ]);
    assert.equal(CLAIM_MANIFEST.workspace_id, WORKSPACE_A);
    assert.equal(getClaimRecord(db, WORKSPACE_A, claim.claim_id).workspace_id, WORKSPACE_A);
  }));

test('the optional CTA tier reader supplies the claim tier; omitted is the free claim', async () => {
  await withOwnerApi(async ({ call }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const response = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(response.body.claim.tier, 'free');
  });
  await withOwnerApi(async ({ call }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const response = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(response.body.claim.tier, 'guided', 'the CTA slice\'s recorded choice rides the claim');
  }, { tierChoice: ({ leadRef }) => (leadRef ? 'guided' : 'free') });
});

test('a CTA tier reader returning an out-of-vocabulary tier fails loudly, never silently', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedLead(call);
    const response = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(response.status, 500, 'an integration bug refuses the claim instead of storing a guess');
    assert.equal(response.body.error, 'internal_error');
    assert.equal(countRows(db, CLAIM_TABLE, 'workspace_id = ?', WORKSPACE_A), 0);
  }, { tierChoice: () => 'enterprise' }));
