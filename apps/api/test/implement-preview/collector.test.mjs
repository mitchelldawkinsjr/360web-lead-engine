// The out-of-band transport, end to end, over the real API (M3, workstream C).
//
// The untrusted preview origin writes a minimized NDJSON request log and opens
// no route to the control plane. A control-plane collector reads the log window
// and ships batches to POST /v1/events/preview-activity. These tests run that
// half against the real app: a real SQLite store, the real router, the real
// ingestion entry point and the real route.
//
// The log text below is the contract's §3 shape — instant, method, token, path,
// status, declared user agent, nothing else — which is the whole seam between
// the two processes. The origin-side writer that produces those bytes is
// exercised in apps/preview/test/implement-preview/activity.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIVITY,
  buildHumanActivityLog,
  buildSingleGetLog,
} from '../../../../tests/helpers/m3-fixture.mjs';
import { TOKENS } from '../helpers.mjs';
import {
  ACTIVITY_LOG_FIELDS,
  createActivityCollector,
  parseActivityLog,
} from '../../src/implement-preview/collector.mjs';
import { PREVIEW_ACTIVITY_PATHS } from '../../src/implement-preview/routes.mjs';
import {
  newLinkToken,
  secondLeadItem,
  seedLead,
  withPreviewActivityApi,
} from './support.mjs';

const ndjson = (entries) => entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';

const readEvents = (call, leadId) =>
  call('GET', `${PREVIEW_ACTIVITY_PATHS.events}?lead_id=${encodeURIComponent(leadId)}`, { token: TOKENS.admin });

test('AC-002: the collector ships a minimized origin log and the API stores the classified events', () =>
  withPreviewActivityApi(async ({ call, base, store }) => {
    const leadId = await seedLead(call);
    const token = newLinkToken();
    store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });

    const collector = createActivityCollector({ apiBaseUrl: base, ingestToken: TOKENS.ingest });
    const result = await collector.ship(ndjson(buildHumanActivityLog({ token })));

    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.batches, 1);
    assert.deepEqual(result.refused, []);
    assert.ok(result.created > 0);
    assert.deepEqual(
      result.events.map((event) => event.event_type).sort(),
      ['likely_human_interaction', 'pricing_view', 'raw_visit'],
    );

    const stored = await readEvents(call, leadId);
    assert.equal(stored.body.events.length, result.created);
    assert.ok(stored.body.engagement_score > 0);
    assert.equal(stored.body.follow_up_tier, 'pricing-interest');
  }));

test('AC-002: re-shipping an overlapping log window creates nothing twice', () =>
  withPreviewActivityApi(async ({ call, base, store }) => {
    const leadId = await seedLead(call);
    const token = newLinkToken();
    store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });
    const collector = createActivityCollector({ apiBaseUrl: base, ingestToken: TOKENS.ingest });

    const log = ndjson(buildHumanActivityLog({ token }));
    const first = await collector.ship(log);
    assert.equal(first.ok, true);
    const score = (await readEvents(call, leadId)).body.engagement_score;

    const second = await collector.ship(log);
    assert.equal(second.ok, true);
    assert.equal(second.created, 0, 'the second pass stores no row');
    assert.equal(second.deduped, first.created, 'every event deduped on its deterministic id');
    assert.deepEqual(
      second.events.map((event) => event.event_id).sort(),
      first.events.map((event) => event.event_id).sort(),
    );

    const stored = await readEvents(call, leadId);
    assert.equal(stored.body.events.length, first.created);
    assert.equal(stored.body.engagement_score, score, 'a re-ship never inflates the score');
  }));

test('AC-002: an over-shaped log line never leaves the control plane', () =>
  withPreviewActivityApi(async ({ call, base, store }) => {
    const leadId = await seedLead(call);
    const token = newLinkToken();
    store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });

    const [entry] = buildSingleGetLog({ token });
    const leaked = { ...entry, ip: '203.0.113.10', referrer: 'https://admin.example.invalid/', cookie: 'session=abc' };
    const collector = createActivityCollector({ apiBaseUrl: base, ingestToken: TOKENS.ingest });
    const result = await collector.ship(ndjson([leaked]));

    assert.equal(result.ok, true, 'the collector itself does not fail');
    assert.equal(result.batches, 0, 'no batch is sent for a refused line');
    assert.equal(result.created, 0);
    assert.equal(result.refused.length, 1);
    assert.equal(result.refused[0].reason, 'overprivileged_entry');
    assert.deepEqual(result.refused[0].fields, ['cookie', 'ip', 'referrer']);

    const stored = await readEvents(call, leadId);
    assert.deepEqual(stored.body.events, [], 'a leaked field is never shipped, so never stored');
    assert.equal(stored.body.engagement_score, 0);
  }));

test('AC-002: malformed lines are refused while the valid window still ships', () =>
  withPreviewActivityApi(async ({ call, base, store }) => {
    const leadId = await seedLead(call);
    const token = newLinkToken();
    store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });
    const collector = createActivityCollector({ apiBaseUrl: base, ingestToken: TOKENS.ingest });

    const log = `not json\n[1,2,3]\n\n${ndjson(buildSingleGetLog({ token }))}`;
    const result = await collector.ship(log);

    assert.equal(result.ok, true);
    assert.equal(result.created, 1);
    assert.deepEqual(result.refused.map((entry) => entry.reason), ['malformed_line', 'malformed_line']);
    const stored = await readEvents(call, leadId);
    assert.equal(stored.body.events.length, 1);
  }));

test('AC-002: a refused ship reports the failure and never claims to have shipped', () =>
  withPreviewActivityApi(async ({ call, base, store }) => {
    const leadId = await seedLead(call);
    const token = newLinkToken();
    store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });

    const collector = createActivityCollector({ apiBaseUrl: base, ingestToken: TOKENS.admin });
    const result = await collector.ship(ndjson(buildSingleGetLog({ token })));

    assert.equal(result.ok, false);
    assert.equal(result.status, 403, 'an operator token cannot post an origin log');
    assert.equal(result.created, 0);
    const stored = await readEvents(call, leadId);
    assert.deepEqual(stored.body.events, [], 'a failed ship wrote nothing');
  }));

test('AC-002: the collector batches a window and every lead keeps its own attribution', () =>
  withPreviewActivityApi(async ({ call, base, store }) => {
    const leads = [];
    for (const item of [
      undefined,
      secondLeadItem(),
      (() => {
        const third = secondLeadItem();
        third.intake.business_name = 'Demo Fence Pros';
        third.intake.source_url = 'https://example.invalid/sources/demo-fence';
        third.intake.public_email = 'hello@example.invalid';
        return third;
      })(),
    ]) {
      const leadId = await seedLead(call, item ? { item } : {});
      const token = newLinkToken();
      store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });
      leads.push({ leadId, token });
    }

    const collector = createActivityCollector({ apiBaseUrl: base, ingestToken: TOKENS.ingest, batchSize: 2 });
    const log = ndjson(leads.flatMap(({ token }) => buildSingleGetLog({ token })));
    const result = await collector.ship(log);

    assert.equal(result.ok, true);
    assert.equal(result.batches, 2, 'three entries at batch size two is two batches');
    assert.equal(result.created, 3);
    for (const { leadId } of leads) {
      const stored = await readEvents(call, leadId);
      assert.equal(stored.body.events.length, 1, 'each visit lands on its own link\'s lead');
    }
  }));

test('AC-002: the log parser keeps exactly the contract fields', () => {  const { entries, refused } = parseActivityLog(ndjson([{
    at: ACTIVITY.human_at,
    method: 'GET',
    token: ACTIVITY.rule_token,
    path: ACTIVITY.paths.entry,
    status: 200,
    user_agent: ACTIVITY.human_user_agent,
  }]));
  assert.equal(refused.length, 0);
  assert.deepEqual(Object.keys(entries[0]).sort(), [...ACTIVITY_LOG_FIELDS].sort());
});

test('AC-002: the collector refuses to exist without its control-plane configuration', () => {
  assert.throws(() => createActivityCollector({ ingestToken: 't' }), /API base URL/);
  assert.throws(() => createActivityCollector({ apiBaseUrl: 'http://127.0.0.1:1' }), /ingest token/);
  assert.throws(
    () => createActivityCollector({ apiBaseUrl: 'http://127.0.0.1:1', ingestToken: 't', batchSize: 0 }),
    /batch size/,
  );
});
