import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.mjs';

test('defaults bind loopback with no credentials', () => {
  assert.deepEqual(loadConfig({}), { host: '127.0.0.1', port: 8789 });
});

test('everything is read from the environment', () => {
  assert.deepEqual(loadConfig({ HOST: '0.0.0.0', PORT: '9999' }), { host: '0.0.0.0', port: 9999 });
});

test('an invalid port fails closed', () => {
  assert.throws(() => loadConfig({ PORT: 'not-a-port' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '-1' }), /PORT/);
  assert.throws(() => loadConfig({ PORT: '70000' }), /PORT/);
});
