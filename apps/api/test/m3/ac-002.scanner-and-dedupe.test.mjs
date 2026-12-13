// AC-002 acceptance tests — a scanner-like GET does not trigger hot-lead
// status, and repeat events dedupe over the authenticated API.
//
// Acceptance line (milestone M3): "scanner-like GET does not trigger hot-lead
// status, repeat events dedupe".
//
// Surface: the API's existing ingestion route seeds one fictional lead; the
// preview-activity route takes an origin request log and answers the kept
// events, drops and notification decisions. The route name, batch shape and
// read fields are declared expectations because the events contract leaves
// the log transport open (its open point 3). Adjust this header and
// test/m3/README.md first if the landed shape differs, then enable.
//
// SKIP option: awaiting the M3 preview-activity and notification streams.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FIXTURE, OTHER_WORKSPACE, TOKENS, withApi } from '../helpers.mjs';
import {
  ACTIVITY_PATH,
  NOTIFICATIONS_PATH,
  buildActivityBatch,
  buildHumanActivityLog,
  buildNonActivityLog,
  buildScannerActivityLog,
  buildSingleGetLog,
} from '../../../../tests/helpers/m3-fixture.mjs';

const SKIP_ACTIVITY_API =
  'AC-002 awaits the M3 preview-activity and notification streams: the API has no preview-activity route yet. '
  + 'Enable by removing this skip option once it lands; adjust the declared route and response fields here first '
  + 'if the events contract differs.';

const SEED_ITEM = FIXTURE.cases.find((entry) => entry.name === 'create_eligible_from_intake').request.items[0];

async function seedLead(call) {
  const response = await call('POST', '/v1/ingest/leads', {
    token: TOKENS.ingest,
    body: { schema_version: 1, items: [SEED_ITEM] },
  });
  assert.equal(response.status, 200, 'the fictional lead seeds through the existing ingestion entry point');
  assert.equal(response.body.summary.created, 1);
  return response.body.results[0].lead_id;
}

async function postActivity(call, body, token = TOKENS.ingest) {
  return call('POST', ACTIVITY_PATH, { token, body });
}

async function readLead(call, leadId) {
  return call('GET', `/v1/lead?lead_id=${encodeURIComponent(leadId)}`, { token: TOKENS.admin });
}

async function readNotifications(call, leadId) {
  const response = await call('GET', `${NOTIFICATIONS_PATH}?lead_id=${encodeURIComponent(leadId)}`, { token: TOKENS.admin });
  assert.equal(response.status, 200);
  return response.body.notifications ?? response.body.results ?? response.body.rows ?? [];
}

function eventIds(events) {
  return (Array.isArray(events) ? events : []).map((event) => event.event_id).sort();
}

test('AC-002: a declared scanner GET produces no event, no notification and no follow-up tier', { skip: SKIP_ACTIVITY_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildScannerActivityLog()));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, [], 'bot declarations are filtered before classification');
    assert.ok(
      response.body.drops.length > 0 && response.body.drops.every((drop) => drop.drop === 'filtered_bot'),
      'every scanner request records the bot drop reason',
    );
    assert.deepEqual(await readNotifications(call, leadId), [], 'a scanner-like GET never notifies the operator');

    const detail = await readLead(call, leadId);
    assert.equal(detail.status, 200);
    assert.equal(Number(detail.body.lead.engagement_score ?? 0), 0, 'the lead is not scored as engaged');
    assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none', 'a scanner-like GET orders no follow-up');
  }));

test('AC-002: one unverified raw visit is recorded but never notifies or promotes the lead', { skip: SKIP_ACTIVITY_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildSingleGetLog()));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events.map((event) => event.event_type), ['raw_visit']);
    assert.equal(response.body.events[0].event_type, 'raw_visit');
    assert.deepEqual(await readNotifications(call, leadId), [], 'raw_visit notifies nothing');

    const detail = await readLead(call, leadId);
    assert.equal(Number(detail.body.lead.engagement_score ?? 0), 0);
    assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none');
  }));

test('AC-002: non-GET and refused requests are not activity', { skip: SKIP_ACTIVITY_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildNonActivityLog()));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, []);
    assert.ok(response.body.drops.length > 0);
    assert.ok(response.body.drops.every((drop) => drop.drop === 'not_activity'));
    assert.deepEqual(await readNotifications(call, leadId), []);
  }));

test('AC-002: replaying the same human log dedupes events and notifications', { skip: SKIP_ACTIVITY_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const batch = buildActivityBatch(buildHumanActivityLog());

    const first = await postActivity(call, batch);
    assert.equal(first.status, 200);
    assert.ok(first.body.events.length > 0, 'the human log yields classified events');
    assert.ok(first.body.events.some((event) => event.event_type === 'likely_human_interaction'));
    const firstIds = eventIds(first.body.events);
    assert.equal(new Set(firstIds).size, firstIds.length, 'the first pass emits unique event ids');
    const firstNotifications = await readNotifications(call, leadId);
    assert.ok(firstNotifications.length > 0, 'qualifying human engagement notifies the operator');

    const replay = await postActivity(call, batch);
    assert.equal(replay.status, 200);
    assert.deepEqual(eventIds(replay.body.events), firstIds, 'a replay reproduces the same deterministic event ids');
    if (replay.body.summary) assert.equal(Number(replay.body.summary.created ?? 0), 0, 'a replay creates no new event row');

    const afterReplay = await readNotifications(call, leadId);
    assert.equal(afterReplay.length, firstNotifications.length, 'a replay adds no notification');
    const triggerIds = afterReplay.map((record) => record.trigger_event_id);
    assert.equal(new Set(triggerIds).size, triggerIds.length, 'one notification per trigger event');
  }));

test('AC-002: two concurrent identical posts cannot duplicate events or notifications', { skip: SKIP_ACTIVITY_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const batch = buildActivityBatch(buildHumanActivityLog({ includePricing: false }));

    const responses = await Promise.all([postActivity(call, batch), postActivity(call, batch)]);
    assert.ok(responses.every((response) => response.status === 200));
    const ids = responses.flatMap((response) => eventIds(response.body.events));
    assert.equal(new Set(ids).size, ids.length, 'concurrent retries share the same deterministic ids');

    const notifications = await readNotifications(call, leadId);
    const triggers = notifications.map((record) => record.trigger_event_id);
    assert.equal(new Set(triggers).size, triggers.length, 'concurrent retries never double-notify');
  }));

test('AC-002: the workspace comes from the token, never from the activity body', { skip: SKIP_ACTIVITY_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const body = buildActivityBatch(buildSingleGetLog());
    body.workspace_id = OTHER_WORKSPACE;

    const response = await postActivity(call, body);
    assert.equal(response.status, 200);
    assert.notEqual(response.body.workspace_id, OTHER_WORKSPACE, 'the body cannot pick another workspace');
    assert.ok(response.body.events.every((event) => event.workspace_id !== OTHER_WORKSPACE));

    const detail = await readLead(call, leadId);
    assert.equal(detail.status, 200, 'the lead remains readable in its own workspace');
  }));
