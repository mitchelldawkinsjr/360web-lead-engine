// Regressions for the PR #190 review findings, over HTTP against the live
// SQLite store (the same harness the rest of this slice uses).
//
// F-001 — a price row for an instant already in the history, spelled
//         differently, must refuse price_history_conflict and leave the
//         money path and revenue untouched.
// F-002 — snapshots are read in append order, never by sorting raw
//         client-spelled timestamps as text: an offset-spelled paid act reads
//         back paid, and a second paid act is refused.
// F-003 — every append-only row records the authenticated actor from the
//         bearer token, apart from any free-text name in the body.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TOKENS } from '../helpers.mjs';
import {
  ROUTES,
  buildConsultation,
  buildOrder,
  buildPaidOrder,
  buildPriceHistory,
  buildServiceRequest,
  buildTransaction,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { createManualOrderStore } from '../../src/implement-manual/orders.mjs';
import { ONE_CLAIM, withManualOrdersApi } from './support.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../../src/implement-manual');
const ADMIN_ACTOR = 'operator:fixture';
const TABLES = ['service_request', 'service_consultation', 'service_price_history', 'service_order', 'service_payment_transaction'];

const ok = (status) => status === 200 || status === 201;
const post = (call, route, body, token = TOKENS.admin) => call('POST', route, { token, body });

// Re-spell an ISO instant at a fixed negative offset: same instant, other text.
function offsetSpelling(iso, offsetHours = -5) {
  const shifted = new Date(Date.parse(iso) + offsetHours * 3_600_000).toISOString().slice(0, 19);
  const sign = offsetHours < 0 ? '-' : '+';
  return `${shifted}.000${sign}${String(Math.abs(offsetHours)).padStart(2, '0')}:00`;
}

async function seedAccepted(call) {
  for (const row of buildPriceHistory()) assert.ok(ok((await post(call, ROUTES.pricingHistory, { row })).status));
  assert.ok(ok((await post(call, ROUTES.serviceRequests, { request: buildServiceRequest() })).status));
  assert.equal((await post(call, ROUTES.orders, { order: buildOrder() })).status, 201);
}

test('F-001: a same-instant price row spelled differently refuses 409 and revenue is unchanged', () =>
  withManualOrdersApi(async ({ call, db }) => {
    await seedAccepted(call);
    const transaction = buildTransaction();
    assert.equal((await post(call, ROUTES.payments, { transaction })).status, 201);
    assert.equal((await post(call, ROUTES.orderTransitions, { order: buildPaidOrder(), transaction })).status, 200);
    const before = await call('GET', ROUTES.revenue, { token: TOKENS.admin });
    assert.equal(before.body.revenue_usd, buildOrder().accepted_price_usd);

    const rowsBefore = db.prepare('SELECT count(*) AS n FROM service_price_history').get().n;
    for (const original of buildPriceHistory()) {
      const ms = Date.parse(original.effective_from);
      for (const spelling of [
        new Date(ms).toISOString().replace('.000Z', '+00:00'),
        new Date(ms).toISOString().replace('.000Z', 'Z'),
        offsetSpelling(original.effective_from),
      ]) {
        if (spelling === original.effective_from) continue;
        const row = { ...original, effective_from: spelling, price_usd: original.price_usd + 1 };
        const response = await post(call, ROUTES.pricingHistory, { row });
        assert.equal(response.status, 409, `${spelling}: ${JSON.stringify(response.body)}`);
        assert.equal(response.body.error, 'price_history_conflict');
      }
    }
    assert.equal(db.prepare('SELECT count(*) AS n FROM service_price_history').get().n, rowsBefore, 'nothing appended');

    const after = await call('GET', ROUTES.revenue, { token: TOKENS.admin });
    assert.deepEqual(after.body, before.body, 'revenue unchanged');

    // The money path still works: another order is born against the same history.
    const second = buildOrder({ order_id: `ord_${'7'.repeat(20)}` });
    assert.equal((await post(call, ROUTES.orders, { order: second })).status, 201);
  }));

test('F-002: an offset-spelled paid act reads back paid with revenue, and a second paid act is refused', () =>
  withManualOrdersApi(async ({ call, db }) => {
    await seedAccepted(call);
    const transaction = buildTransaction();
    assert.equal((await post(call, ROUTES.payments, { transaction })).status, 201);

    const paidAct = buildPaidOrder({ status_changed_at: offsetSpelling(buildPaidOrder().status_changed_at) });
    assert.ok(paidAct.status_changed_at < buildOrder().status_changed_at, 'text sort would put the paid act first');
    const paid = await post(call, ROUTES.orderTransitions, { order: paidAct, transaction });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.history.at(-1).payment_status, 'paid');

    const read = await call('GET', ROUTES.order(buildOrder().order_id), { token: TOKENS.admin });
    assert.equal(read.body.order.payment_status, 'paid');
    const report = await call('GET', ROUTES.revenue, { token: TOKENS.admin });
    assert.equal(report.body.paid_orders, 1);
    assert.equal(report.body.revenue_usd, buildOrder().accepted_price_usd);

    // A second paid act — canonical spelling, later text — is refused and writes nothing.
    const rows = db.prepare('SELECT count(*) AS n FROM service_order').get().n;
    const again = await post(call, ROUTES.orderTransitions, { order: buildPaidOrder(), transaction });
    assert.ok([409, 422].includes(again.status), `second paid act: ${again.status}`);
    assert.equal(db.prepare('SELECT count(*) AS n FROM service_order').get().n, rows);
    assert.equal(db.prepare("SELECT count(*) AS n FROM service_order WHERE payment_status = 'paid'").get().n, 1);
  }));

test('F-002: mixed millisecond precision does not mis-order snapshots', () =>
  withManualOrdersApi(async ({ call, db }) => {
    await seedAccepted(call);
    const transaction = buildTransaction();
    assert.equal((await post(call, ROUTES.payments, { transaction })).status, 201);
    // The paid act is spelled without milliseconds ('...T18:25:00Z'); the next
    // act, half a second later, is '...T18:25:00.500Z' — which sorts *before*
    // '...T18:25:00Z' as text ('.' < 'Z').
    const base = buildPaidOrder().status_changed_at;
    const paidAct = buildPaidOrder({ status_changed_at: base.replace('.000Z', 'Z') });
    assert.equal((await post(call, ROUTES.orderTransitions, { order: paidAct, transaction })).status, 200);
    const started = buildPaidOrder({ fulfilment_status: 'in_progress', status_changed_at: base.replace('.000Z', '.500Z') });
    assert.ok(started.status_changed_at < paidAct.status_changed_at, 'text sort would put the later act first');
    assert.equal((await post(call, ROUTES.orderTransitions, { order: started })).status, 200);
    const read = await call('GET', ROUTES.order(buildOrder().order_id), { token: TOKENS.admin });
    assert.equal(read.body.order.fulfilment_status, 'in_progress');
    assert.equal(read.body.history.length, 3);
    assert.equal(db.prepare('SELECT count(*) AS n FROM service_order').get().n, 3);
  }));

test('F-002: an offset-spelled consultation transition is read back as the latest snapshot', () =>
  withManualOrdersApi(async ({ call, db }) => {
    const requested = buildConsultation({ status: 'requested', scheduled_for: null, status_at: '2026-12-02T15:45:00.000Z' });
    assert.equal((await post(call, ROUTES.consultations, { consultation: requested })).status, 201);
    const scheduled = buildConsultation({
      status: 'scheduled', scheduled_for: '2026-12-02T17:00:00.000Z', status_at: offsetSpelling('2026-12-02T16:00:00.000Z'),
    });
    assert.ok(scheduled.status_at < requested.status_at, 'text sort would put the later snapshot first');
    assert.equal((await post(call, ROUTES.consultations, { consultation: scheduled })).status, 201);

    // Held follows scheduled; a text sort would compare it against `requested`
    // and refuse requested -> held.
    const held = buildConsultation();
    const response = await post(call, ROUTES.consultations, { consultation: held });
    assert.equal(response.status, 201, JSON.stringify(response.body));

    // And a stale `scheduled` replay after `held` is refused, not accepted.
    const stale = buildConsultation({
      status: 'scheduled', scheduled_for: '2026-12-02T17:00:00.000Z', status_at: '2026-12-02T23:00:00.000Z',
    });
    const rows = db.prepare('SELECT count(*) AS n FROM service_consultation').get().n;
    const staleResponse = await post(call, ROUTES.consultations, { consultation: stale });
    assert.ok([409, 422].includes(staleResponse.status), `stale: ${staleResponse.status} ${JSON.stringify(staleResponse.body)}`);
    assert.equal(db.prepare('SELECT count(*) AS n FROM service_consultation').get().n, rows);
  }));

test('F-002: no query orders by a raw client-supplied timestamp column', () => {
  const source = fs.readdirSync(SRC).filter((file) => file.endsWith('.mjs'))
    .map((file) => fs.readFileSync(path.join(SRC, file), 'utf8')).join('\n');
  const orderBys = source.match(/ORDER BY[^`'"\n]*/g) ?? [];
  assert.ok(orderBys.length > 0);
  for (const clause of orderBys) {
    assert.doesNotMatch(clause, /\b(status_changed_at|status_at|requested_at|effective_from|paid_at|recorded_at)\b(?!_ms)/,
      `raw timestamp ordering: ${clause}`);
  }
});

test('F-003: every service_* table keeps a non-null actor from the bearer token', () =>
  withManualOrdersApi(async ({ call, db }) => {
    for (const table of TABLES) {
      const column = db.prepare(`PRAGMA table_info(${table})`).all().find((c) => c.name === 'actor');
      assert.ok(column, `${table}.actor exists`);
      assert.equal(column.notnull, 1, `${table}.actor is NOT NULL`);
    }

    await seedAccepted(call);
    assert.equal((await post(call, ROUTES.consultations, { consultation: buildConsultation() })).status, 201);

    // recorded_by names someone other than the token's actor; the row keeps both.
    const transaction = buildTransaction({ recorded_by: 'operator-somebody-else' });
    assert.notEqual(transaction.recorded_by, ADMIN_ACTOR);
    assert.equal((await post(call, ROUTES.payments, { transaction })).status, 201);
    const txRow = db.prepare('SELECT actor, record FROM service_payment_transaction').get();
    assert.equal(txRow.actor, ADMIN_ACTOR);
    assert.equal(JSON.parse(txRow.record).recorded_by, 'operator-somebody-else', 'the contract field is unchanged');
    assert.equal('actor' in JSON.parse(txRow.record), false, 'the actor is outside the contract record');

    const paid = await post(call, ROUTES.orderTransitions, { order: buildPaidOrder(), transaction });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    const paidRow = db.prepare("SELECT actor FROM service_order WHERE payment_status = 'paid'").get();
    assert.equal(paidRow.actor, ADMIN_ACTOR);

    for (const table of TABLES) {
      const rows = db.prepare(`SELECT actor FROM ${table}`).all();
      assert.ok(rows.length > 0, `${table} has rows`);
      for (const row of rows) assert.equal(row.actor, ADMIN_ACTOR, table);
    }
    // The actor never leaks into a response record.
    const read = await call('GET', ROUTES.order(buildOrder().order_id), { token: TOKENS.admin });
    assert.equal('actor' in read.body.order, false);
  }));

test('F-003: a write with no authenticated actor is refused and stores nothing', () =>
  withManualOrdersApi(async ({ db }) => {
    const store = createManualOrderStore(db, { claims: ONE_CLAIM });
    const workspaceId = buildOrder().workspace_id;
    const counts = () => TABLES.map((table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n);
    const before = counts();
    for (const ctx of [{ workspaceId }, { workspaceId, actor: '' }, { workspaceId, actor: 42 }]) {
      for (const result of [
        store.appendPriceRow(ctx, { row: buildPriceHistory()[0] }),
        store.recordRequest(ctx, { request: buildServiceRequest() }),
        store.recordConsultation(ctx, { consultation: buildConsultation() }),
        store.acceptOrder(ctx, { order: buildOrder() }),
        store.recordTransaction(ctx, { transaction: buildTransaction() }),
        store.transitionOrder(ctx, { order: buildPaidOrder(), transaction: buildTransaction() }),
      ]) {
        assert.equal(result.status, 403);
        assert.equal(result.body.error, 'actor_required');
      }
    }
    assert.deepEqual(counts(), before);
  }));

test('F-003: a store provisioned without the actor column is refused, not half-used', () => {
    const fake = {
      exec: () => {},
      prepare: (sql) => ({
        all: () => (/table_info\(service_request\)/.test(sql) ? [{ name: 'workspace_id' }, { name: 'record' }] : []),
        get: () => undefined,
      }),
    };
    assert.throws(() => createManualOrderStore(fake), /service_request predates the manual-order schema \(missing actor\)/);
});
