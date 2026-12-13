// AC-002 acceptance tests — the rest of the closed vocabulary and the
// append-only store (M3, workstream C).
//
// The origin log produces four of the eight types. The other four have their
// own owners and still ride this slice's record allowlist and store:
// assistance/consultation requests are logged by a named human operator, and
// claim started/completed are projected from the claim flow's own state
// instants (never typed in). A type outside the frozen eight refuses
// `event_record_malformed`, so no consumer can invent a `hot_lead`.
//
// Scope: the operator route is `admin`; the claim seam is an in-process
// function for the claim flow, not an HTTP route. Another workspace's lead is
// not found, and neither is another workspace's event list.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ACTIVITY } from '../../../../tests/helpers/m3-fixture.mjs';
import { OTHER_WORKSPACE, TOKENS } from '../helpers.mjs';
import { PREVIEW_ACTIVITY_PATHS } from '../../src/implement-preview/routes.mjs';
import {
  CLAIM_EVENT_TYPES,
  OPERATOR_INTENT_TYPES,
  engagementScore,
} from '../../src/implement-preview/store.mjs';
import {
  newLinkToken,
  secondLeadItem,
  seedLead,
  seedOtherWorkspaceLead,
  withPreviewActivityApi,
} from './support.mjs';

const postIntent = (call, body, token = TOKENS.admin) =>
  call('POST', PREVIEW_ACTIVITY_PATHS.events, { token, body });

const readEvents = (call, leadId, token = TOKENS.admin) =>
  call('GET', `${PREVIEW_ACTIVITY_PATHS.events}?lead_id=${encodeURIComponent(leadId)}`, { token });

test('AC-002: a named operator logs explicit intent; the record names the channel, not the message', () =>
  withPreviewActivityApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const response = await postIntent(call, {
      lead_id: leadId,
      event_type: 'assistance_request',
      channel_kind: 'phone-call',
      occurred_at: ACTIVITY.human_at,
      // A message and the contact address belong to the operator's own records,
      // never to the event: both are refused by the allowlist (no column).
      message: 'please call me back on 555-0000',
      contact_email: 'owner@example.invalid',
    });

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.summary.created, 1);
    assert.equal(response.body.event.source, 'operator-recorded');
    assert.equal(response.body.event.channel_kind, 'phone-call');
    assert.equal(response.body.event.recorded_by, 'operator:fixture', 'the operator comes from the token');
    for (const forbidden of ['message', 'contact_email', 'to', 'phone']) {
      assert.ok(!(forbidden in response.body.event), `an intent event may not carry ${forbidden}`);
    }

    const stored = await readEvents(call, leadId);
    assert.equal(stored.body.follow_up_tier, 'explicit-intent');
    assert.equal(stored.body.engagement_score, engagementScore([{ event_type: 'assistance_request' }]));
  }));

test('AC-002: a forged operator, workspace or channel in the body changes nothing', () =>
  withPreviewActivityApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const response = await postIntent(call, {
      lead_id: leadId,
      event_type: 'consultation_request',
      channel_kind: 'email-reply',
      occurred_at: ACTIVITY.human_at,
      recorded_by: 'operator:forged',
      workspace_id: OTHER_WORKSPACE,
      actor: 'operator:forged',
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.event.workspace_id, ACTIVITY.workspace_id);
    assert.equal(response.body.event.recorded_by, 'operator:fixture');

    const other = await seedOtherWorkspaceLead(call, db, { item: secondLeadItem() });
    const crossTenant = await postIntent(call, {
      lead_id: other,
      event_type: 'assistance_request',
      channel_kind: 'other',
    });
    assert.equal(crossTenant.status, 404, 'another workspace\'s lead is not found');

    const otherRead = await readEvents(call, other, TOKENS.otherAdmin);
    assert.deepEqual(otherRead.body.events, [], 'nothing was written for the other workspace');

    const forgedChannel = await postIntent(call, {
      lead_id: leadId,
      event_type: 'assistance_request',
      channel_kind: 'carrier-pigeon',
    });
    assert.equal(forgedChannel.status, 422);
    assert.equal(forgedChannel.body.error, 'event_record_malformed');
  }));

test('AC-002: claim events project from the claim flow\'s own instants and dedupe', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const leadId = await seedLead(call);
    const started = store.recordClaimActivity({
      workspaceId: ACTIVITY.workspace_id,
      leadId,
      claimRef: 'claim_fixture_001',
      eventType: 'claim_started',
      occurredAt: ACTIVITY.human_at,
      actor: 'operator:fixture',
    });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.event.source, 'claim-flow');
    assert.equal(started.body.event.claim_ref, 'claim_fixture_001');

    const replay = store.recordClaimActivity({
      workspaceId: ACTIVITY.workspace_id,
      leadId,
      claimRef: 'claim_fixture_001',
      eventType: 'claim_started',
      occurredAt: ACTIVITY.human_at,
      actor: 'operator:fixture',
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.summary.created, 0, 'the same claim instant is one event');

    const completed = store.recordClaimActivity({
      workspaceId: ACTIVITY.workspace_id,
      leadId,
      claimRef: 'claim_fixture_001',
      eventType: 'claim_completed',
      occurredAt: new Date(Date.parse(ACTIVITY.human_at) + 60_000).toISOString(),
      actor: 'operator:fixture',
    });
    assert.equal(completed.status, 200);

    const stored = await readEvents(call, leadId);
    assert.deepEqual(
      stored.body.events.map((event) => event.event_type),
      ['claim_started', 'claim_completed'],
    );
    assert.equal(stored.body.follow_up_tier, 'claim');
    assert.equal(stored.body.engagement_score, 100, 'the claim pair reaches the score cap');
  }));

test('AC-002: the vocabulary is closed — no invented type and no typed-in claim event', () =>
  withPreviewActivityApi(async ({ call, store }) => {
    const leadId = await seedLead(call);
    for (const eventType of ['hot_lead', 'raw_visit', 'likely_human_interaction', ...CLAIM_EVENT_TYPES, 'assistance-request']) {
      const response = await postIntent(call, {
        lead_id: leadId,
        event_type: eventType,
        channel_kind: 'email-reply',
      });
      assert.equal(response.status, 422, `operator route refuses ${eventType}`);
      assert.equal(response.body.error, 'event_record_malformed');
    }
    assert.deepEqual([...OPERATOR_INTENT_TYPES], ['assistance_request', 'consultation_request']);

    for (const eventType of ['claim_started', 'claim_completed', 'hot_lead', 'assistance_request']) {
      const response = store.recordClaimActivity({
        workspaceId: ACTIVITY.workspace_id,
        leadId,
        claimRef: 'claim_fixture_001',
        eventType,
        occurredAt: ACTIVITY.human_at,
        actor: 'operator:fixture',
      });
      // The two claim types are the seam's own; the other three are not.
      assert.equal(response.status, CLAIM_EVENT_TYPES.includes(eventType) ? 200 : 422, `claim seam: ${eventType}`);
      if (!CLAIM_EVENT_TYPES.includes(eventType)) {
        assert.equal(response.body.error, 'event_record_malformed');
      }
    }

    const empty = store.recordClaimActivity({
      workspaceId: ACTIVITY.workspace_id,
      leadId,
      claimRef: '',
      eventType: 'claim_started',
      occurredAt: ACTIVITY.human_at,
      actor: 'operator:fixture',
    });
    assert.equal(empty.status, 422, 'a claim event without a claim reference is malformed');

    const stored = await readEvents(call, leadId);
    assert.deepEqual(
      stored.body.events.map((event) => event.event_type).sort(),
      ['claim_completed', 'claim_started'],
      'only the seam\'s own two types were written; every refused event wrote nothing',
    );
    const bound = store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token: 'short-token' });
    assert.equal(bound.status, 422);
    assert.equal(bound.body.error, 'malformed_token');
    const otherLeadId = await seedLead(call, { item: secondLeadItem() });
    const token = newLinkToken();
    assert.equal(store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token }).status, 200);
    assert.equal(store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId, token }).status, 200, 're-binding is idempotent');
    assert.equal(
      store.bindLink({ workspaceId: ACTIVITY.workspace_id, leadId: otherLeadId, token }).body.error,
      'token_already_bound',
      'one token never attributes two prospects',
    );
  }));

test('AC-002: another workspace cannot read an event list', () =>
  withPreviewActivityApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const response = await readEvents(call, leadId, TOKENS.otherAdmin);
    assert.equal(response.status, 404, 'the lead is not found in the other workspace');
    assert.ok(!('events' in response.body) || response.body.events === undefined);
  }));

test('AC-002: the event store is append-only and workspace-scoped', () =>
  withPreviewActivityApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    await postIntent(call, {
      lead_id: leadId,
      event_type: 'assistance_request',
      channel_kind: 'other',
      occurred_at: ACTIVITY.human_at,
    });
    const [row] = db.prepare('SELECT workspace_id, event_id FROM preview_activity_event').all();
    assert.equal(row.workspace_id, ACTIVITY.workspace_id);
    assert.throws(
      () => db.prepare('UPDATE preview_activity_event SET event_type = ? WHERE event_id = ?').run('raw_visit', row.event_id),
      /append_only/,
    );
    assert.throws(
      () => db.prepare('DELETE FROM preview_activity_event WHERE event_id = ?').run(row.event_id),
      /append_only/,
    );
    assert.equal(db.prepare('SELECT count(*) AS n FROM preview_activity_event').get().n, 1);
  }));
