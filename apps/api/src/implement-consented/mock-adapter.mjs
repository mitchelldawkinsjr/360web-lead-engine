// The mock Launch & Own counter (M4, contract open point 1).
//
// The milestone's posture is "mock initially; confirm actual L&O support".
// This adapter is the whole delivery runtime until Launch & Own confirms its
// own counter, key store and ledger: it accepts, refuses and dedupes exactly
// as the frozen decision table says, but it is in-process and contacts
// nothing. Swapping in the real receiver is an adapter change, not a rules
// change — both answer to `authorizeDelivery`.
//
// The adapter receives an already-resolved credential, mirroring the real
// counter after its key-store read. It never sees a bearer token, a URL, a
// provider account or a destination: a delivery is the frozen envelope, and
// an event is a notice, never a grant.

import {
  DELIVERY_ROUTE,
  authorizeDelivery,
} from '../../../../src/events/lifecycle-events-rules.mjs';

const toEpochSeconds = (instant) => {
  const value = typeof instant === 'function' ? instant() : instant;
  const parsed = value instanceof Date ? value.getTime() : Date.parse(String(value));
  if (!Number.isFinite(parsed)) throw new Error('the mock counter needs a finite clock');
  return Math.floor(parsed / 1000);
};

/**
 * Create the in-memory receiver. `ledger` is the first-acceptance record the
 * contract requires (§3): idempotency is decided by it, and it is append-only
 * for the adapter's lifetime.
 */
export function createMockLaunchOwnCounter({ now = () => new Date().toISOString() } = {}) {
  const accepted = [];

  return {
    kind: 'mock-launch-own-counter',
    mode: 'mock',

    receive({ credential, delivered } = {}) {
      const verdict = authorizeDelivery({
        method: 'POST',
        route: DELIVERY_ROUTE,
        now: toEpochSeconds(now),
        credential,
        delivered,
        ledger: accepted,
      });
      if (verdict.ok && verdict.first) {
        accepted.push({
          event_id: verdict.event.event_id,
          workspace_id: verdict.event.workspace_id,
          accepted_at: verdict.accepted_at,
        });
      }
      return verdict;
    },

    ledger() {
      return accepted.map((entry) => ({ ...entry }));
    },
  };
}
