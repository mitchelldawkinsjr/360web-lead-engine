// AC-002 acceptance — unauthorized, expired and replayed callers cannot
// access artifacts through the direct download (M4, workstream C).
//
// The direct download is repeatable by design: the milestone's "replayed
// claims" clause governs the sealed ticket exchange, not the owner's own ZIP
// channel. This suite proves the download-side refusals — anonymous,
// ingest-scoped, cross-tenant, unbound, wrong-version, expired, revoked and
// out-of-vocabulary — and that a replay of the owner's legitimate download is
// still the identical file, never a consumed or rewritten artifact.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS } from '../helpers.mjs';
import {
  ARTIFACT_ID,
  CLAIM_ID,
  CLAIM_MANIFEST,
  ROUTES,
  WORKSPACE_B,
  buildBoundZip,
  buildClaimRecord,
  buildDownloadRequest,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { seedDirectWorld, withDirectDownloadApi } from './support.mjs';

const isZip = (bytes) => bytes.subarray(0, 2).toString('latin1') === 'PK';
const REFUSED = (status) => [400, 401, 403, 404, 409, 410, 422].includes(status);

const zipUrl = (claimId = CLAIM_ID, request = buildDownloadRequest({ claim_id: claimId })) =>
  ROUTES.claimZip(claimId, request);
const noticeUrl = (claimId = CLAIM_ID) => ROUTES.claimNotice(claimId);

function assertNoArtifact(response, label) {
  assert.ok(REFUSED(response.status), `${label}: expected a refusal, got ${response.status}`);
  assert.equal(isZip(response.bytes), false, `${label}: no ZIP bytes are served`);
}

test('AC-002: anonymous, ingest-scoped, cross-tenant and unbound callers never receive the ZIP', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });

    const anonymous = await raw('GET', zipUrl());
    assert.equal(anonymous.status, 401, 'the download requires an authenticated claim session');
    assertNoArtifact(anonymous, 'anonymous');

    const ingestScoped = await raw('GET', zipUrl(), { token: TOKENS.ingest });
    assert.equal(ingestScoped.status, 403, 'an ingest token is not a claim session');
    assertNoArtifact(ingestScoped, 'ingest-scoped');

    const crossTenant = await raw('GET', zipUrl(), { token: TOKENS.otherAdmin });
    assert.equal(crossTenant.status, 403, 'another workspace token resolves nothing');
    assert.equal(crossTenant.json?.error, 'claim_unauthorized');
    assertNoArtifact(crossTenant, 'cross-tenant');

    // A claim id alone authorizes nobody: the owner binding must match.
    const wrongOwner = await raw('GET', zipUrl(CLAIM_ID, buildDownloadRequest({
      claim_id: CLAIM_ID,
      owner_ref: 'ovr_a1b2c3d4e5f60718293a',
    })), { token: TOKENS.admin });
    assert.equal(wrongOwner.status, 403);
    assert.equal(wrongOwner.json?.error, 'claim_unauthorized');
    assertNoArtifact(wrongOwner, 'wrong owner');

    // A client-supplied artifact id/digest is a claim to verify, never an
    // address to resolve.
    const wrongVersion = await raw('GET', zipUrl(CLAIM_ID, buildDownloadRequest({
      claim_id: CLAIM_ID,
      artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f',
    })), { token: TOKENS.admin });
    assert.equal(wrongVersion.status, 409);
    assert.equal(wrongVersion.json?.error, 'artifact_version_mismatch');
    assertNoArtifact(wrongVersion, 'wrong artifact');

    const wrongDigest = await raw('GET', zipUrl(CLAIM_ID, buildDownloadRequest({
      claim_id: CLAIM_ID,
      bundle_sha256: '0'.repeat(64),
    })), { token: TOKENS.admin });
    assert.equal(wrongDigest.status, 409);
    assert.equal(wrongDigest.json?.error, 'artifact_version_mismatch');
    assertNoArtifact(wrongDigest, 'wrong digest');

    const unknown = await raw('GET', zipUrl(`claim_${'f'.repeat(20)}`), { token: TOKENS.admin });
    assert.equal(unknown.status, 403);
    assert.equal(unknown.json?.error, 'claim_unauthorized');
    assertNoArtifact(unknown, 'unknown claim');

    // The notice is gated the same way: an unauthorized caller learns nothing.
    const notice = await raw('GET', noticeUrl(), { token: TOKENS.otherAdmin });
    assert.equal(notice.status, 403);
    assert.equal(notice.json?.error, 'claim_unauthorized');
  }));

test('AC-002: an invented query field or a second claim address refuses by shape before authorization', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });

    const injected = await raw('GET',
      `${zipUrl()}&url=https://fetch.example.invalid/bundle.zip`, { token: TOKENS.admin });
    assert.equal(injected.status, 422);
    assert.equal(injected.json?.error, 'download_request_malformed');
    assertNoArtifact(injected, 'URL query field');

    const account = await raw('GET', `${zipUrl()}&account_email=owner@example.invalid`, { token: TOKENS.admin });
    assert.equal(account.status, 422);
    assert.equal(account.json?.error, 'download_request_malformed');
    assertNoArtifact(account, 'account hint');

    const workspace = await raw('GET', `${zipUrl()}&workspace_id=${WORKSPACE_B}`, { token: TOKENS.admin });
    assert.equal(workspace.status, 422, 'the workspace comes from the token, never the query');
    assert.equal(workspace.json?.error, 'download_request_malformed');
    assertNoArtifact(workspace, 'body/query tenant');

    const duplicate = await raw('GET',
      `${zipUrl()}&owner_ref=${buildDownloadRequest().owner_ref}`, { token: TOKENS.admin });
    assert.equal(duplicate.status, 422, 'a repeated binding field is malformed');
    assert.equal(duplicate.json?.error, 'download_request_malformed');
    assertNoArtifact(duplicate, 'duplicate owner');

    // The download is a GET; a POST is not a second door.
    const post = await raw('POST', zipUrl(), { token: TOKENS.admin, body: buildDownloadRequest() });
    assertNoArtifact(post, 'POST');

    const noticeQuery = await raw('GET', `${noticeUrl()}?owner_ref=${buildDownloadRequest().owner_ref}`,
      { token: TOKENS.admin });
    assert.equal(noticeQuery.status, 422, 'the notice takes no binding in its query');
    assert.equal(noticeQuery.json?.error, 'download_request_malformed');
  }));

test('AC-002: expired, revoked and out-of-vocabulary claim states fail closed', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });

    for (const [state, code, status] of [
      ['expired', 'claim_expired', 410],
      ['revoked', 'claim_revoked', 410],
      ['shared_with_partner', 'claim_unauthorized', 403],
    ]) {
      seedDirectWorld({
        db,
        artifactsDir,
        claim: buildClaimRecord({ claim_id: CLAIM_ID, state }),
      });
      const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
      assert.equal(response.status, status, `${state} refuses`);
      assert.equal(response.json?.error, code, state);
      assertNoArtifact(response, state);
    }
  }));

test('AC-002: no claim row at all (and no claim log yet) authorizes nothing', async () => {
  await withDirectDownloadApi(async ({ raw }) => {
    const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(response.status, 403);
    assert.equal(response.json?.error, 'claim_unauthorized');
    assertNoArtifact(response, 'no claim table');
  });

  await withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    // The artifact exists, but no claim record binds it to this claimant.
    const { seedArtifact } = await import('../m4/m4-api.mjs');
    seedArtifact(artifactsDir);
    const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(response.status, 403);
    assert.equal(response.json?.error, 'claim_unauthorized');
    assertNoArtifact(response, 'artifact without claim');
    // migrations/0002 provisions the claim log, so the table may exist; it must hold no claim.
    const claimLog = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'claim_record'").get();
    if (claimLog) assert.equal(db.prepare('SELECT count(*) AS n FROM claim_record').get().n, 0);
  });
});

test('AC-002: a claim binding can never become a filesystem path or a client-supplied address', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    // A compromised/out-of-contract claim row names a traversal artifact id.
    // The request matches that row, so the pure gate cannot help; storage
    // validates the id as a UUID and serves nothing.
    const hostile = buildClaimRecord({ artifact_id: '../../etc' });
    seedDirectWorld({ db, artifactsDir, claim: hostile });
    const request = buildDownloadRequest({
      claim_id: CLAIM_ID,
      artifact_id: hostile.artifact_id,
    });
    const response = await raw('GET', zipUrl(CLAIM_ID, request), { token: TOKENS.admin });
    assert.equal(response.status, 404);
    assert.equal(response.json?.error, 'bundle_unavailable');
    assertNoArtifact(response, 'traversal artifact id');
  }));

test('AC-002: a legitimate re-download is the identical archive, never a consumed or rewritten artifact', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });

    const first = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(first.status, 200);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const replay = await raw('GET', zipUrl(), { token: TOKENS.admin });
      assert.equal(replay.status, 200, 'the owner channel stays open');
      assert.ok(replay.bytes.equals(first.bytes), 'every replay is byte-identical');
      assert.ok(replay.bytes.equals(buildBoundZip()), 'every replay is the bound version');
    }

    // The claim log is unchanged: serving spends nothing.
    const rows = db.prepare('SELECT count(*) AS n FROM claim_record').get();
    assert.equal(rows.n, 1, 'the download writes no claim row and consumes no claim');
    assert.equal(ARTIFACT_ID, buildClaimRecord().artifact_id);
  }));
