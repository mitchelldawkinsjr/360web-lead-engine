// AC-002 acceptance foundation — pure funnel projection (M5, workstream F).
//
// Acceptance line (milestone M5): "funnel counts and cohort denominators
// reproduce the frozen funnel fixture against the live SQLite store, with no
// assumed conversion rates."
//
// The live-store half is exercised over HTTP by `ac-002.funnel.test.mjs` once
// the funnel route lands. This file runs today over the already-frozen pure
// rules in `src/funnel/funnel-rules.mjs`, using the frozen fixture's own
// expected projection as the independent value. It proves the arithmetic the
// route will expose: stage counts, cohort denominators, deduplication,
// distinct-order paid counts and integer-floored cost divisions.
//
// No conversion rate is ever assumed here: every stage ratio is asserted to
// be `floor(count × 1,000,000 / denominator)` of observed rows (or null on a
// zero divisor), never a rounded percentage, target or forecast.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FUNNEL_STAGES,
  PARALLEL_BRANCH,
  checkCostObservation,
  checkStageEntry,
  projectCohort,
} from '../../../../src/funnel/funnel-rules.mjs';
import { PAID_TIERS } from '../../../../src/claim/claim-cta-rules.mjs';
import { QUALIFYING_TYPES } from '../../../../src/notifications/notification-rules.mjs';
import {
  COHORT_FROM,
  COHORT_TO,
  WORKSPACE_A,
  buildCostObservation,
  buildFunnelInput,
  expectedFunnel,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { createRng, forAll, gen, shuffle } from '../../../../tests/helpers/property.mjs';

const FLOOR = 1000000;
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const iso = (ms) => new Date(ms).toISOString();
const ppm = (count, denominator) => (denominator === 0 ? null : Math.floor((count * FLOOR) / denominator));
const perLead = (total, count) => (count === 0 ? null : {
  amount_micro_usd: Math.floor(total / count),
  remainder_micro_usd: total % count,
});

function assertNoAssumedRates(funnel) {
  for (const stage of FUNNEL_STAGES) {
    const row = funnel.stages[stage];
    for (const key of Object.keys(row)) {
      assert.ok(
        !/expected|forecast|target|assumed|conversion_rate/i.test(key),
        `${stage} invents no assumed conversion field: ${key}`,
      );
    }
    assert.equal(row.of_denominator_ppm, ppm(row.lead_count, funnel.denominator));
    const previous = FUNNEL_STAGES[FUNNEL_STAGES.indexOf(stage) - 1];
    const previousCount = previous === undefined ? null : funnel.stages[previous].lead_count;
    assert.equal(row.of_previous_ppm, previousCount === null ? null : ppm(row.lead_count, previousCount));
    assert.ok(Number.isInteger(row.of_denominator_ppm));
    if (row.of_previous_ppm !== null) assert.ok(Number.isInteger(row.of_previous_ppm));
  }
}

test('AC-002: the canonical fixture projects exactly its frozen expected funnel', () => {
  const result = projectCohort(buildFunnelInput());
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.funnel, expectedFunnel());
  assertNoAssumedRates(result.funnel);
  assert.equal(result.funnel.denominator, 9);
  assert.equal(result.funnel.parallel.free_publications, 1);
  assert.equal(result.funnel.parallel.paid_without_publication, 1);
  assert.equal(result.funnel.parallel.paid_assistance.order_count, 2);
});

test('AC-002 (property): replayed or reordered roots reproduce the same counts and denominators', () => {
  const canonical = buildFunnelInput();
  const expected = expectedFunnel();

  for (let draw = 0; draw < 24; draw += 1) {
    const rng = createRng(20261213 + draw);
    const input = buildFunnelInput({
      entries: shuffle(canonical.entries, rng),
      cost_observations: shuffle(canonical.cost_observations, rng),
    });
    const result = projectCohort(input);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.funnel, expected, `shuffle ${draw} changes no count`);
  }

  const duplicated = buildFunnelInput({
    entries: [...canonical.entries, ...canonical.entries],
    cost_observations: [...canonical.cost_observations, ...canonical.cost_observations],
  });
  const replayed = projectCohort(duplicated);
  assert.equal(replayed.ok, true);
  assert.deepEqual(replayed.funnel, expected, 'a replayed root is a no-op, not a second lead or a second cost');
});

test('AC-002 (property): cohort denominators and per-lead costs are observed integer arithmetic', () => {
  const genCohort = {
    name: 'generatedCohort',
    draw(rng) {
      const leadCount = 1 + Math.floor(rng() * 4);
      const entries = [];
      const costObservations = [];
      const stageCounts = Object.fromEntries(FUNNEL_STAGES.map((stage) => [stage, 0]));
      const stageEntryCounts = Object.fromEntries(FUNNEL_STAGES.map((stage) => [stage, 0]));
      let generationTotal = 0;
      let discoveryTotal = 0;
      let outreachTotal = 0;
      let paidLeadCount = 0;
      let paidOrderCount = 0;
      const services = {};
      let publishedWithoutPurchase = 0;
      let purchasedWithoutPublication = 0;

      for (let index = 0; index < leadCount; index += 1) {
        const leadId = `mi:lead ${index}:hastings`;
        const sourceUrl = `https://registry.example.invalid/filing/lead-${index}`;
        const discoveredMs = Date.parse(COHORT_FROM)
          + Math.floor(rng() * 7) * DAY
          + Math.floor(rng() * 23) * HOUR
          + Math.floor(rng() * 59) * 60 * 1000;
        const chainLength = 1 + Math.floor(rng() * FUNNEL_STAGES.length);
        const claimRef = `claim_${String(index).padStart(20, '0')}`;
        let generated = false;
        let published = false;

        for (let stageIndex = 0; stageIndex < chainLength; stageIndex += 1) {
          const stage = FUNNEL_STAGES[stageIndex];
          const occurredAt = iso(discoveredMs + stageIndex * HOUR + Math.floor(rng() * 1000));
          const entry = {
            schema_version: 1,
            kind: 'funnel-stage-entry',
            workspace_id: WORKSPACE_A,
            lead_id: leadId,
            stage,
            occurred_at: occurredAt,
            root_ref: `root_${index}_${stage}`,
          };
          if (stage === 'discovered') entry.source_url = sourceUrl;
          if (stage === 'generated') {
            entry.artifact_id = `artifact-${index}-${stage}`;
            entry.cost_micro_usd = Math.floor(rng() * 250000);
            generationTotal += entry.cost_micro_usd;
            generated = true;
          }
          if (stage === 'approved') entry.artifact_id = `artifact-${index}-generated`;
          if (stage === 'engaged') entry.activity_type = QUALIFYING_TYPES[0];
          if (stage === 'claimed') {
            entry.claim_ref = claimRef;
            entry.verification_ref = `verification_${index}`;
          }
          if (stage === 'imported' || stage === 'published') entry.claim_ref = claimRef;
          if (stage === 'published') published = true;
          entries.push(entry);
          stageCounts[stage] += 1;
          stageEntryCounts[stage] += 1;
        }

        // The observation ledger: observed discovery spend for the source,
        // and optional trailing outreach spend for the lead (after the
        // window's close — the window bounds discovery only).
        const discoveryAmount = Math.floor(rng() * 5000000);
        costObservations.push({
          schema_version: 1,
          kind: 'funnel-cost-observation',
          workspace_id: WORKSPACE_A,
          observation_id: `fco_disc_${index}`,
          scope: 'discovery',
          basis: 'observed',
          amount_micro_usd: discoveryAmount,
          observed_at: iso(discoveredMs + 30 * 60 * 1000),
          source_url: sourceUrl,
        });
        discoveryTotal += discoveryAmount;

        if (rng() < 0.5) {
          const outreachAmount = Math.floor(rng() * 900000);
          costObservations.push({
            schema_version: 1,
            kind: 'funnel-cost-observation',
            workspace_id: WORKSPACE_A,
            observation_id: `fco_out_${index}`,
            scope: 'outreach',
            basis: 'observed',
            amount_micro_usd: outreachAmount,
            observed_at: iso(Date.parse(COHORT_TO) + index * HOUR),
            lead_id: leadId,
          });
          outreachTotal += outreachAmount;
        }

        // The parallel branch is optional and only legal after a claim.
        let purchased = false;
        if (chainLength > 6 && rng() < 0.6) {
          const service = PAID_TIERS[Math.floor(rng() * PAID_TIERS.length)];
          const orderId = `ord_${String(index).padStart(20, '0')}`;
          const paidAt = iso(discoveredMs + 9 * HOUR);
          entries.push({
            schema_version: 1,
            kind: 'funnel-stage-entry',
            workspace_id: WORKSPACE_A,
            lead_id: leadId,
            stage: PARALLEL_BRANCH,
            occurred_at: paidAt,
            root_ref: `root_${index}_paid`,
            order_id: orderId,
            claim_ref: claimRef,
            service,
          });
          // The same order read back under a second root is one order, never
          // two; the branch counts distinct order ids.
          entries.push({
            schema_version: 1,
            kind: 'funnel-stage-entry',
            workspace_id: WORKSPACE_A,
            lead_id: leadId,
            stage: PARALLEL_BRANCH,
            occurred_at: iso(Date.parse(paidAt) + 1000),
            root_ref: `root_${index}_paid_replay`,
            order_id: orderId,
            claim_ref: claimRef,
            service,
          });
          paidLeadCount += 1;
          paidOrderCount += 1;
          services[service] = (services[service] ?? 0) + 1;
          purchased = true;
        }

        if (generated && !purchased) publishedWithoutPurchase += published ? 1 : 0;
        if (purchased && !published) purchasedWithoutPublication += 1;
      }

      // Spend on a source with no lead stays visible, never a silent drop.
      const noLeadAmount = Math.floor(rng() * 4000000);
      costObservations.push({
        schema_version: 1,
        kind: 'funnel-cost-observation',
        workspace_id: WORKSPACE_A,
        observation_id: 'fco_disc_no_lead',
        scope: 'discovery',
        basis: 'observed',
        amount_micro_usd: noLeadAmount,
        observed_at: iso(Date.parse(COHORT_FROM) + 2 * DAY),
        source_url: 'https://search.example.invalid/no-lead',
      });
      discoveryTotal += noLeadAmount;

      return {
        input: {
          workspace_id: WORKSPACE_A,
          cohort_from: COHORT_FROM,
          cohort_to: COHORT_TO,
          entries,
          cost_observations: costObservations,
        },
        expected: {
          leadCount,
          stageCounts,
          stageEntryCounts,
          generationTotal,
          discoveryTotal,
          outreachTotal,
          paidLeadCount,
          paidOrderCount,
          services,
          publishedWithoutPurchase,
          purchasedWithoutPublication,
        },
      };
    },
  };

  forAll(
    'AC-002: observed counts and integer floors reproduce independently',
    { seed: 20261226, cases: 60 },
    [genCohort],
    ({ input, expected }) => {
      const result = projectCohort(input);
      assert.equal(result.ok, true, JSON.stringify(result));
      const { funnel } = result;
      assert.equal(funnel.denominator, expected.leadCount);
      for (const stage of FUNNEL_STAGES) {
        assert.equal(funnel.stages[stage].lead_count, expected.stageCounts[stage], `${stage} lead count`);
        assert.equal(funnel.stages[stage].entry_count, expected.stageEntryCounts[stage], `${stage} entry count`);
      }
      assertNoAssumedRates(funnel);

      assert.equal(funnel.parallel.paid_assistance.lead_count, expected.paidLeadCount);
      assert.equal(funnel.parallel.paid_assistance.order_count, expected.paidOrderCount, 'distinct orders, never roots');
      assert.deepEqual(funnel.parallel.paid_assistance.services, expected.services);
      assert.equal(funnel.parallel.free_publications, expected.publishedWithoutPurchase);
      assert.equal(funnel.parallel.paid_without_publication, expected.purchasedWithoutPublication);

      assert.equal(funnel.costs.discovery_micro_usd, expected.discoveryTotal);
      assert.equal(funnel.costs.generation_micro_usd, expected.generationTotal);
      assert.equal(funnel.costs.outreach_micro_usd, expected.outreachTotal);
      assert.equal(funnel.costs.total_micro_usd, expected.discoveryTotal + expected.generationTotal + expected.outreachTotal);
      assert.deepEqual(
        funnel.costs.per_qualified_lead,
        perLead(expected.discoveryTotal, expected.stageCounts.qualified),
      );
      assert.deepEqual(
        funnel.costs.per_generated_lead,
        perLead(expected.discoveryTotal + expected.generationTotal, expected.stageCounts.generated),
      );
      assert.deepEqual(
        funnel.costs.per_paid_lead,
        perLead(expected.discoveryTotal + expected.generationTotal + expected.outreachTotal, expected.paidLeadCount),
      );
    },
  );
});

test('AC-002 (property): an estimate never divides, a raw visit never engages and a free claim is never a purchase', () => {
  forAll(
    'AC-002: every estimated observation refuses before any arithmetic',
    { seed: 20261227, cases: 80 },
    [gen.pick(['discovery', 'outreach'], 'scope'), gen.int(0, 1000000)],
    (scope, amount) => {
      const observation = {
        schema_version: 1,
        kind: 'funnel-cost-observation',
        workspace_id: WORKSPACE_A,
        observation_id: `fco_${scope}_${amount}`,
        scope,
        basis: 'estimated',
        amount_micro_usd: amount,
        observed_at: iso(Date.parse(COHORT_FROM) + HOUR),
        ...(scope === 'discovery'
          ? { source_url: 'https://registry.example.invalid/filing/estimated' }
          : { lead_id: 'mi:estimated lead:hastings' }),
      };
      assert.equal(checkCostObservation(observation).refusal, 'cost_basis_estimated');
    },
  );

  forAll(
    'AC-002: a scanner-like GET is not engagement',
    { seed: 20261228, cases: 60 },
    [gen.pick(['raw_visit', 'page_view', 'bot', 'scanner', 'crawler'], 'non-qualifying type')],
    (activityType) => {
      const entry = {
        schema_version: 1,
        kind: 'funnel-stage-entry',
        workspace_id: WORKSPACE_A,
        lead_id: 'mi:raw visit lead:hastings',
        stage: 'engaged',
        occurred_at: COHORT_FROM,
        root_ref: 'root_raw_visit',
        activity_type: activityType,
      };
      assert.equal(checkStageEntry(entry).refusal, 'entry_not_qualifying');
    },
  );

  forAll(
    'AC-002: the free claim is the product, never a paid kind',
    { seed: 20261229, cases: 60 },
    [gen.pick(['free', 'free_claim', 'none', 'unpaid'], 'non-paid service')],
    (service) => {
      const entry = {
        schema_version: 1,
        kind: 'funnel-stage-entry',
        workspace_id: WORKSPACE_A,
        lead_id: 'mi:free claim lead:hastings',
        stage: PARALLEL_BRANCH,
        occurred_at: COHORT_FROM,
        root_ref: 'root_free_claim',
        order_id: 'ord_00000000000000000000',
        claim_ref: 'claim_00000000000000000000',
        service,
      };
      assert.equal(checkStageEntry(entry).refusal, 'entry_unpaid_service');
    },
  );

  const estimated = buildCostObservation({ basis: 'estimated' });
  assert.equal(checkCostObservation(estimated).refusal, 'cost_basis_estimated');
});
