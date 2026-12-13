// Verified business facts (M2): the store accepts only what the contract's
// decision table verifies, records provenance, and omits everything else.
//
// docs/contracts/BUSINESS-FACTS-AND-ASSETS.md §1-§6 and §9. The frozen fixture
// is replayed through POST /v1/business/briefs on the real server and store;
// every expected accepted/omitted set is the fixture's own, never the
// implementation's arithmetic. The edge/refusal cases are the contract's
// executable table.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FACTS_FIXTURE,
  TOKENS,
  WORKSPACE,
  briefEnvelope,
  briefRows,
  factRows,
  insertLeadVariant,
  postBrief,
  seedFactsLeads,
  withVerifiedFactsApi,
} from './support.mjs';

const LAWN = FACTS_FIXTURE.briefs[0];
const CLEANING = FACTS_FIXTURE.briefs[1];
const AUTO = FACTS_FIXTURE.briefs[2];

const kindsOf = (facts) => facts.map((fact) => fact.kind).sort();
const pathsOf = (assets) => assets.map((asset) => asset.path).sort();

const validBusinessName = {
  kind: 'business_name',
  value: 'Demo Lawn Care',
  source_kind: 'state_filing',
  source_url: 'https://lara.example.invalid/filings/2026-demo-lawn-care',
  observed_at: '2026-11-24',
  verified: true,
};

test('M2 verified facts: the three frozen briefs replay with provenance, omissions and licensed assets', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);

  for (const brief of FACTS_FIXTURE.briefs) {
    const response = await postBrief(call, briefEnvelope(brief));
    assert.equal(response.status, 200, `${brief.lead_id}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.workspace_id, WORKSPACE, 'the workspace comes from the token');
    assert.equal(response.body.lead_id, brief.lead_id);
    assert.match(response.body.brief_id, /^brief_[0-9a-f]{20}$/);
    assert.equal(response.body.recorded_by, 'operator:fixture', 'the recording operator comes from the token');
    assert.ok(Date.parse(response.body.recorded_at) >= Date.parse(FACTS_FIXTURE.frozen_at),
      'the store clock is the app clock');

    // The contract's own expected sets: accepted and omitted facts, accepted
    // and refused assets. Nothing is added or silently rewritten.
    assert.deepEqual(kindsOf(response.body.facts), [...brief.expected.accepted_kinds].sort(),
      `${brief.lead_id}: accepted kinds`);
    assert.deepEqual(response.body.omitted.map((entry) => entry.kind).sort(),
      [...brief.expected.omitted_kinds].sort(), `${brief.lead_id}: omitted kinds`);
    assert.deepEqual(pathsOf(response.body.assets), [...brief.expected.accepted_asset_paths].sort(),
      `${brief.lead_id}: accepted assets`);
    assert.deepEqual(pathsOf(response.body.refused_assets), [...brief.expected.refused_asset_paths].sort(),
      `${brief.lead_id}: refused assets`);

    // Every accepted fact carries complete provenance and the human's
    // verification; its value equals the fixture's own.
    for (const accepted of response.body.facts) {
      const source = brief.facts.find((fact) => fact.kind === accepted.kind);
      assert.deepEqual(accepted.value, source.value, `${accepted.kind}: value preserved`);
      assert.equal(accepted.source_kind, source.source_kind, `${accepted.kind}: source kind`);
      assert.equal(accepted.source_url, source.source_url, `${accepted.kind}: source url`);
      assert.equal(accepted.observed_at, source.observed_at, `${accepted.kind}: observation date`);
      assert.equal(accepted.verified, true, `${accepted.kind}: a recorded human verification`);
    }

    // An omission never carries a value, in the response or in the store.
    for (const omitted of response.body.omitted) {
      assert.equal('value' in omitted, false, `${omitted.kind}: an omission never carries a value`);
      assert.ok(omitted.reason, `${omitted.kind}: the omission records why`);
    }
    const omittedRows = db.prepare(`
      SELECT kind, value_json FROM business_fact
      WHERE workspace_id = ? AND brief_id = ? AND decision = 'omit_fact'
    `).all(WORKSPACE, response.body.brief_id);
    assert.equal(omittedRows.length, response.body.omitted.length);
    for (const row of omittedRows) assert.equal(row.value_json, null, `${row.kind}: no value is stored for an omission`);

    // Every accepted asset is licensed with provenance; a refused one only
    // records why it was refused.
    for (const asset of response.body.assets) {
      assert.ok(['CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'purchased-commercial'].includes(asset.license));
      assert.match(asset.source_url, /^https:\/\//, `${asset.path}: the licensor's page is cited`);
      assert.equal(asset.verified, true);
      assert.equal('bytes' in asset, false, `${asset.path}: the store never holds asset bytes`);
    }
    for (const refused of response.body.refused_assets) {
      assert.ok(refused.reason, `${refused.path}: the refusal records why`);
      assert.equal('bytes' in refused, false);
    }

    assert.deepEqual(response.body.summary, {
      accepted_facts: response.body.facts.length,
      omitted_facts: response.body.omitted.length,
      accepted_assets: response.body.assets.length,
      refused_assets: response.body.refused_assets.length,
    });
  }
}));

test('M2 verified facts: an unknown fact is omitted, not filled in, and produces no accepted value', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const response = await postBrief(call, briefEnvelope(LAWN, {
    facts: [{ kind: 'hours', value: null }],
    assets: [],
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.facts, [], 'an all-unknown brief accepts nothing');
  assert.deepEqual(response.body.omitted, [{ kind: 'hours', reason: 'unknown' }]);

  const stored = db.prepare('SELECT decision, value_json FROM business_fact WHERE brief_id = ?')
    .all(response.body.brief_id);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].decision, 'omit_fact');
  assert.equal(stored[0].value_json, null);
}));

test('M2 verified facts: the edge cases omit with the contract reason and never store the value', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const expectedReasons = [
    'filing_is_not_operation',
    'unknown_source',
    'provenance_incomplete_or_unverified',
    'source_not_allowed_for_kind',
  ];
  assert.equal(FACTS_FIXTURE.edge_cases.length, expectedReasons.length);

  for (const [index, edge] of FACTS_FIXTURE.edge_cases.entries()) {
    const before = factRows(db);
    const response = await postBrief(call, briefEnvelope(LAWN, { facts: edge.facts, assets: [] }));
    assert.equal(response.status, 200, `${edge.name}: ${JSON.stringify(response.body)}`);
    assert.deepEqual(response.body.facts, [], `${edge.name}: nothing accepted`);
    assert.deepEqual(response.body.omitted, [{ kind: edge.facts[0].kind, reason: expectedReasons[index] }],
      `${edge.name}: decision reason`);
    assert.equal(factRows(db), before + 1, 'only the omission row is written');
  }
}));

test('M2 verified facts: a prohibited or uncontracted kind refuses the whole brief and writes nothing', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const before = { briefs: briefRows(db), facts: factRows(db) };

  for (const refusal of FACTS_FIXTURE.refusal_cases) {
    const response = await postBrief(call, briefEnvelope(LAWN, { facts: refusal.facts, assets: [] }));
    assert.equal(response.status, 422, `${refusal.name}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error, 'brief_refused');
    assert.equal(response.body.reason, refusal.expected_reason);
  }

  // A valid fact alongside a fabrication still refuses the whole brief: no
  // partial brief survives.
  const mixed = await postBrief(call, briefEnvelope(LAWN, {
    facts: [
      validBusinessName,
      { kind: 'review', source_kind: 'business_website', source_url: 'https://demolawncare.example.invalid/', observed_at: '2026-11-25', verified: true },
    ],
    assets: [],
  }));
  assert.equal(mixed.status, 422);
  assert.equal(mixed.body.error, 'brief_refused');
  assert.equal(mixed.body.reason, 'prohibited_kind');

  assert.equal(briefRows(db), before.briefs, 'no refused brief row');
  assert.equal(factRows(db), before.facts, 'no refused fact row');
}));

test('M2 verified facts: an unverified value is omitted, never stored and never echoed', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const secret = 'Unverified Harbour District service area';
  const response = await postBrief(call, briefEnvelope(LAWN, {
    facts: [{
      kind: 'service_area',
      value: secret,
      source_kind: 'business_website',
      source_url: 'https://demolawncare.example.invalid/',
      observed_at: '2026-11-25',
      verified: false,
    }],
    assets: [],
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.facts, []);
  assert.deepEqual(response.body.omitted, [{ kind: 'service_area', reason: 'provenance_incomplete_or_unverified' }]);
  assert.equal(response.text.includes(secret), false, 'the dropped value is not echoed');

  const leaked = db.prepare("SELECT count(*) AS n FROM business_fact WHERE value_json LIKE '%Harbour%'").get().n;
  assert.equal(leaked, 0, 'the dropped value has no column to live in');
}));

test('M2 verified facts: channel facts inherit only the lead store\'s verified channel', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);

  // The frozen landscaping brief's email is the ingestion fixture's verified
  // channel, so it is accepted.
  const accepted = await postBrief(call, briefEnvelope(LAWN));
  assert.equal(accepted.status, 200);
  assert.ok(accepted.body.facts.some((fact) => fact.kind === 'public_email'), 'the verified channel is accepted');

  // A different value, a contact URL the lead does not have, and a verified
  // channel on a lead the ingestion contract did not verify are all omitted.
  const replaceFact = (kind, overrides) => LAWN.facts.map((fact) => (
    fact.kind === kind ? { ...fact, ...overrides } : fact
  ));
  const wrongEmail = await postBrief(call, briefEnvelope(LAWN, {
    facts: replaceFact('public_email', { value: 'someone-else@demolawncare.example.invalid' }),
    assets: [],
  }));
  assert.equal(wrongEmail.status, 200);
  assert.deepEqual(
    wrongEmail.body.omitted.find((entry) => entry.kind === 'public_email'),
    { kind: 'public_email', reason: 'channel_not_accepted_by_ingestion' },
  );

  const wrongContactUrl = await postBrief(call, briefEnvelope(LAWN, {
    facts: replaceFact('contact_url', {
      value: 'https://demolawncare.example.invalid/contact',
      source_kind: 'business_website',
      source_url: 'https://demolawncare.example.invalid/contact',
      observed_at: '2026-11-25',
      verified: true,
    }),
    assets: [],
  }));
  assert.equal(wrongContactUrl.status, 200);
  assert.deepEqual(
    wrongContactUrl.body.omitted.find((entry) => entry.kind === 'contact_url'),
    { kind: 'contact_url', reason: 'channel_not_accepted_by_ingestion' },
  );

  // A lead row that carries an email but is not `contact_verified` must not
  // supply a channel, even when the posted value matches exactly.
  insertLeadVariant(db, {
    leadId: 'mi:demo audit co:wyoming',
    businessName: 'Demo Audit Co',
    city: 'Wyoming',
    publicEmail: 'audit@demoaudit.example.invalid',
    contactVerified: 'no',
  });
  const unverifiedLead = await postBrief(call, {
    schema_version: 1,
    workspace_id: WORKSPACE,
    lead_id: 'mi:demo audit co:wyoming',
    facts: [
      { kind: 'business_name', value: 'Demo Audit Co', source_kind: 'state_filing', source_url: 'https://lara.example.invalid/filings/2026-demo-audit', observed_at: '2026-11-24', verified: true },
      { kind: 'public_email', value: 'audit@demoaudit.example.invalid', source_kind: 'business_website', source_url: 'https://demoaudit.example.invalid/', observed_at: '2026-11-24', verified: true },
    ],
    assets: [],
  });
  assert.equal(unverifiedLead.status, 200);
  assert.deepEqual(unverifiedLead.body.omitted, [{ kind: 'public_email', reason: 'channel_not_accepted_by_ingestion' }]);

  // The frozen cleaning brief's email is `verified: false`; it is omitted
  // before the channel check can even run.
  const cleaning = await postBrief(call, briefEnvelope(CLEANING));
  assert.equal(cleaning.status, 200);
  assert.ok(cleaning.body.omitted.some((entry) => entry.kind === 'public_email'));
}));

test('M2 verified facts: a brief cannot rename the lead it is filed under', () => withVerifiedFactsApi(async ({ call }) => {
  await seedFactsLeads(call);
  const renamed = await postBrief(call, briefEnvelope(LAWN, {
    facts: LAWN.facts.map((fact) => (fact.kind === 'business_name'
      ? { ...fact, value: 'Different Lawn Care' }
      : fact)),
    assets: [],
  }));
  assert.equal(renamed.status, 200);
  assert.deepEqual(
    renamed.body.omitted.find((entry) => entry.kind === 'business_name'),
    { kind: 'business_name', reason: 'conflicts_with_lead_record' },
  );

  const moved = await postBrief(call, briefEnvelope(LAWN, {
    facts: LAWN.facts.map((fact) => (fact.kind === 'city' ? { ...fact, value: 'Elsewhere' } : fact)),
    assets: [],
  }));
  assert.equal(moved.status, 200);
  assert.deepEqual(
    moved.body.omitted.find((entry) => entry.kind === 'city'),
    { kind: 'city', reason: 'conflicts_with_lead_record' },
  );
}));

test('M2 verified facts: a malformed accepted value refuses the brief and writes nothing', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const base = (overrides) => ({
    kind: 'service_area',
    value: 'Hastings and Middleville',
    source_kind: 'public_directory',
    source_url: 'https://directory.example.invalid/listings/demo-lawn-care',
    observed_at: '2026-11-25',
    verified: true,
    ...overrides,
  });
  const cases = [
    ['hours reverse interval', base({ kind: 'hours', value: { mon: [['18:00', '08:00']] } }), 'hours_interval_invalid'],
    ['hours unknown day', base({ kind: 'hours', value: { funday: [['08:00', '09:00']] } }), 'hours_day_unknown'],
    ['hours not a map', base({ kind: 'hours', value: 42 }), 'hours_must_be_a_day_map'],
    ['services empty', base({ kind: 'services', value: [] }), 'services_must_be_non_empty'],
    ['services duplicate', base({ kind: 'services', value: ['Mowing', 'Mowing'] }), 'services_duplicate'],
    ['services blank name', base({ kind: 'services', value: ['Mowing', ''] }), 'services_name_invalid'],
    ['credential type', base({ kind: 'credential', value: { type: 'insured', identifier: 'X' }, source_kind: 'operator_verification' }), 'credential_type_not_allowed'],
    ['credential shape', base({ kind: 'credential', value: { type: 'certification', identifier: 'CERT-1', insured: true }, source_kind: 'operator_verification' }), 'credential_shape_invalid'],
    ['plain fact value', base({ value: 42 }), 'fact_value_must_be_non_empty_string'],
  ];
  for (const [name, fact, reason] of cases) {
    const before = { briefs: briefRows(db), facts: factRows(db) };
    const response = await postBrief(call, briefEnvelope(LAWN, { facts: [fact], assets: [] }));
    assert.equal(response.status, 422, `${name}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error, 'brief_invalid', name);
    assert.equal(response.body.field, 'facts[0].value', name);
    assert.equal(response.body.reason, reason, name);
    assert.equal(briefRows(db), before.briefs, `${name}: no brief row`);
    assert.equal(factRows(db), before.facts, `${name}: no fact row`);
  }
}));

test('M2 verified facts: a credential is narrow, and duplicate kinds refuse the brief', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);

  const fromWebsite = await postBrief(call, briefEnvelope(LAWN, {
    facts: [{
      kind: 'credential',
      value: { type: 'state_trade_license', identifier: 'MI-00-0000' },
      source_kind: 'business_website',
      source_url: 'https://demolawncare.example.invalid/',
      observed_at: '2026-11-25',
      verified: true,
    }],
    assets: [],
  }));
  assert.equal(fromWebsite.status, 200);
  assert.deepEqual(fromWebsite.body.omitted, [{ kind: 'credential', reason: 'source_not_allowed_for_kind' }]);

  const before = briefRows(db);
  const duplicate = await postBrief(call, briefEnvelope(LAWN, {
    facts: [validBusinessName, { ...validBusinessName }],
    assets: [],
  }));
  assert.equal(duplicate.status, 422);
  assert.equal(duplicate.body.error, 'brief_invalid');
  assert.equal(duplicate.body.reason, 'duplicate_fact_kind');
  assert.equal(briefRows(db), before);
}));

test('M2 verified facts: the generated brief is scoped to the token workspace, not the body', () => withVerifiedFactsApi(async ({ call }) => {
  await seedFactsLeads(call);
  const forged = await postBrief(call, briefEnvelope(LAWN, { workspaceId: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52' }));
  assert.equal(forged.status, 403);
  assert.equal(forged.body.error, 'workspace_mismatch');

  const otherList = await call('GET', '/v1/business/briefs', { token: TOKENS.otherAdmin });
  assert.equal(otherList.status, 200);
  assert.deepEqual(otherList.body.briefs, [], 'the other workspace lists nothing');
}));
