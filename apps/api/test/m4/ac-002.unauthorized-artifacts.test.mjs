// AC-002 acceptance tests — unauthorized, expired and replayed claims cannot
// access artifacts (M4).
//
// Acceptance line (milestone M4): "unauthorized/expired/replayed claims cannot
// access artifacts."
//
// These tests are written ahead of the claim, download and exchange features.
// Every test carries a `skip` option naming what it waits for; the
// implementing stream removes the option when the routes exist. The behavior
// under test is contract data:
//
//   - docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md §1
//   - docs/contracts/VERSIONED-CLAIM-EXCHANGE.md §2–§7
//   - docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md §3–§4
//
// The adversarial cases are the contract's own: cross-tenant identifiers,
// expiry between the mint and the counter, a revocation after a successful
// download, a store that changes before delivery, a failed verification that
// consumes nothing, and duplicate/concurrent retries.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  TOKENS,
  assertRefused,
  deliveryEnvelopeOf,
  downloadZip,
  mint,
  redeem,
  seedArtifact,
  seedClaimStore,
  seedClaimWorld,
  withM4Api,
} from './m4-api.mjs';
import {
  ARTIFACT_ID,
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  EXCHANGE_NOW_MS,
  EXCHANGE_TOKEN_AAD,
  ROUTES,
  WORKSPACE_B,
  buildBoundZip,
  buildClaimRecord,
  buildDownloadRequest,
  buildExchangeToken,
  buildMintRequest,
  describeZip,
  sealRecord,
  sha256Hex,
} from '../../../../tests/helpers/m4-fixture.mjs';

const SKIP_DOWNLOAD_GATE =
  'AC-002 awaits the M4 claim/download feature: the claim-gated ZIP route and its '
  + 'expired/revoked claim states do not exist yet. Enable by removing this skip once '
  + 'the surface in apps/api/test/m4/README.md exists.';

const SKIP_EXCHANGE =
  'AC-002 awaits the M4 claim-exchange feature: the mint/redemption routes, the '
  + 'consumption ledger and the store re-verification do not exist yet. Enable with the '
  + 'download suite once the surface in apps/api/test/m4/README.md exists.';

const REFUSED = (status) => [400, 401, 403, 404, 409, 410, 422].includes(status);
const isZip = (bytes) => bytes.subarray(0, 2).toString('latin1') === 'PK';
const claimIdOf = (body) => body?.claim_id ?? body?.claim?.claim_id;

function assertNoArtifact(response, label) {
  assert.ok(REFUSED(response.status), `${label}: expected a refusal, got ${response.status}`);
  assert.equal(isZip(response.bytes), false, `${label}: no ZIP bytes are served`);
  assert.ok(response.bytes.byteLength < 1024, `${label}: a refusal body is not an archive`);
}

function assertFirst(response, expectedFirst, label) {
  const envelope = deliveryEnvelopeOf(response);
  assert.ok(envelope, `${label}: the delivery envelope rides the response`);
  assert.match(String(envelope.exchange_id), /^xch_[0-9a-f]{20}$/, `${label}: the envelope names the token's exchange`);
  assert.equal(envelope.manifest?.bundle_sha256, BUNDLE_SHA256, `${label}: the manifest is the bound version`);
  assert.equal(envelope.bundle_zip_sha256, sha256Hex(response.bytes), `${label}: the envelope checksum is the received bytes`);
  assert.equal(envelope.first, expectedFirst, `${label}: first/replay marker`);
  return envelope;
}

test('AC-002: unauthenticated, ingest-scoped, cross-tenant and unbound callers never receive the ZIP', { skip: SKIP_DOWNLOAD_GATE }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });
    const request = buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef });

    const anonymous = await raw('GET', ROUTES.claimZip(world.claimId, request));
    assert.equal(anonymous.status, 401, 'the download requires an authenticated claim session');
    assertNoArtifact(anonymous, 'anonymous');

    const ingestScoped = await downloadZip(raw, world.claimId, request, TOKENS.ingest);
    assert.equal(ingestScoped.status, 403, 'an ingest token is not a claim session');
    assertNoArtifact(ingestScoped, 'ingest-scoped');

    const crossTenant = await downloadZip(raw, world.claimId, request, TOKENS.otherAdmin);
    assertNoArtifact(crossTenant, 'cross-tenant');

    // A claim id alone authorizes nobody: the owner binding must match.
    const wrongOwner = await downloadZip(raw, world.claimId,
      buildDownloadRequest({ claim_id: world.claimId, owner_ref: 'ovr_a1b2c3d4e5f60718293a' }));
    assertNoArtifact(wrongOwner, 'wrong owner');
    assertRefused(wrongOwner, 'claim_unauthorized|artifact_version_mismatch', 'wrong owner');

    // A client-supplied artifact id/digest is a claim to verify, never an
    // address to resolve (exchange §7's rule, imported by the download gate).
    const wrongVersion = await downloadZip(raw, world.claimId,
      buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef, artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f' }));
    assertNoArtifact(wrongVersion, 'wrong artifact');
    assertRefused(wrongVersion, 'artifact_version_mismatch', 'wrong artifact');

    const wrongDigest = await downloadZip(raw, world.claimId,
      buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef, bundle_sha256: '0'.repeat(64) }));
    assertNoArtifact(wrongDigest, 'wrong digest');
    assertRefused(wrongDigest, 'artifact_version_mismatch', 'wrong digest');

    const unknown = await downloadZip(raw, `claim_${'f'.repeat(20)}`, buildDownloadRequest({ claim_id: `claim_${'f'.repeat(20)}` }));
    assertNoArtifact(unknown, 'unknown claim');
    assertRefused(unknown, 'claim_unauthorized', 'unknown claim');

    // An invented field/URL in the request (query string here) refuses by
    // shape: the request carries binding, never evidence or a destination.
    const injected = await raw('GET',
      `${ROUTES.claimZip(world.claimId, request)}&url=https://fetch.example.invalid/bundle.zip`,
      { token: TOKENS.admin });
    assertNoArtifact(injected, 'URL query field');
    assertRefused(injected, 'download_request_malformed', 'URL query field');

    // The download route is a GET; a POST is not a second door.
    const post = await raw('POST', ROUTES.claimZip(world.claimId, request), { token: TOKENS.admin, body: request });
    assertNoArtifact(post, 'POST');
  }));

test('AC-002: expired and revoked claims cannot download, and an invented state fails closed', { skip: SKIP_DOWNLOAD_GATE }, () =>
  withM4Api(async ({ call, raw, db, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });
    seedArtifact(artifactsDir);

    const expired = buildClaimRecord({
      claim_id: world.claimId,
      workspace_id: CLAIM_MANIFEST.workspace_id,
      state: 'expired',
    });
    seedClaimStore(db, expired);
    const expiredResponse = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assertNoArtifact(expiredResponse, 'expired');
    assertRefused(expiredResponse, 'claim_expired', 'expired');

    const revoked = buildClaimRecord({
      claim_id: world.claimId,
      workspace_id: CLAIM_MANIFEST.workspace_id,
      state: 'revoked',
    });
    seedClaimStore(db, revoked);
    const revokedResponse = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assertNoArtifact(revokedResponse, 'revoked');
    assertRefused(revokedResponse, 'claim_revoked', 'revoked');

    const invented = buildClaimRecord({
      claim_id: world.claimId,
      workspace_id: CLAIM_MANIFEST.workspace_id,
      state: 'shared_with_partner',
    });
    seedClaimStore(db, invented);
    const inventedResponse = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assertNoArtifact(inventedResponse, 'invented state');
    assertRefused(inventedResponse, 'claim_unauthorized', 'invented state');
  }));

test('AC-002: a revocation after a successful download refuses the next request without clawing back the bytes already received', { skip: SKIP_DOWNLOAD_GATE }, () =>
  withM4Api(async ({ call, raw, db, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });
    const first = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assert.equal(first.status, 200);
    const received = Buffer.from(first.bytes);

    seedClaimStore(db, buildClaimRecord({
      claim_id: world.claimId,
      workspace_id: CLAIM_MANIFEST.workspace_id,
      state: 'revoked',
    }));

    const after = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assertNoArtifact(after, 'after revocation');
    assertRefused(after, 'claim_revoked', 'after revocation');

    // No ownership loss: what the owner already received is unchanged; the
    // revocation closes the channel, it does not rewrite history.
    assert.ok(received.equals(buildBoundZip()), 'the previously received bytes are the bound version');
  }));

test('AC-002: the mint refuses stale, future, overlong, wrong-audience, query-string and cross-tenant requests', { skip: SKIP_EXCHANGE }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    await seedClaimWorld({ call, artifactsDir });
    const now = Math.floor(EXCHANGE_NOW_MS / 1000);

    // The canonical bridge request mints one opaque token.
    const good = await mint(raw, buildMintRequest());
    assert.equal(good.status, 200, `canonical mint failed: ${JSON.stringify(good.json)}`);
    assert.ok(typeof good.json?.token === 'string' && good.json.token.length > 0, 'the mint answers an opaque token');

    const stale = await mint(raw, buildMintRequest({ iat: now - 300, exp: now - 240 }));
    assertRefused(stale, 'exchange_request_invalid', 'stale request');

    const future = await mint(raw, buildMintRequest({ iat: now + 60, exp: now + 120 }));
    assertRefused(future, 'exchange_request_invalid', 'request before its own window');

    const overlong = await mint(raw, buildMintRequest({ iat: now, exp: now + 3600 }));
    assertRefused(overlong, 'exchange_request_invalid', 'overlong window');

    const wrongAudience = await mint(raw, buildMintRequest({ aud: 'another-provider' }));
    assertRefused(wrongAudience, 'exchange_audience_mismatch', 'wrong audience');

    const query = await raw('POST', `${ROUTES.mint}?claim_id=${encodeURIComponent(buildMintRequest().claim_id)}`,
      { body: { request: 'sealed' } });
    assertRefused(query, 'exchange_route_forbidden', 'query string on mint');

    const get = await raw('GET', ROUTES.mint);
    assertRefused(get, 'exchange_route_forbidden', 'GET on mint');

    // A client-supplied artifact id/digest is cross-checked against the
    // workspace's own record; it cannot address another version.
    const wrongVersion = await mint(raw, buildMintRequest({
      artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f',
    }));
    assertRefused(wrongVersion, 'artifact_version_mismatch', 'wrong artifact version');

    const wrongDigest = await mint(raw, buildMintRequest({ bundle_sha256: '0'.repeat(64) }));
    assertRefused(wrongDigest, 'artifact_version_mismatch', 'tampered digest');

    // The tenant binding: a request for another workspace's claim is not a
    // match at all, whatever its seal says.
    const crossTenant = await mint(raw, buildMintRequest({ workspace_id: WORKSPACE_B }));
    assertRefused(crossTenant, 'claim_unauthorized', 'cross-tenant mint');

    // The mint is repeatable by design: a lost response retries to a fresh
    // token bound to the same record, never a shortcut around a refusal.
    const retried = await mint(raw, buildMintRequest());
    assert.equal(retried.status, 200, 'a lost mint response retries');
    assert.notEqual(retried.json.token, good.json.token, 'the retry is a fresh mint');
  }));

test('AC-002: a redeemed token retries to the identical delivery inside its window and is a replay after it', { skip: SKIP_EXCHANGE }, () =>
  withM4Api(async ({ call, raw, clock, artifactsDir }) => {
    await seedClaimWorld({ call, artifactsDir });
    const token = (await mint(raw, buildMintRequest())).json.token;

    const first = await redeem(raw, token);
    assert.equal(first.status, 200, `first redemption failed: ${JSON.stringify(first.json)}`);
    assert.ok(isZip(first.bytes), 'the delivery carries the ZIP bytes');
    assert.equal(sha256Hex(first.bytes), sha256Hex(buildBoundZip()), 'the delivered archive is the bound version');
    const firstEnvelope = assertFirst(first, true, 'first');
    assert.deepEqual(describeZip(first.bytes).files, describeZip(buildBoundZip()).files);

    // A timeout between consumption and receipt must never brick the
    // handoff: the in-window retry is the identical delivery, first false.
    const retry = await redeem(raw, token);
    assert.equal(retry.status, 200, 'an in-window retry succeeds');
    assert.ok(retry.bytes.equals(first.bytes), 'the retry is byte-identical');
    const retryEnvelope = deliveryEnvelopeOf(retry);
    assert.equal(retryEnvelope.exchange_id, firstEnvelope.exchange_id);
    assert.equal(retryEnvelope.first, false, 'the retry is not a second consumption');

    // At or past exp the same presentation is a replay: the single-use
    // window closed, and no bytes are delivered.
    clock.advanceSeconds(61);
    const replay = await redeem(raw, token);
    assertNoArtifact(replay, 'replay after window');
    assertRefused(replay, 'exchange_replay_denied', 'replay after window');

    // A token never consumed and past its window simply died unused.
    const unused = (await mint(raw, buildMintRequest())).json.token;
    clock.advanceSeconds(61);
    const expired = await redeem(raw, unused);
    assertNoArtifact(expired, 'unused expired token');
    assertRefused(expired, 'exchange_token_expired', 'unused expired token');
  }));

test('AC-002: a token presented before its own iat, for another audience or with an extra identity field refuses', { skip: SKIP_EXCHANGE }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    await seedClaimWorld({ call, artifactsDir });
    const base = buildExchangeToken();
    const now = Math.floor(EXCHANGE_NOW_MS / 1000);

    const future = sealRecord(buildExchangeToken({ iat: now + 30, exp: now + 60 }), EXCHANGE_TOKEN_AAD);
    const beforeIat = await redeem(raw, future);
    assertNoArtifact(beforeIat, 'before iat');
    assertRefused(beforeIat, 'exchange_token_invalid', 'before iat');

    const foreign = sealRecord(buildExchangeToken({ aud: 'another-provider' }), EXCHANGE_TOKEN_AAD);
    const wrongAudience = await redeem(raw, foreign);
    assertNoArtifact(wrongAudience, 'wrong audience');
    assertRefused(wrongAudience, 'exchange_audience_mismatch', 'wrong audience');

    const withOwner = sealRecord({ ...buildExchangeToken(), owner_ref: base.claim_id }, EXCHANGE_TOKEN_AAD);
    const identity = await redeem(raw, withOwner);
    assertNoArtifact(identity, 'identity on token');
    assertRefused(identity, 'exchange_token_malformed', 'identity on token');

    const longLife = sealRecord(buildExchangeToken({ iat: now, exp: now + 3600 }), EXCHANGE_TOKEN_AAD);
    const overlong = await redeem(raw, longLife);
    assertNoArtifact(overlong, 'overlong token');
    assertRefused(overlong, 'exchange_token_invalid', 'overlong token');

    const wrongPurpose = sealRecord(buildExchangeToken(), 'lead-engine-claim-ticket:v1');
    const purpose = await redeem(raw, wrongPurpose);
    assertNoArtifact(purpose, 'wrong purpose');
    assertRefused(purpose, 'exchange_token_invalid', 'wrong purpose');

    // The outer body is exactly { token }: an artifact id or URL cannot even
    // enter the shape, so there is nothing to fetch and nowhere to point.
    for (const body of [
      { token: base.exchange_id, artifact_id: ARTIFACT_ID },
      { token: base.exchange_id, url: 'https://fetch.example.invalid/bundle.zip' },
      { token: base.exchange_id, deploy: true },
    ]) {
      const response = await raw('POST', ROUTES.redeem, { body });
      assertNoArtifact(response, `overprivileged body ${Object.keys(body).join(',')}`);
      assertRefused(response, 'exchange_redeem_malformed', `overprivileged body ${Object.keys(body).join(',')}`);
    }
  }));

test('AC-002: expiry or revocation between the mint and the counter refuses at the counter', { skip: SKIP_EXCHANGE }, () =>
  withM4Api(async ({ call, raw, db, clock, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });

    // Revocation after a successful mint still lands at the counter: the
    // record is re-read, never cached from the mint (exchange §4 row 7/9).
    const token = (await mint(raw, buildMintRequest())).json.token;
    seedClaimStore(db, buildClaimRecord({
      claim_id: world.claimId,
      workspace_id: CLAIM_MANIFEST.workspace_id,
      state: 'revoked',
    }));
    const revoked = await redeem(raw, token);
    assertNoArtifact(revoked, 'revoked between mint and redeem');
    assertRefused(revoked, 'claim_revoked', 'revoked between mint and redeem');

    // The claim's own owner-facing lifetime passing between mint and
    // redemption is expiry, whatever the state row still says.
    seedClaimStore(db, buildClaimRecord({
      claim_id: world.claimId,
      workspace_id: CLAIM_MANIFEST.workspace_id,
      state: 'presented',
      iat: Math.floor(clock.nowMs() / 1000) - 120,
      exp: Math.floor(clock.nowMs() / 1000) - 60,
    }));
    const freshToken = (await mint(raw, buildMintRequest({
      iat: Math.floor(clock.nowMs() / 1000),
      exp: Math.floor(clock.nowMs() / 1000) + 60,
    }))).json?.token;
    // The mint above must itself refuse on the expired record; if it did, a
    // token sealed directly shows the counter reaches the same rule.
    const sealed = freshToken ?? sealRecord(buildExchangeToken({
      iat: Math.floor(clock.nowMs() / 1000),
      exp: Math.floor(clock.nowMs() / 1000) + 60,
    }), EXCHANGE_TOKEN_AAD);
    const expired = await redeem(raw, sealed);
    assertNoArtifact(expired, 'claim expired between mint and redeem');
    assertRefused(expired, 'claim_expired|exchange_token_expired', 'claim expired between mint and redeem');
  }));

test('AC-002: a failed store verification consumes nothing; restoring the bytes lets the same token deliver first', { skip: SKIP_EXCHANGE }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    await seedClaimWorld({ call, artifactsDir });
    const token = (await mint(raw, buildMintRequest())).json.token;
    const stored = `${artifactsDir}/${ARTIFACT_ID}/files/index.html`;
    const original = fs.readFileSync(stored);

    // Per-file SHA-256, file-set equality, the recomputed bundle digest and
    // the archive digest are all re-checked before consumption. One tampered
    // byte fails closed and spends nothing (exchange §5).
    fs.writeFileSync(stored, Buffer.concat([original, Buffer.from('tampered')]));
    const tampered = await redeem(raw, token);
    assertNoArtifact(tampered, 'tampered store');
    assertRefused(tampered, 'bundle_mismatch|bundle_unavailable', 'tampered store');

    fs.writeFileSync(stored, original);
    const afterRestore = await redeem(raw, token);
    assert.equal(afterRestore.status, 200, 'the token was not consumed by the failed attempt');
    assert.equal(deliveryEnvelopeOf(afterRestore)?.first, true, 'the restored delivery is the first consumption');
    assert.ok(afterRestore.bytes.equals(buildBoundZip()), 'the restored archive is the exact bound version');
  }));

test('AC-002: duplicate and concurrent redemptions produce exactly one first delivery of identical bytes', { skip: SKIP_EXCHANGE }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    await seedClaimWorld({ call, artifactsDir });
    const token = (await mint(raw, buildMintRequest())).json.token;

    const [a, b] = await Promise.all([redeem(raw, token), redeem(raw, token)]);
    assert.equal(a.status, 200, `concurrent redemption A: ${JSON.stringify(a.json)}`);
    assert.equal(b.status, 200, `concurrent redemption B: ${JSON.stringify(b.json)}`);
    assert.ok(a.bytes.equals(b.bytes), 'both answers carry the identical archive');

    const firsts = [a, b].filter((response) => deliveryEnvelopeOf(response)?.first === true);
    assert.equal(firsts.length, 1, 'exactly one concurrent act is the first consumption');
    for (const response of [a, b]) {
      const envelope = deliveryEnvelopeOf(response);
      assert.equal(envelope.exchange_id, deliveryEnvelopeOf(a).exchange_id, 'one exchange id');
      assert.equal(envelope.bundle_zip_sha256, sha256Hex(response.bytes), 'each envelope checksum matches its bytes');
    }

    // A later retry still resolves to the same delivery; no duplicate row
    // and no second archive identity.
    const retry = await redeem(raw, token);
    assert.equal(retry.status, 200);
    assert.equal(deliveryEnvelopeOf(retry)?.first, false);
    assert.ok(retry.bytes.equals(a.bytes));
  }));

test('AC-002: a cross-tenant exchange token never resolves another workspace’s claim', { skip: SKIP_EXCHANGE }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    await seedClaimWorld({ call, artifactsDir });
    const now = Math.floor(EXCHANGE_NOW_MS / 1000);
    const foreign = sealRecord(buildExchangeToken({
      workspace_id: WORKSPACE_B,
      iat: now,
      exp: now + 60,
    }), EXCHANGE_TOKEN_AAD);
    const response = await redeem(raw, foreign);
    assertNoArtifact(response, 'cross-tenant redeem');
    assertRefused(response, 'claim_unauthorized', 'cross-tenant redeem');
  }));
