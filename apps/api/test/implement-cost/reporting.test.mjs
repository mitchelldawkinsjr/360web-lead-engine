// Cost and revenue reporting tests (M5 workstream D).
//
// The report is served over the real HTTP edge and a real file-backed SQLite
// store the app opens (ADR 0006). The expected values are the
// unit-economics contract's own frozen fixture, never re-typed:
// `tests/fixtures/economics/unit-economics.json`'s
// `canonical.expected_rollup`.
//
// The settlement half is the orders fixture's own canonical paid order,
// inserted through the orders module's real `service_order` table. Reporting
// has no revenue write route at all: an unpaid/pending order projects
// nothing, so intent can never become money.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { provisionWorkspace } from '../../src/store/db.mjs';
import { ensureManualOrderSchema } from '../../src/implement-manual/schema.mjs';
import { registerCostReportingRoutes, ROUTES, ROUTES_SURFACE } from '../../src/implement-cost/routes.mjs';
import { testConfig, TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';
import { CANONICAL_ORDER_OPEN, CANONICAL_ORDER_PAID } from '../../../../tests/helpers/m5-fixture.mjs';

const FIXTURE = JSON.parse(fs.readFileSync(
  new URL('../../../../tests/fixtures/economics/unit-economics.json', import.meta.url),
  'utf8',
));
const CANONICAL = FIXTURE.canonical;
const EXPECTED = CANONICAL.expected_rollup;
const FROM = EXPECTED.period.from;
const TO = EXPECTED.period.to;
const NOW = '2027-02-01T00:00:00.000Z';

const clone = (value) => structuredClone(value);

function seedOrder(db, record) {
  ensureManualOrderSchema(db);
  db.prepare(`INSERT INTO service_order
      (workspace_id, order_id, status_changed_at, status_changed_at_ms,
       payment_status, record, actor)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    record.workspace_id, record.order_id, record.status_changed_at,
    Date.parse(record.status_changed_at), record.payment_status,
    JSON.stringify(record), 'operator:fixture',
  );
}

async function withReportingApi(run, { databasePath } = {}) {
  const config = testConfig(databasePath ? { databasePath } : {});
  const now = () => NOW;
  const app = createApp(config, { now });
  provisionWorkspace(app.db, { workspaceId: OTHER_WORKSPACE, slug: 'other-workspace', now: NOW });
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
    await run({ app, call, db: app.db, base });
  } finally {
    await app.close();
  }
}

const post = (call, route, key, record, token = TOKENS.admin) =>
  call('POST', route, { token, body: { [key]: record } });

const report = (call, token = TOKENS.admin, query = `?period_from=${encodeURIComponent(FROM)}&period_to=${encodeURIComponent(TO)}`) =>
  call('GET', `${ROUTES.economics}${query}`, { token });

async function postCanonical({ call }) {
  for (const record of CANONICAL.generation_records) {
    assert.equal((await post(call, ROUTES.generationCosts, 'generation', record)).status, 201);
  }
  for (const record of CANONICAL.outreach_cost_records) {
    assert.equal((await post(call, ROUTES.outreachCosts, 'outreach', record)).status, 201);
  }
  for (const record of CANONICAL.support_time_records) {
    assert.equal((await post(call, ROUTES.supportTime, 'support', record)).status, 201);
  }
  assert.equal((await post(call, ROUTES.refunds, 'refund', CANONICAL.refunds[0])).status, 201);
  assert.equal((await post(call, ROUTES.recurringAttachments, 'attachment',
    CANONICAL.recurring_attachments[0])).status, 201);
  assert.equal((await post(call, ROUTES.assumptionSets, 'assumption_set',
    CANONICAL.assumption_set)).status, 201);
}

test('the canonical month reproduces the frozen unit-economics rollup field for field', () =>
  withReportingApi(async ({ call, db }) => {
    seedOrder(db, CANONICAL_ORDER_PAID);
    await postCanonical({ call });

    const response = await report(call);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.report, EXPECTED);

    // The separation is load-bearing: every observed line says so, the
    // estimates are their own block, and the margin is mixed with the
    // support-cost estimate named rather than buried.
    const r = response.body.report;
    for (const line of ['generation', 'outreach', 'support', 'revenue', 'recurring_attachment']) {
      assert.equal(r[line].basis, 'observed', `${line} is an observed line`);
    }
    assert.equal(r.estimates.support_cost_micro_usd.basis, 'estimate');
    assert.equal(r.estimates.outreach_cost_micro_usd.basis, 'estimate');
    assert.equal(r.contribution_margin.basis, 'mixed');
    assert.deepEqual(r.contribution_margin.estimated_components, ['support_cost_micro_usd']);
    assert.equal(r.generation.cost_micro_usd, 2500, 'the estimate never enters the observed generation cost');
  }));

test('an unpaid order is not revenue: a pending intent projects nothing', () =>
  withReportingApi(async ({ call, db }) => {
    seedOrder(db, CANONICAL_ORDER_OPEN);
    assert.equal((await post(call, ROUTES.assumptionSets, 'assumption_set',
      CANONICAL.assumption_set)).status, 201);

    const r = (await report(call)).body.report;
    assert.equal(r.revenue.paid_orders, 0);
    assert.equal(r.revenue.gross_micro_usd, 0);
    assert.equal(r.revenue.net_micro_usd, 0);
    assert.equal(r.recurring_attachment.attached, 0);
    assert.equal(r.recurring_attachment.paid_orders, 0);
    assert.equal(r.recurring_attachment.attachment_rate_permyriad, null);
  }));

test('the reporting surface is admin-only and refuses an unauthenticated caller', () =>
  withReportingApi(async ({ call }) => {
    const unauth = await call('POST', ROUTES.generationCosts, { body: { generation: CANONICAL.generation_records[0] } });
    assert.equal(unauth.status, 401);

    const ingest = await post(call, ROUTES.generationCosts, 'generation',
      CANONICAL.generation_records[0], TOKENS.ingest);
    assert.equal(ingest.status, 403);

    const noReport = await report(call, TOKENS.ingest);
    assert.equal(noReport.status, 403);

    // The declared surface is exactly the seven admin routes; no hidden
    // revenue/settlement write exists here.
    assert.deepEqual(ROUTES_SURFACE.map((route) => `${route.method} ${route.path}`), [
      `POST ${ROUTES.generationCosts}`,
      `POST ${ROUTES.outreachCosts}`,
      `POST ${ROUTES.supportTime}`,
      `POST ${ROUTES.refunds}`,
      `POST ${ROUTES.recurringAttachments}`,
      `POST ${ROUTES.assumptionSets}`,
      `GET ${ROUTES.economics}`,
    ]);
  }));

test('a record from another workspace is refused before it is stored', () =>
  withReportingApi(async ({ call }) => {
    const foreign = { ...clone(CANONICAL.generation_records[0]), workspace_id: OTHER_WORKSPACE };
    const response = await post(call, ROUTES.generationCosts, 'generation', foreign);
    assert.equal(response.status, 403);
    assert.equal(response.body.error, 'record_workspace_mismatch');
  }));

test('the frozen rules refuse overprivileged, misclaimed and replaying records by name', () =>
  withReportingApi(async ({ call }) => {
    assert.equal((await post(call, ROUTES.outreachCosts, 'outreach',
      CANONICAL.outreach_cost_records[0])).status, 201);

    const replay = await post(call, ROUTES.outreachCosts, 'outreach', CANONICAL.outreach_cost_records[0]);
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error, 'record_duplicate');

    const rateRidesSend = await post(call, ROUTES.outreachCosts, 'outreach', {
      ...clone(CANONICAL.outreach_cost_records[0]),
      revision_id: 'rev_aaaaaaaaaaaaaaaaaaaa',
      rate_micro_usd: 300000,
    });
    assert.equal(rateRidesSend.status, 422);
    assert.equal(rateRidesSend.body.error, 'record_overprivileged');

    const costRidesMinutes = await post(call, ROUTES.supportTime, 'support', {
      ...clone(CANONICAL.support_time_records[0]),
      cost_micro_usd: 100,
    });
    assert.equal(costRidesMinutes.status, 422);
    assert.equal(costRidesMinutes.body.error, 'record_overprivileged');

    const misclaimed = await post(call, ROUTES.assumptionSets, 'assumption_set', {
      ...clone(CANONICAL.assumption_set),
      assumptions_version: 'bad-basis',
      entries: CANONICAL.assumption_set.entries.map((entry) => ({ ...entry, basis: 'observed' })),
    });
    assert.equal(misclaimed.status, 422);
    assert.equal(misclaimed.body.error, 'assumption_basis_misclaimed');

    const assumedOutcome = await post(call, ROUTES.assumptionSets, 'assumption_set', {
      ...clone(CANONICAL.assumption_set),
      assumptions_version: 'forbidden-rate',
      entries: [
        ...CANONICAL.assumption_set.entries,
        { name: 'expected_conversion_rate', value: 50, basis: 'estimate', note: 'invented' },
      ],
    });
    assert.equal(assumedOutcome.status, 422);
    assert.equal(assumedOutcome.body.error, 'assumption_forbidden');
  }));

test('a correction supersedes by revision and only the effective measurement counts', () =>
  withReportingApi(async ({ call }) => {
    assert.equal((await post(call, ROUTES.assumptionSets, 'assumption_set',
      CANONICAL.assumption_set)).status, 201);

    const base = CANONICAL.support_time_records[0];
    const original = {
      ...clone(base),
      minutes: 10,
      revision_id: 'rev_aaaaaaaaaaaaaaaaaaaa',
      supersedes: null,
    };
    assert.equal((await post(call, ROUTES.supportTime, 'support', original)).status, 201);

    const correction = {
      ...clone(original),
      minutes: 20,
      revision_id: 'rev_bbbbbbbbbbbbbbbbbbbb',
      supersedes: original.revision_id,
    };
    assert.equal((await post(call, ROUTES.supportTime, 'support', correction)).status, 201);

    const r = (await report(call)).body.report;
    assert.equal(r.support.entries, 1, 'one corrected session is one entry');
    assert.equal(r.support.corrections, 1, 'the correction is counted, not hidden');
    assert.equal(r.support.minutes, 20, 'only the effective revision aggregates');

    const replay = await post(call, ROUTES.supportTime, 'support', original);
    assert.equal(replay.status, 409, 'a stale superseded spelling never restores the original');
    assert.equal(replay.body.error, 'record_duplicate');

    const brokenBinding = await post(call, ROUTES.supportTime, 'support', {
      ...clone(correction),
      revision_id: 'rev_cccccccccccccccccccc',
      supersedes: 'rev_dddddddddddddddddddd',
    });
    assert.equal(brokenBinding.status, 409);
    assert.equal(brokenBinding.body.error, 'revision_unmatched');
  }));

test('a refund cannot cross its order and an attachment cannot predate payment', () =>
  withReportingApi(async ({ call, db }) => {
    seedOrder(db, CANONICAL_ORDER_PAID);

    const tooMuch = await post(call, ROUTES.refunds, 'refund', {
      ...clone(CANONICAL.refunds[0]),
      amount_micro_usd: 99000001,
    });
    assert.equal(tooMuch.status, 409);
    assert.equal(tooMuch.body.error, 'refund_exceeds_revenue');

    const unmatched = await post(call, ROUTES.refunds, 'refund', {
      ...clone(CANONICAL.refunds[0]),
      refund_id: 'rfd_aaaaaaaaaaaaaaaaaaaa',
      order_id: 'ord_aaaaaaaaaaaaaaaaaaaa',
    });
    assert.equal(unmatched.status, 422);
    assert.equal(unmatched.body.error, 'refund_unmatched');

    const beforePayment = await post(call, ROUTES.recurringAttachments, 'attachment', {
      ...clone(CANONICAL.recurring_attachments[0]),
      attached_at: '2026-12-02T18:19:59.000Z',
    });
    assert.equal(beforePayment.status, 409);
    assert.equal(beforePayment.body.error, 'attachment_unpaid');
  }));

test('a malformed period and a missing assumption set are refused, never widened', () =>
  withReportingApi(async ({ call }) => {
    const noAssumptions = await report(call);
    assert.equal(noAssumptions.status, 422);
    assert.equal(noAssumptions.body.error, 'assumption_missing');

    assert.equal((await post(call, ROUTES.assumptionSets, 'assumption_set',
      CANONICAL.assumption_set)).status, 201);

    const backwards = await report(call, TOKENS.admin,
      `?period_from=${encodeURIComponent(TO)}&period_to=${encodeURIComponent(FROM)}`);
    assert.equal(backwards.status, 422);
    assert.equal(backwards.body.error, 'rollup_malformed');

    const zoneless = await report(call, TOKENS.admin, '?period_from=2026-12-01T00:00:00&period_to=2026-12-31T00:00:00');
    assert.equal(zoneless.status, 422);
    assert.equal(zoneless.body.error, 'rollup_malformed');

    const missing = await report(call, TOKENS.admin, `?period_from=${encodeURIComponent(FROM)}`);
    assert.equal(missing.status, 422);
    assert.equal(missing.body.error, 'rollup_malformed');
  }));

test('a workspace token can never read another workspace’s report', () =>
  withReportingApi(async ({ call, db }) => {
    assert.equal((await post(call, ROUTES.assumptionSets, 'assumption_set',
      clone(CANONICAL.assumption_set))).status, 201);
    const otherSet = {
      ...clone(CANONICAL.assumption_set),
      workspace_id: OTHER_WORKSPACE,
      assumptions_version: 'other-workspace-rates',
    };
    assert.equal((await post(call, ROUTES.assumptionSets, 'assumption_set',
      otherSet, TOKENS.otherAdmin)).status, 201);

    assert.equal((await post(call, ROUTES.generationCosts, 'generation',
      clone(CANONICAL.generation_records[0]))).status, 201);
    const otherCost = {
      ...clone(CANONICAL.generation_records[0]),
      workspace_id: OTHER_WORKSPACE,
      artifact_id: 'other-artifact',
      cost_micro_usd: 777,
    };
    assert.equal((await post(call, ROUTES.generationCosts, 'generation',
      otherCost, TOKENS.otherAdmin)).status, 201);

    const mine = (await report(call)).body.report;
    assert.equal(mine.workspace_id, WORKSPACE);
    assert.equal(mine.generation.cost_micro_usd, CANONICAL.generation_records[0].cost_micro_usd);

    const theirs = (await report(call, TOKENS.otherAdmin)).body.report;
    assert.equal(theirs.workspace_id, OTHER_WORKSPACE);
    assert.equal(theirs.generation.cost_micro_usd, 777);
    assert.equal(theirs.workspace_id === mine.workspace_id, false);
  }));

test('the ledger replays across a restart of the same SQLite file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-reporting-'));
  const databasePath = path.join(dir, 'store.sqlite');
  try {
    await withReportingApi(async ({ call, db }) => {
      seedOrder(db, CANONICAL_ORDER_PAID);
      await postCanonical({ call });
    }, { databasePath });

    await withReportingApi(async ({ call }) => {
      const r = (await report(call)).body.report;
      assert.deepEqual(r, EXPECTED);
    }, { databasePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
