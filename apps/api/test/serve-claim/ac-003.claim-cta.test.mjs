// AC-003 claim CTA slice tests (M4 workstream A).
//
// Acceptance line: "independent customer can complete free launch with no
// purchase once L&O gate is satisfied." This slice is the CTA half: the whole
// offer at configured prices, the ungated free route, and the assistance
// request as a separate act.
//
// These are the slice's own regression tests. The milestone acceptance suite
// in apps/api/test/m4 stays skipped until the wiring stream registers this
// seam in src/server.mjs; every behavior asserted there for the CTA is
// asserted here over the same HTTP surface and the same frozen fixtures.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { TOKENS } from '../helpers.mjs';
import { CLAIM_MANIFEST } from '../../../../tests/helpers/m4-fixture.mjs';
import {
  ARTIFACT_ID,
  LEAD_REF,
  OTHER_WORKSPACE,
  PRICING_VERSION,
  WORKSPACE,
  askForHelp,
  buildAssistance,
  buildChoice,
  chooseTier,
  pricingFor,
  readCta,
  withClaimCtaApi,
} from './support.mjs';

const ok = (status) => status === 200 || status === 201;
const refused = (status) => [400, 401, 403, 404, 409, 410, 422, 503].includes(status);

function assertRefused(response, code, label) {
  assert.ok(refused(response.status), `${label}: expected a refusal, got ${response.status} ${response.text}`);
  assert.match(JSON.stringify(response.body ?? {}), new RegExp(code), `${label}: ${code}`);
}

const ctaOf = (response) => response.body?.cta ?? response.body;

test('AC-003: the CTA offers all three tiers at configured prices with the ungated free route and both controls', () =>
  withClaimCtaApi(async ({ call }) => {
    const response = await readCta(call);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const cta = ctaOf(response);

    assert.equal(cta.kind, 'claim-cta');
    assert.equal(cta.chrome_id, 'claim-portal-chrome', 'the CTA is anchored in the claim chrome');
    assert.equal(cta.workspace_id, WORKSPACE);
    assert.equal(cta.lead_ref, LEAD_REF);
    assert.equal(cta.artifact_id, ARTIFACT_ID);
    assert.equal(cta.bundle_sha256, CLAIM_MANIFEST.bundle_sha256);
    assert.equal(cta.pricing_config_version, PRICING_VERSION, 'the CTA names the config version it rendered');

    assert.equal(cta.offers.length, 3, 'all three tiers are offered, paid ones included');
    const byTier = Object.fromEntries(cta.offers.map((offer) => [offer.tier, offer]));
    assert.equal(byTier.free.price_usd, 0, 'the free claim is $0');
    assert.equal(byTier.guided.price_usd, 99);
    assert.equal(byTier.done_for_you.price_usd, 299);
    assert.equal(byTier.done_for_you.introductory, true);
    assert.equal(byTier.done_for_you.standard_price_usd, 399);
    for (const offer of cta.offers) {
      assert.match(offer.statement, /ZIP/, `${offer.tier}: every tier names the ZIP deliverable`);
    }
    for (const marker of ['$0', 'no payment', 'no call']) {
      assert.ok(byTier.free.statement.toLowerCase().includes(marker), `free offer marker: ${marker}`);
    }
    assert.match(byTier.done_for_you.statement, /introductory/i);
    assert.match(byTier.done_for_you.statement, /\$399/);

    const kinds = cta.free_route.map((step) => step.kind);
    assert.deepEqual(kinds, ['owner_verification', 'tier_choice', 'zip_download'],
      'the free route verifies, lets the owner choose, then downloads');
    assert.ok(!kinds.includes('payment'), 'no paywall on the free route');
    assert.ok(!kinds.includes('call_scheduling') && !kinds.includes('consultation'),
      'no required call on the free route');
    assert.ok(!kinds.includes('assistance_request'), 'the assistance ask is not a gate step');
    assert.equal(cta.preselected_tier, 'free', 'only the honest free default is highlighted');
    assert.equal(cta.controls.tier_choice, true);
    assert.equal(cta.controls.assistance_request, true);
  }));

test('AC-003: prices and introductory disclosure re-render from configuration, never from a hardcoded table', () =>
  withClaimCtaApi(async ({ call }) => {
    const response = await readCta(call);
    const cta = ctaOf(response);
    const byTier = Object.fromEntries(cta.offers.map((offer) => [offer.tier, offer]));
    assert.equal(byTier.guided.price_usd, 149);
    assert.match(byTier.guided.statement, /\$149/);
    assert.equal(byTier.done_for_you.price_usd, 349);
    assert.equal(byTier.done_for_you.standard_price_usd, 449);
    assert.match(byTier.done_for_you.statement, /\$349/);
    assert.match(byTier.done_for_you.statement, /\$449/);
    assert.match(byTier.done_for_you.statement, /introductory/i);
  }, {
    pricing: pricingFor({
      guided: { price_usd: 149 },
      done_for_you: { price_usd: 349, introductory: true, standard_price_usd: 449 },
    }),
  }));

test('AC-003: a non-introductory configured price is shown without inventing a standard price', () =>
  withClaimCtaApi(async ({ call }) => {
    const cta = ctaOf(await readCta(call));
    const offer = cta.offers.find((entry) => entry.tier === 'done_for_you');
    assert.equal(offer.price_usd, 349);
    assert.equal(offer.introductory, undefined);
    assert.equal('standard_price_usd' in offer, false);
    assert.match(offer.statement, /\$349/);
    assert.doesNotMatch(offer.statement, /introductory/i);
  }, {
    pricing: pricingFor({ done_for_you: { price_usd: 349 } }),
  }));

test('AC-003: a config that prices the free claim, omits a paid price or hides a displayed price refuses', async () => {
  const cases = [
    [pricingFor({ free: { price_usd: 1 } }), 'free_tier_priced', 'priced free claim'],
    [pricingFor({ guided: { price_usd: 0 } }), 'price_not_configured', 'unconfigured guided price'],
    [pricingFor({
      guided: { price_usd: 99, statement: 'Guided launch — we assist while you launch the same website ZIP.' },
    }), 'offer_price_not_displayed', 'hidden guided price'],
  ];
  for (const [pricing, code, label] of cases) {
    await withClaimCtaApi(async ({ call }) => {
      assertRefused(await readCta(call), code, label);
    }, { pricing });
  }
});

test('AC-003: missing pricing configuration fails closed instead of falling back to a hardcoded price', () =>
  withClaimCtaApi(async ({ call }) => {
    const response = await readCta(call);
    assert.equal(response.status, 503);
    assert.equal(response.body.error, 'pricing_unavailable');
    assert.equal(JSON.stringify(response.body).includes('299'), false);
  }, { pricing: null }));

test('AC-003: anonymous, ingest-scoped and cross-workspace callers never read the CTA', () =>
  withClaimCtaApi(async ({ call }) => {
    assert.equal((await call('GET', `/v1/claim-cta?lead_ref=${encodeURIComponent(LEAD_REF)}&artifact_id=${ARTIFACT_ID}`)).status, 401);
    assert.equal((await readCta(call, {}, TOKENS.ingest)).status, 403);
    const crossTenant = await readCta(call, {}, TOKENS.otherAdmin);
    assert.equal(crossTenant.status, 404);
    assert.match(JSON.stringify(crossTenant.body), /lead_not_found/);
  }));

test('AC-003: an unknown lead, unknown artifact, extra query field or swapped manifest refuses', () =>
  withClaimCtaApi(async ({ call, artifactsDir }) => {
    assertRefused(await readCta(call, { leadRef: 'mi:nobody:nowhere' }), 'lead_not_found', 'unknown lead');
    assertRefused(await readCta(call, { artifactId: 'f'.repeat(20) }), 'artifact_not_found', 'unknown artifact');
    const injected = await call('GET',
      `/v1/claim-cta?lead_ref=${encodeURIComponent(LEAD_REF)}&artifact_id=${ARTIFACT_ID}&url=https://fetch.example.invalid/site.zip`,
      { token: TOKENS.admin });
    assertRefused(injected, 'cta_request_malformed', 'URL query field');

    const manifestPath = path.join(artifactsDir, ARTIFACT_ID, 'manifest.json');
    fs.writeFileSync(manifestPath, `${JSON.stringify({ ...CLAIM_MANIFEST, workspace_id: OTHER_WORKSPACE }, null, 2)}\n`);
    assertRefused(await readCta(call), 'artifact_version_mismatch', 'cross-workspace manifest');
  }));

test('AC-003: the tier choice records the choice only, is workspace-scoped and idempotent', () =>
  withClaimCtaApi(async ({ call, db }) => {
    for (const tier of ['free', 'guided', 'done_for_you']) {
      const response = await chooseTier(call, buildChoice({ tier }));
      assert.equal(response.status, 200, `${tier}: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.choice.tier, tier);
      assert.equal(response.body.choice.workspace_id, WORKSPACE);
      assert.equal(response.body.choice.lead_ref, LEAD_REF);
    }

    assertRefused(await chooseTier(call, { ...buildChoice(), assistance_note: 'Please call me before I claim.' }),
      'claim_bundles_assistance', 'bundled assistance');
    assertRefused(await chooseTier(call, buildChoice({ tier: 'premium' })), 'tier_choice_malformed', 'unknown tier');
    const noInstant = buildChoice();
    delete noInstant.chosen_at;
    assertRefused(await chooseTier(call, noInstant), 'tier_choice_malformed', 'missing instant');
    assert.equal((await chooseTier(call, buildChoice({ workspace_id: OTHER_WORKSPACE }))).status, 403);
    assert.equal((await chooseTier(call, buildChoice({ workspace_id: OTHER_WORKSPACE, lead_ref: LEAD_REF }), TOKENS.otherAdmin)).status, 404);
    assertRefused(await chooseTier(call, buildChoice({ lead_ref: 'mi:nobody:nowhere' })), 'lead_not_found', 'unknown lead');

    const before = db.prepare('SELECT count(*) AS n FROM claim_tier_choice').get().n;
    assert.equal((await chooseTier(call, buildChoice({ tier: 'free', chosen_at: '2026-12-02T13:06:00.000Z' }))).status, 200);
    const after = db.prepare('SELECT count(*) AS n FROM claim_tier_choice').get().n;
    assert.equal(after, before + 1);
    assert.equal((await chooseTier(call, buildChoice({ tier: 'free', chosen_at: '2026-12-02T13:06:00.000Z' }))).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_tier_choice').get().n, after,
      'an identical choice replayed appends nothing twice');
  }));

test('AC-003: the assistance request is a separate record, standalone or claim-linked, and never carries a tier or channel', () =>
  withClaimCtaApi(async ({ call, db }) => {
    const standalone = await askForHelp(call, buildAssistance());
    assert.equal(standalone.status, 200, JSON.stringify(standalone.body));
    assert.equal(standalone.body.record.claim_ref, null);

    // migrations/0002 provisions claim_record; keep the frozen shape if it is absent.
    db.exec(`CREATE TABLE IF NOT EXISTS claim_record (
      workspace_id TEXT NOT NULL, claim_id TEXT NOT NULL, lead_ref TEXT NOT NULL,
      owner_ref TEXT NOT NULL, tier TEXT NOT NULL, artifact_id TEXT NOT NULL,
      bundle_sha256 TEXT NOT NULL, iat INTEGER NOT NULL, exp INTEGER NOT NULL,
      state TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, claim_id)
    );`);
    db.prepare(`INSERT INTO claim_record VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(WORKSPACE, 'claim_4f9c1e2b7a6d5f0e3c8b', LEAD_REF, 'ovr_fixture', 'free',
        ARTIFACT_ID, CLAIM_MANIFEST.bundle_sha256, 1796216400, 1796217000, 'minted', '2026-12-02T12:00:00.000Z');

    const linked = await askForHelp(call, buildAssistance({
      assistance_id: `asr_${'b'.repeat(20)}`,
      claim_ref: 'claim_4f9c1e2b7a6d5f0e3c8b',
    }));
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.record.claim_ref, 'claim_4f9c1e2b7a6d5f0e3c8b');

    assertRefused(await askForHelp(call, buildAssistance({
      assistance_id: `asr_${'c'.repeat(20)}`,
      claim_ref: `claim_${'f'.repeat(20)}`,
    })), 'claim_unauthorized', 'claim of another record');

    for (const [field, value] of [
      ['tier', 'guided'],
      ['contact_email', 'owner@example.invalid'],
      ['phone', '+1 555 0100'],
      ['price_usd', 99],
    ]) {
      assertRefused(await askForHelp(call, buildAssistance({
        assistance_id: `asr_${'d'.repeat(20)}`,
        [field]: value,
      })), 'assistance_request_overprivileged', `overprivileged ${field}`);
    }
    assertRefused(await askForHelp(call, buildAssistance({ assistance_id: 'help-42' })),
      'assistance_request_malformed', 'bad id');
    assert.equal((await askForHelp(call, buildAssistance({ workspace_id: OTHER_WORKSPACE }))).status, 403);
    assert.equal((await askForHelp(call, buildAssistance({ workspace_id: OTHER_WORKSPACE }), TOKENS.otherAdmin)).status, 404);

    const before = db.prepare('SELECT count(*) AS n FROM claim_assistance_record').get().n;
    assert.equal((await askForHelp(call, buildAssistance({
      assistance_id: `asr_${'e'.repeat(20)}`,
    }))).status, 200);
    assert.equal((await askForHelp(call, buildAssistance({
      assistance_id: `asr_${'e'.repeat(20)}`,
    }))).status, 200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_assistance_record').get().n, before + 1,
      'the same assistance id replayed appends nothing twice');
    assertRefused(await askForHelp(call, buildAssistance({
      assistance_id: `asr_${'e'.repeat(20)}`,
      requested_at: '2026-12-02T16:00:00.000Z',
    })), 'assistance_request_conflict', 'same id, different request');
  }));

test('AC-003: the two controls cannot be reached through each other, and no unauthenticated door exists', () =>
  withClaimCtaApi(async ({ call }) => {
    assert.equal((await call('POST', '/v1/claim-cta/tier-choice', { body: buildChoice() })).status, 401);
    assert.equal((await call('POST', '/v1/claim-cta/assistance', { body: buildAssistance() })).status, 401);
    assertRefused(await call('POST', '/v1/claim-cta/tier-choice', {
      token: TOKENS.admin,
      body: { choice: buildChoice(), assistance_note: 'please call me' },
    }), 'claim_bundles_assistance', 'assistance note beside the choice');
    assertRefused(await call('POST', '/v1/claim-cta/assistance', {
      token: TOKENS.admin,
      body: { assistance: buildAssistance(), tier: 'guided' },
    }), 'assistance_request_overprivileged', 'tier beside the assistance request');
    assert.equal((await chooseTier(call, buildChoice(), TOKENS.ingest)).status, 403);
    assert.equal((await askForHelp(call, buildAssistance(), TOKENS.ingest)).status, 403);

    const getChoice = await call('GET', '/v1/claim-cta/tier-choice', { token: TOKENS.admin });
    assert.equal(getChoice.status, 404, 'the choice route is POST only');
    const getAssistance = await call('GET', '/v1/claim-cta/assistance', { token: TOKENS.admin });
    assert.equal(getAssistance.status, 404, 'the assistance route is POST only');
    const postCta = await call('POST', '/v1/claim-cta', { token: TOKENS.admin, body: {} });
    assert.equal(postCta.status, 404, 'the CTA route is GET only');
  }));
