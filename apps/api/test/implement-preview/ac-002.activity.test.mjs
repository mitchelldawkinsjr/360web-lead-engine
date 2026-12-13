// AC-002 acceptance tests for the preview activity slice (M3, workstream C).
//
// Acceptance line (milestone M3): "scanner-like GET does not trigger hot-lead
// status, repeat events dedupe".
//
// These are the AC-002 clauses this workstream owns, exercised over the real
// API HTTP edge: a real SQLite store, the real scaffold router, the real
// ingestion entry point seeding a fictional lead, the slice registered exactly
// as the wiring stream will register it. Attribution is never asserted from a
// constant: every test issues its own link through the slice's preview-links
// seam and uses the token it generated.
//
// The stream-G suite in apps/api/test/m3 asserts the same clauses together with
// the notification, outreach and lead-read-model streams' behavior; those parts
// (GET /v1/notifications, POST /v1/preview-links, lead.engagement_score on
// GET /v1/lead) belong to those streams and are not implemented here.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  EVENT_ENVELOPE_FIELDS,
  EVENT_RECORD_FIELDS,
  checkEventRecord,
} from '../../../../src/events/preview-activity-rules.mjs';
import {
  ACTIVITY,
  PREVIEW,
  buildActivityBatch,
  buildHumanActivityLog,
  buildNonActivityLog,
  buildScannerActivityLog,
  buildSingleGetLog,
} from '../../../../tests/helpers/m3-fixture.mjs';
import { OTHER_WORKSPACE, TOKENS } from '../helpers.mjs';
import { PREVIEW_ACTIVITY_PATHS, PREVIEW_ACTIVITY_ROUTES, registerPreviewActivityRoutes } from '../../src/implement-preview/routes.mjs';
import {
  newLinkToken,
  secondLeadItem,
  seedLead,
  seedOtherWorkspaceLead,
  withPreviewActivityApi,
} from './support.mjs';

const activityBatch = (entries) => ({
  schema_version: 1,
  kind: 'preview-activity-batch',
  entries: Array.isArray(entries) ? entries : [entries],
});

const readLeadEvents = (call, leadId, token = TOKENS.admin) =>
  call('GET', `${PREVIEW_ACTIVITY_PATHS.events}?lead_id=${encodeURIComponent(leadId)}`, { token });

const postActivity = (call, body, token = TOKENS.ingest) =>
  call('POST', PREVIEW_ACTIVITY_PATHS.activity, { token, body });

const eventIds = (events) => (events ?? []).map((event) => event.event_id).sort();

async function seedLinkedLead(call, store) {
  const leadId = await seedLead(call);
  const token = newLinkToken();
  const bound = store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token });
  assert.equal(bound.status, 200, `link issues for the workspace's own lead: ${JSON.stringify(bound.body)}`);
  return { leadId, token };
}

test('AC-002: a declared scanner GET produces no event, no follow-up tier and no engagement score', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const response = await postActivity(call, activityBatch(buildScannerActivityLog({ token })));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, [], 'bot declarations are filtered before classification');
    assert.ok(response.body.drops.length > 0);
    assert.ok(response.body.drops.every((drop) => drop.drop === 'filtered_bot'), 'every scanner request records the bot drop');
    assert.equal(response.body.summary.created, 0);

    const stored = await readLeadEvents(call, leadId);
    assert.equal(stored.status, 200);
    assert.deepEqual(stored.body.events, [], 'nothing is stored for a declared robot');
    assert.equal(stored.body.engagement_score, 0, 'a scanner-like GET does not trigger hot-lead status');
    assert.equal(stored.body.follow_up_tier, 'none');
  }));

test('AC-002: one unverified raw visit is recorded but scores nothing and orders nothing', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const response = await postActivity(call, activityBatch(buildSingleGetLog({ token })));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events.map((event) => event.event_type), ['raw_visit']);
    assert.equal(response.body.summary.created, 1);

    const stored = await readLeadEvents(call, leadId);
    assert.deepEqual(eventIds(stored.body.events), eventIds(response.body.events), 'the visit is stored on the link\'s own lead');
    assert.equal(stored.body.engagement_score, 0, 'a raw visit weighs nothing');
    assert.equal(stored.body.follow_up_tier, 'none', 'a raw visit orders nothing');
  }));

test('AC-002: requests that were not a served GET are not activity', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const response = await postActivity(call, activityBatch(buildNonActivityLog({ token })));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, []);
    assert.ok(response.body.drops.length > 0);
    assert.ok(response.body.drops.every((drop) => drop.drop === 'not_activity'), 'HEAD, POST and refused serves are not activity');

    const stored = await readLeadEvents(call, leadId);
    assert.deepEqual(stored.body.events, []);
    assert.equal(stored.body.engagement_score, 0);
    assert.equal(stored.body.follow_up_tier, 'none');
  }));

test('AC-002: replaying the same human log dedupes events, ids and score', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const batch = activityBatch(buildHumanActivityLog({ token }));

    const first = await postActivity(call, batch);
    assert.equal(first.status, 200);
    assert.ok(first.body.events.some((event) => event.event_type === 'likely_human_interaction'));
    assert.equal(first.body.summary.created, first.body.events.length);
    const firstIds = eventIds(first.body.events);
    assert.ok(firstIds.length > 0);
    // The prefetch burst and the 30-second re-serve are filtered, not dropped
    // silently: the log shapes that never become events are visible.
    const dropCodes = new Set(first.body.drops.map((drop) => drop.drop));
    assert.ok(dropCodes.has('filtered_burst'), 'asset fetches inside the burst window are filtered');
    assert.ok(dropCodes.has('deduped_retry'), 'the same path re-served inside the dedupe window is a retry');
    const firstScore = (await readLeadEvents(call, leadId)).body.engagement_score;
    assert.ok(firstScore > 0, 'qualifying human engagement scores');

    const replay = await postActivity(call, batch);
    assert.equal(replay.status, 200);
    assert.deepEqual(eventIds(replay.body.events), firstIds, 'a replay reproduces the same deterministic ids');
    assert.equal(replay.body.summary.created, 0, 'a replay creates no new event row');

    const stored = await readLeadEvents(call, leadId);
    assert.deepEqual(eventIds(stored.body.events), firstIds, 'the store holds each event once');
    assert.equal(stored.body.engagement_score, firstScore, 'a replay does not inflate the score');
  }));

test('AC-002: a second session is a return visit, ordered and scored as one', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const at = ACTIVITY.human_at;
    const later = new Date(Date.parse(at) + 31 * 60 * 1000).toISOString();
    const response = await postActivity(call, activityBatch([
      { at, method: 'GET', token, path: ACTIVITY.paths.entry, status: 200, user_agent: ACTIVITY.human_user_agent },
      { at: later, method: 'GET', token, path: ACTIVITY.paths.entry, status: 200, user_agent: ACTIVITY.human_user_agent },
    ]));

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.events.map((event) => event.event_type),
      ['raw_visit', 'return_visit'],
    );
    assert.equal(response.body.events[1].visit_number, 2);

    const stored = await readLeadEvents(call, leadId);
    assert.equal(stored.body.follow_up_tier, 'returning');
    assert.equal(stored.body.engagement_score, 30);
    assert.ok(!('visit_number' in stored.body.events[0]), 'only a return visit carries its ordinal');
  }));

test('AC-002: concurrent identical posts cannot duplicate events or inflate the score', async () => {
  const batchOf = (token) => activityBatch(buildHumanActivityLog({ token, includePricing: false }));
  let baseline;
  await withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const single = await postActivity(call, batchOf(token));
    assert.equal(single.status, 200);
    baseline = {
      ids: eventIds(single.body.events),
      score: (await readLeadEvents(call, leadId)).body.engagement_score,
      tier: (await readLeadEvents(call, leadId)).body.follow_up_tier,
    };
    assert.ok(baseline.ids.length > 0 && baseline.score > 0);
  });

  await withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const batch = batchOf(token);
    const responses = await Promise.all([postActivity(call, batch), postActivity(call, batch)]);
    assert.ok(responses.every((response) => response.status === 200));
    const [a, b] = responses.map((response) => eventIds(response.body.events));
    assert.deepEqual(a, b, 'both concurrent responses name the same deterministic ids');
    assert.equal(a.length, baseline.ids.length, 'the same log classifies to the same events');

    const stored = await readLeadEvents(call, leadId);
    assert.deepEqual(eventIds(stored.body.events), a, 'the store holds each event exactly once');
    assert.equal(stored.body.engagement_score, baseline.score, 'the score is not doubled');
    assert.equal(stored.body.follow_up_tier, baseline.tier);
  });
});

test('AC-002: the workspace comes from the token, never from the activity body', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const body = buildActivityBatch(buildSingleGetLog({ token }), { forgedWorkspaceId: OTHER_WORKSPACE });

    const response = await postActivity(call, body);
    assert.equal(response.status, 200);
    assert.equal(response.body.workspace_id, ACTIVITY.workspace_id, 'the body cannot pick another workspace');
    assert.ok(response.body.events.every((event) => event.workspace_id === ACTIVITY.workspace_id));

    const stored = await readLeadEvents(call, leadId);
    assert.equal(stored.status, 200, 'the lead is readable in its own workspace');
    assert.equal(stored.body.events.length, 1);
  }));

test('AC-002: attribution comes from the stored link, never from a lead the body names', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    const otherLeadId = await seedLead(call, { item: secondLeadItem() });
    const otherToken = newLinkToken();
    store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId: otherLeadId, token: otherToken });

    const response = await postActivity(
      call,
      buildActivityBatch(buildHumanActivityLog({ token }), { forgedLeadRef: otherLeadId }),
    );
    assert.equal(response.status, 200);
    assert.ok(response.body.events.length > 0);
    assert.ok(response.body.events.every((event) => event.lead_ref === leadId), 'every event lands on the link\'s own lead');

    const forged = await readLeadEvents(call, otherLeadId);
    assert.deepEqual(forged.body.events, [], 'the lead the body named is untouched');
    assert.equal(forged.body.engagement_score, 0);
    assert.equal(forged.body.follow_up_tier, 'none');

    const own = await readLeadEvents(call, leadId);
    assert.deepEqual(eventIds(own.body.events), eventIds(response.body.events));
  }));

test('AC-002: a token bound in another workspace attributes nothing in either workspace', () =>
  withPreviewActivityApi(async ({ call, db, store }) => {
    const leadId = await seedLead(call);
    store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token: newLinkToken() });

    const foreignLeadId = await seedOtherWorkspaceLead(call, db);
    const foreignToken = newLinkToken();
    const foreign = store.bindLink({ workspaceId: OTHER_WORKSPACE, leadId: foreignLeadId, token: foreignToken });
    assert.equal(foreign.status, 200);

    const response = await postActivity(
      call,
      buildActivityBatch(buildHumanActivityLog({ token: foreignToken }), { forgedLeadRef: leadId }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, [], 'a token that does not resolve in the caller\'s workspace is no activity');
    assert.ok(response.body.summary.unattributed > 0);

    const own = await readLeadEvents(call, leadId);
    assert.deepEqual(own.body.events, []);
    assert.equal(own.body.engagement_score, 0);

    const source = await readLeadEvents(call, foreignLeadId, TOKENS.otherAdmin);
    assert.deepEqual(source.body.events, [], 'the token\'s own workspace stores nothing the caller attributed');
  }));

test('AC-002: a token no link was ever bound to attributes nothing', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId } = await seedLinkedLead(call, store);
    const response = await postActivity(
      call,
      buildActivityBatch(buildHumanActivityLog({ token: PREVIEW.unknown_token }), { forgedLeadRef: leadId }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, []);
    assert.ok(response.body.summary.unattributed > 0);

    const stored = await readLeadEvents(call, leadId);
    assert.deepEqual(stored.body.events, []);
    assert.equal(stored.body.engagement_score, 0);
    assert.equal(stored.body.follow_up_tier, 'none');
  }));

test('AC-002: stored records carry the contract allowlist and nothing else', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    // A log line as a real request would carry it, plus the fields a sloppy
    // writer might leak. The classifier reads the user agent and never stores it.
    const [base] = buildHumanActivityLog({ token });
    const response = await postActivity(call, activityBatch([{
      ...base,
      ip: '203.0.113.10',
      referrer: 'https://admin.example.invalid/w/secret',
      cookie: 'session=abc',
      session_id: 'sess-1',
    }]));
    assert.equal(response.status, 200);

    const stored = await readLeadEvents(call, leadId);
    assert.equal(stored.body.events.length, 1);
    const [event] = stored.body.events;
    assert.equal(checkEventRecord(event).ok, true, 'every stored row round-trips the record allowlist');
    const allowed = [...EVENT_ENVELOPE_FIELDS, ...EVENT_RECORD_FIELDS[event.event_type]];
    for (const field of Object.keys(event)) assert.ok(allowed.includes(field), `stored record may not carry ${field}`);
    for (const forbidden of ['ip', 'ip_address', 'user_agent', 'referrer', 'cookie', 'session_id']) {
      assert.ok(!(forbidden in event), `stored record must not carry ${forbidden}`);
    }
  }));

test('AC-002: the route surface is scoped and declared once', () =>
  withPreviewActivityApi(async ({ call }) => {
    const unauthenticated = await call('POST', PREVIEW_ACTIVITY_PATHS.activity, { body: activityBatch([]) });
    assert.equal(unauthenticated.status, 401);

    const wrongScope = await call('POST', PREVIEW_ACTIVITY_PATHS.activity, {
      token: TOKENS.admin,
      body: activityBatch([]),
    });
    assert.equal(wrongScope.status, 403, 'an operator token cannot post an origin log');

    const adminReadWithIngest = await call('GET', `${PREVIEW_ACTIVITY_PATHS.events}?lead_id=x`, { token: TOKENS.ingest });
    assert.equal(adminReadWithIngest.status, 403, 'the origin log token cannot read events');

    assert.throws(() => registerPreviewActivityRoutes({ db: {} }), /scaffold edge/);
    assert.throws(() => registerPreviewActivityRoutes({ add() {}, scoped() {}, withJson() {} }), /live SQLite store/);
    assert.deepEqual(
      PREVIEW_ACTIVITY_ROUTES.map((route) => `${route.method} ${route.path} ${route.scope}`),
      [
        `POST ${PREVIEW_ACTIVITY_PATHS.activity} ingest`,
        `GET ${PREVIEW_ACTIVITY_PATHS.events} admin`,
        `POST ${PREVIEW_ACTIVITY_PATHS.events} admin`,
      ],
    );
  }));

test('AC-002: a malformed batch refuses whole and writes nothing', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const { leadId, token } = await seedLinkedLead(call, store);
    for (const body of [
      null,
      { schema_version: 2, kind: 'preview-activity-batch', entries: [] },
      { schema_version: 1, kind: 'other', entries: [] },
      { schema_version: 1, kind: 'preview-activity-batch', entries: 'nope' },
      { schema_version: 1, kind: 'preview-activity-batch', entries: new Array(501).fill(null) },
    ]) {
      const response = await postActivity(call, body);
      assert.equal(response.status, 422, `malformed batch refuses: ${JSON.stringify(body)?.slice(0, 60)}`);
      assert.equal(response.body.error, 'event_record_malformed');
    }
    const stored = await readLeadEvents(call, leadId);
    assert.deepEqual(stored.body.events, [], 'a refused batch stores nothing');
    assert.ok(!JSON.stringify(stored.body).includes(token), 'the cleartext token is never echoed back');
  }));
