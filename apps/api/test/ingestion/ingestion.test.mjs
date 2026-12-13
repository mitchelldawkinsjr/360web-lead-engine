import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURE, TOKENS, WORKSPACE, OTHER_WORKSPACE, withApi, count } from '../helpers.mjs';
import { provisionWorkspace } from '../../src/store/db.mjs';

const TABLES = ['lead', 'suppression', 'lead_evidence', 'lead_lifecycle'];
const snapshot = (db) => Object.fromEntries(TABLES.map((t) => [t, count(db, t)]));
const ingest = (call, body, token = TOKENS.ingest) => call('POST', '/v1/ingest/leads', { token, body });

// The frozen n8n-ingestion fixture, replayed over HTTP against the real
// SQLite store: every case reproduces its frozen response byte for byte.
for (const c of FIXTURE.cases) {
  test(`fixture case ${c.name} reproduces its frozen response`, () =>
    withApi(async ({ call, db }) => {
      if (c.prestate.ingested.length) {
        const seeded = await ingest(call, { schema_version: 1, items: c.prestate.ingested });
        assert.ok(seeded.body.results.every((r) => r.outcome === 'created'), 'prestate ingests cleanly');
      }
      for (const row of c.prestate.suppression) {
        const s = await call('POST', '/v1/suppression', { token: TOKENS.admin, body: row });
        assert.equal(s.body.action, 'recorded');
      }
      const before = snapshot(db);
      const actual = await ingest(call, c.request);
      assert.equal(actual.status, c.expected.http_status);
      assert.deepEqual(actual.body, c.expected.response);

      if (c.request.dry_run === true || actual.status !== 200) {
        assert.deepEqual(snapshot(db), before, 'dry runs and refused requests write nothing');
        return;
      }
      // Replay: the same request again creates nothing new.
      const afterFirst = snapshot(db);
      const replay = await ingest(call, c.request);
      assert.equal(replay.body.summary.created, 0);
      assert.deepEqual(snapshot(db), afterFirst, 'a replayed batch adds no rows');
    }));
}

test('created leads land at needs_review with evidence and one creation audit row', () =>
  withApi(async ({ call, db }) => {
    const item = FIXTURE.cases.find((c) => c.name === 'create_eligible_from_intake').request.items[0];
    const res = await ingest(call, { schema_version: 1, items: [item] });
    const leadId = res.body.results[0].lead_id;
    const lead = db.prepare('SELECT * FROM lead WHERE lead_id = ?').get(leadId);
    assert.equal(lead.state, 'needs_review');
    assert.equal(lead.workspace_id, WORKSPACE);
    assert.equal(lead.segment, 'no_site');
    const kinds = db.prepare('SELECT kind FROM lead_evidence WHERE lead_id = ? ORDER BY kind').all(leadId).map((r) => r.kind);
    assert.deepEqual(kinds, ['contact_channel', 'registration_check', 'research_link', 'research_link', 'website_check']);
    const audit = db.prepare('SELECT * FROM lead_lifecycle WHERE lead_id = ?').all(leadId);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].from_state, null);
    assert.equal(audit[0].actor, 'n8n:02-research', 'actor comes from the token');
    assert.match(audit[0].reason, /^v1 qualification: score \d+, offer .+, status review$/);
  }));

test('the workspace comes from the token: the body cannot pick another workspace', () =>
  withApi(async ({ call, db }) => {
    provisionWorkspace(db, { workspaceId: OTHER_WORKSPACE, slug: 'fixture-workspace-b' });
    const item = FIXTURE.cases[0].request.items[0];
    const a = await ingest(call, { schema_version: 1, workspace_id: OTHER_WORKSPACE, items: [item] });
    assert.equal(a.body.workspace_id, WORKSPACE);
    const b = await ingest(call, { schema_version: 1, items: [item] }, TOKENS.otherIngest);
    assert.equal(b.body.results[0].outcome, 'created', 'same key in another workspace is another lead');
    assert.equal(count(db, 'lead'), 2);
  }));

test('prohibited kinds are refused in full, by field name only', () =>
  withApi(async ({ call, db }) => {
    const item = structuredClone(FIXTURE.cases[0].request.items[0]);
    item.intake.registered_agent_address = 'fictional value that must never echo';
    const res = await ingest(call, { schema_version: 1, items: [item] });
    assert.deepEqual(res.body.results[0], { index: 0, lead_id: null, outcome: 'rejected', reason: 'prohibited_kind', refusal: { fields: ['registered_agent_address'] } });
    assert.ok(!JSON.stringify(res.body).includes('fictional value'));
    assert.equal(count(db, 'lead'), 0);
  }));

test('ingestion requires an ingest-scoped bearer token and valid JSON', () =>
  withApi(async ({ call }) => {
    const body = { schema_version: 1, items: [] };
    assert.equal((await call('POST', '/v1/ingest/leads', { body })).status, 401);
    assert.equal((await call('POST', '/v1/ingest/leads', { token: 'wrong', body })).status, 401);
    assert.equal((await call('POST', '/v1/ingest/leads', { token: TOKENS.admin, body })).status, 403);
    assert.equal((await call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body: '{not json' })).status, 400);
    const ok = await call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body });
    assert.equal(ok.status, 200);
    assert.ok(!JSON.stringify(ok.body).includes(TOKENS.ingest), 'no result echoes the token');
  }));
