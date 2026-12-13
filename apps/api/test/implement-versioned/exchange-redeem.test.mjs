// Redemption half of the versioned claim exchange (M4 AC-002).
//
// The token is presented server-to-server. The counter re-reads the claim,
// verifies the private store, consumes exactly once, and returns the exact
// stored deterministic ZIP. An in-window retry is the identical delivery; at
// or past `exp` it is a replay denial. Nothing here fetches a URL, trusts a
// client artifact id, or authorizes deployment.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  EXCHANGE_KEY_HEX,
  deliveryEnvelopeOf,
  mintPath,
  redeem,
  redeemPath,
  sealedRequest,
  sealedToken,
  seedExchangeWorld,
  withVersionedApi,
} from './support.mjs';
import {
  ARTIFACT_ID,
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  EXCHANGE_TOKEN_AAD,
  WORKSPACE_B,
  buildBoundZip,
  buildExchangeClaim,
  buildExchangeToken,
  buildMintRequest,
  describeZip,
  sealRecord,
  sha256Hex,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { seedArtifact, seedClaimStore } from '../m4/m4-api.mjs';
import { bundleDigest } from '../../src/implement-versioned/zip.mjs';

const REFUSED = (status) => [400, 403, 404, 409, 410, 422].includes(status);
const isZip = (bytes) => bytes.subarray(0, 2).toString('latin1') === 'PK';

async function mint(raw, request = buildMintRequest()) {
  return raw('POST', mintPath, { body: { request: sealedRequest(request) } });
}

function assertNoArtifact(response, label) {
  assert.ok(REFUSED(response.status), `${label}: expected a refusal, got ${response.status}`);
  assert.equal(isZip(response.bytes), false, `${label}: no ZIP bytes are served`);
  assert.ok(response.bytes.byteLength < 1024, `${label}: a refusal body is not an archive`);
}

function assertEnvelope(response, expectedFirst) {
  const envelope = deliveryEnvelopeOf(response);
  assert.ok(envelope, 'the delivery envelope rides the response');
  assert.equal(envelope.schema_version, 1);
  assert.equal(envelope.kind, 'claim-exchange-delivery');
  assert.match(envelope.exchange_id, /^xch_[0-9a-f]{20}$/);
  assert.equal(envelope.manifest.bundle_sha256, BUNDLE_SHA256);
  assert.equal(envelope.bundle_zip_sha256, sha256Hex(response.bytes));
  assert.equal(envelope.first, expectedFirst);
  for (const forbidden of ['url', 'deploy', 'repository', 'account', 'provider_credential', 'publish']) {
    assert.ok(!(forbidden in envelope), `the delivery envelope never authorizes ${forbidden}`);
  }
  return envelope;
}

test('AC-001/AC-002: the first redemption delivers the exact bound ZIP and the envelope proves it', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;

    const first = await redeem(raw, token);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.match(first.contentType, /^application\/json\b/i);
    assert.ok(first.bytes.equals(buildBoundZip()), 'the served bytes equal the independent deterministic rebuild');
    assert.equal(sha256Hex(first.bytes), sha256Hex(buildBoundZip()));
    const envelope = assertEnvelope(first, true);
    assert.deepEqual(describeZip(first.bytes).files, describeZip(buildBoundZip()).files);
    assert.equal(envelope.manifest.artifact_id, ARTIFACT_ID);
  }));

test('AC-002: an in-window retry is the identical delivery marked first=false, with one consumption row', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;

    const first = await redeem(raw, token);
    const retry = await redeem(raw, token);
    assert.equal(retry.status, 200);
    assert.ok(retry.bytes.equals(first.bytes), 'the retry is byte-identical');
    const firstEnvelope = deliveryEnvelopeOf(first);
    const retryEnvelope = deliveryEnvelopeOf(retry);
    assert.equal(retryEnvelope.exchange_id, firstEnvelope.exchange_id);
    assert.equal(retryEnvelope.first, false);
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_exchange').get().n, 1, 'consumption is recorded once');
  }));

test('AC-002: a presentation at or past exp is a replay denial; an unused token simply expires', () =>
  withVersionedApi(async ({ db, raw, clock, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;
    assert.equal((await redeem(raw, token)).status, 200);

    clock.advanceSeconds(61);
    const replay = await redeem(raw, token);
    assertNoArtifact(replay, 'replay after the window');
    assert.equal(replay.json.error, 'exchange_replay_denied');

    const unused = (await mint(raw, buildMintRequest({
      iat: clock.seconds(),
      exp: clock.seconds() + 60,
    }))).json.token;
    clock.advanceSeconds(61);
    const expired = await redeem(raw, unused);
    assertNoArtifact(expired, 'unused expired token');
    assert.equal(expired.json.error, 'exchange_token_expired');
  }));

test('AC-002: a token before iat, for another audience, with an extra identity field or a longer life refuses', () =>
  withVersionedApi(async ({ db, raw, clock, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const now = clock.seconds();

    const beforeIat = await redeem(raw, sealedToken(buildExchangeToken({ iat: now + 30, exp: now + 60 })));
    assertNoArtifact(beforeIat, 'before iat');
    assert.equal(beforeIat.json.error, 'exchange_token_invalid');

    const foreign = await redeem(raw, sealedToken(buildExchangeToken({ aud: 'another-provider' })));
    assert.equal(foreign.json.error, 'exchange_audience_mismatch');

    const withOwner = await redeem(raw, sealedToken({ ...buildExchangeToken(), owner_ref: 'ovr_2d7e9a4c1b6f8d3e5a0c' }));
    assert.equal(withOwner.json.error, 'exchange_token_malformed');

    const overlong = await redeem(raw, sealedToken(buildExchangeToken({ iat: now, exp: now + 3600 })));
    assert.equal(overlong.json.error, 'exchange_token_invalid');

    const wrongPurpose = await redeem(raw, sealRecord(buildExchangeToken(), 'lead-engine-claim-ticket:v1', EXCHANGE_KEY_HEX));
    assert.equal(wrongPurpose.json.error, 'exchange_token_invalid');

    const wrongKey = await redeem(raw, sealRecord(buildExchangeToken(), EXCHANGE_TOKEN_AAD, '0'.repeat(64)));
    assert.equal(wrongKey.json.error, 'exchange_token_invalid');

    const base = buildExchangeToken();
    for (const body of [
      { token: base.exchange_id, artifact_id: ARTIFACT_ID },
      { token: base.exchange_id, url: 'https://fetch.example.invalid/bundle.zip' },
      { token: base.exchange_id, deploy: true },
    ]) {
      const response = await raw('POST', redeemPath, { body });
      assertNoArtifact(response, 'overprivileged body');
      assert.equal(response.json.error, 'exchange_redeem_malformed');
    }
  }));

test('AC-002: revocation between mint and redemption refuses, and revocation outranks an in-window retry', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const before = (await mint(raw)).json.token;

    // Revoke the claim after the mint, before the counter.
    db.prepare("UPDATE claim_record SET state = 'revoked' WHERE claim_id = ?").run('claim_4f9c1e2b7a6d5f0e3c8b');
    const revoked = await redeem(raw, before);
    assertNoArtifact(revoked, 'revoked between mint and redeem');
    assert.equal(revoked.json.error, 'claim_revoked');

    // Revoke after a successful delivery: the next presentation refuses too,
    // but the bytes already received are untouched.
    seedExchangeWorld({ db, artifactsDir, claim: buildExchangeClaim({ state: 'presented' }) });
    const token = (await mint(raw)).json.token;
    const first = await redeem(raw, token);
    assert.equal(first.status, 200);
    assert.ok(first.bytes.equals(buildBoundZip()));
    db.prepare("UPDATE claim_record SET state = 'revoked' WHERE claim_id = ?").run('claim_4f9c1e2b7a6d5f0e3c8b');
    const after = await redeem(raw, token);
    assertNoArtifact(after, 'retry after revocation');
    assert.equal(after.json.error, 'claim_revoked');
  }));

test('AC-002: a claim whose owner-facing lifetime lapsed between mint and counter refuses expired', () =>
  withVersionedApi(async ({ db, raw, clock, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;
    db.prepare('UPDATE claim_record SET state = ?, iat = ?, exp = ? WHERE claim_id = ?')
      .run('presented', clock.seconds() - 120, clock.seconds() - 60, 'claim_4f9c1e2b7a6d5f0e3c8b');
    const expired = await redeem(raw, token);
    assertNoArtifact(expired, 'claim expired between mint and counter');
    assert.equal(expired.json.error, 'claim_expired');
  }));

test('AC-002: a failed store verification consumes nothing; restoring the bytes delivers first', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;
    const stored = path.join(artifactsDir, ARTIFACT_ID, 'files', 'index.html');
    const archive = path.join(artifactsDir, ARTIFACT_ID, 'bundle.zip');
    const originalFile = fs.readFileSync(stored);
    const originalArchive = fs.readFileSync(archive);

    fs.writeFileSync(stored, Buffer.concat([originalFile, Buffer.from('tampered')]));
    const tamperedFile = await redeem(raw, token);
    assertNoArtifact(tamperedFile, 'tampered file');
    assert.equal(tamperedFile.json.error, 'bundle_mismatch');
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_exchange').get().n, 0,
      'a failed verification spends nothing');

    fs.writeFileSync(stored, originalFile);
    fs.writeFileSync(archive, Buffer.concat([originalArchive, Buffer.alloc(1)]));
    const tamperedArchive = await redeem(raw, token);
    assertNoArtifact(tamperedArchive, 'tampered archive');
    assert.equal(tamperedArchive.json.error, 'bundle_mismatch');

    fs.writeFileSync(archive, originalArchive);
    const restored = await redeem(raw, token);
    assert.equal(restored.status, 200, JSON.stringify(restored.json));
    assert.equal(deliveryEnvelopeOf(restored).first, true, 'the restored delivery is the first consumption');
    assert.ok(restored.bytes.equals(buildBoundZip()));
  }));

test('AC-002: a missing store refuses unavailable and never consumes', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;
    fs.rmSync(path.join(artifactsDir, ARTIFACT_ID), { recursive: true, force: true });
    const missing = await redeem(raw, token);
    assertNoArtifact(missing, 'missing store');
    assert.equal(missing.json.error, 'bundle_unavailable');
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_exchange').get().n, 0);
  }));

test('AC-002: two concurrent redemptions produce exactly one first delivery of identical bytes', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;

    const [a, b] = await Promise.all([redeem(raw, token), redeem(raw, token)]);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.ok(a.bytes.equals(b.bytes), 'both answers carry the identical archive');
    const firsts = [a, b].filter((response) => deliveryEnvelopeOf(response)?.first === true);
    assert.equal(firsts.length, 1, 'exactly one concurrent act is the first consumption');
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_exchange').get().n, 1);

    const retry = await redeem(raw, token);
    assert.equal(retry.status, 200);
    assert.equal(deliveryEnvelopeOf(retry).first, false);
    assert.ok(retry.bytes.equals(a.bytes));
  }));

test('AC-002: a real token plus a client artifact id, URL or deploy flag still refuses by shape', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const token = (await mint(raw)).json.token;

    for (const extra of [
      { artifact_id: ARTIFACT_ID },
      { url: 'https://fetch.example.invalid/bundle.zip' },
      { artifact_url: 'https://fetch.example.invalid/version.zip' },
      { deploy: true },
      { repository: 'example/repo' },
    ]) {
      const response = await raw('POST', redeemPath, { body: { token, ...extra } });
      assertNoArtifact(response, `body with ${Object.keys(extra).join(',')}`);
      assert.equal(response.json.error, 'exchange_redeem_malformed');
    }
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_exchange').get().n, 0,
      'a refused body consumes nothing');
  }));

test('AC-002: an invented deploy field inside the sealed token refuses malformed', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const withDeploy = { ...buildExchangeToken(), deploy: true };
    const response = await redeem(raw, sealedToken(withDeploy));
    assertNoArtifact(response, 'deploy field on token');
    assert.equal(response.json.error, 'exchange_token_malformed');
  }));

test('AC-002: cross-tenant, unknown-claim and wrong-version tokens resolve nothing', () =>
  withVersionedApi(async ({ db, raw, clock, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const now = clock.seconds();

    const foreign = await redeem(raw, sealedToken(buildExchangeToken({
      workspace_id: WORKSPACE_B,
      iat: now,
      exp: now + 60,
    })));
    assertNoArtifact(foreign, 'cross-tenant token');
    assert.equal(foreign.json.error, 'claim_unauthorized');

    const unknown = await redeem(raw, sealedToken(buildExchangeToken({
      claim_id: `claim_${'f'.repeat(20)}`,
      iat: now,
      exp: now + 60,
    })));
    assert.equal(unknown.json.error, 'claim_unauthorized');

    const wrongVersion = await redeem(raw, sealedToken(buildExchangeToken({
      artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f',
      iat: now,
      exp: now + 60,
    })));
    assert.equal(wrongVersion.json.error, 'artifact_version_mismatch');
  }));

test('AC-002: every exchangeable claim state still delivers; revoked and expired refuse at the counter', () =>
  withVersionedApi(async ({ db, raw, clock, artifactsDir }) => {
    const now = clock.seconds();
    for (const state of ['minted', 'presented', 'exchanged', 'delivered', 'launched', 'abandoned', 'replay_denied']) {
      seedExchangeWorld({
        db,
        artifactsDir,
        claim: buildExchangeClaim({ state, exp: now + 3600 }),
      });
      const token = (await mint(raw, buildMintRequest({ iat: now, exp: now + 60 }))).json.token;
      const delivered = await redeem(raw, token);
      assert.equal(delivered.status, 200, `${state} still delivers: ${JSON.stringify(delivered.json)}`);
      assert.ok(delivered.bytes.equals(buildBoundZip()));
    }

    for (const [state, code] of [['revoked', 'claim_revoked'], ['expired', 'claim_expired']]) {
      seedExchangeWorld({ db, artifactsDir, claim: buildExchangeClaim({ state }) });
      const direct = await redeem(raw, sealedToken(buildExchangeToken({
        iat: now,
        exp: now + 60,
      })));
      assertNoArtifact(direct, `${state} direct counter`);
      assert.equal(direct.json.error, code);
    }
  }));

test('AC-002: a consumed exchange persists across a restart and retries as the identical delivery', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-versioned-restart-'));
  const databasePath = path.join(dir, 'store.sqlite');
  const artifactsDir = path.join(dir, 'artifacts');
  let token;
  let firstBytes;
  let firstEnvelope;
  try {
    await withVersionedApi(async ({ db, raw }) => {
      seedExchangeWorld({ db, artifactsDir });
      token = (await mint(raw)).json.token;
      const first = await redeem(raw, token);
      assert.equal(first.status, 200, JSON.stringify(first.json));
      firstBytes = Buffer.from(first.bytes);
      firstEnvelope = deliveryEnvelopeOf(first);
    }, { databasePath, artifactsDir, keepDir: true });

    await withVersionedApi(async ({ raw }) => {
      const retry = await redeem(raw, token);
      assert.equal(retry.status, 200, 'the consumed token is still readable from the restarted store');
      assert.ok(retry.bytes.equals(firstBytes), 'the restarted process returns identical bytes');
      const envelope = deliveryEnvelopeOf(retry);
      assert.equal(envelope.first, false, 'consumption is not repeated after a restart');
      assert.equal(envelope.exchange_id, firstEnvelope.exchange_id);
    }, { databasePath, artifactsDir, keepDir: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('F-001: a maximum-shape bundle (128 files, 240-char paths) is deliverable to a default client', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    const files = [{ path: 'index.html', bytes: Buffer.from('<!doctype html>') }];
    for (let i = 0; i < 127; i += 1) {
      const name = `${String(i).padStart(3, '0')}${'f'.repeat(112)}.txt`;
      files.push({ path: `${'d'.repeat(120)}/${name}`, bytes: Buffer.from(`file ${i}`) });
    }
    assert.ok(files.slice(1).every((file) => file.path.length === 240));
    const bundleSha = bundleDigest(files);
    const manifest = {
      ...CLAIM_MANIFEST,
      files: files.map((file) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: sha256Hex(file.bytes) })),
      bundle_sha256: bundleSha,
    };
    seedClaimStore(db, buildExchangeClaim({ bundle_sha256: bundleSha }));
    const artifact = seedArtifact(artifactsDir, { files, manifest });

    const minted = await mint(raw, buildMintRequest({ bundle_sha256: bundleSha }));
    const response = await redeem(raw, minted.json.token);
    assert.equal(response.status, 200);
    const headerBytes = [...response.headers].reduce((sum, [key, value]) => sum + key.length + value.length + 4, 0);
    assert.ok(headerBytes < 4096, `response headers total ${headerBytes} bytes`);
    assert.ok(response.bytes.equals(artifact.zip), 'the exact stored ZIP bytes');
    assert.deepEqual(deliveryEnvelopeOf(response).manifest, manifest);
  }));
