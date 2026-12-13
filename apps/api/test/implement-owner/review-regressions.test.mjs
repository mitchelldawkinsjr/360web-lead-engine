// Regressions for the PR #200 review findings, at the public HTTP entry point.
//
// F-001: POST /v1/claims/verifications must never write an `email_challenge`
//        record. That method is written only by a completed challenge (code,
//        expiry, attempt cap); the direct route takes a named `manual_review`
//        whose reviewer is the authenticated operator.
// F-002: POST /v1/claims/authorize resolves the artifact version server-side
//        from the private artifact root. An unknown artifact, another lead's
//        artifact, another workspace's artifact or a wrong digest writes no
//        claim row, and a mistyped digest never pins the artifact.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ADMIN_ACTOR,
  TOKENS,
  authorizeClaim,
  buildClaimAttempt,
  buildManualReview,
  buildNextArtifactVersion,
  buildVerification,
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
  WORKSPACE_A,
  WORKSPACE_B,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { CHALLENGE_TABLE, CLAIM_TABLE, VERIFICATION_TABLE } from '../../src/implement-owner/tables.mjs';

// --- F-001 -----------------------------------------------------------------

test('F-001: an email_challenge record posted with no challenge is refused and writes nothing', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    assert.equal(countRows(db, CHALLENGE_TABLE), 0, 'no challenge was ever issued');

    const forged = buildVerification({ lead_ref: leadId, completed_at: '2000-01-01T00:00:00.000Z' });
    assert.equal(forged.method, 'email_challenge');
    const response = await recordVerification(call, forged);
    assert.equal(response.status, 403, JSON.stringify(response.body));
    assert.equal(response.body.error, 'verification_requires_challenge');
    assert.equal(countRows(db, VERIFICATION_TABLE), 0, 'no verification row is written');

    // The protected mutation never runs: the claim is still unverified.
    const claim = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: forged.owner_ref }));
    assert.equal(claim.status, 403, JSON.stringify(claim.body));
    assert.equal(claim.body.error, 'owner_unverified');
    assert.equal(countRows(db, CLAIM_TABLE), 0);

    // The challenge -> complete flow is still the email path, and it binds.
    const verification = await verifyByChallenge(call, leadId);
    assert.equal(verification.method, 'email_challenge');
    const bound = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: verification.owner_ref }));
    assert.equal(bound.status, 201, JSON.stringify(bound.body));
  }));

test('F-001: a completed challenge does not let the direct route replay or forge an email_challenge record', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const verification = await verifyByChallenge(call, leadId);
    assert.equal(countRows(db, VERIFICATION_TABLE), 1);

    // Even the stored record's exact copy, or a copy for a new claimant, is
    // not accepted on the direct route.
    const copy = await recordVerification(call, verification);
    assert.equal(copy.status, 403, JSON.stringify(copy.body));
    assert.equal(copy.body.error, 'verification_requires_challenge');
    const sibling = await recordVerification(call, { ...verification, owner_ref: 'ovr_cccccccccccccccccccc' });
    assert.equal(sibling.status, 403, JSON.stringify(sibling.body));
    assert.equal(countRows(db, VERIFICATION_TABLE), 1, 'still only the challenge-written record');
  }));

test('F-001: a manual review must be named by the authenticated operator', () =>
  withOwnerApi(async ({ call, db }) => {
    const leadId = await seedLead(call);

    const ghost = await recordVerification(call, buildManualReview({ lead_ref: leadId, reviewed_by: 'someone-else' }));
    assert.equal(ghost.status, 403, JSON.stringify(ghost.body));
    assert.equal(ghost.body.error, 'reviewer_not_actor');
    assert.equal(countRows(db, VERIFICATION_TABLE), 0);

    const named = await recordVerification(call, buildManualReview({ lead_ref: leadId, reviewed_by: ADMIN_ACTOR }));
    assert.equal(named.status, 201, JSON.stringify(named.body));
    assert.equal(named.body.verification.reviewed_by, ADMIN_ACTOR);
  }));

// --- F-002 -----------------------------------------------------------------

async function verifiedOwner(call) {
  const leadId = await seedLead(call);
  const verification = await verifyByChallenge(call, leadId);
  return { leadId, ownerRef: verification.owner_ref };
}

test('F-002: an unknown artifact writes no claim; the real one then binds', () =>
  withOwnerApi(async ({ call, db, artifactsDir }) => {
    const { leadId, ownerRef } = await verifiedOwner(call);
    const attempt = buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef });

    const missing = await authorizeClaim(call, attempt);
    assert.equal(missing.status, 404, JSON.stringify(missing.body));
    assert.equal(missing.body.error, 'artifact_not_found');
    assert.equal(countRows(db, CLAIM_TABLE), 0, 'no claim row for an artifact the store does not hold');

    const traversal = await authorizeClaim(call, { ...attempt, artifact_id: '../artifacts' });
    assert.ok([400, 404].includes(traversal.status), JSON.stringify(traversal.body));
    assert.equal(countRows(db, CLAIM_TABLE), 0);

    seedArtifactManifest(artifactsDir);
    const bound = await authorizeClaim(call, attempt);
    assert.equal(bound.status, 201, JSON.stringify(bound.body));
    assert.equal(bound.body.claim.bundle_sha256, BUNDLE_SHA256);
  }, { seedManifest: false }));

test('F-002: a wrong digest writes no row and never pins the artifact; the correct digest then binds', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedOwner(call);

    const mistyped = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId, owner_ref: ownerRef, bundle_sha256: 'f'.repeat(64),
    }));
    assert.equal(mistyped.status, 409, JSON.stringify(mistyped.body));
    assert.equal(mistyped.body.error, 'claim_binding_mismatch');
    assert.equal(countRows(db, CLAIM_TABLE), 0, 'a mistyped digest is never recorded');

    const correct = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(correct.status, 201, JSON.stringify(correct.body));
    assert.equal(countRows(db, CLAIM_TABLE), 1);
  }));

test('F-002: another lead\'s artifact or another workspace\'s artifact never binds', () =>
  withOwnerApi(async ({ call, db, artifactsDir }) => {
    const { leadId, ownerRef } = await verifiedOwner(call);
    const otherLead = buildNextArtifactVersion();
    assert.equal(fs.existsSync(path.join(artifactsDir, ARTIFACT_ID)), false, 'starts without the own version');
    seedArtifactManifest(artifactsDir, { ...otherLead, lead_ref: 'mi:some other shop:hastings' });
    const foreign = { artifact_id: 'd1e2f3a4-5b6c-4d7e-8f90-a1b2c3d4e5f6', bundle_sha256: 'a'.repeat(64) };
    seedArtifactManifest(artifactsDir, { ...foreign, workspace_id: WORKSPACE_B });

    const crossLead = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId, owner_ref: ownerRef, ...otherLead,
    }));
    assert.equal(crossLead.status, 409, JSON.stringify(crossLead.body));
    assert.equal(crossLead.body.error, 'claim_binding_mismatch');

    const crossTenant = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId, owner_ref: ownerRef, ...foreign,
    }));
    assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.body));
    assert.equal(crossTenant.body.error, 'artifact_not_found', 'another tenant\'s artifact is not even disclosed');
    assert.equal(countRows(db, CLAIM_TABLE), 0, 'neither refusal writes a claim row');

    seedArtifactManifest(artifactsDir);
    const own = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(own.status, 201, JSON.stringify(own.body));
    assert.equal(own.body.claim.artifact_id, ARTIFACT_ID);
    assert.equal(own.body.claim.workspace_id, WORKSPACE_A);
  }, { seedManifest: false }));

test('F-002: with no artifact root configured the binding fails closed', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedOwner(call);
    const response = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.equal(response.status, 404, JSON.stringify(response.body));
    assert.equal(response.body.error, 'artifact_not_found');
    assert.equal(countRows(db, CLAIM_TABLE), 0);
    // The harness root still holds the version; only the config omits it.
  }, { config: { artifactsDir: undefined } }));

test('F-002: the token\'s workspace is the only one consulted; a foreign admin cannot bind this lead\'s artifact', () =>
  withOwnerApi(async ({ call, db }) => {
    const { leadId, ownerRef } = await verifiedOwner(call);
    const { workspace_id: _omitted, ...attempt } = buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef });
    const response = await authorizeClaim(call, attempt, TOKENS.otherAdmin);
    assert.ok([403, 404].includes(response.status), JSON.stringify(response.body));
    assert.equal(countRows(db, CLAIM_TABLE), 0);
  }));
