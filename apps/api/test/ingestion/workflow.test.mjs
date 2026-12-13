import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FIXTURE, TOKENS, frozenRules, withApi, count } from '../helpers.mjs';

// The adapted 02-research branch: its Code node runs here with n8n's $input
// and $() stubbed from the fixture batch, and the request it builds is posted
// to the real API. It must be a dry run that matches V1 and writes nothing.

const workflow = JSON.parse(fs.readFileSync(new URL('../../../../workflows/02-research.json', import.meta.url)));
const node = (name) => workflow.nodes.find((n) => n.name === name);

test('02-research posts a dry-run ingestion beside the unchanged Sheets upsert', () => {
  assert.deepEqual(workflow.connections['Score and draft'].main[0].map((e) => e.node), ['Upsert Leads', 'Build ingestion request']);
  assert.deepEqual(workflow.connections['Build ingestion request'].main[0].map((e) => e.node), ['Ingest leads (dry run)']);
  const http = node('Ingest leads (dry run)');
  assert.equal(http.parameters.url, 'REPLACE_WITH_API_ORIGIN/v1/ingest/leads');
  assert.equal(http.parameters.genericAuthType, 'httpHeaderAuth', 'the token lives in an n8n credential');
  assert.equal(http.onError, 'continueRegularOutput', 'an unreachable API never breaks the V1 run');
  assert.ok(!('credentials' in http), 'no credential reference is committed');
});

test('the built request is a V1-matching dry run that the API accepts and does not persist', () =>
  withApi(async ({ call, db }) => {
    const items = FIXTURE.cases.find((c) => c.name === 'replay_same_batch_idempotent').request.items.slice(0, 1)
      .concat(FIXTURE.cases.find((c) => c.name === 'unverified_channel_ingests_without_channel_fields').request.items);
    // What the upstream nodes hand over: normalized facts plus research
    // (Attach research evidence), then the scored row (Score and draft).
    const attached = items.map((i) => ({ json: { ...frozenRules.normalize(i.intake), research_status: i.research.status, research_results: i.research.links } }));
    const scored = attached.map(({ json: { research_results, ...r } }) => ({ json: { ...frozenRules.qualify(r), ai_note: 'advisory' } }));
    const run = new Function('$input', '$', node('Build ingestion request').parameters.jsCode);
    const [out] = run({ all: () => scored }, (name) => ({ all: () => (name === 'Attach research evidence' ? attached : []) }));

    assert.equal(out.json.dry_run, true);
    const res = await call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body: out.json });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.summary, { created: 2, unchanged: 0, suppressed: 0, rejected: 0, v1_match: 2, v1_mismatch: 0 });
    assert.equal(count(db, 'lead'), 0);
  }));
