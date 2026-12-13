// Mint half of the versioned claim exchange (M4 AC-002).
//
// The bridge request is the handoff ticket's binding, sealed under its own
// purpose. The mint cross-checks it against the workspace's own claim record
// and projects a fresh 60-second token from the record's values — never from
// the request's. These tests exercise the real HTTP route over the real
// SQLite store and the frozen rehearsal key.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  EXCHANGE_KEY_HEX,
  mintPath,
  sealedRequest,
  seedExchangeWorld,
  withVersionedApi,
} from './support.mjs';
import {
  EXCHANGE_NOW_MS,
  WORKSPACE_B,
  buildExchangeClaim,
  buildExchangeToken,
  buildMintRequest,
  openRecord,
  sealRecord,
} from '../../../../tests/helpers/m4-fixture.mjs';
import {
  EXCHANGE_TOKEN_AAD,
  EXCHANGE_TOKEN_FIELDS,
  EXCHANGE_ID_PATTERN,
} from '../../../../src/claim/claim-exchange-rules.mjs';

const REFUSED = (status) => [400, 403, 404, 409, 410, 422].includes(status);

function mint(raw, request = buildMintRequest()) {
  return raw('POST', mintPath, { body: { request: sealedRequest(request) } });
}

const nowSeconds = (ms = EXCHANGE_NOW_MS) => Math.floor(ms / 1000);

test('AC-002: the canonical bridge request mints one opaque 60-second token projected from the record', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });

    const response = await mint(raw);
    assert.equal(response.status, 200, JSON.stringify(response.json));
    assert.equal(typeof response.json.token, 'string');
    assert.ok(response.json.token.length > 0);
    assert.ok(!response.json.token.includes('{'), 'the token is opaque, not a JSON echo');

    const token = openRecord(response.json.token, EXCHANGE_TOKEN_AAD, EXCHANGE_KEY_HEX);
    assert.deepEqual(Object.keys(token).sort(), [...EXCHANGE_TOKEN_FIELDS].sort(),
      'the opened token is exactly the frozen allowlist');
    assert.equal(token.aad, EXCHANGE_TOKEN_AAD);
    assert.equal(token.v, 1);
    assert.equal(token.kind, 'claim-exchange-token');
    assert.equal(token.aud, 'launch-and-own');
    assert.match(token.exchange_id, EXCHANGE_ID_PATTERN);
    assert.equal(token.claim_id, 'claim_4f9c1e2b7a6d5f0e3c8b');
    assert.equal(token.workspace_id, '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41');
    assert.equal(token.artifact_id, 'b7d4e6a1-2c59-4f83-9d0a-6e1b3c5d7f92');
    assert.equal(token.bundle_sha256, 'bb621d9280ad5acf02a9340a5a19ba2315be60b8aea2ac040d1f4f0eda05942a');
    assert.equal(token.exp - token.iat, 60, 'the bridge lifetime is exactly 60 seconds');
    assert.ok(token.iat <= nowSeconds() && nowSeconds() < token.exp, 'the token starts live');
    for (const forbidden of ['lead_ref', 'owner_ref', 'tier', 'price', 'email', 'phone', 'url']) {
      assert.ok(!(forbidden in token), `the token never carries ${forbidden}`);
    }
  }));

test('AC-002: the mint is repeatable and yields a fresh token bound to the same record', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const first = await mint(raw);
    const second = await mint(raw);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.notEqual(first.json.token, second.json.token, 'a lost mint response retries to a fresh token');
    const a = openRecord(first.json.token, EXCHANGE_TOKEN_AAD, EXCHANGE_KEY_HEX);
    const b = openRecord(second.json.token, EXCHANGE_TOKEN_AAD, EXCHANGE_KEY_HEX);
    assert.notEqual(a.exchange_id, b.exchange_id);
    assert.equal(a.claim_id, b.claim_id);
    assert.equal(a.bundle_sha256, b.bundle_sha256);
  }));

test('AC-002: stale, future, overlong, wrong-audience and query-string mints refuse', () =>
  withVersionedApi(async ({ db, raw, clock, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const now = clock.seconds();

    const stale = await mint(raw, buildMintRequest({ iat: now - 300, exp: now - 240 }));
    assert.ok(REFUSED(stale.status));
    assert.equal(stale.json.error, 'exchange_request_invalid');

    const future = await mint(raw, buildMintRequest({ iat: now + 60, exp: now + 120 }));
    assert.equal(future.json.error, 'exchange_request_invalid');

    const overlong = await mint(raw, buildMintRequest({ iat: now, exp: now + 3600 }));
    assert.equal(overlong.json.error, 'exchange_request_invalid');

    const wrongAudience = await mint(raw, buildMintRequest({ aud: 'another-provider' }));
    assert.equal(wrongAudience.json.error, 'exchange_audience_mismatch');

    const query = await raw('POST', `${mintPath}?claim_id=claim_4f9c1e2b7a6d5f0e3c8b`,
      { body: { request: 'sealed' } });
    assert.ok(REFUSED(query.status));
    assert.equal(query.json.error, 'exchange_route_forbidden');

    const get = await raw('GET', mintPath);
    assert.ok(REFUSED(get.status));
    assert.equal(get.json.error, 'exchange_route_forbidden');

    const put = await raw('PUT', mintPath, { body: { request: 'sealed' } });
    assert.equal(put.json.error, 'exchange_route_forbidden');
  }));

test('AC-002: a wrong purpose, key or shape never mints', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });

    const ticketSeal = sealRecord(buildMintRequest(), 'lead-engine-claim-ticket:v1', EXCHANGE_KEY_HEX);
    const wrongPurpose = await raw('POST', mintPath, { body: { request: ticketSeal } });
    assert.equal(wrongPurpose.json.error, 'exchange_request_invalid');

    const wrongKey = sealedRequest(buildMintRequest(), '0'.repeat(64));
    const badKey = await raw('POST', mintPath, { body: { request: wrongKey } });
    assert.equal(badKey.json.error, 'exchange_request_invalid');

    const withUrl = await raw('POST', mintPath, {
      body: { request: sealedRequest({ ...buildMintRequest(), url: 'https://fetch.example.invalid/bundle.zip' }) },
    });
    assert.equal(withUrl.json.error, 'exchange_request_malformed');

    const bodyArtifact = await raw('POST', mintPath, {
      body: { request: sealedRequest(buildMintRequest()), artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f' },
    });
    assert.equal(bodyArtifact.json.error, 'exchange_request_malformed');

    const missing = await raw('POST', mintPath, { body: {} });
    assert.equal(missing.json.error, 'exchange_request_malformed');
  }));

test('AC-002: client-supplied ids are cross-checked against the record, never trusted', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });

    const wrongVersion = await mint(raw, buildMintRequest({
      artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f',
    }));
    assert.equal(wrongVersion.json.error, 'artifact_version_mismatch');

    const wrongDigest = await mint(raw, buildMintRequest({ bundle_sha256: '0'.repeat(64) }));
    assert.equal(wrongDigest.json.error, 'artifact_version_mismatch');

    const tamperedOwner = await mint(raw, buildMintRequest({ owner_ref: 'ovr_a1b2c3d4e5f60718293a' }));
    assert.equal(tamperedOwner.json.error, 'artifact_version_mismatch');

    const crossTenant = await mint(raw, buildMintRequest({ workspace_id: WORKSPACE_B }));
    assert.equal(crossTenant.json.error, 'claim_unauthorized');

    const unknownClaim = await mint(raw, buildMintRequest({ claim_id: `claim_${'f'.repeat(20)}` }));
    assert.equal(unknownClaim.json.error, 'claim_unauthorized');
  }));

test('AC-002: revoked and expired claims refuse at the mint; every other frozen state still mints', () =>
  withVersionedApi(async ({ db, raw, clock, artifactsDir }) => {
    const now = clock.seconds();

    for (const state of ['minted', 'presented', 'exchanged', 'delivered', 'launched', 'abandoned', 'replay_denied']) {
      seedExchangeWorld({
        db,
        artifactsDir,
        claim: buildExchangeClaim({ state, exp: now + 3600 }),
      });
      const response = await mint(raw, buildMintRequest({ iat: now, exp: now + 60 }));
      assert.equal(response.status, 200, `${state} still mints: ${JSON.stringify(response.json)}`);
    }

    for (const [state, code] of [['revoked', 'claim_revoked'], ['expired', 'claim_expired']]) {
      seedExchangeWorld({ db, artifactsDir, claim: buildExchangeClaim({ state }) });
      const response = await mint(raw, buildMintRequest({ iat: now, exp: now + 60 }));
      assert.ok(REFUSED(response.status));
      assert.equal(response.json.error, code, `${state} refuses with ${code}`);
    }

    seedExchangeWorld({ db, artifactsDir, claim: buildExchangeClaim({ state: 'shared_with_partner' }) });
    const invented = await mint(raw, buildMintRequest({ iat: now, exp: now + 60 }));
    assert.equal(invented.json.error, 'claim_unauthorized');

    // Handoff §5: a still-live state whose own owner-facing lifetime passed is
    // expired at the mint, whatever the state row says.
    seedExchangeWorld({
      db,
      artifactsDir,
      claim: buildExchangeClaim({ state: 'presented', iat: now - 120, exp: now - 60 }),
    });
    const lapsed = await mint(raw, buildMintRequest({ iat: now, exp: now + 60 }));
    assert.equal(lapsed.json.error, 'claim_expired');
  }));

test('AC-002: the mint never echoes a token-shaped record into the token allowlist', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const tokenRecord = buildExchangeToken();
    const asRequest = await raw('POST', mintPath, {
      body: { request: sealedRequest(tokenRecord) },
    });
    assert.equal(asRequest.json.error, 'exchange_request_malformed',
      'a token record re-sealed as a bridge request is not the frozen request shape');
  }));
