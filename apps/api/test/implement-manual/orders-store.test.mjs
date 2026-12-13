// Store-level checks for the manual order slice: the append-only triggers,
// idempotent provisioning, the price-history conflict, consultation
// transitions, and a restart of the same SQLite file.
//
// The store is the live file-backed database the API opens (ADR 0006), and
// the records are the frozen fixture's own (tests/fixtures/orders/orders.json
// through tests/helpers/m5-fixture.mjs). Nothing here is a stub of the
// module's own behavior.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TOKENS } from '../helpers.mjs';
import {
  PAID_AT,
  ROUTES,
  buildConsultation,
  buildOrder,
  buildPaidOrder,
  buildPriceHistory,
  buildServiceRequest,
  buildTransaction,
  checkoutShapedKeys,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { withManualOrdersApi } from './support.mjs';

const ok = (status) => status === 200 || status === 201;

async function seedPaidOrder(call) {
  for (const row of buildPriceHistory()) {
    assert.ok(ok((await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } })).status));
  }
  assert.ok(ok((await call('POST', ROUTES.serviceRequests, {
    token: TOKENS.admin, body: { request: buildServiceRequest() },
  })).status));
  assert.ok(ok((await call('POST', ROUTES.orders, { token: TOKENS.admin, body: { order: buildOrder() } })).status));
  const transaction = buildTransaction();
  assert.ok(ok((await call('POST', ROUTES.payments, { token: TOKENS.admin, body: { transaction } })).status));
  assert.equal((await call('POST', ROUTES.orderTransitions, {
    token: TOKENS.admin, body: { order: buildPaidOrder(), transaction },
  })).status, 200);
  return transaction;
}

test('the area provisions its own tables idempotently and every record is append-only', () =>
  withManualOrdersApi(async ({ call, db }) => {
    const transaction = await seedPaidOrder(call);

    // Registration ran the schema once; the tables exist and a second
    // registration on the same store is a no-op (CREATE ... IF NOT EXISTS).
    for (const table of [
      'service_request', 'service_consultation', 'service_price_history', 'service_order', 'service_payment_transaction',
    ]) {
      assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ?").get(table).n, 1, table);
    }

    assert.throws(() => db.exec('UPDATE service_price_history SET record = record'), /append-only/);
    assert.throws(() => db.exec('UPDATE service_order SET record = record'), /append-only/);
    assert.throws(() => db.exec('UPDATE service_payment_transaction SET record = record'), /append-only/);
    assert.throws(() => db.exec('DELETE FROM service_price_history'), /never deleted/);
    assert.throws(() => db.exec('DELETE FROM service_order'), /never deleted/);
    assert.throws(() => db.exec('DELETE FROM service_payment_transaction'), /never deleted/);

    // The frozen evidence rows survive the refusals intact.
    assert.equal((await call('GET', ROUTES.order(buildOrder().order_id), { token: TOKENS.admin })).body.order.paid_at, PAID_AT);
    assert.equal((await call('GET', ROUTES.revenue, { token: TOKENS.admin })).body.paid_orders, 1);
    assert.equal(transaction.transaction_id, buildTransaction().transaction_id);
  }));

test('price history is append-only per service/effective instant and workspace', () =>
  withManualOrdersApi(async ({ call }) => {
    const row = buildPriceHistory()[0];
    assert.equal((await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } })).status, 201);
    const replay = await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.appended, false, 'an identical row is idempotent, never duplicated');

    const conflict = await call('POST', ROUTES.pricingHistory, {
      token: TOKENS.admin, body: { row: { ...row, price_usd: 89, pricing_config_version: 'pricing-2026-10-v2' } },
    });
    assert.equal(conflict.status, 409, 'a different price at the same instant is a conflict');
    assert.match(JSON.stringify(conflict.body), /price_history_conflict/);

    const zero = await call('POST', ROUTES.pricingHistory, {
      token: TOKENS.admin, body: { row: { ...row, price_usd: 0 } },
    });
    assert.equal(zero.status, 422);
    assert.match(JSON.stringify(zero.body), /price_history_malformed/);

    const free = await call('POST', ROUTES.pricingHistory, {
      token: TOKENS.admin, body: { row: { ...row, service: 'free' } },
    });
    assert.equal(free.status, 422);

    // Another tenant's row is refused before it is stored.
    const foreign = await call('POST', ROUTES.pricingHistory, {
      token: TOKENS.otherAdmin, body: { row },
    });
    assert.equal(foreign.status, 403);
  }));

test('consultations follow the frozen status table; an overprivileged request refuses', () =>
  withManualOrdersApi(async ({ call }) => {
    const requested = buildConsultation({ status: 'requested', scheduled_for: null, status_at: '2026-12-02T15:45:00.000Z' });
    assert.equal((await call('POST', ROUTES.consultations, { token: TOKENS.admin, body: { consultation: requested } })).status, 201);

    const replay = await call('POST', ROUTES.consultations, { token: TOKENS.admin, body: { consultation: requested } });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.recorded, false);

    const skipped = buildConsultation({ status: 'held', scheduled_for: null, status_at: '2026-12-02T16:00:00.000Z' });
    const refused = await call('POST', ROUTES.consultations, { token: TOKENS.admin, body: { consultation: skipped } });
    assert.equal(refused.status, 409);
    assert.match(JSON.stringify(refused.body), /consultation_transition_unknown/);

    const overprivileged = await call('POST', ROUTES.serviceRequests, {
      token: TOKENS.admin,
      body: { request: { ...buildServiceRequest(), price_usd: 99 } },
    });
    assert.equal(overprivileged.status, 422);
    assert.match(JSON.stringify(overprivileged.body), /service_request_overprivileged/);

    // A note riding the talk is overreach too.
    const talkNote = await call('POST', ROUTES.consultations, {
      token: TOKENS.admin, body: { consultation: { ...requested, status_at: '2026-12-02T15:46:00.000Z', note: 'call went well' } },
    });
    assert.equal(talkNote.status, 422);
    assert.match(JSON.stringify(talkNote.body), /consultation_record_overprivileged/);
  }));

test('an order, its payment and its revenue survive a restart of the same SQLite file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-manual-restart-'));
  const databasePath = path.join(dir, 'store.sqlite');
  try {
    await withManualOrdersApi(async ({ call }) => {
      await seedPaidOrder(call);
    }, { databasePath });

    await withManualOrdersApi(async ({ call }) => {
      const order = await call('GET', ROUTES.order(buildOrder().order_id), { token: TOKENS.admin });
      assert.equal(order.status, 200);
      assert.equal(order.body.order.payment_status, 'paid');
      assert.equal(order.body.order.paid_at, PAID_AT);
      assert.equal(order.body.history.length, 2);
      const report = await call('GET', ROUTES.revenue, { token: TOKENS.admin });
      assert.equal(report.body.paid_orders, 1);
      assert.equal(report.body.revenue_usd, buildOrder().accepted_price_usd);
      assert.deepEqual(checkoutShapedKeys(report.body), []);
    }, { databasePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
