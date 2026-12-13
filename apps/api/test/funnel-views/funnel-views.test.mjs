// Funnel API slice tests (M5 workstream C).
//
// These tests stand the real apps/api HTTP server over a real file-backed
// SQLite store (ADR 0006), register the slice exactly as stream G wires it,
// and compare only the public GET /v1/funnel response with the frozen funnel
// fixture's own expected projection. Every expectation is observed data: no
// conversion rate is assumed, rounded or targeted anywhere.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURE, TOKENS, testConfig, withApi } from '../helpers.mjs';
import { projectCohort } from '../../../../src/funnel/funnel-rules.mjs';
import {
  COHORT_FROM,
  COHORT_TO,
  ROUTES,
  buildCostObservation,
  buildFunnelInput,
  expectedFunnel,
  seedFunnelStore,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { registerFunnelViews } from '../../src/funnel-views/funnel-views.mjs';

const FLOOR = 1000000;
const ppm = (count, denominator) => (denominator === 0 ? null : Math.floor((count * FLOOR) / denominator));

function assertNoAssumedRates(funnel) {
  for (const [stage, row] of Object.entries(funnel.stages)) {
    for (const key of Object.keys(row)) {
      assert.ok(
        !/expected|forecast|target|assumed|conversion_rate/i.test(key),
        `${stage} invents no assumed conversion field: ${key}`,
      );
    }
    assert.equal(row.of_denominator_ppm, ppm(row.lead_count, funnel.denominator));
    const names = Object.keys(funnel.stages);
    const previous = names[names.indexOf(stage) - 1];
    const previousCount = previous === undefined ? null : funnel.stages[previous].lead_count;
    assert.equal(row.of_previous_ppm, previousCount === null ? null : ppm(row.lead_count, previousCount));
  }
}

function withWiredApi(run, overrides) {
  return withApi(async (context) => {
    registerFunnelViews({ router: context.app.router, db: context.app.db, config: testConfig(overrides) });
    return run(context);
  }, overrides);
}

function withTempStore(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-funnel-views-'));
  const databasePath = path.join(dir, 'store.sqlite');
  return withWiredApi(run, { databasePath }).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const getFunnel = (call, { from = COHORT_FROM, to = COHORT_TO, token = TOKENS.admin } = {}) =>
  call('GET', ROUTES.funnelCohort({ from, to }), { token });

const countRows = (db) => ({
  entries: db.prepare('SELECT count(*) AS n FROM funnel_stage_entry').get().n,
  observations: db.prepare('SELECT count(*) AS n FROM funnel_cost_observation').get().n,
});

// The expected cohort for a narrower window, derived independently of the
// route: in-window discovered leads, all their entries, in-window discovery
// spend and the selected leads' outreach spend, projected by the frozen rule.
function expectedForWindow(from, to) {
  const input = buildFunnelInput();
  const inWindow = (instant) => Date.parse(from) <= Date.parse(instant) && Date.parse(instant) < Date.parse(to);
  const leads = new Set(input.entries
    .filter((entry) => entry.stage === 'discovered' && inWindow(entry.occurred_at))
    .map((entry) => entry.lead_id));
  const projected = projectCohort({
    workspace_id: input.workspace_id,
    cohort_from: from,
    cohort_to: to,
    entries: input.entries.filter((entry) => leads.has(entry.lead_id)),
    cost_observations: input.cost_observations.filter((observation) => (
      observation.scope === 'discovery' ? inWindow(observation.observed_at) : leads.has(observation.lead_id))),
  });
  assert.ok(projected.ok, `the independent expectation must project: ${projected.refusal}`);
  return {
    funnel: projected.funnel,
    excluded: [...new Set(input.entries.map((entry) => entry.lead_id))].filter((id) => !leads.has(id)),
  };
}

test('AC-002: the live SQLite cohort reproduces the frozen funnel fixture and mutates nothing', () =>
  withTempStore(async ({ app, call }) => {
    seedFunnelStore(app.db, buildFunnelInput());
    const before = countRows(app.db);
    const response = await getFunnel(call);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const funnel = response.body.funnel;
    assert.deepEqual(funnel, expectedFunnel());
    assertNoAssumedRates(funnel);
    assert.deepEqual(
      Object.keys(funnel.stages),
      ['discovered', 'qualified', 'generated', 'approved', 'contacted',
        'engaged', 'claimed', 'imported', 'published'],
      'the milestone’s nine stages, in the milestone’s order',
    );
    assert.equal(funnel.denominator, 9);
    assert.equal(funnel.parallel.paid_assistance.lead_count, 2);
    assert.equal(funnel.parallel.paid_assistance.order_count, 2, 'distinct orders, never roots');
    const paidRoots = app.db.prepare(
      "SELECT count(*) AS n FROM funnel_stage_entry WHERE workspace_id = ? AND stage = 'paid_assistance'",
    ).get(buildFunnelInput().workspace_id).n;
    assert.ok(paidRoots > funnel.parallel.paid_assistance.order_count,
      'the canonical story reads one order under two roots; the branch counts the order once');
    assert.equal(funnel.parallel.free_publications, 1);
    assert.equal(funnel.parallel.paid_without_publication, 1);
    assert.deepEqual(countRows(app.db), before, 'a read-only funnel view writes no row');
  }));

test('AC-002: the same SQLite file reproduces the fixture after a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-funnel-views-restart-'));
  const databasePath = path.join(dir, 'store.sqlite');
  try {
    await withWiredApi(async ({ app }) => {
      seedFunnelStore(app.db, buildFunnelInput());
    }, { databasePath });
    await withWiredApi(async ({ call }) => {
      const response = await getFunnel(call);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.deepEqual(response.body.funnel, expectedFunnel());
    }, { databasePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('AC-002: two cohorts in one workspace each return only their own leads, rows and discovery spend', () =>
  withTempStore(async ({ app, call }) => {
    seedFunnelStore(app.db, buildFunnelInput());
    const windows = [
      { from: '2026-11-20T00:00:00.000Z', to: '2026-11-21T00:00:00.000Z', denominator: 7 },
      { from: '2026-11-21T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z', denominator: 2 },
    ];
    for (const { from, to, denominator } of windows) {
      const expected = expectedForWindow(from, to);
      const response = await getFunnel(call, { from, to });
      assert.equal(response.status, 200, `${from}: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.funnel.denominator, denominator);
      assert.deepEqual(response.body.funnel, expected.funnel);
      const text = JSON.stringify(response.body);
      for (const excluded of expected.excluded) {
        assert.ok(!text.includes(excluded), `an excluded lead is not leaked: ${excluded}`);
      }
    }
    assert.deepEqual((await getFunnel(call)).body.funnel, expectedFunnel());
  }));

test('AC-002: another workspace token cannot read this cohort', () =>
  withTempStore(async ({ app, call }) => {
    seedFunnelStore(app.db, buildFunnelInput());
    const response = await getFunnel(call, { token: TOKENS.otherAdmin });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.funnel.denominator, 0, 'an empty cohort is not another tenant’s');
    assert.notDeepEqual(response.body.funnel, expectedFunnel());
    assert.deepEqual(response.body.funnel.leads, []);
    assert.equal(response.body.funnel.costs.total_micro_usd, 0);
  }));

test('AC-002: the funnel is an authenticated admin read — anonymous and ingest callers are refused', () =>
  withTempStore(async ({ app, call }) => {
    seedFunnelStore(app.db, buildFunnelInput());
    const anonymous = await call('GET', ROUTES.funnelCohort());
    assert.equal(anonymous.status, 401);
    const ingest = await getFunnel(call, { token: TOKENS.ingest });
    assert.equal(ingest.status, 403);
    const malformed = await getFunnel(call, { from: '2026-11-20', to: COHORT_TO });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error, 'cohort_malformed');
    assert.equal((await getFunnel(call)).status, 200, 'the genuine admin read still works');
  }));

test('AC-002: an estimated observation refuses before any division', () =>
  withTempStore(async ({ app, call }) => {
    const estimated = buildCostObservation({ basis: 'estimated', observation_id: 'fco_estimate_live' });
    seedFunnelStore(app.db, buildFunnelInput({
      cost_observations: [...buildFunnelInput().cost_observations, estimated],
    }));
    const response = await getFunnel(call);
    assert.equal(response.status, 422);
    assert.equal(response.body.error, 'cost_basis_estimated');
    assert.equal(response.body.funnel, undefined, 'an estimate never divides');
  }));

test('AC-002: a cohort lead’s trailing outreach spend counts past the window close', () =>
  withTempStore(async ({ app, call }) => {
    const canonical = buildFunnelInput();
    const trailing = buildCostObservation({
      observation_id: 'fco_trailing_live',
      scope: 'outreach',
      amount_micro_usd: 123456,
      observed_at: '2026-12-05T09:00:00.000Z',
      lead_id: 'mi:harbor light repair:hastings',
    });
    seedFunnelStore(app.db, { ...canonical, cost_observations: [...canonical.cost_observations, trailing] });
    const response = await getFunnel(call);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(
      response.body.funnel.costs.outreach_micro_usd,
      expectedFunnel().costs.outreach_micro_usd + trailing.amount_micro_usd,
      'the window bounds discovery only; a cohort lead’s trailing outreach spend counts',
    );
  }));

test('AC-002: every ratio is the floored integer part-per-million of observed rows', () =>
  withTempStore(async ({ app, call }) => {
    seedFunnelStore(app.db, buildFunnelInput());
    const funnel = (await getFunnel(call)).body.funnel;
    assertNoAssumedRates(funnel);
    assert.equal(funnel.stages.discovered.of_denominator_ppm, 1000000);
    assert.equal(funnel.stages.qualified.of_denominator_ppm, 555555, '5/9 floored, never 55.6%');
    assert.equal(funnel.stages.generated.of_denominator_ppm, 444444);
    assert.equal(funnel.stages.engaged.of_denominator_ppm, 333333);
    assert.equal(funnel.stages.imported.of_denominator_ppm, 222222);
    assert.equal(funnel.stages.published.of_previous_ppm, 1000000);
  }));

test('AC-002: replaced or stale evidence refuses, and the refusal writes nothing', () =>
  withTempStore(async ({ app, call }) => {
    seedFunnelStore(app.db, buildFunnelInput());
    const before = countRows(app.db);
    app.db.prepare('UPDATE funnel_stage_entry SET stage = ? WHERE root_ref = ?')
      .run('raw_visit', 'gen_hlr_01');
    const response = await getFunnel(call);
    assert.equal(response.status, 422);
    assert.equal(response.body.error, 'entry_stage_unknown');
    assert.equal(response.body.funnel, undefined, 'a substituted stage never reaches a denominator');
    assert.deepEqual(countRows(app.db), before, 'the refused read mutates nothing');
  }));

test('F-001: leads that exist only in the live store reach discovered and qualified', () =>
  withTempStore(async ({ call }) => {
    const item = FIXTURE.cases.find((c) => c.name === 'create_eligible_from_intake').request.items[0];
    const ingested = await call('POST', '/v1/ingest/leads', {
      token: TOKENS.ingest, body: { schema_version: 1, items: [item] },
    });
    assert.equal(ingested.body.summary.created, 1, JSON.stringify(ingested.body));
    const leadId = ingested.body.results[0].lead_id;
    const window = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-03T00:00:00.000Z' };
    const unreviewed = (await getFunnel(call, window)).body.funnel;
    assert.equal(unreviewed.denominator, 1);
    assert.equal(unreviewed.stages.qualified.lead_count, 0, 'needs_review is not qualified');

    const moved = await call('POST', '/v1/lead/transitions', {
      token: TOKENS.admin, body: { lead_id: leadId, to_state: 'review', reason: 'fixture review' },
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const response = await getFunnel(call, window);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const { funnel } = response.body;
    assert.equal(funnel.denominator, 1);
    assert.equal(funnel.stages.qualified.lead_count, 1);
    assert.equal(funnel.leads[0].lead_id, leadId);
    assert.equal(funnel.leads[0].source_url, item.intake.source_url);
    assert.equal(funnel.stages.contacted.lead_count, 0, 'no later stage is inferred from lead state');

    const other = await getFunnel(call, { ...window, token: TOKENS.otherAdmin });
    assert.equal(other.body.funnel.denominator, 0, 'store roots stay workspace scoped');
  }));

test('F-002: a store read error answers 500 and the process keeps serving', () =>
  withTempStore(async ({ app, call }) => {
    app.db.exec('DROP TABLE funnel_stage_entry');
    const response = await getFunnel(call);
    assert.equal(response.status, 500);
    assert.equal(response.body.error, 'internal_error');
    assert.equal((await call('GET', '/healthz')).status, 200);
  }));
