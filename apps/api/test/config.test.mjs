import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';

const WS = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41'; // fictional fixture workspace
const token = (o = {}) => JSON.stringify([{ sha256: 'a'.repeat(64), scope: 'ingest', actor: 'n8n:02-research', workspace_id: WS, ...o }]);

test('defaults bind loopback with a local store and no tokens', () => {
  assert.deepEqual(loadConfig({}), {
    host: '127.0.0.1', port: 8787, databasePath: 'data/lead-engine.sqlite', workspace: null, tokens: [],
  });
});

test('everything is read from the environment', () => {
  const config = loadConfig({
    HOST: '0.0.0.0', PORT: '9999', DATABASE_PATH: '/var/lib/x.sqlite',
    WORKSPACE_ID: WS, WORKSPACE_SLUG: 'internal', API_TOKENS: token(),
  });
  assert.equal(config.port, 9999);
  assert.equal(config.databasePath, '/var/lib/x.sqlite');
  assert.deepEqual(config.workspace, { workspaceId: WS, slug: 'internal' });
  assert.equal(config.tokens[0].scope, 'ingest');
});

test('invalid input fails closed', () => {
  assert.throws(() => loadConfig({ PORT: 'not-a-port' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '70000' }), /PORT/);
  assert.throws(() => loadConfig({ WORKSPACE_ID: 'nope' }), /WORKSPACE_ID/);
  assert.throws(() => loadConfig({ WORKSPACE_ID: WS, WORKSPACE_SLUG: 'Bad Slug' }), /WORKSPACE_SLUG/);
  assert.throws(() => loadConfig({ API_TOKENS: 'not json' }), /API_TOKENS/);
  assert.throws(() => loadConfig({ API_TOKENS: token({ sha256: 'plaintext-token' }) }), /sha256/);
  assert.throws(() => loadConfig({ API_TOKENS: token({ scope: 'root' }) }), /scope/);
  assert.throws(() => loadConfig({ API_TOKENS: token({ actor: '' }) }), /actor/);
});
test('M4 claim and L&O knobs are read from the environment', () => {
  const key = 'a'.repeat(64);
  const pricing = JSON.stringify({
    schema_version: 1,
    kind: 'claim-pricing-config',
    workspaces: [{
      workspace_id: WS,
      pricing_config_version: 'pricing-test-v1',
      guided: { price_usd: 99 },
      done_for_you: { price_usd: 299, introductory: true, standard_price_usd: 399 },
    }],
  });
  const credentials = JSON.stringify([{
    direction: 'lead-engine-to-lo', workspace_id: WS, key,
  }]);
  const config = loadConfig({
    ARTIFACTS_DIR: '/var/lib/lead-engine/artifacts',
    CLAIM_EXCHANGE_KEY_HEX: key,
    CLAIM_CTA_PRICING_CONFIG: pricing,
    LAUNCH_ADAPTER_MODE: 'unavailable',
    LIFECYCLE_CREDENTIALS: credentials,
    OWNER_VERIFICATION_TTL_SECONDS: '600',
    OWNER_VERIFICATION_MAX_ATTEMPTS: '3',
    RIGHTS_NOTICE_STATEMENT: 'You own the files; LICENSES.txt documents every asset.',
  });
  assert.equal(config.artifactsDir, '/var/lib/lead-engine/artifacts');
  assert.equal(config.claimExchangeKeyHex, key);
  assert.equal(config.claimCtaPricing, pricing);
  assert.equal(config.launchAdapterMode, 'unavailable');
  assert.deepEqual(config.lifecycleCredentials, [{ direction: 'lead-engine-to-lo', workspace_id: WS, key }]);
  assert.deepEqual(config.ownerVerification, { challengeTtlSeconds: 600, maxAttempts: 3 });
  assert.match(config.rightsNoticeStatement, /LICENSES\.txt/);
});

test('M4 configuration fails closed on an invalid key, credentials or adapter mode', () => {
  assert.throws(() => loadConfig({ CLAIM_EXCHANGE_KEY_HEX: 'short' }), /CLAIM_EXCHANGE_KEY_HEX/);
  assert.throws(() => loadConfig({ LIFECYCLE_CREDENTIALS: 'not json' }), /LIFECYCLE_CREDENTIALS/);
  assert.throws(() => loadConfig({ LIFECYCLE_CREDENTIALS: '{}' }), /LIFECYCLE_CREDENTIALS/);
  assert.throws(() => loadConfig({ OWNER_VERIFICATION_TTL_SECONDS: '0' }), /OWNER_VERIFICATION_TTL_SECONDS/);
  assert.throws(() => loadConfig({ LAUNCH_ADAPTER_MODE: 'live' }), /LAUNCH_ADAPTER_MODE/);
  assert.throws(() => loadConfig({ ARTIFACTS_DIR: '' }), /ARTIFACTS_DIR/);
});

test('claim origin knobs and the claim token scope are read from the environment', () => {
  const config = loadConfig({
    API_TOKENS: token({ scope: 'claim', actor: 'service:claim-origin' }),
    CLAIM_ORIGIN: 'https://claim.example.com',
    CLAIM_INVITE_TTL_SECONDS: '86400',
  });
  assert.equal(config.tokens[0].scope, 'claim');
  assert.equal(config.claimOrigin, 'https://claim.example.com');
  assert.equal(config.claimInviteTtlSeconds, 86400);
  assert.equal(loadConfig({ CLAIM_ORIGIN: 'http://localhost:8791' }).claimOrigin, 'http://localhost:8791');
});

test('claim origin configuration fails closed', () => {
  assert.throws(() => loadConfig({ CLAIM_ORIGIN: 'http://claim.example.com' }), /CLAIM_ORIGIN/);
  assert.throws(() => loadConfig({ CLAIM_ORIGIN: 'https://claim.example.com/c' }), /CLAIM_ORIGIN/);
  assert.throws(() => loadConfig({ CLAIM_ORIGIN: 'not a url' }), /CLAIM_ORIGIN/);
  assert.throws(() => loadConfig({ CLAIM_INVITE_TTL_SECONDS: '0' }), /CLAIM_INVITE_TTL_SECONDS/);
});
