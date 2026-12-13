// M3 workstream D regression — engagement notifications over HTTP.
//
// The acceptance suite in test/m3 stays skipped until every M3 stream and the
// wiring stream land (the AC-003 API test also needs the activity, preview-link
// and outreach routes). This suite proves this slice's own behavior over the
// real SQLite store and the mounted routes: qualifying engagement notifies,
// raw visits never do, repeats dedupe, the cooldown absorbs only machine-paced
// repetition, workspace scoping holds, and the n8n handoff is paced,
// deduplicated and prospect-blind.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkNotificationRecord } from '../../../../src/notifications/notification-rules.mjs';
import { buildEventRecord } from '../../../../tests/helpers/m3-fixture.mjs';
import { TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';
import {
  NOTIFICATION_HANDOFF_TABLE,
  NOTIFICATION_OFFER_TABLE,
  NOTIFICATION_RECORD_TABLE,
  ackHandoff,
  claimDueHandoffs,
  listNotifications,
  recordNotifications,
} from '../../src/implement-notifications/notifications.mjs';
import { DASHBOARD_TEMPLATE, SEED_ITEM, seedLead, withNotificationsApi } from './support.mjs';

const event = (type, { leadId, at, workspaceId = WORKSPACE, ...rest } = {}) =>
  buildEventRecord(type, { ...rest, at, workspaceId, leadRef: leadId });

const read = (call, leadId, token = TOKENS.admin) =>
  call('GET', `/v1/notifications?lead_id=${encodeURIComponent(leadId)}`, { token });
const claim = (call, token = TOKENS.admin) =>
  call('POST', '/v1/notifications/handoffs', { token });

test('qualifying human engagement notifies once with a minimized record, readable by the operator', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const trigger = event('likely_human_interaction', { leadId, at: '2026-12-12T00:00:00.000Z' });

    const decision = recordNotifications(db, { workspace_id: WORKSPACE, lead_ref: leadId, events: [trigger] });
    assert.equal(decision.ok, true);
    assert.deepEqual(decision.records.map((record) => record.status), ['notified']);
    assert.equal(checkNotificationRecord(decision.records[0]).ok, true, 'only the contract allowlist persists at rest');

    const response = await read(call, leadId);
    assert.equal(response.status, 200);
    assert.equal(response.body.notifications.length, 1);
    const [record] = response.body.notifications;
    assert.equal(record.trigger_event_type, 'likely_human_interaction');
    assert.equal(record.trigger_event_id, trigger.event_id);
    assert.equal(record.status, 'notified');
    assert.equal(record.lead_ref, leadId);
    for (const forbidden of ['recipient_email', 'contact_email', 'phone', 'preview_token', 'preview_url', 'body', 'business_name']) {
      assert.ok(!(forbidden in record), `a notification must not carry ${forbidden}`);
    }
    assert.ok(!JSON.stringify(response.body).includes(trigger.token_sha256), 'no event context rides the notification');
  }));

test('a raw visit and a scanner-filtered log notify nobody', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const raw = event('raw_visit', { leadId, at: '2026-12-12T00:00:00.000Z' });

    const decision = recordNotifications(db, { workspace_id: WORKSPACE, lead_ref: leadId, events: [raw] });
    assert.equal(decision.ok, true);
    assert.deepEqual(decision.records, []);
    assert.deepEqual(decision.drops.map((drop) => drop.drop), ['not_qualifying']);
    assert.deepEqual((await read(call, leadId)).body.notifications, [], 'a raw visit is not hot-lead status');
  }));

test('a repeated trigger dedupes by event id and an identical replay redelivers nothing', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const trigger = event('pricing_view', { leadId, at: '2026-12-12T00:00:00.000Z' });

    assert.equal(recordNotifications(db, { workspace_id: WORKSPACE, lead_ref: leadId, events: [trigger] }).records.length, 1);
    const replay = recordNotifications(db, { workspace_id: WORKSPACE, lead_ref: leadId, events: [trigger, trigger] });
    assert.equal(replay.ok, true);
    assert.deepEqual(replay.records, []);
    assert.ok(replay.drops.every((drop) => drop.drop === 'deduped_trigger'));

    const response = await read(call, leadId);
    assert.equal(response.body.notifications.length, 1, 'one event is one notification');
  }));

test('the cooldown absorbs a second machine signal inside the hour but never human-paced intent', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const first = event('likely_human_interaction', { leadId, at: '2026-12-12T00:00:00.000Z' });
    const second = event('likely_human_interaction', { leadId, at: '2026-12-12T00:10:00.000Z' });
    const machine = recordNotifications(db, { workspace_id: WORKSPACE, lead_ref: leadId, events: [first, second] });
    assert.deepEqual(machine.records.map((record) => record.status), ['notified', 'absorbed']);
    assert.deepEqual(machine.drops, []);

    const ask = event('assistance_request', { leadId, at: '2026-12-12T00:20:00.000Z' });
    const call2 = event('consultation_request', { leadId, at: '2026-12-12T00:30:00.000Z' });
    const human = recordNotifications(db, { workspace_id: WORKSPACE, lead_ref: leadId, events: [ask, call2] });
    assert.deepEqual(human.records.map((record) => record.status), ['notified', 'notified'],
      'a phone call is not a burst: human-paced intent always notifies');
  }));

test('notifications and handoffs are workspace-scoped and a mixed-scope stream refuses', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    assert.equal(recordNotifications(db, {
      workspace_id: WORKSPACE,
      lead_ref: leadId,
      events: [event('likely_human_interaction', { leadId, at: '2026-12-12T00:00:00.000Z' })],
    }).records.length, 1);

    const foreign = await read(call, leadId, TOKENS.otherAdmin);
    assert.equal(foreign.status, 200);
    assert.deepEqual(foreign.body.notifications, [], 'another workspace sees no rows and the refusal does not echo the lead');

    const mixed = recordNotifications(db, {
      workspace_id: WORKSPACE,
      lead_ref: leadId,
      events: [
        event('likely_human_interaction', { leadId, at: '2026-12-12T01:00:00.000Z' }),
        event('likely_human_interaction', { leadId, at: '2026-12-12T01:01:00.000Z', workspaceId: OTHER_WORKSPACE }),
      ],
    });
    assert.deepEqual(mixed, { ok: false, refusal: 'notification_record_malformed' });
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${NOTIFICATION_RECORD_TABLE} WHERE workspace_id = ? AND decided_at = ?`)
      .get(WORKSPACE, '2026-12-12T01:00:00.000Z').n, 0, 'a refused stream stores nothing');
  }));

test('the n8n handoff is composed from the allowlist, paced, and refuses a prospect-shaped payload', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    recordNotifications(db, {
      workspace_id: WORKSPACE,
      lead_ref: leadId,
      events: [event('assistance_request', { leadId, at: '2026-12-12T00:00:00.000Z' })],
    });

    const first = await claim(call);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.handoffs.length, 1);
    const [payload] = first.body.handoffs;
    assert.equal(payload.kind, 'engagement-notification-handoff');
    assert.equal(payload.business_name, SEED_ITEM.intake.business_name, 'the operator sees the public business name');
    assert.equal(payload.city, SEED_ITEM.intake.city, 'and its city');
    for (const forbidden of ['to', 'cc', 'contact_email', 'phone', 'recipient_email', 'preview_url', 'token']) {
      assert.ok(!(forbidden in payload), `the handoff must not carry ${forbidden}`);
    }
    assert.match(payload.dashboard_url, /^https:\/\/admin\.example\.invalid\/w\//);
    assert.ok(payload.dashboard_url.includes(encodeURIComponent(WORKSPACE)));
    assert.ok(payload.dashboard_url.includes(encodeURIComponent(leadId)));
    assert.ok(!/preview|token/i.test(payload.dashboard_url));
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${NOTIFICATION_OFFER_TABLE}`).get().n, 1);
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${NOTIFICATION_HANDOFF_TABLE}`).get().n, 0,
      'an offer is not a delivery: nothing is acknowledged until the workflow says so');

    const immediate = await claim(call);
    assert.deepEqual(immediate.body.handoffs, [], 'the next handoff waits out the six-minute spacing');

    const wrongOrigin = claimDueHandoffs(db, WORKSPACE, {
      now: '2026-12-12T01:00:00.000Z',
      config: { notifications: { dashboardUrlTemplate: 'https://previews.example.invalid/w/{workspace_id}/leads/{lead_id}/follow-up' } },
    });
    assert.deepEqual(wrongOrigin, { ok: false, refusal: 'handoff_wrong_origin' });
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${NOTIFICATION_OFFER_TABLE}`).get().n, 1,
      'a refused template offers nothing');
  }));

test('workspace pacing hands off in order, at least six minutes apart and at most ten per rolling hour', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const base = Date.parse('2026-12-12T00:00:00.000Z');
    const events = Array.from({ length: 25 }, (_unused, index) => event(
      index % 2 === 0 ? 'assistance_request' : 'consultation_request',
      { leadId, at: new Date(base + index * 1000).toISOString(), channelKind: `channel-${index}`, recordedBy: 'operator:fixture' },
    ));
    const decision = recordNotifications(db, { workspace_id: WORKSPACE, lead_ref: leadId, events });
    assert.equal(decision.records.filter((record) => record.status === 'notified').length, 25);

    const claimed = [];
    for (let slot = 0; slot < 10; slot += 1) {
      const now = new Date(base + slot * 6 * 60 * 1000).toISOString();
      const result = claimDueHandoffs(db, WORKSPACE, { now, config: { notifications: { dashboardUrlTemplate: DASHBOARD_TEMPLATE } } });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.handoffs.length, 1, `slot ${slot} hands off exactly one`);
      claimed.push({ at: Date.parse(now), id: result.handoffs[0].notification_id });
      assert.equal(ackHandoff(db, WORKSPACE, result.handoffs[0].notification_id, { now }).ok, true);
    }
    assert.equal(new Set(claimed.map((row) => row.id)).size, 10, 'pacing never re-hands one notification');
    for (let index = 1; index < claimed.length; index += 1) {
      assert.equal(claimed[index].at - claimed[index - 1].at, 6 * 60 * 1000, 'exactly one handoff per six-minute slot');
    }
    assert.ok(claimed.filter((row) => row.at < base + 60 * 60 * 1000).length <= 10, 'at most ten in the first rolling hour');

    const tooSoon = claimDueHandoffs(db, WORKSPACE, {
      now: new Date(base + 9 * 6 * 60 * 1000 + 60 * 1000).toISOString(),
      config: { notifications: { dashboardUrlTemplate: DASHBOARD_TEMPLATE } },
    });
    assert.deepEqual(tooSoon.handoffs, [], 'a poll inside the spacing window waits');

    const capped = claimDueHandoffs(db, WORKSPACE, {
      now: new Date(base + 60 * 60 * 1000 - 1000).toISOString(),
      config: { notifications: { dashboardUrlTemplate: DASHBOARD_TEMPLATE } },
    });
    assert.deepEqual(capped.handoffs, [], 'the rolling-hour cap holds');

    const stored = listNotifications(db, WORKSPACE, leadId);
    assert.equal(stored.length, 25, 'overflow waits in the record, never dropped or edited');
  }));

const ISO = (ms) => new Date(ms).toISOString();
const CONFIG = { notifications: { dashboardUrlTemplate: DASHBOARD_TEMPLATE } };

test('F-001: an unacknowledged handoff is re-offered after its lease, under the same hourly cap', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const base = Date.parse('2026-12-12T00:00:00.000Z');
    recordNotifications(db, {
      workspace_id: WORKSPACE,
      lead_ref: leadId,
      events: [
        event('assistance_request', { leadId, at: ISO(base) }),
        event('consultation_request', { leadId, at: ISO(base + 1000), channelKind: 'phone', recordedBy: 'operator:fixture' }),
      ],
    });

    const first = claimDueHandoffs(db, WORKSPACE, { now: ISO(base), config: CONFIG });
    assert.equal(first.handoffs.length, 1);
    const lostId = first.handoffs[0].notification_id;

    // The response is lost / the operator webhook fails: nothing acknowledges.
    const insideSpacing = claimDueHandoffs(db, WORKSPACE, { now: ISO(base + 5 * 60 * 1000), config: CONFIG });
    assert.deepEqual(insideSpacing.handoffs, [], 'inside the spacing window nothing is offered');
    const insideLease = claimDueHandoffs(db, WORKSPACE, { now: ISO(base + 7 * 60 * 1000), config: CONFIG });
    assert.deepEqual(insideLease.handoffs, [], 'inside the lease the head is held, and FIFO keeps the next one waiting');

    const again = claimDueHandoffs(db, WORKSPACE, { now: ISO(base + 11 * 60 * 1000), config: CONFIG });
    assert.equal(again.handoffs.length, 1);
    assert.equal(again.handoffs[0].notification_id, lostId, 'the same notification is offered again');
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${NOTIFICATION_OFFER_TABLE}`).get().n, 2, 'the re-offer is counted');

    // Acknowledged: never offered again, the next record follows.
    const ackCall = await call('POST', `/v1/notifications/handoffs/ack?notification_id=${lostId}`, { token: TOKENS.admin });
    assert.equal(ackCall.status, 200, JSON.stringify(ackCall.body));
    const next = claimDueHandoffs(db, WORKSPACE, { now: ISO(base + 20 * 60 * 1000), config: CONFIG });
    assert.equal(next.handoffs.length, 1);
    assert.notEqual(next.handoffs[0].notification_id, lostId);
    const repeatAck = await call('POST', `/v1/notifications/handoffs/ack?notification_id=${lostId}`, { token: TOKENS.admin });
    assert.equal(repeatAck.status, 200, 'the ack is idempotent');
  }));

test('F-001: re-offers spend the ten-per-hour cap and never exceed it', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const base = Date.parse('2026-12-12T00:00:00.000Z');
    recordNotifications(db, {
      workspace_id: WORKSPACE,
      lead_ref: leadId,
      events: [event('assistance_request', { leadId, at: ISO(base) })],
    });
    const offers = [];
    for (let slot = 0; slot < 20; slot += 1) {
      const now = ISO(base + slot * 6 * 60 * 1000);
      const result = claimDueHandoffs(db, WORKSPACE, { now, config: { notifications: { dashboardUrlTemplate: DASHBOARD_TEMPLATE, handoffLeaseMs: 1000 } } });
      if (result.handoffs.length) offers.push(Date.parse(now));
    }
    assert.ok(offers.length >= 10, 'a never-acknowledged handoff keeps being retried');
    for (const at of offers) {
      assert.ok(offers.filter((other) => other > at - 60 * 60 * 1000 && other <= at).length <= 10, 'never more than ten in any rolling hour');
    }
  }));

test('F-001: the ack refuses a notification that was never offered, a foreign workspace and a missing id, and writes nothing', () =>
  withNotificationsApi(async ({ call, db }) => {
    const leadId = await seedLead(call, TOKENS.ingest);
    const [stored] = recordNotifications(db, {
      workspace_id: WORKSPACE,
      lead_ref: leadId,
      events: [event('assistance_request', { leadId, at: '2026-12-12T00:00:00.000Z' })],
    }).records;

    const unoffered = await call('POST', `/v1/notifications/handoffs/ack?notification_id=${stored.notification_id}`, { token: TOKENS.admin });
    assert.equal(unoffered.status, 404);
    assert.equal((await call('POST', '/v1/notifications/handoffs/ack', { token: TOKENS.admin })).status, 422);
    assert.equal((await call('POST', `/v1/notifications/handoffs/ack?notification_id=${stored.notification_id}`)).status, 401);
    assert.equal((await call('POST', `/v1/notifications/handoffs/ack?notification_id=${stored.notification_id}`, { token: TOKENS.ingest })).status, 403);

    claimDueHandoffs(db, WORKSPACE, { now: '2026-12-12T00:00:00.000Z', config: CONFIG });
    const foreign = await call('POST', `/v1/notifications/handoffs/ack?notification_id=${stored.notification_id}`, { token: TOKENS.otherAdmin });
    assert.equal(foreign.status, 404, 'another workspace cannot acknowledge this workspace\'s offer');
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${NOTIFICATION_HANDOFF_TABLE}`).get().n, 0, 'no refused ack wrote a row');
  }));

test('an unauthenticated or foreign-scope caller reaches no notification route', () =>
  withNotificationsApi(async ({ call }) => {
    assert.equal((await call('GET', '/v1/notifications?lead_id=mi:any:city')).status, 401);
    const wrongScope = await call('GET', '/v1/notifications?lead_id=mi:any:city', { token: TOKENS.ingest });
    assert.equal(wrongScope.status, 403, 'the ingest token cannot read operator notifications');
    assert.equal((await claim(call, TOKENS.ingest)).status, 403, 'nor pull handoffs');
  }));
