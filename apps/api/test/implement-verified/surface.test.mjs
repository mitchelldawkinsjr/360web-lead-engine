// The verified-facts HTTP surface (M2): auth, workspace isolation, the
// append-only store and the human-verification guard.
//
// docs/contracts/BUSINESS-FACTS-AND-ASSETS.md §1 and AGENTS.md's
// workspace-scoping rule. Every success and refusal goes through the real
// `createApp` server and the real SQLite store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerVerifiedFactsRoutes } from '../../src/implement-verified/routes.mjs';
import { testConfig } from '../helpers.mjs';
import {
  FACTS_FIXTURE,
  OTHER_WORKSPACE,
  TOKENS,
  WORKSPACE,
  assetRows,
  briefEnvelope,
  briefRows,
  factRows,
  postBrief,
  seedFactsLeads,
  seedOtherWorkspace,
  withVerifiedFactsApi,
} from './support.mjs';

const LAWN = FACTS_FIXTURE.briefs[0];
const CLEANING = FACTS_FIXTURE.briefs[1];

const otherWorkspaceBrief = () => ({
  schema_version: 1,
  workspace_id: OTHER_WORKSPACE,
  lead_id: 'mi:other workspace co:othertown',
  facts: [{
    kind: 'business_name',
    value: 'Other Workspace Co',
    source_kind: 'state_filing',
    source_url: 'https://lara.example.invalid/filings/2026-other',
    observed_at: '2026-11-20',
    verified: true,
  }],
  assets: [],
});

test('M2 verified facts surface: an unauthenticated or ingest-scoped caller cannot read or write', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const before = { briefs: briefRows(db), facts: factRows(db) };

  assert.equal((await call('POST', '/v1/business/briefs', { body: briefEnvelope(LAWN) })).status, 401);
  assert.equal((await postBrief(call, briefEnvelope(LAWN), TOKENS.ingest)).status, 403);
  assert.equal((await call('GET', '/v1/business/briefs')).status, 401);
  assert.equal((await call('GET', '/v1/business/briefs', { token: TOKENS.ingest })).status, 403);
  assert.equal((await call('GET', '/v1/business/brief?brief_id=brief_00000000000000000000', { token: TOKENS.ingest })).status, 403);
  assert.equal((await call('GET', `/v1/business/brief/latest?lead_id=${encodeURIComponent(LAWN.lead_id)}`, { token: TOKENS.ingest })).status, 403);

  assert.equal(briefRows(db), before.briefs);
  assert.equal(factRows(db), before.facts);
}));

test('M2 verified facts surface: a malformed envelope is refused with a field and a reason', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const before = briefRows(db);
  const post = (overrides) => postBrief(call, { ...briefEnvelope(LAWN), ...overrides });

  const cases = [
    [{ schema_version: 2 }, 422, 'unsupported_schema_version'],
    [{ kind: 'marketing-brief' }, 422, 'brief_invalid', 'kind', 'kind_invalid'],
    [{ copy: { headline: 'Best in town' } }, 422, 'brief_invalid', 'copy', 'unknown_field'],
    [{ facts: [] }, 422, 'brief_invalid', 'facts', 'facts_must_be_a_non_empty_array'],
    [{ workspace_id: 'not-a-uuid' }, 422, 'brief_invalid', 'workspace_id'],
    [{ lead_id: 'acme' }, 422, 'brief_invalid', 'lead_id'],
  ];
  for (const [overrides, status, error, field, reason] of cases) {
    const response = await post(overrides);
    assert.equal(response.status, status, `${error}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error, error);
    if (field) assert.equal(response.body.field, field);
    if (reason) assert.equal(response.body.reason, reason);
  }

  const unknownFactKey = await post({ facts: [{ ...LAWN.facts[0], review_text: 'fabricated' }] });
  assert.equal(unknownFactKey.status, 422);
  assert.equal(unknownFactKey.body.error, 'brief_invalid');
  assert.equal(unknownFactKey.body.reason, 'unknown_field');

  const missingValue = await post({ facts: [{ ...LAWN.facts[0], value: undefined }] });
  assert.equal(missingValue.status, 422);
  assert.equal(missingValue.body.reason, 'value_required');

  const tooManyAssets = await post({
    assets: Array.from({ length: 65 }, (_, index) => ({
      kind: 'photo',
      path: `assets/${index}.jpg`,
      license: 'CC0-1.0',
      source_url: 'https://stock.example.invalid/photos/x',
      observed_at: '2026-11-25',
      verified: true,
    })),
  });
  assert.equal(tooManyAssets.status, 422);
  assert.equal(tooManyAssets.body.reason, 'assets_exceed_limit');

  assert.equal(briefRows(db), before, 'no malformed brief is written');
}));

test('M2 verified facts surface: a lead that does not exist is refused and writes nothing', () => withVerifiedFactsApi(async ({ call, db }) => {
  const before = briefRows(db);
  const response = await postBrief(call, briefEnvelope({ ...LAWN, lead_id: 'mi:ghost co:nowhere' }));
  assert.equal(response.status, 404);
  assert.equal(response.body.error, 'lead_not_found');
  assert.equal(briefRows(db), before);
}));

test('M2 verified facts surface: list, read and latest are workspace-scoped and newest-first', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const firstLawn = await postBrief(call, briefEnvelope(LAWN));
  const secondLawn = await postBrief(call, briefEnvelope(LAWN));
  const cleaning = await postBrief(call, briefEnvelope(CLEANING));
  for (const response of [firstLawn, secondLawn, cleaning]) assert.equal(response.status, 200);

  const list = await call('GET', '/v1/business/briefs', { token: TOKENS.admin });
  assert.equal(list.status, 200);
  assert.equal(list.body.workspace_id, WORKSPACE);
  assert.deepEqual(list.body.briefs.map((row) => row.brief_id), [
    cleaning.body.brief_id, secondLawn.body.brief_id, firstLawn.body.brief_id,
  ], 'newest first');
  assert.equal(typeof list.body.briefs[0].accepted_facts, 'number');

  const filtered = await call('GET', `/v1/business/briefs?lead_id=${encodeURIComponent(LAWN.lead_id)}`, { token: TOKENS.admin });
  assert.equal(filtered.status, 200);
  assert.deepEqual(filtered.body.briefs.map((row) => row.brief_id), [secondLawn.body.brief_id, firstLawn.body.brief_id]);

  const limited = await call('GET', '/v1/business/briefs?limit=1', { token: TOKENS.admin });
  assert.equal(limited.status, 200);
  assert.deepEqual(limited.body.briefs.map((row) => row.brief_id), [cleaning.body.brief_id]);

  for (const query of ['?unknown=1', '?limit=0', '?limit=101', '?limit=one', '?lead_id=not-a-key']) {
    const response = await call('GET', `/v1/business/briefs${query}`, { token: TOKENS.admin });
    assert.equal(response.status, 422, query);
    assert.equal(response.body.error, 'brief_query_invalid', query);
  }

  const read = await call('GET', `/v1/business/brief?brief_id=${secondLawn.body.brief_id}`, { token: TOKENS.admin });
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, secondLawn.body, 'the stored brief reads back whole');

  const latest = await call('GET', `/v1/business/brief/latest?lead_id=${encodeURIComponent(LAWN.lead_id)}`, { token: TOKENS.admin });
  assert.equal(latest.status, 200);
  assert.equal(latest.body.brief_id, secondLawn.body.brief_id);

  assert.equal((await call('GET', '/v1/business/brief?brief_id=brief_00000000000000000000', { token: TOKENS.admin })).status, 404);
  assert.equal((await call('GET', '/v1/business/brief?brief_id=not-a-brief', { token: TOKENS.admin })).status, 404);
  assert.equal((await call('GET', '/v1/business/brief?brief_id=', { token: TOKENS.admin })).status, 422);
  assert.equal((await call('GET', '/v1/business/brief', { token: TOKENS.admin })).status, 422);
  assert.equal((await call('GET', `/v1/business/brief/latest?lead_id=${encodeURIComponent('mi:ghost co:nowhere')}`, { token: TOKENS.admin })).status, 404);
  assert.equal((await call('GET', '/v1/business/brief/latest', { token: TOKENS.admin })).status, 422);
}));

test('M2 verified facts surface: another workspace neither lists nor reads the brief', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  seedOtherWorkspace(db);
  const mine = await postBrief(call, briefEnvelope(LAWN));
  assert.equal(mine.status, 200);

  const theirs = await postBrief(call, otherWorkspaceBrief(), TOKENS.otherAdmin);
  assert.equal(theirs.status, 200, JSON.stringify(theirs.body));
  assert.equal(theirs.body.workspace_id, OTHER_WORKSPACE);

  const myList = await call('GET', '/v1/business/briefs', { token: TOKENS.admin });
  assert.deepEqual(myList.body.briefs.map((row) => row.brief_id), [mine.body.brief_id]);
  const theirList = await call('GET', '/v1/business/briefs', { token: TOKENS.otherAdmin });
  assert.deepEqual(theirList.body.briefs.map((row) => row.brief_id), [theirs.body.brief_id]);

  assert.equal((await call('GET', `/v1/business/brief?brief_id=${theirs.body.brief_id}`, { token: TOKENS.admin })).status, 404);
  assert.equal((await call('GET', `/v1/business/brief?brief_id=${mine.body.brief_id}`, { token: TOKENS.otherAdmin })).status, 404);
  assert.equal((await call('GET', `/v1/business/brief/latest?lead_id=${encodeURIComponent('mi:other workspace co:othertown')}`, { token: TOKENS.admin })).status, 404);
}));

test('M2 verified facts surface: briefs, facts and assets are append-only in the store', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const response = await postBrief(call, briefEnvelope(LAWN));
  assert.equal(response.status, 200);
  const { brief_id: briefId } = response.body;

  const attempts = [
    ["UPDATE business_brief SET recorded_by = 'forged' WHERE brief_id = ?", briefId],
    ['DELETE FROM business_brief WHERE brief_id = ?', briefId],
    ["UPDATE business_fact SET value_json = '{}' WHERE brief_id = ?", briefId],
    ['DELETE FROM business_fact WHERE brief_id = ?', briefId],
    ["UPDATE business_asset SET license = 'CC0-1.0' WHERE brief_id = ?", briefId],
    ['DELETE FROM business_asset WHERE brief_id = ?', briefId],
  ];
  for (const [sql, id] of attempts) {
    assert.throws(() => db.prepare(sql).run(id), /append-only/, sql);
  }
}));

test('M2 verified facts surface: a recorded brief survives a process restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm2-verified-restart-'));
  const databasePath = path.join(dir, 'store.sqlite');
  try {
    let briefId;
    await withVerifiedFactsApi(async ({ call }) => {
      await seedFactsLeads(call);
      const response = await postBrief(call, briefEnvelope(LAWN));
      assert.equal(response.status, 200);
      briefId = response.body.brief_id;
    }, { databasePath });

    await withVerifiedFactsApi(async ({ call }) => {
      const read = await call('GET', `/v1/business/brief?brief_id=${briefId}`, { token: TOKENS.admin });
      assert.equal(read.status, 200);
      assert.equal(read.body.brief_id, briefId);
      assert.deepEqual(read.body.facts.map((fact) => fact.kind).sort(),
        [...LAWN.expected.accepted_kinds].sort());
      assert.equal(read.body.omitted.length, LAWN.expected.omitted_kinds.length);
    }, { databasePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M2 verified facts surface: a recorded verification belongs to a human, not an automation actor', () => {
  const tokens = [...testConfig().tokens, ...['automation:facts', 'n8n:facts'].map((actor) => ({
    sha256: createHash('sha256').update(`token-for-${actor}`).digest('hex'),
    scope: 'admin',
    actor,
    workspace_id: WORKSPACE,
  }))];
  return withVerifiedFactsApi(async ({ call, db }) => {
    await seedFactsLeads(call);
    const before = { briefs: briefRows(db), facts: factRows(db), assets: assetRows(db) };
    for (const actor of ['automation:facts', 'n8n:facts']) {
      const response = await postBrief(call, briefEnvelope(LAWN), `token-for-${actor}`);
      assert.equal(response.status, 403, actor);
      assert.equal(response.body.error, 'verification_requires_human', actor);
    }
    assert.equal(briefRows(db), before.briefs);
    assert.equal(factRows(db), before.facts);
    assert.equal(assetRows(db), before.assets);
  }, { config: { tokens } });
});

test('M2 verified facts surface: the registration seam refuses an incomplete edge', () => {
  assert.throws(() => registerVerifiedFactsRoutes({}), /scaffold edge/);
  assert.throws(
    () => registerVerifiedFactsRoutes({ add() {}, scoped() {}, withJson() {} }),
    /live SQLite store/,
  );
});
