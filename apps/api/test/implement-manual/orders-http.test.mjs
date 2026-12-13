// AC-001 behavior over HTTP against the live SQLite store (M5 workstream B):
// the manual order, payment and fulfilment tracks.
//
// These are this slice's own regression tests, not the milestone's acceptance
// suite. The acceptance suite in test/m5 stays skipped until the M4 claim
// route exists (AC-001's seed posts /v1/claims) and the wiring stream
// registers these routes in src/server.mjs; every behavior asserted there is
// asserted here over the same HTTP surface and the same file-backed store,
// with the fixture builders and instants so the two cannot drift.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS } from '../helpers.mjs';
import {
  ACCEPTED_AT,
  OPERATOR_DANA,
  PAID_ACT_AT,
  PAID_AT,
  RECORDED_AT,
  ROUTES,
  buildConsultation,
  buildOrder,
  buildPaidOrder,
  buildPriceHistory,
  buildRepricedHistory,
  buildServiceRequest,
  buildTransaction,
  checkoutShapedKeys,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { MANUAL_ORDER_ROUTES, MANUAL_ORDER_PATHS, registerManualOrderRoutes } from '../../src/implement-manual/routes.mjs';
import { ONE_CLAIM, withManualOrdersApi } from './support.mjs';

const ok = (status) => status === 200 || status === 201;
const refused = (status) => [400, 403, 404, 409, 422].includes(status);

async function seedWorld(call) {
  for (const row of buildPriceHistory()) {
    const response = await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } });
    assert.ok(ok(response.status), `price row: ${JSON.stringify(response.body)}`);
  }
  const request = buildServiceRequest();
  assert.ok(ok((await call('POST', ROUTES.serviceRequests, { token: TOKENS.admin, body: { request } })).status));
  return { request };
}

const readOrder = (call, orderId = buildOrder().order_id, token = TOKENS.admin) =>
  call('GET', ROUTES.order(orderId), { token });
const acceptOrder = (call, order = buildOrder(), token = TOKENS.admin) =>
  call('POST', ROUTES.orders, { token, body: { order } });
const pay = (call, transaction = buildTransaction(), token = TOKENS.admin) =>
  call('POST', ROUTES.payments, { token, body: { transaction } });
const move = (call, order, transaction, token = TOKENS.admin) =>
  call('POST', ROUTES.orderTransitions, { token, body: { order, ...(transaction === undefined ? {} : { transaction }) } });
const revenue = (call, token = TOKENS.admin) => call('GET', ROUTES.revenue, { token });

test('the canonical story: birth, recorded payment, frozen paid moment, measured revenue', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);

    const birth = await acceptOrder(call);
    assert.equal(birth.status, 201, JSON.stringify(birth.body));
    assert.equal(birth.body.order.payment_status, 'unpaid');
    assert.equal(birth.body.order.paid_transaction_ref, null);
    assert.equal(birth.body.order.paid_at, null);
    assert.equal(birth.body.order.fulfilment_status, 'not_started');

    let report = await revenue(call);
    assert.equal(report.status, 200);
    assert.equal(report.body.paid_orders, 0, 'an accepted order is not revenue');
    assert.equal(report.body.revenue_usd, 0);
    assert.equal(report.body.intent_requests, 1, 'the request is tracked as intent');

    // Intent alone cannot move the payment track.
    const withoutMoney = await move(call, buildPaidOrder());
    assert.ok(refused(withoutMoney.status), `expected a refusal, got ${withoutMoney.status}`);
    assert.match(JSON.stringify(withoutMoney.body), /order_not_paid/);

    // An unrecorded transaction id pays nothing either.
    const unrecorded = await move(call, buildPaidOrder(), buildTransaction());
    assert.ok(refused(unrecorded.status));
    assert.match(JSON.stringify(unrecorded.body), /order_not_paid/);

    // The named operator records the out-of-band payment.
    const transaction = buildTransaction();
    const payment = await pay(call, transaction);
    assert.equal(payment.status, 201, JSON.stringify(payment.body));
    assert.equal(payment.body.transaction.recorded_by, OPERATOR_DANA, 'manual means a named human recorded it');
    assert.equal(payment.body.transaction.paid_at, PAID_AT);
    assert.equal(payment.body.transaction.recorded_at, RECORDED_AT);

    const paid = await move(call, buildPaidOrder(), transaction);
    assert.equal(paid.status, 200, JSON.stringify(paid.body));

    const order = await readOrder(call);
    assert.equal(order.status, 200);
    assert.equal(order.body.order.payment_status, 'paid');
    assert.equal(order.body.order.paid_transaction_ref, transaction.transaction_id);
    assert.equal(order.body.order.paid_at, PAID_AT, 'the actual paid moment is frozen on the order');
    assert.notEqual(order.body.order.paid_at, RECORDED_AT, 'the operator entry is a different instant');
    assert.notEqual(order.body.order.paid_at, ACCEPTED_AT);
    assert.notEqual(order.body.order.paid_at, PAID_ACT_AT);
    assert.equal(order.body.history.length, 2, 'birth and paid, append-only');

    report = await revenue(call);
    assert.equal(report.body.paid_orders, 1);
    assert.equal(report.body.revenue_usd, buildOrder().accepted_price_usd);
    assert.equal(report.body.intent_requests, 1, 'intent is still intent');
  }));

test('one recorded act per track: fulfilment follows the money, and no act moves two tracks', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);
    const transaction = buildTransaction();
    assert.equal((await pay(call, transaction)).status, 201);
    assert.equal((await move(call, buildPaidOrder(), transaction)).status, 200);

    // Fulfilment begins, one track, no transaction riding it.
    const started = buildPaidOrder({ fulfilment_status: 'in_progress', status_changed_at: '2026-12-02T18:30:00.000Z' });
    assert.equal((await move(call, started)).status, 200);
    assert.equal((await readOrder(call)).body.order.fulfilment_status, 'in_progress');

    // A payment that rides a fulfilment update pays no track.
    const withMoney = buildPaidOrder({ fulfilment_status: 'delivered', status_changed_at: '2026-12-03T12:00:00.000Z' });
    const bad = await move(call, withMoney, transaction);
    assert.ok(refused(bad.status));
    assert.match(JSON.stringify(bad.body), /order_update_malformed/);

    // Two tracks moving at once is two acts recorded as one.
    const twoTracks = buildPaidOrder({
      order_status: 'cancelled', fulfilment_status: 'delivered', status_changed_at: '2026-12-03T12:00:00.000Z',
    });
    const both = await move(call, twoTracks);
    assert.ok(refused(both.status));
    assert.match(JSON.stringify(both.body), /order_update_malformed/);

    // The delivered act itself still lands, and revenue is unchanged.
    const delivered = buildPaidOrder({ fulfilment_status: 'delivered', status_changed_at: '2026-12-03T12:00:00.000Z' });
    assert.equal((await move(call, delivered)).status, 200);
    assert.equal((await readOrder(call)).body.order.fulfilment_status, 'delivered');
    assert.equal((await revenue(call)).body.revenue_usd, buildOrder().accepted_price_usd);
  }));

test('a request or consultation is tracked but never counted as revenue', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    for (const consultation of [
      buildConsultation({ status: 'requested', scheduled_for: null, status_at: '2026-12-02T15:45:00.000Z' }),
      buildConsultation({ status: 'scheduled', scheduled_for: '2026-12-02T17:00:00.000Z', status_at: '2026-12-02T16:00:00.000Z' }),
      buildConsultation(),
    ]) {
      const response = await call('POST', ROUTES.consultations, { token: TOKENS.admin, body: { consultation } });
      assert.ok(ok(response.status), JSON.stringify(response.body));
    }
    const report = await revenue(call);
    assert.equal(report.body.paid_orders, 0);
    assert.equal(report.body.revenue_usd, 0);
    assert.equal(report.body.intent_requests, 1);
    assert.equal(report.body.consultations, 1, 'three snapshots, one tracked talk');

    // A mid-life paid snapshot is not a birth.
    const midLife = await acceptOrder(call, buildPaidOrder());
    assert.ok(refused(midLife.status));
    assert.match(JSON.stringify(midLife.body), /service_order_malformed/);
    assert.equal((await revenue(call)).body.revenue_usd, 0);
  }));

test('a payment nobody named is not a payment; unauthenticated, ingest and cross-tenant callers cannot pay', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);

    const unnamed = await pay(call, buildTransaction({ recorded_by: '' }));
    assert.ok(refused(unnamed.status));
    assert.match(JSON.stringify(unnamed.body), /payment_transaction_malformed/);

    const shapeless = await move(call, buildPaidOrder(), { not: 'a transaction' });
    assert.ok(refused(shapeless.status));
    assert.match(JSON.stringify(shapeless.body), /payment_transaction_malformed/);

    const anonymous = await call('POST', ROUTES.payments, { body: { transaction: buildTransaction() } });
    assert.equal(anonymous.status, 401);
    const anonymousTransition = await call('POST', ROUTES.orderTransitions, { body: { order: buildPaidOrder() } });
    assert.equal(anonymousTransition.status, 401);
    assert.equal((await call('GET', ROUTES.revenue)).status, 401);
    assert.equal((await call('GET', ROUTES.order(buildOrder().order_id))).status, 401);

    assert.equal((await pay(call, buildTransaction(), TOKENS.ingest)).status, 403, 'ingest tokens cannot record money');
    assert.equal((await acceptOrder(call, buildOrder(), TOKENS.ingest)).status, 403);

    const crossTenant = await pay(call, buildTransaction(), TOKENS.otherAdmin);
    assert.ok(refused(crossTenant.status), `workspace B cannot record workspace A money: ${crossTenant.status}`);
    const crossTransition = await move(call, buildPaidOrder(), buildTransaction(), TOKENS.otherAdmin);
    assert.ok(refused(crossTransition.status));

    assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
    assert.equal((await revenue(call)).body.paid_orders, 0);
  }));

test('stale or substituted payment evidence never moves the reported paid instant', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);
    const transaction = buildTransaction();
    assert.equal((await pay(call, transaction)).status, 201);
    assert.equal((await move(call, buildPaidOrder(), transaction)).status, 200);

    // A doctored copy under the frozen id cannot overwrite the record.
    const doctored = await pay(call, buildTransaction({ paid_at: '2026-12-02T18:19:59.000Z' }));
    assert.ok(refused(doctored.status), 'a different body under a recorded id is a conflict');
    assert.match(JSON.stringify(doctored.body), /payment_transaction_mismatch/);
    assert.equal((await readOrder(call)).body.order.paid_at, PAID_AT);

    // A second payment act on the paid order is refused and changes nothing.
    assert.ok(refused((await move(call, buildPaidOrder(), transaction)).status));
    assert.equal((await readOrder(call)).body.order.paid_at, PAID_AT);
    assert.equal((await readOrder(call)).body.order.paid_transaction_ref, transaction.transaction_id);

    // A later price row, even one effective at the accepted instant, cannot
    // unpay an order already accepted.
    for (const row of buildRepricedHistory().slice(-1)) {
      assert.ok(ok((await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } })).status));
    }
    const order = await readOrder(call);
    assert.equal(order.body.order.payment_status, 'paid');
    assert.equal(order.body.order.paid_at, PAID_AT);
    assert.equal((await revenue(call)).body.revenue_usd, buildOrder().accepted_price_usd);
  }));

test('a typed-in price is never born and its matching transaction is never money', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    const typed = buildOrder({ order_id: `ord_${'1'.repeat(20)}`, accepted_price_usd: 1, pricing_config_version: 'pricing-typed-in' });
    const birth = await acceptOrder(call, typed);
    assert.ok(refused(birth.status));
    assert.match(JSON.stringify(birth.body), /price_not_in_history/);
    assert.equal((await readOrder(call, typed.order_id)).status, 404, 'no order is born');

    // A matching $1 transaction is still no payment: the offer never existed.
    const typedTransaction = buildTransaction({
      transaction_id: `txn_${'1'.repeat(20)}`, order_id: typed.order_id, amount_usd: 1,
    });
    assert.equal((await pay(call, typedTransaction)).status, 201);
    const typedPaid = buildPaidOrder({
      order_id: typed.order_id, accepted_price_usd: 1, pricing_config_version: 'pricing-typed-in',
      paid_transaction_ref: typedTransaction.transaction_id,
    });
    // No order was born, so the money path finds nothing to pay: the typed-in
    // offer cannot be reached by a matching transaction.
    assert.equal((await move(call, typedPaid, typedTransaction)).status, 404);
    assert.equal((await revenue(call)).body.revenue_usd, 0);
  }));

test('partial or mismatched payments leave no paid state and no revenue', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);

    const refuseOnTransition = async (transaction, order, code) => {
      const recorded = await pay(call, transaction);
      if (ok(recorded.status)) {
        const response = await move(call, order, transaction);
        assert.ok(refused(response.status));
        assert.match(JSON.stringify(response.body), new RegExp(code));
      } else {
        assert.match(JSON.stringify(recorded.body), new RegExp(code));
      }
      assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
    };

    await refuseOnTransition(
      buildTransaction({ transaction_id: `txn_${'a'.repeat(20)}`, amount_usd: buildOrder().accepted_price_usd + 1 }),
      buildPaidOrder({ paid_transaction_ref: `txn_${'a'.repeat(20)}` }),
      'payment_amount_mismatch',
    );
    await refuseOnTransition(
      buildTransaction({ transaction_id: `txn_${'b'.repeat(20)}`, order_id: `ord_${'2'.repeat(20)}` }),
      buildPaidOrder({ paid_transaction_ref: `txn_${'b'.repeat(20)}` }),
      'payment_order_mismatch',
    );
    const beforeAcceptance = '2026-12-02T17:59:59.000Z';
    await refuseOnTransition(
      buildTransaction({ transaction_id: `txn_${'c'.repeat(20)}`, paid_at: beforeAcceptance }),
      buildPaidOrder({ paid_transaction_ref: `txn_${'c'.repeat(20)}`, paid_at: beforeAcceptance }),
      'payment_before_acceptance',
    );

    assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
    assert.equal((await revenue(call)).body.paid_orders, 0);
    assert.equal((await revenue(call)).body.revenue_usd, 0);
  }));

test('an altered copy of the recorded transaction refuses on the unpaid -> paid act', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);
    const transaction = buildTransaction();
    assert.equal((await pay(call, transaction)).status, 201);

    const alterations = [
      [buildTransaction({ reference: 'altered-reference-0001' }), buildPaidOrder()],
      [buildTransaction({ recorded_by: 'Eve Impostor' }), buildPaidOrder()],
      [
        buildTransaction({ paid_at: '2026-12-02T18:19:59.000Z' }),
        buildPaidOrder({ paid_at: '2026-12-02T18:19:59.000Z' }),
      ],
    ];
    for (const [altered, order] of alterations) {
      const response = await move(call, order, altered);
      assert.ok(refused(response.status));
      assert.match(JSON.stringify(response.body), /payment_transaction_mismatch/);
      assert.equal((await readOrder(call)).body.order.paid_at, null);
      assert.equal((await revenue(call)).body.revenue_usd, 0);
    }

    // The refusals poisoned nothing.
    assert.equal((await move(call, buildPaidOrder(), transaction)).status, 200);
    assert.equal((await readOrder(call)).body.order.paid_at, PAID_AT);
    assert.equal((await revenue(call)).body.paid_orders, 1);
  }));

test('no checkout-shaped field or reference is accepted anywhere on the money path', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);

    const urlReference = await pay(call, buildTransaction({ reference: 'https://checkout.example.invalid/session/123' }));
    assert.ok(refused(urlReference.status));
    assert.match(JSON.stringify(urlReference.body), /payment_reference_is_url/);

    const providerField = await pay(call, buildTransaction({ provider: 'stripe' }));
    assert.ok(refused(providerField.status));
    assert.match(JSON.stringify(providerField.body), /payment_transaction_overprivileged/);

    const checkoutOrder = await acceptOrder(call, buildOrder({
      order_id: `ord_${'3'.repeat(20)}`, checkout_url: 'https://checkout.example.invalid/session/123',
    }));
    assert.ok(refused(checkoutOrder.status));
    assert.match(JSON.stringify(checkoutOrder.body), /service_order_overprivileged/);

    const body = (await readOrder(call)).body;
    assert.deepEqual(checkoutShapedKeys(body), []);
    assert.deepEqual(checkoutShapedKeys((await revenue(call)).body), []);
    assert.equal(body.order.payment_status, 'unpaid');
  }));

test('duplicate and concurrent payment retries leave exactly one paid order and one revenue row', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);
    const transaction = buildTransaction();

    assert.equal((await pay(call, transaction)).status, 201);
    const replay = await pay(call, transaction);
    assert.ok(ok(replay.status) || replay.status === 409, 'a replay is idempotent or a conflict');
    assert.equal(replay.body.transaction.transaction_id, transaction.transaction_id);

    const [first, second] = await Promise.all([
      move(call, buildPaidOrder(), transaction),
      move(call, buildPaidOrder(), transaction),
    ]);
    assert.equal([first, second].filter((response) => response.status === 200).length, 1,
      'exactly one concurrent act marks the order paid');
    assert.ok(refused(first.status) || refused(second.status));

    const order = await readOrder(call);
    assert.equal(order.body.order.payment_status, 'paid');
    assert.equal(order.body.order.paid_transaction_ref, transaction.transaction_id);
    assert.equal((await revenue(call)).body.paid_orders, 1, 'one order, one revenue row');
    assert.equal((await revenue(call)).body.revenue_usd, buildOrder().accepted_price_usd);
  }));

test('another workspace sees nothing: no order, no revenue, no cohort of intent', () =>
  withManualOrdersApi(async ({ call }) => {
    await seedWorld(call);
    assert.equal((await acceptOrder(call)).status, 201);
    assert.equal((await pay(call, buildTransaction())).status, 201);

    assert.equal((await readOrder(call, buildOrder().order_id, TOKENS.otherAdmin)).status, 404);
    const report = await revenue(call, TOKENS.otherAdmin);
    assert.equal(report.status, 200);
    assert.equal(report.body.paid_orders, 0);
    assert.equal(report.body.revenue_usd, 0);
    assert.equal(report.body.intent_requests, 0, 'another tenant’s intent is not read');
  }));

test('the acceptance gate refuses references it cannot resolve or attribute', async () => {
  await withManualOrdersApi(async ({ call }) => {
    // Canonical history, but the order names a request nobody recorded.
    for (const row of buildPriceHistory()) {
      assert.ok(ok((await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } })).status));
    }
    const unknownRequest = await acceptOrder(call, buildOrder());
    assert.ok(refused(unknownRequest.status));
    assert.match(JSON.stringify(unknownRequest.body), /order_reference_unresolved/);
  }, { claims: ONE_CLAIM });

  await withManualOrdersApi(async ({ call }) => {
    // The request exists; the workspace's claim log names nothing.
    for (const row of buildPriceHistory()) {
      assert.ok(ok((await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } })).status));
    }
    const request = buildServiceRequest();
    assert.ok(ok((await call('POST', ROUTES.serviceRequests, { token: TOKENS.admin, body: { request } })).status));
    const unknownClaim = await acceptOrder(call);
    assert.ok(refused(unknownClaim.status));
    assert.match(JSON.stringify(unknownClaim.body), /order_reference_unresolved/);
  }, { claims: () => [] });

  await withManualOrdersApi(async ({ call }) => {
    // A request for another lead never attributes this order.
    for (const row of buildPriceHistory()) {
      assert.ok(ok((await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } })).status));
    }
    const foreignRequest = buildServiceRequest({ request_id: `srq_${'9'.repeat(20)}`, lead_ref: 'mi:other lead:rye' });
    assert.ok(ok((await call('POST', ROUTES.serviceRequests, { token: TOKENS.admin, body: { request: foreignRequest } })).status));
    const mismatched = await acceptOrder(call, buildOrder({ request_ref: foreignRequest.request_id }));
    assert.ok(refused(mismatched.status));
    assert.match(JSON.stringify(mismatched.body), /order_reference_unresolved/);
  }, { claims: ONE_CLAIM });
});

test('the declared surface is admin-only, and registration requires the scaffold edge', () => {
  const seen = [];
  const store = registerManualOrderRoutes({
    add: (method, path) => seen.push({ method, path }),
    scoped: (scope) => { assert.equal(scope, 'admin'); return () => {}; },
    withJson: (fn) => fn,
    db: { exec() {}, prepare: () => ({ get: () => undefined, all: () => [] }) },
    claims: () => [],
  });
  assert.equal(typeof store.appendPriceRow, 'function');
  assert.deepEqual(
    seen,
    MANUAL_ORDER_ROUTES.map(({ method, path }) => ({ method, path })),
    'every route is declared and registered once',
  );
  assert.deepEqual(new Set(seen.map(({ path }) => path)), new Set(Object.values(MANUAL_ORDER_PATHS)));
  assert.throws(() => registerManualOrderRoutes({ db: {} }), /scaffold edge/);
});
