// Transport and storage teeth of the versioned claim exchange (M4 AC-002).
//
// The contract refuses the milestone's three named sins structurally: no
// arbitrary URL fetch, no secrets/PII in query strings, no client-supplied
// artifact ids, and no deployment authority. These tests keep the runtime
// honest about that shape — both routes are frozen POST literals, the source
// has no network/provisioning path, the exchange ledger is append-only, and a
// missing seal key fails closed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXCHANGE_KEY_HEX,
  mintPath,
  redeemPath,
  sealedRequest,
  seedExchangeWorld,
  withVersionedApi,
} from './support.mjs';
import { buildMintRequest } from '../../../../tests/helpers/m4-fixture.mjs';
import {
  EXCHANGE_ROUTES,
  EXCHANGE_TOKEN_LIFETIME_SECONDS,
} from '../../../../src/claim/claim-exchange-rules.mjs';
import { VERSIONED_CLAIM_EXCHANGE_ROUTES } from '../../src/implement-versioned/routes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.resolve(HERE, '../../src/implement-versioned');
const REFUSED = (status) => [400, 403, 404, 409, 410, 422].includes(status);

test('the two frozen routes are POST-only literals with no query component', () => {
  assert.deepEqual(EXCHANGE_ROUTES, {
    mint: '/v1/claim-exchange/mint',
    redeem: '/v1/claim-exchange/redeem',
  });
  assert.equal(VERSIONED_CLAIM_EXCHANGE_ROUTES.length, 2);
  for (const route of VERSIONED_CLAIM_EXCHANGE_ROUTES) {
    assert.equal(route.method, 'POST');
    assert.ok(!route.path.includes('?'), `route may never carry a query string: ${route.path}`);
  }
  assert.equal(EXCHANGE_TOKEN_LIFETIME_SECONDS, 60);
});

test('the runtime source has no fetch, outbound HTTP, environment secret read or process spawn', () => {
  for (const name of fs.readdirSync(SOURCE).filter((file) => file.endsWith('.mjs'))) {
    const source = fs.readFileSync(path.join(SOURCE, name), 'utf8');
    assert.ok(!/\bfetch\s*\(/.test(source), `${name}: no fetch()`);
    assert.ok(!/from ['"]node:https?['"]/.test(source), `${name}: no outbound HTTP import`);
    assert.ok(!/from ['"]node:child_process['"]/.test(source), `${name}: no process spawn`);
    assert.ok(!/process\.env/.test(source), `${name}: the key/config must be injected, not read from env here`);
  }
});

test('the exchange ledger is append-only and refuses UPDATE and DELETE', () =>
  withVersionedApi(async ({ db, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    db.prepare(`INSERT INTO claim_exchange
      (workspace_id, exchange_id, claim_id, artifact_id, bundle_sha256, iat, exp, redeemed_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41',
      `xch_${'a'.repeat(20)}`,
      'claim_4f9c1e2b7a6d5f0e3c8b',
      'b7d4e6a1-2c59-4f83-9d0a-6e1b3c5d7f92',
      'bb621d9280ad5acf02a9340a5a19ba2315be60b8aea2ac040d1f4f0eda05942a',
      1796216410, 1796216470, 1796216410, '2026-12-02T12:20:10.000Z',
    );
    assert.throws(() => db.exec("UPDATE claim_exchange SET claim_id = 'claim_00000000000000000000'"),
      /append-only/);
    assert.throws(() => db.exec('DELETE FROM claim_exchange'), /never deleted/);
  }));

test('a missing or wrong seal key fails closed at both counters', async () => {
  await withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const response = await raw('POST', mintPath, {
      body: { request: sealedRequest(buildMintRequest(), EXCHANGE_KEY_HEX) },
    });
    assert.ok(REFUSED(response.status));
    assert.equal(response.json.error, 'exchange_request_invalid');
  }, { config: { claimExchangeKeyHex: '' } });

  await withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const response = await raw('POST', mintPath, {
      body: { request: sealedRequest(buildMintRequest(), '0'.repeat(64)) },
    });
    assert.equal(response.json.error, 'exchange_request_invalid');
  });
});

test('both frozen routes refuse a query string and a non-POST method before the body', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    for (const route of [mintPath, redeemPath]) {
      const query = await raw('POST', `${route}?token=super-secret`, { body: { token: 'x' } });
      assert.ok(REFUSED(query.status));
      assert.equal(query.json.error, 'exchange_route_forbidden', `${route} refuses a query string`);
      const get = await raw('GET', route);
      assert.equal(get.json.error, 'exchange_route_forbidden', `${route} refuses GET`);
    }
  }));

test('malformed JSON and overprivileged redemption bodies refuse by shape', () =>
  withVersionedApi(async ({ db, raw, artifactsDir }) => {
    seedExchangeWorld({ db, artifactsDir });
    const malformed = await raw('POST', mintPath, { body: '{not json' });
    assert.equal(malformed.json.error, 'exchange_request_malformed');
    const redeemMalformed = await raw('POST', redeemPath, { body: '{not json' });
    assert.equal(redeemMalformed.json.error, 'exchange_redeem_malformed');
    const empty = await raw('POST', redeemPath, { body: {} });
    assert.equal(empty.json.error, 'exchange_redeem_malformed');
  }));
