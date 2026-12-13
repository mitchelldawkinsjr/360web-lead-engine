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
test('the preview link and serve knobs are read only when present', () => {
  assert.equal(loadConfig({}).preview, undefined, 'a bare process still starts for /healthz');
  const config = loadConfig({
    PREVIEW_PROJECTION_FILE: '/var/lib/lead-engine/preview-projection.json',
    PREVIEW_ARTIFACT_ROOT: '/var/lib/lead-engine/artifacts',
    PREVIEW_NOW: '2026-12-02T12:20:00.000Z',
  });
  assert.deepEqual(config.preview, {
    projectionFile: '/var/lib/lead-engine/preview-projection.json',
    artifactRoot: '/var/lib/lead-engine/artifacts',
    now: '2026-12-02T12:20:00.000Z',
  });
});
