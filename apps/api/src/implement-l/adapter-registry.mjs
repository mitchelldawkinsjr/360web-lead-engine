// Adapter selection for the launch-provider port (M4 workstream E).
//
// One place decides which adapter backs the port and whether the automated
// handoff is available to the claim journey. The two modes are the frozen
// offer's own (DIRECT-ZIP-DOWNLOAD-AND-RIGHTS §5):
//
//   mock         the rehearsal L&O adapter below is available
//   unavailable  the automated handoff is down or not integrated; the manual
//                ZIP upload door remains open and is the only handoff door
//
// An unrecognized mode fails closed to `unavailable`. The manual door still
// uses the adapter's `validate_bundle` in the rehearsal, because the fallback
// is the same existing security path — never a lesser one (LO-IMPORT §7). No
// adapter is ever contacted over a network.

import { assertLaunchAdapter, LAUNCH_ADAPTER_MODES, LAUNCH_ADAPTER_PORT_VERSION } from './adapter-port.mjs';
import { createMockLaunchAdapter, MOCK_ADAPTER_ID } from './mock-adapter.mjs';

export const DEFAULT_LAUNCH_ADAPTER_MODE = 'mock';
export const MANUAL_FALLBACK_SOURCE = 'manual_upload';
export const LAUNCH_ADAPTER_KEY_ENV = 'LAUNCH_HANDOFF_KEY_HEX';

/**
 * The configured mode. `config.launchAdapterMode` is the explicit knob;
 * `config.launchAdapter.mode` is the nested equivalent. A configured
 * `launchAdapter.available === false` degrades the mock to `unavailable`,
 * matching the direct-download offer's own resolution.
 */
export function resolveLaunchAdapterMode(config = {}) {
  const configured = config?.launchAdapterMode ?? config?.launchAdapter?.mode ?? DEFAULT_LAUNCH_ADAPTER_MODE;
  if (!LAUNCH_ADAPTER_MODES.includes(configured)) return 'unavailable';
  if (configured === 'mock' && config?.launchAdapter?.available === false) return 'unavailable';
  return configured;
}

/** The rehearsal handoff key from configuration; absent is not an error. */
export function resolveHandoffKeyHex(config = {}) {
  return config?.launchHandoffKeyHex
    ?? config?.launchAdapter?.handoffKeyHex
    ?? null;
}

/**
 * Read the app's environment knobs for the wiring stream. Nothing here is
 * read at request time: a deployment supplies the mode and (only for a real
 * integration) the shared handoff key, exactly as the handoff contract's
 * per-environment key requires. The default stays the rehearsal adapter.
 */
export function loadLaunchAdapterConfig(env = process.env) {
  const mode = env.LAUNCH_ADAPTER_MODE ?? DEFAULT_LAUNCH_ADAPTER_MODE;
  if (!LAUNCH_ADAPTER_MODES.includes(mode)) {
    throw new Error(`LAUNCH_ADAPTER_MODE must be one of: ${LAUNCH_ADAPTER_MODES.join(', ')}`);
  }
  const keyHex = env[LAUNCH_ADAPTER_KEY_ENV] ?? null;
  if (keyHex !== null && !/^[0-9a-f]{64}$/.test(keyHex)) {
    throw new Error(`${LAUNCH_ADAPTER_KEY_ENV} must be 64 lowercase hex characters`);
  }
  return {
    launchAdapterMode: mode,
    launchAdapter: { handoffKeyHex: keyHex },
  };
}

/**
 * Build the port's selection for one app instance.
 *
 * `adapter` may be injected by a test or a future real integration; it is
 * still checked against the complete four-step port. When absent, the mock
 * adapter is the only implementation — actual L&O support remains the
 * contract's open point, so this module never pretends to be a live bridge.
 */
export function createLaunchAdapterSelection({ db = null, config = {}, adapter, now = () => Date.now() } = {}) {
  const mode = resolveLaunchAdapterMode(config);
  const available = mode === 'mock';
  const keyHex = resolveHandoffKeyHex(config);

  const implementation = adapter
    ? assertLaunchAdapter(adapter)
    : createMockLaunchAdapter({ keyHex, db, now });

  const selection = {
    schema_version: LAUNCH_ADAPTER_PORT_VERSION,
    kind: 'launch-adapter-selection',
    mode,
    available,
    adapter: implementation,
    fallback_source: MANUAL_FALLBACK_SOURCE,
    manual_upload_fallback: true,
    handoff_key_configured: typeof keyHex === 'string' && /^[0-9a-f]{64}$/.test(keyHex),
  };

  return Object.freeze({
    ...selection,
    status() {
      return {
        schema_version: 1,
        kind: 'launch-adapter-status',
        port_version: LAUNCH_ADAPTER_PORT_VERSION,
        adapter_id: implementation.id ?? MOCK_ADAPTER_ID,
        mode,
        available,
        automated_handoff_available: available,
        manual_upload_fallback: true,
        fallback_source: MANUAL_FALLBACK_SOURCE,
        handoff_key_configured: selection.handoff_key_configured,
      };
    },
  });
}
