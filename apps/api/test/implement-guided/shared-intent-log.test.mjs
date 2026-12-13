// Integration seam for M5 bullet 1 (workstream A): the guided intent log is
// the manual-order slice's own request and consultation log, and intent never
// becomes revenue.
//
// The guided routes (this slice) and the manual-order routes (workstream B)
// are registered on the same scaffold router and the same live SQLite file,
// the way the wiring stream will mount them. The acceptance gate must resolve
// a request and claim recorded through the guided route, and the revenue
// report must count the paid order alone while intent stays a separate count.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS } from '../helpers.mjs';
import {
  ROUTES,
  buildClaim,
  buildConsultation,
  buildOrder,
  buildPaidOrder,
  buildPriceHistory,
  buildServiceRequest,
  buildTransaction,
  checkoutShapedKeys,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { withGuidedApi } from './helpers.mjs';

const CLAIM = buildClaim();
const claimsFor = (workspaceId) => (workspaceId === CLAIM.workspace_id ? [CLAIM] : []);
const ok = (status) => status === 200 || status === 201;

test('the guided intent log is the manual-order log, and intent never counts as revenue', () =>
  withGuidedApi(async ({ call }) => {
    for (const row of buildPriceHistory()) {
      assert.ok(ok((await call('POST', ROUTES.pricingHistory, { token: TOKENS.admin, body: { row } })).status));
    }

    // Recorded through the guided slice's own routes.
    const request = buildServiceRequest();
    assert.equal((await call('POST', ROUTES.serviceRequests, { token: TOKENS.admin, body: { request } })).status, 201);
    const requested = buildConsultation({ status: 'requested', scheduled_for: null, status_at: '2026-12-02T15:45:00.000Z' });
    const scheduled = buildConsultation({
      status: 'scheduled',
      scheduled_for: '2026-12-02T17:00:00.000Z',
      status_at: '2026-12-02T16:00:00.000Z',
    });
    assert.equal((await call('POST', ROUTES.consultations, { token: TOKENS.admin, body: { consultation: requested } })).status, 201);
    assert.equal((await call('POST', ROUTES.consultations, { token: TOKENS.admin, body: { consultation: scheduled } })).status, 201);

    // The manual-order acceptance gate resolves the request and claim from the
    // same workspace log, and births the unpaid order against its own price
    // history.
    const birth = await call('POST', ROUTES.orders, { token: TOKENS.admin, body: { order: buildOrder() } });
    assert.equal(birth.status, 201, JSON.stringify(birth.body));
    assert.equal(birth.body.order.payment_status, 'unpaid');

    const before = await call('GET', ROUTES.revenue, { token: TOKENS.admin });
    assert.equal(before.status, 200);
    assert.equal(before.body.paid_orders, 0, 'intent alone is never a sale');
    assert.equal(before.body.revenue_usd, 0);
    assert.equal(before.body.intent_requests, 1);
    assert.equal(before.body.consultations, 1);
    assert.deepEqual(checkoutShapedKeys(before.body), []);

    // The named-operator transaction is the only path to paid (workstream B's
    // record); this test only reads the separation it must preserve.
    const transaction = buildTransaction();
    assert.equal((await call('POST', ROUTES.payments, { token: TOKENS.admin, body: { transaction } })).status, 201);
    const paid = await call('POST', ROUTES.orderTransitions, {
      token: TOKENS.admin,
      body: { order: buildPaidOrder(), transaction },
    });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));

    const after = await call('GET', ROUTES.revenue, { token: TOKENS.admin });
    assert.equal(after.body.paid_orders, 1);
    assert.equal(after.body.revenue_usd, buildOrder().accepted_price_usd);
    assert.equal(after.body.intent_requests, 1, 'the intent is reported, never added to revenue');
    assert.equal(after.body.consultations, 1);
    assert.equal(after.body.revenue_usd, buildOrder().accepted_price_usd, 'consultations add no money');

    // Another tenant reads nothing from the shared log.
    assert.deepEqual((await call('GET', ROUTES.serviceRequests, { token: TOKENS.otherAdmin })).body.requests, []);
    assert.deepEqual((await call('GET', ROUTES.consultations, { token: TOKENS.otherAdmin })).body.consultations, []);
  }, {}, { claims: claimsFor }));

// One observable contract per route, whatever the wiring stream registers
// first (the router answers with the first match).
test('both slices mounted in either order register no route twice and answer identically', async () => {
  const request = buildServiceRequest();
  const consultation = buildConsultation({ status: 'requested', scheduled_for: null });
  const sends = [
    [ROUTES.serviceRequests, { request }],
    [ROUTES.serviceRequests, { request }],
    [ROUTES.serviceRequests, { request: { ...request, service: 'done_for_you' } }],
    [ROUTES.serviceRequests, { request: { ...request, workspace_id: 'ws_someone_else' } }],
    [ROUTES.consultations, { consultation }],
    [ROUTES.consultations, { consultation }],
    [ROUTES.consultations, { consultation: { ...consultation, lead_ref: 'mi:x:y' } }],
  ];
  const answers = (manualFirst) => withGuidedApi(async ({ app, call }) => {
    const keys = app.router.routes.map(({ method, path }) => `${method} ${path}`);
    assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), [], 'no route has two handlers');
    const seen = [];
    for (const [route, body] of sends) seen.push(await call('POST', route, { token: TOKENS.admin, body }));
    const stored = await call('GET', ROUTES.serviceRequests, { token: TOKENS.admin });
    assert.deepEqual(stored.body.requests, [request], 'a replay or refusal stores nothing');
    return seen;
  }, {}, { manualFirst });
  assert.deepEqual(await answers(false), await answers(true));
});

// An instant the frozen rules accept must be stored, never a CHECK crash.
test('an instant the frozen rules accept but SQLite cannot parse is recorded', () =>
  withGuidedApi(async ({ call }) => {
    const at = 'Wed, 02 Dec 2026 17:30:00 GMT';
    const request = buildServiceRequest({ requested_at: at });
    const consultation = buildConsultation({ status: 'requested', scheduled_for: null, status_at: at });
    for (const [route, body] of [[ROUTES.serviceRequests, { request }], [ROUTES.consultations, { consultation }]]) {
      const response = await call('POST', route, { token: TOKENS.admin, body });
      assert.equal(response.status, 201, JSON.stringify(response.body));
    }
  }));
