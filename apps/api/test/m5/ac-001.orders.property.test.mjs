// AC-001 acceptance foundation — pure service-order rules (M5, workstream F).
//
// Acceptance line (milestone M5): "a paid state is reachable only through a
// named-operator payment transaction, and intent never counts as revenue."
//
// The runtime face of that line is exercised over HTTP by
// `ac-001.orders.test.mjs` once the orders routes land. This file runs today
// over the already-frozen pure rules in `src/orders/orders-rules.mjs`, so the
// foundation cannot rot while the routes are being built. The expected root
// is the orders fixture's own projection table, never a value re-derived by
// the code under test.
//
// The rules are pure; there is no clock, no randomness and no store here. A
// green run says nothing about a live payment, a real operator or a checkout
// (there is none): it proves the invariants the HTTP suite will rely on.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  acceptServiceOrder,
  checkConsultationTransition,
  checkOrderUpdate,
  checkPriceHistory,
  checkServiceOfferPrice,
  projectServicePurchase,
  recordConsultation,
  recordPaymentTransaction,
  recordServiceOrder,
  recordServiceRequest,
} from '../../../../src/orders/orders-rules.mjs';
import {
  ACCEPTED_AT,
  PAID_AT,
  RECORDED_AT,
  buildAcceptanceRecords,
  buildConsultation,
  buildOrder,
  buildPaidOrder,
  buildPriceHistory,
  buildRepricedHistory,
  buildServiceRequest,
  buildTransaction,
  canonicalPurchaseRoot,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';

const HISTORY = buildPriceHistory();
const RECORDS = buildAcceptanceRecords();
const FORBIDDEN_FIELDS = [
  'price_usd', 'amount_usd', 'payment', 'payment_total', 'checkout_url',
  'checkout_id', 'provider', 'provider_token', 'card_number', 'cvv',
  'client_secret', 'payment_url', 'charge_id',
];

const iso = (ms) => new Date(ms).toISOString();
const shift = (instant, deltaMs) => iso(Date.parse(instant) + deltaMs);

test('AC-001: the canonical paid order projects the frozen purchase root from the paid moment, never the entry', () => {
  const result = projectServicePurchase(buildPaidOrder(), buildTransaction(), HISTORY);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.root, canonicalPurchaseRoot());
  assert.equal(result.root.purchased_at, PAID_AT);
  assert.notEqual(result.root.purchased_at, RECORDED_AT, 'the operator entry is the audit instant, not the purchase');
  assert.notEqual(result.root.purchased_at, ACCEPTED_AT, 'acceptance is not payment');
  assert.equal(result.root.workspace_id, buildPaidOrder().workspace_id);
  assert.equal(result.root.claim_ref, buildPaidOrder().claim_ref);
});

test('AC-001: an unpaid order projects nothing, however valid its intent side', () => {
  const result = projectServicePurchase(buildOrder(), buildTransaction(), HISTORY);
  assert.deepEqual(result, { ok: false, refusal: 'order_not_paid' });
});

test('AC-001 (property): moving the paid moment or substituting the transaction never changes the reported purchase instant', () => {
  forAll(
    'AC-001: a doctored paid moment under the frozen id refuses',
    { seed: 20261213, cases: 120 },
    [gen.int(1, 119000), gen.bool()],
    (delta, earlier) => {
      const doctored = buildTransaction({ paid_at: shift(PAID_AT, (earlier ? -1 : 1) * delta) });
      const result = projectServicePurchase(buildPaidOrder(), doctored, HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'payment_transaction_mismatch');
    },
  );

  forAll(
    'AC-001: a substituted transaction id refuses',
    { seed: 20261214, cases: 80 },
    [gen.hex({ length: 20 })],
    (hex) => {
      const substituted = buildTransaction({ transaction_id: `txn_${hex}` });
      assert.notEqual(substituted.transaction_id, buildPaidOrder().paid_transaction_ref);
      const result = projectServicePurchase(buildPaidOrder(), substituted, HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'payment_transaction_mismatch');
    },
  );

  forAll(
    'AC-001: shifting the order snapshot paid_at under the frozen transaction refuses',
    { seed: 20261215, cases: 80 },
    [gen.int(1, 119000), gen.bool()],
    (delta, earlier) => {
      const shiftedOrder = buildPaidOrder({ paid_at: shift(PAID_AT, (earlier ? -1 : 1) * delta) });
      const result = projectServicePurchase(shiftedOrder, buildTransaction(), HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'payment_transaction_mismatch');
    },
  );
});

test('AC-001 (property): intent records cannot carry a price, a payment or a checkout field', () => {
  const records = [
    ['service_request', buildServiceRequest, 'service_request_overprivileged'],
    ['consultation', buildConsultation, 'consultation_record_overprivileged'],
    ['service_order', buildOrder, 'service_order_overprivileged'],
    ['payment_transaction', buildTransaction, 'payment_transaction_overprivileged'],
  ];

  forAll(
    'AC-001: the allowlist is the whole record',
    { seed: 20261216, cases: 160 },
    [gen.pick(records, 'record kind'), gen.pick(FORBIDDEN_FIELDS, 'forbidden field'), gen.words({ minWords: 1, maxWords: 2 })],
    ([, build, refusal], field, value) => {
      const record = { ...build() };
      const key = field in record ? `${field}_extra` : field;
      record[key] = value;
      const checked = {
        service_request: recordServiceRequest,
        consultation: recordConsultation,
        service_order: recordServiceOrder,
        payment_transaction: recordPaymentTransaction,
      }[build === buildServiceRequest ? 'service_request'
        : build === buildConsultation ? 'consultation'
          : build === buildOrder ? 'service_order' : 'payment_transaction'](record);
      assert.equal(checked.ok, false);
      assert.equal(checked.refusal, refusal);
    },
  );
});

test('AC-001 (property): a payment transaction always names its human operator and never carries a checkout link', () => {
  forAll(
    'AC-001: a blank operator is not a payment',
    { seed: 20261217, cases: 60 },
    [gen.pick(['', ' ', '   ', '\t', '\n'], 'blank operator')],
    (recordedBy) => {
      const checked = recordPaymentTransaction(buildTransaction({ recorded_by: recordedBy }));
      assert.equal(checked.ok, false);
      assert.equal(checked.refusal, 'payment_transaction_malformed');
    },
  );

  forAll(
    'AC-001: a url-shaped reference refuses its own refusal',
    { seed: 20261218, cases: 80 },
    [gen.hex({ length: 12 }), gen.pick(['', ' ', '\t'], 'leading whitespace')],
    (hex, prefix) => {
      const checked = recordPaymentTransaction(buildTransaction({
        reference: `${prefix}https://checkout.example.invalid/${hex}`,
      }));
      assert.equal(checked.ok, false);
      assert.equal(checked.refusal, 'payment_reference_is_url');
    },
  );

  forAll(
    'AC-001: the money never moves after its own entry',
    { seed: 20261219, cases: 120 },
    [gen.int(1, 30 * 24 * 60 * 60 * 1000)],
    (delta) => {
      const checked = recordPaymentTransaction(buildTransaction({
        paid_at: shift(RECORDED_AT, delta),
      }));
      assert.equal(checked.ok, false);
      assert.equal(checked.refusal, 'payment_after_entry');
    },
  );
});

test('AC-001 (property): attribution is the workspace’s own price and version, never a typed-in price', () => {
  forAll(
    'AC-001: a price no row carried is never attributed',
    { seed: 20261220, cases: 120 },
    [gen.int(1, 200)],
    (price) => {
      if (price === buildOrder().accepted_price_usd) return;
      const result = checkServiceOfferPrice(buildOrder({ accepted_price_usd: price }), HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'price_not_in_history');
    },
  );

  forAll(
    'AC-001: a version no row carried is never attributed',
    { seed: 20261221, cases: 80 },
    [gen.letters({ min: 3, max: 12 })],
    (suffix) => {
      const version = `pricing-2026-12-${suffix}`;
      const result = checkServiceOfferPrice(buildOrder({ pricing_config_version: version }), HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'price_not_in_history');
    },
  );

  const foreign = HISTORY.map((row) => ({ ...row, workspace_id: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52' }));
  const foreignResult = checkServiceOfferPrice(buildOrder(), foreign);
  assert.equal(foreignResult.ok, false);
  assert.equal(foreignResult.refusal, 'price_not_in_history', 'another workspace cannot attribute this order');

  const ambiguous = [...HISTORY, { ...HISTORY[0] }];
  const ambiguousResult = checkPriceHistory(ambiguous);
  assert.equal(ambiguousResult.ok, false);
  assert.equal(ambiguousResult.refusal, 'price_history_conflict');

  const beforeAnyRow = buildOrder({ accepted_at: '2026-09-01T00:00:00.000Z' });
  const beforeResult = checkServiceOfferPrice(beforeAnyRow, HISTORY);
  assert.equal(beforeResult.ok, false);
  assert.equal(beforeResult.refusal, 'price_not_in_history');

  assert.equal(checkServiceOfferPrice(buildOrder(), HISTORY).ok, true, 'the canonical order still attributes');
});

test('AC-001 (property): a paid transition reads only a matching transaction whose facts agree with the offer', () => {
  forAll(
    'AC-001: an intent cannot mark an order paid',
    { seed: 20261222, cases: 60 },
    [gen.int(0, 600000)],
    (advance) => {
      const next = buildPaidOrder({ status_changed_at: shift(buildPaidOrder().status_changed_at, advance) });
      const result = checkOrderUpdate(buildOrder(), next, null, HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'order_not_paid');
    },
  );

  forAll(
    'AC-001: an amount that disagrees with the accepted price refuses',
    { seed: 20261223, cases: 120 },
    [gen.int(1, 200)],
    (amount) => {
      if (amount === buildOrder().accepted_price_usd) return;
      const result = checkOrderUpdate(buildOrder(), buildPaidOrder(), buildTransaction({ amount_usd: amount }), HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'payment_amount_mismatch');
    },
  );

  const beforeAcceptance = buildTransaction({ paid_at: '2026-12-02T17:59:59.000Z' });
  const early = checkOrderUpdate(
    buildOrder(),
    buildPaidOrder({ paid_at: beforeAcceptance.paid_at }),
    beforeAcceptance,
    HISTORY,
  );
  assert.equal(early.ok, false);
  assert.equal(early.refusal, 'payment_before_acceptance');

  const lateEntry = buildTransaction({ recorded_at: '2026-12-02T18:26:00.000Z' });
  const late = checkOrderUpdate(buildOrder(), buildPaidOrder(), lateEntry, HISTORY);
  assert.equal(late.ok, false);
  assert.equal(late.refusal, 'payment_after_transition');

  const crossTenant = checkOrderUpdate(
    buildOrder(),
    buildPaidOrder(),
    buildTransaction({ workspace_id: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52' }),
    HISTORY,
  );
  assert.equal(crossTenant.ok, false);
  assert.equal(crossTenant.refusal, 'payment_order_mismatch');

  const typedIn = checkOrderUpdate(
    buildOrder({ accepted_price_usd: 1 }),
    buildPaidOrder({ accepted_price_usd: 1 }),
    buildTransaction({ amount_usd: 1 }),
    HISTORY,
  );
  assert.equal(typedIn.ok, false);
  assert.equal(typedIn.refusal, 'price_not_in_history');

  assert.equal(checkOrderUpdate(buildOrder(), buildPaidOrder(), buildTransaction(), HISTORY).ok, true);
});

test('AC-001 (property): one recorded act moves exactly one track, and the frozen binding never moves through another', () => {
  forAll(
    'AC-001: two tracks moving at once refuse',
    { seed: 20261224, cases: 80 },
    [gen.int(1, 300000)],
    (advance) => {
      const next = buildPaidOrder({
        fulfilment_status: 'in_progress',
        status_changed_at: shift(buildPaidOrder().status_changed_at, advance),
      });
      const result = checkOrderUpdate(buildOrder(), next, buildTransaction(), HISTORY);
      assert.equal(result.ok, false);
      assert.equal(result.refusal, 'order_update_malformed');
    },
  );

  const tampered = buildPaidOrder({ paid_at: shift(PAID_AT, -1000) });
  const result = checkOrderUpdate(buildPaidOrder(), tampered, null, HISTORY);
  assert.equal(result.ok, false);
  assert.equal(result.refusal, 'order_update_malformed', 'the frozen paid moment moves only with the payment track');

  const noOp = checkOrderUpdate(buildOrder(), buildOrder({ status_changed_at: '2026-12-02T18:40:00.000Z' }), null, HISTORY);
  assert.equal(noOp.ok, false);
  assert.equal(noOp.refusal, 'order_update_malformed');
});

test('AC-001: the acceptance gate births only an attributed, reference-resolved unpaid snapshot', () => {
  assert.equal(acceptServiceOrder(buildOrder(), HISTORY, RECORDS).ok, true);

  const typedIn = acceptServiceOrder(buildOrder({ accepted_price_usd: 1 }), HISTORY, RECORDS);
  assert.equal(typedIn.ok, false);
  assert.equal(typedIn.refusal, 'price_not_in_history');

  const unresolved = acceptServiceOrder(
    buildOrder({ request_ref: `srq_${'0'.repeat(20)}` }),
    HISTORY,
    RECORDS,
  );
  assert.equal(unresolved.ok, false);
  assert.equal(unresolved.refusal, 'order_reference_unresolved');

  const midLife = acceptServiceOrder(buildPaidOrder(), HISTORY, RECORDS);
  assert.equal(midLife.ok, false);
  assert.equal(midLife.refusal, 'service_order_malformed');

  const foreignRecords = {
    claims: RECORDS.claims.map((claim) => ({ ...claim, workspace_id: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52' })),
    requests: RECORDS.requests,
  };
  const foreign = acceptServiceOrder(buildOrder(), HISTORY, foreignRecords);
  assert.equal(foreign.ok, false);
  assert.equal(foreign.refusal, 'order_reference_unresolved');
});

test('AC-001: a later price row cannot unpay an order already accepted, and history stays append-only', () => {
  const repriced = buildRepricedHistory();
  const birth = acceptServiceOrder(buildOrder(), HISTORY, RECORDS);
  assert.equal(birth.ok, true, 'the canonical order is born against the row in force at acceptance');
  const paid = checkOrderUpdate(buildOrder(), buildPaidOrder(), buildTransaction(), repriced);
  assert.equal(paid.ok, true, 'a later row effective at the accepted instant cannot unpay the order');
  const projection = projectServicePurchase(buildPaidOrder(), buildTransaction(), repriced);
  assert.equal(projection.ok, true);
  assert.equal(projection.root.purchased_at, PAID_AT);
});

test('AC-001 (property): a consultation moves only along the frozen table, never sideways through its links', () => {
  const statuses = ['requested', 'scheduled', 'held', 'cancelled', 'declined'];
  forAll(
    'AC-001: a pair outside the frozen consultation table refuses',
    { seed: 20261225, cases: 120 },
    [gen.pick(statuses, 'from status'), gen.pick(statuses, 'to status'), gen.int(1, 600000)],
    (from, to, advance) => {
      const previous = buildConsultation({
        status: from,
        scheduled_for: from === 'scheduled' ? '2026-12-02T17:00:00.000Z' : null,
      });
      const next = buildConsultation({
        status: to,
        scheduled_for: to === 'scheduled' ? '2026-12-02T18:00:00.000Z' : null,
        status_at: shift(previous.status_at, advance),
      });
      const result = checkConsultationTransition(previous, next);
      const allowed = {
        requested: ['scheduled', 'cancelled'],
        scheduled: ['held', 'cancelled'],
        held: ['declined'],
        cancelled: [],
        declined: [],
      }[from].includes(to);
      if (allowed) {
        assert.equal(result.ok, true, `${from} -> ${to} should pass`);
      } else {
        assert.equal(result.ok, false);
        assert.equal(result.refusal, 'consultation_transition_unknown');
      }
    },
  );

  const previous = buildConsultation();
  const rewritten = checkConsultationTransition(previous, {
    ...buildConsultation({ status_at: '2026-12-02T19:00:00.000Z' }),
    lead_ref: 'mi:another lead:hastings',
  });
  assert.equal(rewritten.ok, false);
  assert.equal(rewritten.refusal, 'consultation_transition_malformed');
});
