// M4 workstream F regression — signed, versioned, idempotent delivery.
//
// The outbound half runs against the in-process mock Launch & Own counter
// (the milestone's "mock initially" posture). The tests prove the emitter
// signs the frozen envelope, the counter accepts first and dedupes a retry
// with the original acceptance, and a stale, tampered, cross-tenant or
// cross-direction delivery never adds a ledger row. Actual L&O support stays
// the contract's open point 1; nothing here contacts anything.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { signLifecycleDelivery } from '../../src/implement-consented/credentials.mjs';
import { createMockLaunchOwnCounter } from '../../src/implement-consented/mock-adapter.mjs';
import {
  LIFECYCLE_DELIVERY_TABLE,
  LIFECYCLE_EVENT_TABLE,
  LIFECYCLE_LEDGER_TABLE,
} from '../../src/implement-consented/schema.mjs';
import {
  OTHER_WORKSPACE,
  REHEARSAL,
  WORKSPACE,
  createClock,
  emissionInputs,
  withConsentedApi,
} from './support.mjs';

const LE_CREDENTIAL = Object.freeze({
  direction: 'lead-engine-to-lo',
  workspace_id: WORKSPACE,
  key: REHEARSAL.key_lead_engine_to_lo,
});

const attempts = (db, eventId = null) => (eventId
  ? db.prepare(`SELECT * FROM ${LIFECYCLE_DELIVERY_TABLE} WHERE workspace_id = ? AND event_id = ? ORDER BY attempt`).all(WORKSPACE, eventId)
  : db.prepare(`SELECT * FROM ${LIFECYCLE_DELIVERY_TABLE} WHERE workspace_id = ? ORDER BY attempt`).all(WORKSPACE));

const ledgerCount = (db, workspaceId = WORKSPACE) =>
  db.prepare(`SELECT count(*) AS n FROM ${LIFECYCLE_LEDGER_TABLE} WHERE workspace_id = ?`).get(workspaceId).n;

test('AC-001: an emitted event is signed once, accepted first, and a fresh retry is idempotent', () =>
  withConsentedApi(async ({ clock, db, service }) => {
    const emitted = service.emit(emissionInputs()[0]);
    assert.equal(emitted.ok, true, JSON.stringify(emitted));

    const first = service.deliverPending({ workspaceId: WORKSPACE });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.results.length, 1);
    const [attempt] = first.results;
    assert.equal(attempt.ok, true, JSON.stringify(attempt));
    assert.equal(attempt.first, true, 'the first acceptance');
    assert.equal(attempt.direction, 'lead-engine-to-lo');
    assert.equal(attempt.event_id, emitted.event.event_id);

    const rows = attempts(db, emitted.event.event_id);
    assert.equal(rows.length, 1, 'one accepted attempt row');
    assert.equal(rows[0].status, 'accepted');
    assert.match(rows[0].signature, /^[0-9a-f]{64}$/);
    const envelope = JSON.parse(rows[0].envelope);
    assert.equal(envelope.schema_version, 1);
    assert.equal(envelope.kind, 'lifecycle-event-delivery');
    assert.equal(envelope.event.event_id, emitted.event.event_id);
    assert.equal(envelope.delivered_at, clock.now(), 'the signature is fresh at send time');
    assert.equal(service.counter.ledger().length, 1, 'the mock receiver accepted exactly once');
    assert.equal(ledgerCount(db), 0, 'the outbound attempt sits in this API’s attempt log, not the inbound ledger');

    const second = service.deliverPending({ workspaceId: WORKSPACE });
    assert.equal(second.ok, true);
    assert.deepEqual(second.results, [], 'an accepted event is no longer pending');
    assert.equal(attempts(db, emitted.event.event_id).length, 1, 'no duplicate attempt on a no-op flush');

    // The timeout case: the emitter re-signs the same event inside the
    // window; the counter answers idempotent with the original acceptance.
    clock.advanceSeconds(60);
    const retryEnvelope = signLifecycleDelivery({
      event: emitted.event,
      deliveredAt: clock.now(),
      key: LE_CREDENTIAL.key,
    });
    const retry = service.counter.receive({ credential: LE_CREDENTIAL, delivered: retryEnvelope });
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(retry.first, false, 'the retry is not a second consumption');
    assert.equal(retry.accepted_at, attempt.accepted_at, 'the original acceptance instant is the answer');
    assert.equal(service.counter.ledger().length, 1, 'one ledger entry for the event');
    assert.equal(ledgerCount(db), 0, 'the mock counter keeps its own ledger; this API’s inbound ledger is untouched');
  }));

test('AC-002: stale, tampered, cross-tenant and cross-direction deliveries never reach the ledger', () =>
  withConsentedApi(async ({ clock, db, service }) => {
    const emitted = service.emit(emissionInputs()[0]);
    assert.equal(emitted.ok, true);
    assert.equal(service.deliverPending({ workspaceId: WORKSPACE }).ok, true);
    const [row] = attempts(db, emitted.event.event_id);
    const originalEnvelope = JSON.parse(row.envelope);

    // A captured delivery replayed after its 600-second window is dead,
    // whatever the ledger says.
    clock.advanceSeconds(601);
    const stale = service.counter.receive({ credential: LE_CREDENTIAL, delivered: originalEnvelope });
    assert.equal(stale.ok, false);
    assert.equal(stale.refusal, 'delivery_stale');

    // Inside a fresh window, one flipped hex digit is not authentic.
    clock.set('2026-12-02T12:21:30.000Z');
    const goodEnvelope = signLifecycleDelivery({
      event: emitted.event,
      deliveredAt: clock.now(),
      key: LE_CREDENTIAL.key,
    });
    const tampered = {
      ...goodEnvelope,
      signature: goodEnvelope.signature.slice(0, -1)
        + (goodEnvelope.signature.endsWith('0') ? '1' : '0'),
    };
    const badSignature = service.counter.receive({ credential: LE_CREDENTIAL, delivered: tampered });
    assert.equal(badSignature.ok, false);
    assert.equal(badSignature.refusal, 'delivery_unauthenticated');

    // A key the receiver never provisioned is real arithmetic, not authority.
    const foreignKey = 'b'.repeat(64);
    const foreignSigned = signLifecycleDelivery({
      event: emitted.event,
      deliveredAt: clock.now(),
      key: foreignKey,
    });
    const unprovisioned = service.counter.receive({ credential: LE_CREDENTIAL, delivered: foreignSigned });
    assert.equal(unprovisioned.ok, false);
    assert.equal(unprovisioned.refusal, 'delivery_unauthenticated');

    // Each type rides its own side's credential only.
    const wrongDirection = service.counter.receive({
      credential: {
        direction: 'lo-to-lead-engine',
        workspace_id: WORKSPACE,
        key: REHEARSAL.key_lo_to_lead_engine,
      },
      delivered: goodEnvelope,
    });
    assert.equal(wrongDirection.ok, false);
    assert.equal(wrongDirection.refusal, 'delivery_direction_mismatch');

    // The workspace comes from the credential, never the envelope.
    const crossTenant = service.counter.receive({
      credential: {
        direction: 'lead-engine-to-lo',
        workspace_id: OTHER_WORKSPACE,
        key: LE_CREDENTIAL.key,
      },
      delivered: goodEnvelope,
    });
    assert.equal(crossTenant.ok, false);
    assert.equal(crossTenant.refusal, 'delivery_unauthenticated');

    assert.equal(service.counter.ledger().length, 1, 'no refusal added a ledger entry');
    assert.equal(ledgerCount(db), 0, 'the outbound attempt log holds no inbound acceptance');
    assert.equal(attempts(db, emitted.event.event_id).length, 1, 'the sender recorded no extra accepted attempt');
  }));

test('AC-002: a missing credential refuses before signing and leaves the event pending', () =>
  withConsentedApi(async ({ db, service }) => {
    const emitted = service.emit(emissionInputs()[0]);
    assert.equal(emitted.ok, true);

    const result = service.deliverPending({ workspaceId: WORKSPACE });
    assert.equal(result.ok, true);
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0].ok, false);
    assert.equal(result.results[0].refusal, 'delivery_unauthenticated');
    assert.equal(ledgerCount(db), 0);
    assert.equal(
      db.prepare(`SELECT count(*) AS n FROM ${LIFECYCLE_EVENT_TABLE} WHERE workspace_id = ?`).get(WORKSPACE).n,
      1,
      'the event is stored but undelivered',
    );
  }, { credentials: [] }));

test('AC-002: an adapter failure records a refusal and the next flush is still the first acceptance', () => {
  const clock = createClock('2026-12-02T12:20:30.000Z');
  let down = true;
  const mockCounter = createMockLaunchOwnCounter({ now: clock.now });
  const failingAdapter = {
    receive(input) {
      if (down) return { ok: false, refusal: 'delivery_unauthenticated' };
      return mockCounter.receive(input);
    },
  };

  return withConsentedApi(async ({ db, service }) => {
    const emitted = service.emit(emissionInputs()[0]);
    assert.equal(emitted.ok, true);

    const failed = service.deliverPending({ workspaceId: WORKSPACE });
    assert.equal(failed.results[0].ok, false);
    assert.equal(mockCounter.ledger().length, 0, 'the failed attempt consumed nothing');

    down = false;
    const restored = service.deliverPending({ workspaceId: WORKSPACE });
    assert.equal(restored.results.length, 1, 'the failed attempt did not consume the event');
    assert.equal(restored.results[0].ok, true);
    assert.equal(restored.results[0].first, true, 'the restored delivery is the first acceptance');
    assert.equal(restored.results[0].attempt, 2, 'the failed attempt is its own append-only row');
    assert.equal(mockCounter.ledger().length, 1);
    assert.equal(ledgerCount(db), 0, 'the outbound attempts never enter the inbound ledger');
  }, { clock, adapter: failingAdapter });
});
