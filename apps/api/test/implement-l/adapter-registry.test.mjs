// Adapter selection and availability rules (M4 workstream E).
//
// The direct-download offer and the import gate must agree on one mode. These
// tests pin the safe resolution: the rehearsal mock is the default, an
// explicit unavailable degrades to the manual door, and anything unknown fails
// closed instead of claiming an automated path that may not exist.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_LAUNCH_ADAPTER_MODE,
  MANUAL_FALLBACK_SOURCE,
  createLaunchAdapterSelection,
  loadLaunchAdapterConfig,
  resolveLaunchAdapterMode,
} from '../../src/implement-l/adapter-registry.mjs';
import { MOCK_HANDOFF_KEY_HEX } from './support.mjs';

test('the adapter mode is mock by default, explicit unavailable, and fail-closed when unknown', () => {
  assert.equal(DEFAULT_LAUNCH_ADAPTER_MODE, 'mock');
  assert.equal(resolveLaunchAdapterMode({}), 'mock');
  assert.equal(resolveLaunchAdapterMode({ launchAdapterMode: 'unavailable' }), 'unavailable');
  assert.equal(resolveLaunchAdapterMode({ launchAdapter: { mode: 'unavailable' } }), 'unavailable');
  assert.equal(resolveLaunchAdapterMode({ launchAdapterMode: 'live-unreviewed' }), 'unavailable');
  assert.equal(resolveLaunchAdapterMode({ launchAdapterMode: 'mock', launchAdapter: { available: false } }),
    'unavailable');
});

test('the environment reader validates the mode and the 64-hex handoff key', () => {
  assert.deepEqual(loadLaunchAdapterConfig({}), {
    launchAdapterMode: 'mock',
    launchAdapter: { handoffKeyHex: null },
  });
  assert.deepEqual(loadLaunchAdapterConfig({
    LAUNCH_ADAPTER_MODE: 'unavailable',
    LAUNCH_HANDOFF_KEY_HEX: MOCK_HANDOFF_KEY_HEX,
  }), {
    launchAdapterMode: 'unavailable',
    launchAdapter: { handoffKeyHex: MOCK_HANDOFF_KEY_HEX },
  });
  assert.throws(() => loadLaunchAdapterConfig({ LAUNCH_ADAPTER_MODE: 'production' }),
    /LAUNCH_ADAPTER_MODE must be one of/);
  assert.throws(() => loadLaunchAdapterConfig({ LAUNCH_HANDOFF_KEY_HEX: 'not-a-key' }),
    /LAUNCH_HANDOFF_KEY_HEX must be 64 lowercase hex/);
});

test('the selection always names the manual fallback and reports availability honestly', () => {
  const mock = createLaunchAdapterSelection({
    config: { launchAdapterMode: 'mock', launchAdapter: { handoffKeyHex: MOCK_HANDOFF_KEY_HEX } },
  });
  assert.equal(mock.mode, 'mock');
  assert.equal(mock.available, true);
  assert.equal(mock.manual_upload_fallback, true);
  assert.equal(mock.fallback_source, MANUAL_FALLBACK_SOURCE);
  assert.equal(mock.handoff_key_configured, true);
  assert.deepEqual(mock.status(), {
    schema_version: 1,
    kind: 'launch-adapter-status',
    port_version: 1,
    adapter_id: 'mock-launch-and-own',
    mode: 'mock',
    available: true,
    automated_handoff_available: true,
    manual_upload_fallback: true,
    fallback_source: 'manual_upload',
    handoff_key_configured: true,
  });

  const off = createLaunchAdapterSelection({ config: { launchAdapterMode: 'unavailable' } });
  assert.equal(off.available, false);
  assert.equal(off.manual_upload_fallback, true);
  assert.equal(off.status().automated_handoff_available, false);
  assert.equal(off.handoff_key_configured, false);
});
