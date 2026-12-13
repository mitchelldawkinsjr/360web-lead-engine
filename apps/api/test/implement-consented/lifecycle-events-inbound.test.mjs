// M4 workstream F regression — the inbound delivery counter over HTTP.
//
// The contract freezes one POST-only literal, `/v1/lifecycle-events/deliver`.
// The tests drive the real route over the real SQLite store: a signed LO-side
// event is accepted first, a fresh retry answers idempotent with the original
// acceptance, a replay past 600 seconds is stale, and every unresolved,
// cross-tenant, cross-direction, tampered, overprivileged or query-string
// attempt refuses without writing a ledger row or an event record.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { signLifecycleDelivery } from '../../src/implement-consented/credentials.mjs';
import {
  LIFECYCLE_EVENT_TABLE,
  LIFECYCLE_LEDGER_TABLE,
} from '../../src/implement-consented/schema.mjs';
import {
  CLAIM_REF,
  DELIVERY_TOKENS,
  EXPECTED_BY_TYPE,
  REHEARSAL,
  TOKENS,
  WORKSPACE,
  createClock,
  withConsentedApi,
} from './support.mjs';

const DELIVERY = '/v1/lifecycle-events/deliver';

const ledgerRows = (db, workspaceId = WORKSPACE) =>
  db.prepare(`SELECT * FROM ${LIFECYCLE_LEDGER_TABLE} WHERE workspace_id = ? ORDER BY accepted_at_ms`).all(workspaceId);

const eventRows = (db, workspaceId = WORKSPACE) =>
  db.prepare(`SELECT * FROM ${LIFECYCLE_EVENT_TABLE} WHERE workspace_id = ? ORDER BY occurred_at_ms`).all(workspaceId);

const sign = (type, deliveredAt, key = REHEARSAL.key_lo_to_lead_engine) =>
  signLifecycleDelivery({ event: EXPECTED_BY_TYPE[type], deliveredAt, key });

const within = (overrides = {}) => ({
  ...EXPECTED_BY_TYPE['site.published'],
  ...overrides,
});

test('AC-003: a signed LO event is accepted first, retried idempotently, and read back on the claim timeline', () =>
  withConsentedApi(async ({ call, clock, db }) => {
    const token = DELIVERY_TOKENS.loToLeadEngine;
    clock.set('2026-12-02T15:50:20.000Z');
    const first = await call('POST', DELIVERY, {
      token,
      body: sign('site.published', clock.now()),
    });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.first, true);
    assert.deepEqual(first.body.event, EXPECTED_BY_TYPE['site.published']);
    assert.equal(first.body.accepted_at, clock.now());

    assert.equal(ledgerRows(db).length, 1, 'one first-acceptance row');
    assert.equal(ledgerRows(db)[0].event_id, EXPECTED_BY_TYPE['site.published'].event_id);
    assert.equal(eventRows(db).length, 1, 'the received event joins the workspace timeline');
    assert.equal(eventRows(db)[0].origin, 'received');

    // A timeout between acceptance and receipt: the emitter re-signs with a
    // fresh instant and the counter answers with the original acceptance.
    clock.advanceSeconds(30);
    const retry = await call('POST', DELIVERY, {
      token,
      body: sign('site.published', clock.now()),
    });
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.first, false, 'the retry is not a second consumption');
    assert.equal(retry.body.accepted_at, first.body.accepted_at, 'the original instant is the answer');
    assert.equal(ledgerRows(db).length, 1, 'still one ledger row');

    const timeline = await call('GET',
      `/v1/lifecycle-events?claim_id=${encodeURIComponent(CLAIM_REF)}`,
      { token: TOKENS.admin });
    assert.equal(timeline.status, 200);
    assert.equal(timeline.body.events.length, 1);
    assert.deepEqual(timeline.body.events[0], EXPECTED_BY_TYPE['site.published']);

    // The original signature replayed after its window is dead, even though
    // the ledger already carries the event.
    clock.advanceSeconds(601);
    const replay = await call('POST', DELIVERY, {
      token,
      body: sign('site.published', '2026-12-02T15:50:20.000Z'),
    });
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error, 'delivery_stale');
    assert.equal(ledgerRows(db).length, 1);
  }));

test('AC-002: unresolved, cross-tenant, cross-direction and malformed deliveries refuse and consume nothing', () =>
  withConsentedApi(async ({ call, clock, db }) => {
    const base = '2026-12-02T15:50:20.000Z';
    clock.set(base);
    const token = DELIVERY_TOKENS.loToLeadEngine;
    const good = sign('site.published', base);

    const noToken = await call('POST', DELIVERY, { body: good });
    assert.equal(noToken.status, 401);
    assert.equal(noToken.body.error, 'delivery_unauthenticated');

    const adminToken = await call('POST', DELIVERY, { token: TOKENS.admin, body: good });
    assert.equal(adminToken.status, 401, 'an admin token is not a delivery credential');

    const ingestToken = await call('POST', DELIVERY, { token: TOKENS.ingest, body: good });
    assert.equal(ingestToken.status, 401);

    const crossTenant = await call('POST', DELIVERY, {
      token: DELIVERY_TOKENS.otherWorkspaceLo,
      body: good,
    });
    assert.equal(crossTenant.status, 401);
    assert.equal(crossTenant.body.error, 'delivery_unauthenticated');

    const wrongDirection = await call('POST', DELIVERY, {
      token: DELIVERY_TOKENS.leadEngineToLo,
      body: good,
    });
    assert.equal(wrongDirection.status, 403, 'a Lead Engine credential cannot carry an LO event');
    assert.equal(wrongDirection.body.error, 'delivery_direction_mismatch');

    const tampered = {
      ...good,
      signature: good.signature.slice(0, -1) + (good.signature.endsWith('0') ? '1' : '0'),
    };
    const badSignature = await call('POST', DELIVERY, { token, body: tampered });
    assert.equal(badSignature.status, 401);
    assert.equal(badSignature.body.error, 'delivery_unauthenticated');

    const overprivileged = await call('POST', DELIVERY, {
      token,
      body: { ...good, callback_url: 'https://fetch.example.invalid/hook' },
    });
    assert.equal(overprivileged.status, 422);
    assert.equal(overprivileged.body.error, 'delivery_overprivileged');

    const unknownType = await call('POST', DELIVERY, {
      token,
      body: {
        ...good,
        event: within({ type: 'hot_lead' }),
      },
    });
    assert.equal(unknownType.status, 422);
    assert.equal(unknownType.body.error, 'event_type_unknown');

    const overprivilegedRecord = await call('POST', DELIVERY, {
      token,
      body: { ...good, event: within({ provider_token: 'fictional' }) },
    });
    assert.equal(overprivilegedRecord.status, 422);
    assert.equal(overprivilegedRecord.body.error, 'event_record_overprivileged');

    const future = await call('POST', DELIVERY, {
      token,
      body: sign('site.published', '2026-12-02T15:55:00.000Z'),
    });
    assert.equal(future.status, 409);
    assert.equal(future.body.error, 'delivery_stale');

    const query = await call('POST', `${DELIVERY}?claim_id=${encodeURIComponent(CLAIM_REF)}`, {
      token,
      body: good,
    });
    assert.equal(query.status, 403);
    assert.equal(query.body.error, 'delivery_route_forbidden');

    const get = await call('GET', DELIVERY, { token });
    assert.equal(get.status, 403);
    assert.equal(get.body.error, 'delivery_route_forbidden');

    assert.equal(ledgerRows(db).length, 0, 'no refusal wrote a ledger row');
    assert.equal(eventRows(db).length, 0, 'no refusal wrote an event record');

    // The genuine gate still succeeds after every refusal: no refusal was a
    // permanent mutation.
    const genuine = await call('POST', DELIVERY, { token, body: good });
    assert.equal(genuine.status, 200, JSON.stringify(genuine.body));
    assert.equal(genuine.body.first, true, 'the restored delivery is the first acceptance');
    assert.equal(ledgerRows(db).length, 1);
  }));

test('AC-002: the first-acceptance ledger and event record survive a restart over the same store', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-consented-restart-'));
  const databasePath = path.join(dir, 'store.sqlite');
  const clock = createClock('2026-12-02T15:50:20.000Z');
  const token = DELIVERY_TOKENS.loToLeadEngine;
  let acceptedAt = null;

  try {
    await withConsentedApi(async ({ call, db }) => {
      const first = await call('POST', DELIVERY, {
        token,
        body: sign('site.published', clock.now()),
      });
      assert.equal(first.status, 200, JSON.stringify(first.body));
      assert.equal(first.body.first, true);
      acceptedAt = first.body.accepted_at;
      assert.equal(ledgerRows(db).length, 1);
      assert.equal(eventRows(db).length, 1);
    }, { databasePath, clock });

    clock.advanceSeconds(30);
    await withConsentedApi(async ({ call, db }) => {
      const retry = await call('POST', DELIVERY, {
        token,
        body: sign('site.published', clock.now()),
      });
      assert.equal(retry.status, 200, 'the restarted process still answers the retry');
      assert.equal(retry.body.first, false, 'the acceptance is not rewritten by the restart');
      assert.equal(retry.body.accepted_at, acceptedAt, 'the original acceptance instant survives');
      assert.equal(ledgerRows(db).length, 1);
      assert.equal(eventRows(db).length, 1);
    }, { databasePath, clock });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
