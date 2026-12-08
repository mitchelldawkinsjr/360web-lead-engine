import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';

test('defaults bind loopback on the scaffold port, API at its default origin', () => {
  assert.deepEqual(loadConfig({}), {
    host: '127.0.0.1',
    port: 8788,
    apiOrigin: 'http://127.0.0.1:8787',
  });
});

test('HOST, PORT and API_ORIGIN are read from the environment', () => {
  assert.deepEqual(loadConfig({ HOST: '0.0.0.0', PORT: '9999', API_ORIGIN: 'https://api.example.test' }), {
    host: '0.0.0.0',
    port: 9999,
    apiOrigin: 'https://api.example.test',
  });
});

test('an invalid port or API_ORIGIN fails closed', () => {
  assert.throws(() => loadConfig({ PORT: 'not-a-port' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '-1' }), /PORT/);
  assert.throws(() => loadConfig({ API_ORIGIN: 'api.example.test' }), /API_ORIGIN/);
});
