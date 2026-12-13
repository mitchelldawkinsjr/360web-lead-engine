import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';

test('defaults bind loopback, point at the default API origin, and hold no credentials', () => {
  assert.deepEqual(loadConfig({}), {
    host: '127.0.0.1',
    port: 8788,
    apiOrigin: 'http://127.0.0.1:8787',
    apiToken: '',
    user: '',
    password: '',
  });
});

test('everything is read from the environment', () => {
  assert.deepEqual(loadConfig({
    HOST: '0.0.0.0', PORT: '9999', API_ORIGIN: 'https://api.example.test',
    API_TOKEN: 'placeholder', DASHBOARD_USER: 'op', DASHBOARD_PASSWORD: 'placeholder',
  }), {
    host: '0.0.0.0',
    port: 9999,
    apiOrigin: 'https://api.example.test',
    apiToken: 'placeholder',
    user: 'op',
    password: 'placeholder',
  });
});

test('an invalid port or API_ORIGIN fails closed', () => {
  assert.throws(() => loadConfig({ PORT: 'not-a-port' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '-1' }), /PORT/);
  assert.throws(() => loadConfig({ API_ORIGIN: 'api.example.test' }), /API_ORIGIN/);
});
