// The launch-provider adapter port (M4 workstream E).
//
// docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md §4 freezes exactly four steps
// as the complete provider surface:
//
//   validate_bundle   apply the provider's import rules to a file set,
//                     recompute `bundle_sha256`, reject a mismatch
//   seal_handoff      project the claim record into the provider ticket
//   consume_handoff   open, validate fields and lifetime, fetch the bundle,
//                     and consume `claim_id` once — before any account act
//   report_outcome    emit the versioned `launch_outcome` event
//
// Provider specifics live here, behind this port, and nowhere else. The free
// ZIP download and the hosted preview use the artifact record directly and
// involve no adapter (contract §4). Everything in this module is a shape
// check over a plain object: it has no network, filesystem, provisioning or
// deployment behavior, and no step can name an account, a repository or a
// destination.
//
// The mock L&O adapter in `mock-adapter.mjs` implements this interface for
// the rehearsal. A future real adapter supplies the same four functions; the
// import/publication routes in `launch-service.mjs` never import a provider
// module directly.

export const LAUNCH_ADAPTER_PORT_VERSION = 1;

// The complete port surface. A fifth step is a contract change.
export const LAUNCH_ADAPTER_STEPS = Object.freeze([
  'validate_bundle',
  'seal_handoff',
  'consume_handoff',
  'report_outcome',
]);

// §4's failure vocabulary, shared by every adapter. `ticket_invalid` also
// covers a provider-side shape failure before any value is trusted.
export const LAUNCH_ADAPTER_FAILURES = Object.freeze([
  'bundle_mismatch',
  'bundle_unavailable',
  'ticket_invalid',
  'ticket_expired',
  'revoked_claim',
  'claim_consumed',
]);

// The registry's modes. `mock` is the rehearsal adapter; `unavailable` means
// the automated handoff is down or not integrated, so only the manual upload
// door remains. An unrecognized mode fails closed to `unavailable`.
export const LAUNCH_ADAPTER_MODES = Object.freeze(['mock', 'unavailable']);

/**
 * Assert that `adapter` implements the complete port and carries the port's
 * schema version. The routes call every step, so a partial adapter is a
 * startup error rather than a request-time surprise.
 */
export function assertLaunchAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object' || Array.isArray(adapter)) {
    throw new Error('launch adapter must be an object implementing the port');
  }
  for (const step of LAUNCH_ADAPTER_STEPS) {
    if (typeof adapter[step] !== 'function') {
      throw new Error(`launch adapter is missing the ${step} port step`);
    }
  }
  if (adapter.schema_version !== LAUNCH_ADAPTER_PORT_VERSION) {
    throw new Error(`launch adapter schema_version must be ${LAUNCH_ADAPTER_PORT_VERSION}`);
  }
  if (typeof adapter.id !== 'string' || adapter.id.trim() === '') {
    throw new Error('launch adapter needs a non-empty id');
  }
  return adapter;
}

/** True when `value` is one of §4's stable failure codes. */
export function isAdapterFailure(value) {
  return typeof value === 'string' && LAUNCH_ADAPTER_FAILURES.includes(value);
}

/**
 * The adapter result envelope. Every step answers `{ ok: true, ... }` or
 * `{ ok: false, refusal }`; a thrown provider error is the caller's to map,
 * never a silent pass.
 */
export function adapterFailure(refusal) {
  if (!isAdapterFailure(refusal)) {
    throw new Error(`not a launch adapter failure code: ${refusal}`);
  }
  return { ok: false, refusal };
}
