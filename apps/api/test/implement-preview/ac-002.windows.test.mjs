// AC-002 regressions: the stored events must not depend on how the origin's log
// is windowed or chunked between deliveries. Exercised over the real HTTP edge.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ACTIVITY } from '../../../../tests/helpers/m3-fixture.mjs';
import { TOKENS } from '../helpers.mjs';
import { PREVIEW_ACTIVITY_PATHS } from '../../src/implement-preview/routes.mjs';
import { newLinkToken, seedLead, withPreviewActivityApi } from './support.mjs';

const T0 = Date.parse('2026-06-01T10:00:00.000Z');
const MINUTE = 60_000;

const hit = (token, ms, path, extra = {}) => ({
  at: new Date(T0 + ms).toISOString(), method: 'GET', token, path, status: 200,
  user_agent: 'Mozilla/5.0 (fictional)', ...extra,
});

// A read session with a pricing page, a burst, a retry; then a return an hour on.
const visitLog = (token) => [
  hit(token, 0, 'index.html'),
  hit(token, 500, 'a.css'),
  hit(token, 10_000, 'pricing.html'),
  hit(token, 30_000, 'pricing.html'),
  hit(token, 31_000, 'index.html'),
  hit(token, 70 * MINUTE, 'index.html'),
];

const post = (call, entries) => call('POST', PREVIEW_ACTIVITY_PATHS.activity, {
  token: TOKENS.ingest,
  body: { schema_version: 1, kind: 'preview-activity-batch', entries },
});

async function setup(call, store) {
  const leadId = await seedLead(call);
  const token = newLinkToken();
  store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });
  const read = async () => (await call(
    'GET', `${PREVIEW_ACTIVITY_PATHS.events}?lead_id=${leadId}`, { token: TOKENS.admin },
  )).body;
  return { token, read };
}

const at = (ms) => new Date(T0 + ms).toISOString();
const shape = (events) => events.map((e) => JSON.stringify([e.event_type, e.occurred_at, e.visit_number ?? null])).sort();
const EXPECTED = [
  ['raw_visit', at(0), null],
  ['likely_human_interaction', at(10_000), null],
  ['pricing_view', at(10_000), null],
  ['return_visit', at(70 * MINUTE), 2],
].map((row) => JSON.stringify(row)).sort();

test('AC-002: re-shipping slid windows of one log stores nothing new', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { token, read } = await setup(call, store);
    const log = visitLog(token);
    await post(call, log);
    const first = await read();
    assert.deepEqual(shape(first.events), EXPECTED);

    for (let start = 1; start < log.length; start += 1) {
      for (let end = start + 1; end <= log.length; end += 1) {
        const response = await post(call, log.slice(start, end));
        assert.equal(response.body.summary.created, 0, `window ${start}..${end} created a row`);
      }
    }
    const after = await read();
    assert.deepEqual(after.events, first.events);
    assert.equal(after.engagement_score, first.engagement_score);
  }));

test('AC-002: any chunking stores the same events, with return visits and read sessions across batches', async () => {
  for (const size of [1, 2, 3, 4]) {
    await withPreviewActivityApi(async ({ call, store }) => {
      const { token, read } = await setup(call, store);
      const log = visitLog(token);
      for (let i = 0; i < log.length; i += size) await post(call, log.slice(i, i + size));
      assert.deepEqual(shape((await read()).events), EXPECTED, `chunk size ${size}`);
    });
  }
});

test('AC-002: an older request delivered late never adds to or rewrites the stored events', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { token, read } = await setup(call, store);
    const log = visitLog(token);
    await post(call, log.slice(2));
    const first = await read();

    const late = await post(call, log);
    assert.equal(late.body.summary.created, 0);
    assert.equal(late.body.summary.late, 2);
    assert.deepEqual((await read()).events, first.events);
  }));

test('AC-002: the stored request history holds no user agent, bot or clear token', () =>
  withPreviewActivityApi(async ({ call, store, db }) => {
    const { token } = await setup(call, store);
    await post(call, [...visitLog(token), hit(token, 80 * MINUTE, 'index.html', { user_agent: 'Googlebot' })]);
    const rows = db.prepare('SELECT * FROM preview_activity_request').all();
    assert.equal(rows.length, 6);
    assert.deepEqual(Object.keys(rows[0]).sort(), ['at', 'at_ms', 'path', 'token_sha256', 'workspace_id']);
    assert.ok(!JSON.stringify(rows).includes(token));
    assert.throws(() => db.exec('DELETE FROM preview_activity_request'), /append_only/);
  }));
