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
