import { test } from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig } from '../src/config.mjs';

const KEY = 'a'.repeat(64);
const FULL = {
  CLAIM_ORIGIN: 'https://claim.fixture.invalid',
  API_ORIGIN: 'http://127.0.0.1:8781',
  CLAIM_API_TOKEN: 'fixture-claim-token',
  CLAIM_SESSION_KEY_HEX: KEY,
};

test('a bare process starts on loopback with no owner surface', () => {
  const config = loadConfig({});
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 8782);
  assert.equal(config.claim, undefined);
});

test('the owner surface needs all four knobs, an https claim origin and a 32-byte key', () => {
  const config = loadConfig(FULL);
  assert.deepEqual(config.claim, {
    origin: 'https://claim.fixture.invalid',
    apiOrigin: 'http://127.0.0.1:8781',
    apiToken: 'fixture-claim-token',
    sessionKeyHex: KEY,
  });
  assert.throws(() => loadConfig({ CLAIM_ORIGIN: FULL.CLAIM_ORIGIN }), /half configured/);
  assert.throws(() => loadConfig({ ...FULL, CLAIM_ORIGIN: 'http://claim.fixture.invalid' }), /https/);
  assert.throws(() => loadConfig({ ...FULL, CLAIM_ORIGIN: 'https://claim.fixture.invalid/path' }), /no path/);
  assert.throws(() => loadConfig({ ...FULL, CLAIM_SESSION_KEY_HEX: 'short' }), /64 lowercase hex/);
  assert.throws(() => loadConfig({ ...FULL, PORT: 'x' }), /PORT/);
  assert.equal(loadConfig({ ...FULL, CLAIM_ORIGIN: 'http://localhost:8782' }).claim.origin, 'http://localhost:8782');
});
