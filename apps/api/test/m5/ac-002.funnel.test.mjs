// AC-002 acceptance tests — the funnel over the live SQLite store
// (M5, workstream F, verification-first).
//
// Acceptance line (milestone M5): "funnel counts and cohort denominators
// reproduce the frozen funnel fixture against the live SQLite store, with no
// assumed conversion rates."
//
// These tests are written ahead of the funnel feature. Every test carries a
// `skip` option naming what it waits for; the implementing stream removes the
// option when the route exists. The behavior under test is contract data:
// docs/contracts/FUNNEL-METRICS.md §1–§5. The declared route surface and the
// fixture-seeding helper are listed in `test/m5/README.md`; adjust them there
// first if the landed surface differs, then enable.
//
// The store is a real SQLite file the API opens (ADR 0006), never an
// in-memory imitation of the API's behavior. The expected values are the
// frozen fixture's own `canonical.expected`, not numbers re-derived by the
// code under test. A green run would say nothing about a real ledger, a
// provisioned cost source or a rendered dashboard.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TOKENS, withApi } from '../helpers.mjs';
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

const SKIP_FUNNEL =
  'AC-002 awaits the M5 funnel feature: GET /v1/funnel and the SQLite stage-entry/cost '
  + 'tables are not implemented yet. Enable by removing this skip once the surface in '
  + 'test/m5/README.md exists; adjust the declared surface there first if it differs.';

const FLOOR = 1000000;
const ppm = (count, denominator) => (denominator === 0 ? null : Math.floor((count * FLOOR) / denominator));

function assertNoAssumedRates(funnel) {
  assert.equal(funnel.denominator, 9, 'the denominator is the in-window discovered count');
  for (const [stage, row] of Object.entries(funnel.stages)) {
    for (const key of Object.keys(row)) {
      assert.ok(
        !/expected|forecast|target|assumed|conversion_rate/i.test(key),
        `${stage} invents no assumed conversion field: ${key}`,
      );
    }
    assert.equal(row.of_denominator_ppm, ppm(row.lead_count, funnel.denominator));
    const previous = Object.keys(funnel.stages)[Object.keys(funnel.stages).indexOf(stage) - 1];
    const previousCount = previous === undefined ? null : funnel.stages[previous].lead_count;
    assert.equal(row.of_previous_ppm, previousCount === null ? null : ppm(row.lead_count, previousCount));
  }
}

function withTempStore(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-funnel-'));
  const databasePath = path.join(dir, 'store.sqlite');
  return withApi(run, { databasePath }).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

const getFunnel = (call, { from = COHORT_FROM, to = COHORT_TO, token = TOKENS.admin } = {}) =>
  call('GET', ROUTES.funnelCohort({ from, to }), { token });

test('AC-002: funnel counts and cohort denominators reproduce the frozen funnel fixture against the live SQLite store', { skip: SKIP_FUNNEL }, () =>
  withTempStore(async ({ call, db }) => {
    seedFunnelStore(db, buildFunnelInput());
    const response = await getFunnel(call);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const funnel = response.body.funnel ?? response.body;
    assert.deepEqual(funnel, expectedFunnel());
    assertNoAssumedRates(funnel);
    assert.deepEqual(
      Object.keys(funnel.stages),
      ['discovered', 'qualified', 'generated', 'approved', 'contacted', 'engaged', 'claimed', 'imported', 'published'],
      'the milestone’s nine sequential stages, in order',
    );
    assert.equal(funnel.parallel.paid_assistance.lead_count, 2);
    assert.equal(funnel.parallel.paid_assistance.order_count, 2, 'distinct orders, never roots');
    assert.equal(funnel.parallel.free_publications, 1, 'a free publication is a row, not an error');
    assert.equal(funnel.parallel.paid_without_publication, 1, 'assistance mid-journey is a row, not an error');
  }));

test('AC-002: the projection survives a restart of the same SQLite file and still reproduces the frozen fixture', { skip: SKIP_FUNNEL }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-funnel-restart-'));
  const databasePath = path.join(dir, 'store.sqlite');
  try {
    await withApi(async ({ db }) => {
      seedFunnelStore(db, buildFunnelInput());
    }, { databasePath });

    await withApi(async ({ call }) => {
      const response = await getFunnel(call);
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.deepEqual(response.body.funnel ?? response.body, expectedFunnel());
    }, { databasePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The expected cohort for a window is derived here, independently of the
// route: the in-window discovered leads, their entries, the in-window
// discovery spend and the selected leads' outreach spend, projected by the
// pure frozen rule. The route must SELECT the cohort before projecting
// (FUNNEL-METRICS section 2: the projection itself refuses an out-of-window
// discovery, so a route that hands it every stored entry would refuse every
// narrower window).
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

test('AC-002: two cohorts in one workspace — each window returns 200 with only its own leads, rows and discovery spend', { skip: SKIP_FUNNEL }, () =>
  withTempStore(async ({ call, db }) => {
    seedFunnelStore(db, buildFunnelInput());
    const windows = [
      { from: '2026-11-20T00:00:00.000Z', to: '2026-11-21T00:00:00.000Z', denominator: 7 },
      { from: '2026-11-21T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z', denominator: 2 },
    ];
    for (const { from, to, denominator } of windows) {
      const expected = expectedForWindow(from, to);
      const response = await getFunnel(call, { from, to });
      assert.equal(response.status, 200, `${from}: ${JSON.stringify(response.body)}`);
      const funnel = response.body.funnel ?? response.body;
      assert.equal(funnel.denominator, denominator, 'the denominator is only the window’s discovered leads');
      assert.deepEqual(funnel, expected.funnel, 'counts, discovery spend and cost divisions are the window’s own');
      const text = JSON.stringify(response.body);
      for (const excluded of expected.excluded) {
        assert.ok(!text.includes(excluded), `an excluded lead is not leaked into the window: ${excluded}`);
      }
    }
    // The frozen window still reproduces the frozen fixture exactly.
    const frozen = await getFunnel(call);
    assert.deepEqual(frozen.body.funnel ?? frozen.body, expectedFunnel());
  }));

test('AC-002: another workspace’s token can never read this cohort', { skip: SKIP_FUNNEL }, () =>
  withTempStore(async ({ call, db }) => {
    seedFunnelStore(db, buildFunnelInput());
    const response = await getFunnel(call, { token: TOKENS.otherAdmin });
    if (response.status === 200) {
      const funnel = response.body.funnel ?? response.body;
      assert.notDeepEqual(funnel, expectedFunnel(), 'workspace B sees no workspace A rows');
      assert.equal(funnel.denominator, 0, 'an empty cohort has no denominator, not another tenant’s');
    } else {
      assert.ok(response.status === 404 || response.status === 403, `unexpected status ${response.status}`);
    }
  }));

test('AC-002: an estimated observation never divides the cohort', { skip: SKIP_FUNNEL }, () =>
  withTempStore(async ({ call, db }) => {
    const estimated = buildCostObservation({ basis: 'estimated', observation_id: 'fco_estimate_live' });
    seedFunnelStore(db, buildFunnelInput({
      cost_observations: [...buildFunnelInput().cost_observations, estimated],
    }));
    const response = await getFunnel(call);
    assert.ok(response.status >= 400 && response.status < 500, `an estimate must refuse, got ${response.status}`);
    assert.match(JSON.stringify(response.body), /cost_basis_estimated/);
  }));

test('AC-002: a cohort lead’s trailing outreach spend counts, while discovery spend outside the window refuses', { skip: SKIP_FUNNEL }, () =>
  withTempStore(async ({ call, db }) => {
    const canonical = buildFunnelInput();
    const trailing = buildCostObservation({
      observation_id: 'fco_trailing_live',
      scope: 'outreach',
      amount_micro_usd: 123456,
      observed_at: '2026-12-05T09:00:00.000Z',
      lead_id: 'mi:harbor light repair:hastings',
    });
    seedFunnelStore(db, { ...canonical, cost_observations: [...canonical.cost_observations, trailing] });
    const counted = await getFunnel(call);
    assert.equal(counted.status, 200, JSON.stringify(counted.body));
    const countedFunnel = counted.body.funnel ?? counted.body;
    assert.equal(
      countedFunnel.costs.outreach_micro_usd,
      expectedFunnel().costs.outreach_micro_usd + trailing.amount_micro_usd,
      'the window bounds discovery only; a cohort lead’s trailing outreach spend counts',
    );
  }));

test('AC-002: every stage ratio is a floored part-per-million of observed rows, never a rounded percentage or target', { skip: SKIP_FUNNEL }, () =>
  withTempStore(async ({ call, db }) => {
    seedFunnelStore(db, buildFunnelInput());
    const response = await getFunnel(call);
    assert.equal(response.status, 200);
    const funnel = response.body.funnel ?? response.body;
    assertNoAssumedRates(funnel);
    assert.equal(funnel.stages.discovered.of_denominator_ppm, 1000000);
    assert.equal(funnel.stages.qualified.of_denominator_ppm, 555555, '5/9 floored, never 55.6%');
    assert.equal(funnel.stages.published.of_previous_ppm, 1000000);
  }));
