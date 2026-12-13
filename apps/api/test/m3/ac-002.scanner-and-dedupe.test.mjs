// AC-002 acceptance tests — a scanner-like GET does not trigger hot-lead
// status, and repeat events dedupe over the authenticated API.
//
// Acceptance line (milestone M3): "scanner-like GET does not trigger hot-lead
// status, repeat events dedupe".
//
// Surface: the API's existing ingestion route seeds fictional leads; the
// declared preview-links route issues each lead's link and returns the issued
// URL once; the preview-activity route takes an origin request log that names
// no workspace or lead, and attributes each entry from the stored link its
// token hashes to. Route names and read fields are declared expectations
// (the events contract leaves the log transport open, its open point 3) and
// live in ./m3-api.mjs; adjust them there and in test/m3/README.md first if
// the landed shape differs, then enable.
//
// SKIP option: awaiting the M3 preview-link issuance, preview-activity and
// notification streams.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OTHER_WORKSPACE, TOKENS, withApi } from '../helpers.mjs';
import {
  PREVIEW,
  buildActivityBatch,
  buildHumanActivityLog,
  buildNonActivityLog,
  buildScannerActivityLog,
  buildSingleGetLog,
} from '../../../../tests/helpers/m3-fixture.mjs';
import {
  M3_API_CONFIG,
  eventIdSet,
  issuePreviewLink,
  postActivity,
  readLead,
  readNotifications,
  readStoredEvents,
  secondLeadItem,
  seedLead,
  seedOtherWorkspaceLead,
} from './m3-api.mjs';

const SKIP_ACTIVITY_API =
  'AC-002 awaits the M3 preview-link issuance, preview-activity and notification streams: the API has no '
  + 'preview-links or preview-activity route yet. Enable by removing this skip option once they land; adjust the '
  + 'declared routes and response fields in ./m3-api.mjs first if the events contract differs.';

const withM3Api = (run) => withApi(run, M3_API_CONFIG);

/** One seeded lead with its issued link: the attribution every test relies on. */
async function seedLinkedLead(call) {
  const leadId = await seedLead(call);
  const token = await issuePreviewLink(call, leadId);
  return { leadId, token };
}

async function assertUntouched(call, leadId, label, token = TOKENS.admin) {
  assert.deepEqual(await readNotifications(call, leadId, token), [], `${label}: no notification`);
  assert.deepEqual(await readStoredEvents(call, leadId, token), [], `${label}: no stored event`);
  const detail = await readLead(call, leadId, token);
  assert.equal(detail.status, 200);
  assert.equal(Number(detail.body.lead.engagement_score ?? 0), 0, `${label}: not scored as engaged`);
  assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none', `${label}: no follow-up tier`);
}

test('AC-002: a declared scanner GET produces no event, no notification and no follow-up tier', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildScannerActivityLog({ token })));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, [], 'bot declarations are filtered before classification');
    assert.ok(
      response.body.drops.length > 0 && response.body.drops.every((drop) => drop.drop === 'filtered_bot'),
      'every scanner request records the bot drop reason',
    );
    await assertUntouched(call, leadId, 'scanner-like GET');
  }));

test('AC-002: one unverified raw visit is recorded but never notifies or promotes the lead', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildSingleGetLog({ token })));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events.map((event) => event.event_type), ['raw_visit']);
    assert.deepEqual(await readNotifications(call, leadId), [], 'raw_visit notifies nothing');
    assert.deepEqual(
      eventIdSet(await readStoredEvents(call, leadId), 'stored'),
      eventIdSet(response.body.events, 'response'),
      'the raw visit is stored on the link\'s own lead',
    );

    const detail = await readLead(call, leadId);
    assert.equal(Number(detail.body.lead.engagement_score ?? 0), 0);
    assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none');
  }));

test('AC-002: non-GET and refused requests are not activity', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildNonActivityLog({ token })));

    assert.equal(response.status, 200);
    assert.deepEqual(response.body.events, []);
    assert.ok(response.body.drops.length > 0);
    assert.ok(response.body.drops.every((drop) => drop.drop === 'not_activity'));
    await assertUntouched(call, leadId, 'non-GET / refused');
  }));

test('AC-002: replaying the same human log dedupes events and notifications', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const batch = buildActivityBatch(buildHumanActivityLog({ token }));

    const first = await postActivity(call, batch);
    assert.equal(first.status, 200);
    assert.ok(first.body.events.some((event) => event.event_type === 'likely_human_interaction'));
    const firstIds = eventIdSet(first.body.events, 'first pass');
    assert.ok(firstIds.length > 0, 'the human log yields classified events');
    const firstNotifications = await readNotifications(call, leadId);
    assert.ok(firstNotifications.length > 0, 'qualifying human engagement notifies the operator');
    const firstScore = Number((await readLead(call, leadId)).body.lead.engagement_score ?? 0);

    const replay = await postActivity(call, batch);
    assert.equal(replay.status, 200);
    assert.deepEqual(eventIdSet(replay.body.events, 'replay'), firstIds, 'a replay reproduces the same deterministic event ids');
    if (replay.body.summary) assert.equal(Number(replay.body.summary.created ?? 0), 0, 'a replay creates no new event row');

    assert.deepEqual(eventIdSet(await readStoredEvents(call, leadId), 'stored after replay'), firstIds, 'a replay stores no second row');
    const afterReplay = await readNotifications(call, leadId);
    assert.equal(afterReplay.length, firstNotifications.length, 'a replay adds no notification');
    const triggerIds = afterReplay.map((record) => record.trigger_event_id);
    assert.equal(new Set(triggerIds).size, triggerIds.length, 'one notification per trigger event');
    assert.equal(Number((await readLead(call, leadId)).body.lead.engagement_score ?? 0), firstScore, 'a replay does not inflate the score');
  }));

test('AC-002: two concurrent identical posts cannot duplicate events or notifications', { skip: SKIP_ACTIVITY_API }, async () => {
  // Independent expectation: the same batch posted ONCE into a fresh store.
  let baseline;
  await withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const single = await postActivity(call, buildActivityBatch(buildHumanActivityLog({ token, includePricing: false })));
    assert.equal(single.status, 200);
    baseline = {
      eventCount: eventIdSet(single.body.events, 'single post').length,
      notificationCount: (await readNotifications(call, leadId)).length,
      score: Number((await readLead(call, leadId)).body.lead.engagement_score ?? 0),
    };
    assert.ok(baseline.eventCount > 0 && baseline.notificationCount > 0, 'the baseline post is qualifying engagement');
  });

  await withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const batch = buildActivityBatch(buildHumanActivityLog({ token, includePricing: false }));

    const responses = await Promise.all([postActivity(call, batch), postActivity(call, batch)]);
    assert.ok(responses.every((response) => response.status === 200));
    // Identical posts yield the SAME deterministic ids: each response's own
    // set is duplicate-free, and the two sets are equal (not disjoint).
    const [a, b] = responses.map((response, index) => eventIdSet(response.body.events, `response ${index}`));
    assert.deepEqual(a, b, 'both concurrent responses name the same deterministic ids');
    assert.equal(a.length, baseline.eventCount, 'the same log classifies to the same number of events');

    const stored = eventIdSet(await readStoredEvents(call, leadId), 'stored');
    assert.deepEqual(stored, a, 'the store holds each event exactly once');

    const notifications = await readNotifications(call, leadId);
    const triggers = notifications.map((record) => record.trigger_event_id);
    assert.equal(new Set(triggers).size, triggers.length, 'concurrent retries never double-notify');
    assert.equal(notifications.length, baseline.notificationCount, 'exactly the single-post notifications exist');
    assert.equal(Number((await readLead(call, leadId)).body.lead.engagement_score ?? 0), baseline.score, 'the score is not doubled');
  });
});

test('AC-002: the workspace comes from the token, never from the activity body', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const body = buildActivityBatch(buildSingleGetLog({ token }), { forgedWorkspaceId: OTHER_WORKSPACE });

    const response = await postActivity(call, body);
    assert.equal(response.status, 200);
    assert.notEqual(response.body.workspace_id, OTHER_WORKSPACE, 'the body cannot pick another workspace');
    assert.ok(response.body.events.every((event) => event.workspace_id !== OTHER_WORKSPACE));

    const detail = await readLead(call, leadId);
    assert.equal(detail.status, 200, 'the lead remains readable in its own workspace');
  }));

test('AC-002: attribution comes from the link, never from a lead the body names', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const otherLeadId = await seedLead(call, { item: secondLeadItem() });
    await issuePreviewLink(call, otherLeadId);

    // The token belongs to leadId's link; the body names the other lead.
    const response = await postActivity(call, buildActivityBatch(buildHumanActivityLog({ token }), { forgedLeadRef: otherLeadId }));
    assert.ok([200, 400, 409, 422].includes(response.status), `a mismatched lead is ignored or refused, got ${response.status}`);

    await assertUntouched(call, otherLeadId, 'the lead the body named');
    if (response.status === 200) {
      assert.ok(response.body.events.length > 0, 'ignoring the forged lead still classifies the log');
      assert.ok((await readNotifications(call, leadId)).length > 0, 'the link\'s own lead is the one notified');
      assert.deepEqual(
        eventIdSet(await readStoredEvents(call, leadId), 'stored'),
        eventIdSet(response.body.events, 'response'),
        'every event is stored on the link\'s own lead',
      );
    } else {
      await assertUntouched(call, leadId, 'a refused batch writes nothing');
    }
  }));

test('AC-002: a token issued in another workspace attributes nothing in either workspace', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call, db }) => {
    const leadId = await seedLead(call);
    await issuePreviewLink(call, leadId);
    const foreignLeadId = await seedOtherWorkspaceLead(call, db);
    const foreignToken = await issuePreviewLink(call, foreignLeadId, { token: TOKENS.otherAdmin });

    // Posted with THIS workspace's ingest token, naming this workspace's lead.
    const response = await postActivity(
      call,
      buildActivityBatch(buildHumanActivityLog({ token: foreignToken }), { forgedLeadRef: leadId }),
    );
    assert.ok([200, 400, 404, 409, 422].includes(response.status), `got ${response.status}`);
    if (response.status === 200) {
      assert.deepEqual(response.body.events, [], 'a token that does not resolve in the caller\'s workspace is no activity');
    }

    await assertUntouched(call, leadId, 'this workspace\'s lead');
    await assertUntouched(call, foreignLeadId, 'the token\'s own workspace', TOKENS.otherAdmin);
  }));

test('AC-002: a token no link was issued for attributes nothing', { skip: SKIP_ACTIVITY_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call);
    await issuePreviewLink(call, leadId);

    const response = await postActivity(
      call,
      buildActivityBatch(buildHumanActivityLog({ token: PREVIEW.unknown_token }), { forgedLeadRef: leadId }),
    );
    assert.ok([200, 400, 404, 409, 422].includes(response.status), `got ${response.status}`);
    if (response.status === 200) assert.deepEqual(response.body.events, []);
    await assertUntouched(call, leadId, 'unknown token');
  }));
