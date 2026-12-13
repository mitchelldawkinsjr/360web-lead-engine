// Reporting ledger tests (M5 workstream D): cost and revenue reporting over
// the live SQLite store and the real HTTP edge.
//
// The report must label every amount observed vs estimate, keep intent out of
// revenue entirely, count only paid transactions as revenue, and compute
// contribution margin from observed facts only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { testConfig, TOKENS, OTHER_WORKSPACE } from '../helpers.mjs';
import { registerCostReportingRoutes, ROUTES } from '../../src/implement-cost/routes.mjs';

const NOW = '2026-12-20T12:00:00.000Z';
const FROM = '2026-12-01T00:00:00.000Z';
const TO = '2026-12-31T00:00:00.000Z';

const id = (prefix, digit) => `${prefix}_${digit.repeat(20)}`;

const cost = (overrides = {}) => ({
  schema_version: 1,
  kind: 'cost-observation',
  observation_id: id('cob', '1'),
  scope: 'generation',
  basis: 'observed',
  amount_micro_usd: 400000,
  observed_at: '2026-12-05T09:00:00.000Z',
  source_ref: 'artifact_generation_0001',
  lead_ref: 'mi:harbor light repair:hastings',
  ...overrides,
});

const revenue = (overrides = {}) => ({
  schema_version: 1,
  kind: 'revenue-fact',
  revenue_id: id('rev', '2'),
  order_ref: 'ord_5e7a2c9b4d1f8a3e6b0c',
  transaction_ref: id('txn', '3'),
  service: 'guided',
  amount_usd: 99,
  paid_at: '2026-12-02T18:20:00.000Z',
  ...overrides,
});

const refund = (overrides = {}) => ({
  schema_version: 1,
  kind: 'refund-fact',
  refund_id: id('rfd', '4'),
  revenue_id: id('rev', '2'),
  amount_usd: 20,
  refunded_at: '2026-12-10T10:00:00.000Z',
  ...overrides,
});

const attachment = (overrides = {}) => ({
  schema_version: 1,
  kind: 'recurring-attachment-fact',
  attachment_id: id('rca', '5'),
  order_ref: 'ord_5e7a2c9b4d1f8a3e6b0c',
  service: 'guided',
  monthly_amount_usd: 49,
  effective_from: '2026-12-12T00:00:00.000Z',
  ...overrides,
});

async function withReportingApi(run, overrides = {}) {
  const config = testConfig(overrides);
  const now = () => NOW;
  const app = createApp(config, { now });
  registerCostReportingRoutes(app.router, { db: app.db, config, now });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  const call = async (method, route, { token, body } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    await run({ app, call, db: app.db, base, config });
  } finally {
    await app.close();
  }
}

const postCost = (call, observation, token = TOKENS.admin) =>
  call('POST', ROUTES.costObservations, { token, body: { observation } });
const postRevenue = (call, record, token = TOKENS.admin) =>
  call('POST', ROUTES.revenue, { token, body: { revenue: record } });
const postRefund = (call, record, token = TOKENS.admin) =>
  call('POST', ROUTES.refunds, { token, body: { refund: record } });
const postAttachment = (call, record, token = TOKENS.admin) =>
  call('POST', ROUTES.recurringAttachments, { token, body: { attachment: record } });
const report = (call, query = `?period_from=${encodeURIComponent(FROM)}&period_to=${encodeURIComponent(TO)}`, token = TOKENS.admin) =>
  call('GET', `${ROUTES.economics}${query}`, { token });

test('cost and revenue report keeps observed and estimated totals in labelled blocks', () =>
  withReportingApi(async ({ call }) => {
    assert.equal((await postCost(call, cost())).status, 201);
    assert.equal((await postCost(call, cost({
      observation_id: id('cob', '6'), scope: 'outreach', amount_micro_usd: 250000,
      source_ref: 'outreach_draft_0001',
    }))).status, 201);
    assert.equal((await postCost(call, cost({
      observation_id: id('cob', '7'), scope: 'support', amount_micro_usd: 150000,
      support_minutes: 30, source_ref: 'support_ticket_0001',
    }))).status, 201);
    assert.equal((await postCost(call, cost({
      observation_id: id('cob', '8'), basis: 'estimated', amount_micro_usd: 999999,
      source_ref: 'generation_estimate_0001',
    }))).status, 201);

    assert.equal((await postRevenue(call, revenue())).status, 201);
    assert.equal((await postRevenue(call, revenue({
      revenue_id: id('rev', '9'), transaction_ref: id('txn', 'a'), service: 'done_for_you', amount_usd: 299,
      order_ref: id('ord', 'b'), paid_at: '2026-12-03T18:20:00.000Z',
    }))).status, 201);
    assert.equal((await postRefund(call, refund())).status, 201);
    assert.equal((await postAttachment(call, attachment())).status, 201);

    const response = await report(call);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const r = response.body.report;

    assert.deepEqual(r.labels, {
      observed: 'observed',
      estimated: 'estimate',
      margin_basis: 'observed only; estimates are reported separately and never enter the margin',
    });
    assert.deepEqual(r.costs.observed, {
      generation_micro_usd: 400000,
      outreach_micro_usd: 250000,
      support_micro_usd: 150000,
      support_minutes: 30,
      total_micro_usd: 800000,
    });
    assert.deepEqual(r.costs.estimated, {
      generation_micro_usd: 999999,
      outreach_micro_usd: 0,
      support_micro_usd: 0,
      support_minutes: 0,
      total_micro_usd: 999999,
    });
    assert.equal(r.costs.estimate_excluded_from_margin, true);

    assert.equal(r.revenue.basis, 'observed');
    assert.equal(r.revenue.gross_usd, 398);
    assert.equal(r.revenue.paid_orders, 2);
    assert.equal(r.revenue.refunds_usd, 20);
    assert.equal(r.revenue.net_usd, 378);
    assert.equal(r.refunds.count, 1);
    assert.equal(r.recurring.attached_orders, 1);
    assert.equal(r.recurring.active_monthly_usd, 49);

    assert.equal(r.contribution_margin.basis, 'observed');
    assert.equal(r.contribution_margin.variable_costs_micro_usd, 800000, 'the estimate never enters the margin');
    assert.equal(r.contribution_margin.margin_micro_usd, 378 * 1_000_000 - 800000);
    assert.equal(r.contribution_margin.margin_per_gross_revenue_ppm,
      Math.floor((378 * 1_000_000 - 800000) / 398));
    assert.equal(r.contribution_margin.estimate_excluded, true);
    assert.deepEqual(r.intent, { counted_as_revenue: false, counted_usd: 0 });
  }));

test('intent never counts as revenue: a request or consultation cannot enter the money totals', () =>
  withReportingApi(async ({ call }) => {
    const intentShaped = await postRevenue(call, { ...revenue(), kind: 'service-request-record' });
    assert.equal(intentShaped.status, 422);
    assert.equal(intentShaped.body.error, 'revenue_requires_paid_transaction');

    const intentField = await postRevenue(call, { ...revenue(), request_ref: 'srq_5e7a2c9b4d1f8a3e6b0c' });
    assert.equal(intentField.status, 422);
    assert.equal(intentField.body.error, 'revenue_requires_paid_transaction');

    const consultationField = await postRevenue(call, { ...revenue(), consultation_ref: 'con_5e7a2c9b4d1f8a3e6b0c' });
    assert.equal(consultationField.status, 422);
    assert.equal(consultationField.body.error, 'revenue_requires_paid_transaction');

    const withoutTransaction = await postRevenue(call, { ...revenue(), transaction_ref: 'invoice-0001' });
    assert.equal(withoutTransaction.status, 422);
    assert.equal(withoutTransaction.body.error, 'revenue_requires_paid_transaction');

    const r = (await report(call)).body.report;
    assert.equal(r.revenue.gross_usd, 0);
    assert.equal(r.revenue.paid_orders, 0);
    assert.equal(r.contribution_margin.margin_micro_usd, 0);
  }));

test('an estimated revenue, a checkout-shaped field or an unnamed operator is refused', () =>
  withReportingApi(async ({ call }) => {
    const estimated = await postRevenue(call, { ...revenue(), basis: 'estimated' });
    assert.equal(estimated.status, 422);
    assert.equal(estimated.body.error, 'revenue_basis_estimated');

    const checkout = await postRevenue(call, { ...revenue(), checkout_url: 'https://checkout.example.invalid/1' });
    assert.equal(checkout.status, 422);
    assert.equal(checkout.body.error, 'revenue_overprivileged');

    const provider = await postRevenue(call, { ...revenue(), provider: 'stripe' });
    assert.equal(provider.status, 422);
    assert.equal(provider.body.error, 'revenue_overprivileged');

    const impostor = await postRevenue(call, { ...revenue(), recorded_by: 'Eve Impostor' });
    assert.equal(impostor.status, 422);
    assert.equal(impostor.body.error, 'recorded_by_mismatch');

    assert.equal((await report(call)).body.report.revenue.gross_usd, 0);
  }));

test('a refund never exceeds its revenue and never crosses a workspace', () =>
  withReportingApi(async ({ call }) => {
    assert.equal((await postRevenue(call, revenue())).status, 201);

    const tooMuch = await postRefund(call, refund({ amount_usd: 100 }));
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.body.error, 'refund_exceeds_revenue');

    const unresolved = await postRefund(call, refund({ revenue_id: id('rev', 'b'), refund_id: id('rfd', 'c') }));
    assert.equal(unresolved.status, 422);
    assert.equal(unresolved.body.error, 'refund_revenue_unresolved');

    const crossTenant = await postRefund(call, refund({ refund_id: id('rfd', 'd') }), TOKENS.otherAdmin);
    assert.equal(crossTenant.status, 422);
    assert.equal(crossTenant.body.error, 'refund_revenue_unresolved');

    assert.equal((await postRefund(call, refund())).status, 201);
    const replay = await postRefund(call, refund());
    assert.equal(replay.status, 200, 'an identical replay is idempotent');
    assert.equal(replay.body.action, 'already_recorded');

    assert.equal((await report(call)).body.report.revenue.refunds_usd, 20);
  }));

test('one paid transaction yields exactly one revenue fact; a duplicate transaction id is a conflict', () =>
  withReportingApi(async ({ call }) => {
    assert.equal((await postRevenue(call, revenue())).status, 201);
    const replay = await postRevenue(call, revenue());
    assert.equal(replay.status, 200);
    assert.equal(replay.body.action, 'already_recorded');

    const duplicateTransaction = await postRevenue(call, revenue({ revenue_id: id('rev', 'e') }));
    assert.equal(duplicateTransaction.status, 409);
    assert.equal(duplicateTransaction.body.error, 'revenue_conflict');

    const doctored = await postRevenue(call, revenue({ amount_usd: 1 }));
    assert.equal(doctored.status, 409, 'a different body under a recorded id conflicts');
    assert.equal((await report(call)).body.report.revenue.gross_usd, 99);
  }));

test('the reporting surface is admin-only and workspace-scoped', () =>
  withReportingApi(async ({ call }) => {
    assert.equal((await call('POST', ROUTES.costObservations, { body: { observation: cost() } })).status, 401);
    assert.equal((await postCost(call, cost(), TOKENS.ingest)).status, 403);
    assert.equal((await report(call, undefined, TOKENS.ingest)).status, 403);

    assert.equal((await postCost(call, cost(), TOKENS.otherAdmin)).status, 201);
    assert.equal((await postRevenue(call, revenue(), TOKENS.otherAdmin)).status, 201);

    const mine = (await report(call)).body.report;
    assert.equal(mine.costs.observed.total_micro_usd, 0, 'workspace A never sees workspace B costs');
    assert.equal(mine.revenue.gross_usd, 0, 'workspace A never sees workspace B revenue');

    const theirs = (await report(call, `?period_from=${encodeURIComponent(FROM)}&period_to=${encodeURIComponent(TO)}`, TOKENS.otherAdmin)).body.report;
    assert.equal(theirs.workspace_id, OTHER_WORKSPACE);
    assert.equal(theirs.costs.observed.total_micro_usd, 400000);
    assert.equal(theirs.revenue.gross_usd, 99);
  }));

test('the window bounds the report and a malformed window is refused', () =>
  withReportingApi(async ({ call }) => {
    assert.equal((await postCost(call, cost())).status, 201);
    assert.equal((await postRevenue(call, revenue())).status, 201);

    const december = (await report(call)).body.report;
    assert.equal(december.revenue.gross_usd, 99);

    const november = (await report(call, `?period_from=${encodeURIComponent('2026-11-01T00:00:00.000Z')}&period_to=${encodeURIComponent('2026-12-01T00:00:00.000Z')}`)).body.report;
    assert.equal(november.revenue.gross_usd, 0);
    assert.equal(november.costs.observed.total_micro_usd, 0);

    const backwards = await report(call, `?period_from=${encodeURIComponent(TO)}&period_to=${encodeURIComponent(FROM)}`);
    assert.equal(backwards.status, 422);
    assert.equal(backwards.body.error, 'report_window_malformed');

    const malformed = await report(call, '?period_from=december');
    assert.equal(malformed.status, 422);
    assert.equal(malformed.body.error, 'report_window_malformed');
  }));

test('the ledger replays across a restart of the same SQLite file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-reporting-'));
  const databasePath = path.join(dir, 'store.sqlite');
  try {
    await withReportingApi(async ({ call }) => {
      assert.equal((await postCost(call, cost())).status, 201);
      assert.equal((await postRevenue(call, revenue())).status, 201);
      assert.equal((await postRefund(call, refund())).status, 201);
      assert.equal((await postAttachment(call, attachment())).status, 201);
    }, { databasePath });

    await withReportingApi(async ({ call }) => {
      const r = (await report(call)).body.report;
      assert.equal(r.costs.observed.generation_micro_usd, 400000);
      assert.equal(r.revenue.gross_usd, 99);
      assert.equal(r.revenue.refunds_usd, 20);
      assert.equal(r.recurring.active_monthly_usd, 49);
    }, { databasePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
