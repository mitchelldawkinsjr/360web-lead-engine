// AC-001 acceptance tests — the paid state over the orders HTTP surface
// (M5, workstream F, verification-first).
//
// Acceptance line (milestone M5): "a paid state is reachable only through a
// named-operator payment transaction, and intent never counts as revenue."
//
// These tests are written ahead of the orders feature. Every test carries a
// `skip` option naming what it waits for; the implementing stream removes the
// option when the routes exist. The behavior under test is contract data:
// docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §1–§6. The declared
// route surface and request bodies are listed in `test/m5/README.md`; adjust
// them there first if the landed surface differs, then enable.
//
// The store is the live SQLite file the API opens (ADR 0006), never an
// in-memory stub of the API's own behavior. The expected values come from the
// frozen orders fixture, not from the code under test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TOKENS, withApi } from '../helpers.mjs';
import {
  ACCEPTED_AT,
  OPERATOR_DANA,
  PAID_AT,
  PAID_ACT_AT,
  RECORDED_AT,
  ROUTES,
  buildClaim,
  buildConsultation,
  buildOrder,
  buildPaidOrder,
  buildPriceHistory,
  buildRepricedHistory,
  buildServiceRequest,
  buildTransaction,
  checkoutShapedKeys,
} from '../../../../tests/helpers/m5-fixture.mjs';

const SKIP_ORDERS =
  'AC-001 awaits the M5 orders feature: the authenticated orders/payment/revenue routes and '
  + 'the SQLite order, transaction and price-history tables are not implemented yet. '
  + 'Enable by removing this skip once the surface in test/m5/README.md exists; adjust the '
  + 'declared surface there first if it differs.';

const okStatus = (status) => status === 200 || status === 201;
const refusalStatus = (status) => status === 400 || status === 403 || status === 404 || status === 409 || status === 422;

function withOrderApi(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-orders-'));
  const databasePath = path.join(dir, 'store.sqlite');
  return withApi(run, { databasePath }).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

async function seedOrderWorld(call) {
  const claim = buildClaim();
  const claimResponse = await call('POST', ROUTES.claims, {
    token: TOKENS.admin,
    body: { claim },
  });
  assert.ok(okStatus(claimResponse.status), `claim seed failed: ${JSON.stringify(claimResponse.body)}`);

  for (const row of buildPriceHistory()) {
    const priceResponse = await call('POST', ROUTES.pricingHistory, {
      token: TOKENS.admin,
      body: { row },
    });
    assert.ok(okStatus(priceResponse.status), `price-history seed failed: ${JSON.stringify(priceResponse.body)}`);
  }

  const request = buildServiceRequest();
  const requestResponse = await call('POST', ROUTES.serviceRequests, {
    token: TOKENS.admin,
    body: { request },
  });
  assert.ok(okStatus(requestResponse.status), `service-request seed failed: ${JSON.stringify(requestResponse.body)}`);

  return { claim, request };
}

async function acceptOrder(call, order = buildOrder(), token = TOKENS.admin) {
  return call('POST', ROUTES.orders, { token, body: { order } });
}

async function readOrder(call, orderId = buildOrder().order_id, token = TOKENS.admin) {
  return call('GET', ROUTES.order(orderId), { token });
}

async function recordTransaction(call, transaction = buildTransaction(), token = TOKENS.admin) {
  return call('POST', ROUTES.payments, { token, body: { transaction } });
}

async function transitionOrder(call, order, transaction, token = TOKENS.admin) {
  return call('POST', ROUTES.orderTransitions, {
    token,
    body: { order, ...(transaction === undefined ? {} : { transaction }) },
  });
}

async function revenue(call, token = TOKENS.admin) {
  return call('GET', ROUTES.revenue, { token });
}

const paidOrdersOf = (body) => body.paid_orders ?? body.paid_order_count ?? body.revenue?.paid_orders ?? 0;
const revenueUsdOf = (body) => body.revenue_usd ?? body.revenue?.observed_usd ?? body.revenue?.total_usd ?? 0;
const intentRequestsOf = (body) => body.intent_requests ?? body.intents?.requests ?? body.service_requests ?? 0;

test('AC-001: a paid state is reachable only through a named-operator payment transaction', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    assert.ok(okStatus((await acceptOrder(call)).status), 'the acceptance gate births the unpaid order');

    let order = await readOrder(call);
    assert.equal(order.status, 200, JSON.stringify(order.body));
    assert.equal(order.body.order.payment_status, 'unpaid');
    assert.equal(order.body.order.paid_transaction_ref, null);
    assert.equal(order.body.order.paid_at, null);

    let report = await revenue(call);
    assert.equal(report.status, 200);
    assert.equal(paidOrdersOf(report.body), 0, 'an accepted order is not revenue');
    assert.equal(revenueUsdOf(report.body), 0);
    assert.equal(intentRequestsOf(report.body), 1, 'the service request is tracked as intent');

    // Intent alone can never move the payment track.
    const withoutTransaction = await transitionOrder(call, buildPaidOrder());
    assert.ok(refusalStatus(withoutTransaction.status), `expected refusal, got ${withoutTransaction.status}`);
    assert.match(JSON.stringify(withoutTransaction.body), /order_not_paid|service_order_malformed/);

    order = await readOrder(call);
    assert.equal(order.body.order.payment_status, 'unpaid');
    assert.equal(paidOrdersOf((await revenue(call)).body), 0);

    // The named operator records the out-of-band payment; only then does the
    // order follow it.
    const transaction = buildTransaction();
    const payment = await recordTransaction(call, transaction);
    assert.ok(okStatus(payment.status), `payment record failed: ${JSON.stringify(payment.body)}`);
    assert.equal(payment.body.transaction.recorded_by, OPERATOR_DANA, 'manual means a named human recorded it');

    const paid = await transitionOrder(call, buildPaidOrder(), transaction);
    assert.equal(paid.status, 200, `paid transition failed: ${JSON.stringify(paid.body)}`);

    order = await readOrder(call);
    assert.equal(order.body.order.payment_status, 'paid');
    assert.equal(order.body.order.paid_transaction_ref, transaction.transaction_id);
    assert.equal(order.body.order.paid_at, PAID_AT, 'the actual paid moment is frozen on the order');
    assert.notEqual(order.body.order.paid_at, RECORDED_AT, 'the operator entry is a different instant');
    assert.notEqual(order.body.order.paid_at, ACCEPTED_AT);
    assert.notEqual(order.body.order.paid_at, PAID_ACT_AT);
    assert.deepEqual(checkoutShapedKeys(order.body), [], 'no checkout-shaped field rides the order');

    report = await revenue(call);
    assert.equal(paidOrdersOf(report.body), 1);
    assert.equal(revenueUsdOf(report.body), buildOrder().accepted_price_usd);
    assert.equal(intentRequestsOf(report.body), 1, 'the intent is still intent, never counted as revenue');
  }));

test('AC-001: a service request or consultation is tracked but never counted as revenue', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    const consultation = await call('POST', ROUTES.consultations, {
      token: TOKENS.admin,
      body: { consultation: buildConsultation() },
    });
    assert.ok(okStatus(consultation.status), JSON.stringify(consultation.body));

    const report = await revenue(call);
    assert.equal(report.status, 200);
    assert.equal(paidOrdersOf(report.body), 0);
    assert.equal(revenueUsdOf(report.body), 0);
    assert.equal(intentRequestsOf(report.body), 1);

    // A paid-shaped order snapshot without a transaction is refused; the
    // intent record has no field money could ride.
    const refused = await acceptOrder(call, buildPaidOrder());
    assert.ok(refusalStatus(refused.status), `a mid-life snapshot is not a birth: ${refused.status}`);
    assert.match(JSON.stringify(refused.body), /service_order_malformed|order_not_paid/);
    assert.equal(paidOrdersOf((await revenue(call)).body), 0);
  }));

test('AC-001: a payment nobody named is not a payment, and an unauthenticated or cross-tenant caller cannot pay', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    assert.ok(okStatus((await acceptOrder(call)).status));

    const unnamed = await recordTransaction(call, buildTransaction({ recorded_by: '' }));
    assert.ok(refusalStatus(unnamed.status), 'a blank operator is refused');
    assert.match(JSON.stringify(unnamed.body), /payment_transaction_malformed|recorded_by/);

    const anonymous = await call('POST', ROUTES.payments, { body: { transaction: buildTransaction() } });
    assert.equal(anonymous.status, 401, 'payments are an authenticated operator act');

    const ingestScoped = await recordTransaction(call, buildTransaction(), TOKENS.ingest);
    assert.equal(ingestScoped.status, 403, 'ingest tokens cannot record money');

    const crossTenant = await recordTransaction(call, buildTransaction(), TOKENS.otherAdmin);
    assert.ok(refusalStatus(crossTenant.status), 'workspace B cannot record workspace A money');
    assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');

    const crossTenantTransition = await transitionOrder(call, buildPaidOrder(), buildTransaction(), TOKENS.otherAdmin);
    assert.ok(refusalStatus(crossTenantTransition.status));
    assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
    assert.equal(paidOrdersOf((await revenue(call)).body), 0);
  }));

// A refusal asserts the one guard under test: no catch-all alternatives.
function assertRefusedWith(response, code, message) {
  assert.ok(refusalStatus(response.status), `${message}: expected a refusal, got ${response.status}`);
  assert.match(JSON.stringify(response.body), new RegExp(`"${code}"|${code}`), message);
}

test('AC-001: transition to paid with an unrecorded transaction_id is refused and payment_status stays unpaid', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    assert.ok(okStatus((await acceptOrder(call)).status));
    const transaction = buildTransaction();

    // The server resolves the transaction from its own log, never from the
    // request body: a valid, canonical transaction that was never recorded
    // through POST /v1/orders/payments pays nothing.
    const unrecorded = await transitionOrder(call, buildPaidOrder(), transaction);
    assertRefusedWith(unrecorded, 'order_not_paid', 'an unrecorded transaction cannot mark an order paid');
    assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
    assert.equal(paidOrdersOf((await revenue(call)).body), 0);
    assert.equal(revenueUsdOf((await revenue(call)).body), 0);

    // Once the genuine transaction is recorded, an altered copy under the
    // same id (different reference, operator, or actual paid moment) is not
    // the recorded money and is refused; the body is never trusted.
    assert.ok(okStatus((await recordTransaction(call, transaction)).status));
    const alterations = [
      [buildTransaction({ reference: 'altered-reference-0001' }), buildPaidOrder()],
      [buildTransaction({ recorded_by: 'Eve Impostor' }), buildPaidOrder()],
      [
        buildTransaction({ paid_at: '2026-12-02T18:19:59.000Z' }),
        buildPaidOrder({ paid_at: '2026-12-02T18:19:59.000Z' }),
      ],
    ];
    for (const [altered, order] of alterations) {
      const refused = await transitionOrder(call, order, altered);
      assertRefusedWith(refused, 'payment_transaction_mismatch', 'an altered copy of a recorded transaction');
      assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
      assert.equal((await readOrder(call)).body.order.paid_at, null);
      assert.equal(paidOrdersOf((await revenue(call)).body), 0);
    }

    // The refusals poisoned nothing: the genuine recorded transaction still pays.
    const paid = await transitionOrder(call, buildPaidOrder(), transaction);
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal((await readOrder(call)).body.order.paid_at, PAID_AT);
    assert.equal(paidOrdersOf((await revenue(call)).body), 1);
  }));

test('AC-001: stale, substituted or doctored payment evidence never moves the reported paid instant', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    assert.ok(okStatus((await acceptOrder(call)).status));
    const transaction = buildTransaction();
    assert.ok(okStatus((await recordTransaction(call, transaction)).status));
    assert.equal((await transitionOrder(call, buildPaidOrder(), transaction)).status, 200);

    // A doctored copy under the frozen id cannot overwrite the recorded
    // one: re-recording a different body under the same id is refused, not
    // idempotently accepted.
    const doctored = buildTransaction({ paid_at: '2026-12-02T18:19:59.000Z' });
    const doctoredResponse = await recordTransaction(call, doctored);
    assert.ok(refusalStatus(doctoredResponse.status),
      `a different body under a recorded id is a conflict, got ${doctoredResponse.status}`);
    let order = await readOrder(call);
    assert.equal(order.body.order.paid_at, PAID_AT, 'the reported instant never moves');
    assert.equal(paidOrdersOf((await revenue(call)).body), 1);

    // A second payment act on the already-paid order is refused and leaves
    // the paid snapshot exactly as it was. (Which guard fires is covered
    // below, on the unpaid -> paid transition, where the substitution guard
    // is actually reached.)
    const badTransition = await transitionOrder(call, buildPaidOrder(), transaction);
    assert.ok(refusalStatus(badTransition.status), 'a paid order cannot be marked paid a second time');
    order = await readOrder(call);
    assert.equal(order.body.order.paid_at, PAID_AT);
    assert.equal(order.body.order.paid_transaction_ref, transaction.transaction_id);

    // A later price row (even one effective at the accepted instant) cannot
    // unpay an order already accepted; history is append-only.
    for (const row of buildRepricedHistory().slice(-1)) {
      const appended = await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } });
      assert.ok(okStatus(appended.status), JSON.stringify(appended.body));
    }
    order = await readOrder(call);
    assert.equal(order.body.order.payment_status, 'paid');
    assert.equal(order.body.order.paid_at, PAID_AT);
    assert.equal(revenueUsdOf((await revenue(call)).body), buildOrder().accepted_price_usd);
  }));

test('AC-001: a typed-in price is never born, even with a matching transaction', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    const typedInOrder = buildOrder({
      order_id: `ord_${'1'.repeat(20)}`,
      accepted_price_usd: 1,
      pricing_config_version: 'pricing-typed-in',
    });
    const birth = await acceptOrder(call, typedInOrder);
    assert.ok(refusalStatus(birth.status), `a typed-in price must refuse: ${birth.status}`);
    assert.match(JSON.stringify(birth.body), /price_not_in_history/);
    assert.equal((await readOrder(call, typedInOrder.order_id)).status, 404, 'no order is born');
    assert.equal(paidOrdersOf((await revenue(call)).body), 0);
  }));

test('AC-001: duplicate and concurrent payment retries leave exactly one durable payment and one revenue row', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    assert.ok(okStatus((await acceptOrder(call)).status));
    const transaction = buildTransaction();

    assert.ok(okStatus((await recordTransaction(call, transaction)).status));
    const replay = await recordTransaction(call, transaction);
    assert.ok(okStatus(replay.status) || replay.status === 409, 'a replay is idempotent or a conflict');

    const [first, second] = await Promise.all([
      transitionOrder(call, buildPaidOrder(), transaction),
      transitionOrder(call, buildPaidOrder(), transaction),
    ]);
    const successes = [first, second].filter((response) => response.status === 200);
    assert.equal(successes.length, 1, 'exactly one concurrent act marks the order paid');
    assert.ok(refusalStatus(first.status) || refusalStatus(second.status), 'the loser is a conflict, not a second payment');

    const order = await readOrder(call);
    assert.equal(order.body.order.payment_status, 'paid');
    assert.equal(order.body.order.paid_transaction_ref, transaction.transaction_id);
    assert.equal(paidOrdersOf((await revenue(call)).body), 1, 'one order, one revenue row');
    assert.equal(revenueUsdOf((await revenue(call)).body), buildOrder().accepted_price_usd);
  }));

test('AC-001: a partial or mismatched payment leaves no paid state and no revenue', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    assert.ok(okStatus((await acceptOrder(call)).status));

    // Each mismatched transaction is recorded first (the transition reads
    // the server's own log, so an unrecorded one would only prove the
    // not-recorded refusal). A record that is itself refused on the same
    // ground is equally fine; what must never happen is a paid state.
    const refuseOnTransition = async (transaction, order, code, message) => {
      const recorded = await recordTransaction(call, transaction);
      if (okStatus(recorded.status)) {
        assertRefusedWith(await transitionOrder(call, order, transaction), code, message);
      } else {
        assertRefusedWith(recorded, code, `${message} (refused at record)`);
      }
      assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
    };

    await refuseOnTransition(
      buildTransaction({ transaction_id: 'txn_a1a1a1a1a1a1a1a1a1a1', amount_usd: buildOrder().accepted_price_usd + 1 }),
      buildPaidOrder({ paid_transaction_ref: 'txn_a1a1a1a1a1a1a1a1a1a1' }),
      'payment_amount_mismatch', 'an amount mismatch refuses');

    await refuseOnTransition(
      buildTransaction({ transaction_id: 'txn_b2b2b2b2b2b2b2b2b2b2', order_id: `ord_${'2'.repeat(20)}` }),
      buildPaidOrder({ paid_transaction_ref: 'txn_b2b2b2b2b2b2b2b2b2b2' }),
      'payment_order_mismatch', 'another order’s transaction refuses');

    const beforeAcceptance = '2026-12-02T17:59:59.000Z';
    await refuseOnTransition(
      buildTransaction({ transaction_id: 'txn_c3c3c3c3c3c3c3c3c3c3', paid_at: beforeAcceptance }),
      buildPaidOrder({ paid_transaction_ref: 'txn_c3c3c3c3c3c3c3c3c3c3', paid_at: beforeAcceptance }),
      'payment_before_acceptance', 'money before acceptance refuses');

    assert.equal((await readOrder(call)).body.order.payment_status, 'unpaid');
    assert.equal(paidOrdersOf((await revenue(call)).body), 0);
    assert.equal(revenueUsdOf((await revenue(call)).body), 0);
  }));

test('AC-001: no checkout-shaped field or reference is accepted anywhere on the money path', { skip: SKIP_ORDERS }, () =>
  withOrderApi(async ({ call }) => {
    await seedOrderWorld(call);
    assert.ok(okStatus((await acceptOrder(call)).status));

    const urlReference = await recordTransaction(call, buildTransaction({
      reference: 'https://checkout.example.invalid/session/123',
    }));
    assert.ok(refusalStatus(urlReference.status));
    assert.match(JSON.stringify(urlReference.body), /payment_reference_is_url/);

    const providerField = await recordTransaction(call, buildTransaction({ provider: 'stripe' }));
    assert.ok(refusalStatus(providerField.status));
    assert.match(JSON.stringify(providerField.body), /payment_transaction_overprivileged/);

    const checkoutOrder = await acceptOrder(call, buildOrder({
      order_id: `ord_${'3'.repeat(20)}`,
      checkout_url: 'https://checkout.example.invalid/session/123',
    }));
    assert.ok(refusalStatus(checkoutOrder.status));
    assert.match(JSON.stringify(checkoutOrder.body), /service_order_overprivileged/);

    const body = (await readOrder(call)).body;
    assert.deepEqual(checkoutShapedKeys(body), []);
    assert.equal(body.order.payment_status, 'unpaid');
  }));
