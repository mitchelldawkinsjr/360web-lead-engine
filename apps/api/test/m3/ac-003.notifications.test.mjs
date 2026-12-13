// AC-003 acceptance tests — the operator is notified on qualifying human
// engagement, and an opt-out blocks follow-up.
//
// Acceptance line (milestone M3): "operator gets notification on qualifying
// human engagement, opt-out blocks follow-up".
//
// Surface: the API's existing ingestion route seeds one fictional lead; the
// preview-activity route classifies a human log and decides notifications;
// the notification read surface is what the operator's n8n handoff and
// dashboard consume. Preparation is the outreach route, where the store's
// suppression read refuses fail-closed. Route names and response fields are
// declared expectations (the events contract leaves the transport open);
// adjust this header and test/m3/README.md first if the landed shape differs.
//
// SKIP option: awaiting the M3 notification and outreach streams.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkNotificationRecord } from '../../../../src/notifications/notification-rules.mjs';
import { FIXTURE, TOKENS, withApi } from '../helpers.mjs';
import {
  ACTIVITY_PATH,
  NOTIFICATIONS_PATH,
  OUTREACH_DRAFTS_PATH,
  buildActivityBatch,
  buildHumanActivityLog,
  buildOutreachDraftRequest,
  buildScannerActivityLog,
  buildSingleGetLog,
} from '../../../../tests/helpers/m3-fixture.mjs';

const SKIP_NOTIFICATION_API =
  'AC-003 awaits the M3 notification and outreach streams: the API has no preview-activity, notification or '
  + 'outreach route yet. Enable by removing this skip option once they land; adjust the declared routes and '
  + 'response fields here first if the contracts differ.';

const SEED_ITEM = FIXTURE.cases.find((entry) => entry.name === 'create_eligible_from_intake').request.items[0];

async function seedLead(call) {
  const response = await call('POST', '/v1/ingest/leads', {
    token: TOKENS.ingest,
    body: { schema_version: 1, items: [SEED_ITEM] },
  });
  assert.equal(response.status, 200);
  return response.body.results[0].lead_id;
}

async function postActivity(call, body) {
  return call('POST', ACTIVITY_PATH, { token: TOKENS.ingest, body });
}

async function readLead(call, leadId) {
  return call('GET', `/v1/lead?lead_id=${encodeURIComponent(leadId)}`, { token: TOKENS.admin });
}

async function readNotifications(call, leadId) {
  const response = await call('GET', `${NOTIFICATIONS_PATH}?lead_id=${encodeURIComponent(leadId)}`, { token: TOKENS.admin });
  assert.equal(response.status, 200);
  return response.body.notifications ?? response.body.results ?? response.body.rows ?? [];
}

test('AC-003: qualifying human engagement notifies the operator with a minimized record', { skip: SKIP_NOTIFICATION_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildHumanActivityLog()));

    assert.equal(response.status, 200);
    assert.ok(response.body.events.length > 0, 'the human log is classified');
    assert.ok(response.body.events.some((event) => event.event_type === 'likely_human_interaction'));

    const notifications = await readNotifications(call, leadId);
    assert.ok(notifications.length > 0, 'the operator receives a notification');
    const notified = notifications.find((record) => record.trigger_event_type === 'likely_human_interaction');
    assert.ok(notified, 'the engagement notification names its trigger type');
    assert.equal(notified.status, 'notified');
    assert.equal(checkNotificationRecord(notified).ok, true, 'the record carries only its contract allowlist');
    for (const forbidden of ['recipient_email', 'contact_email', 'phone', 'preview_token', 'preview_url', 'body']) {
      assert.ok(!(forbidden in notified), `notification must not carry ${forbidden}`);
    }

    const detail = await readLead(call, leadId);
    assert.equal(detail.status, 200);
    assert.ok(Number(detail.body.lead.engagement_score ?? 0) > 0, 'engagement is reflected on the lead read');
    assert.ok(
      ['pricing-interest', 'explicit-intent', 'claim', 'returning'].includes(detail.body.lead.follow_up_tier),
      'qualifying engagement orders follow-up attention',
    );
  }));

test('AC-003: a scanner-like GET and a single raw visit notify nobody', { skip: SKIP_NOTIFICATION_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);

    const scanner = await postActivity(call, buildActivityBatch(buildScannerActivityLog()));
    assert.equal(scanner.status, 200);
    assert.deepEqual(scanner.body.events, []);
    assert.deepEqual(await readNotifications(call, leadId), []);

    const raw = await postActivity(call, buildActivityBatch(buildSingleGetLog()));
    assert.equal(raw.status, 200);
    assert.deepEqual(raw.body.events.map((event) => event.event_type), ['raw_visit']);
    assert.deepEqual(await readNotifications(call, leadId), [], 'raw_visit notifies nothing');

    const detail = await readLead(call, leadId);
    assert.equal(Number(detail.body.lead.engagement_score ?? 0), 0);
    assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none');
  }));

test('AC-003: an opt-out blocks a follow-up draft even after qualifying engagement', { skip: SKIP_NOTIFICATION_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);

    const engagement = await postActivity(call, buildActivityBatch(buildHumanActivityLog()));
    assert.equal(engagement.status, 200);
    assert.ok((await readNotifications(call, leadId)).length > 0, 'the lead has qualifying engagement first');

    const suppressed = await call('POST', '/v1/suppression', {
      token: TOKENS.admin,
      body: { lead_id: leadId, reason: 'reply_opt_out', note: 'Fixture owner reply asking not to be contacted.' },
    });
    assert.equal(suppressed.status, 200);
    assert.equal(suppressed.body.action, 'recorded');

    const request = { ...buildOutreachDraftRequest({ leadId }), lead_id: leadId };
    const draft = await call('POST', OUTREACH_DRAFTS_PATH, { token: TOKENS.admin, body: request });
    assert.ok(
      draft.status === 409 || draft.status === 422,
      `a suppressed lead refuses draft preparation, got ${draft.status}`,
    );
    assert.equal(draft.body.error ?? draft.body.refusal, 'suppressed_no_draft');
    assert.ok(!JSON.stringify(draft.body).includes('unsubscribe'), 'no draft body is returned after refusal');

    const detail = await readLead(call, leadId);
    assert.ok(detail.body.suppression.some((row) => row.reason === 'reply_opt_out'), 'the opt-out is stored');
    assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none', 'suppression outranks every follow-up tier');
  }));

test('AC-003: a suppression row added between preparation and G4 refuses approval', { skip: SKIP_NOTIFICATION_API }, () =>
  withApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const request = { ...buildOutreachDraftRequest({ leadId }), lead_id: leadId };

    const prepared = await call('POST', OUTREACH_DRAFTS_PATH, { token: TOKENS.admin, body: request });
    assert.equal(prepared.status, 200, `the clean request prepares one draft: ${JSON.stringify(prepared.body)}`);
    const draftId = prepared.body.draft_id ?? prepared.body.draft?.draft_id;
    assert.ok(draftId, 'the prepared draft is addressable');

    const suppressed = await call('POST', '/v1/suppression', {
      token: TOKENS.admin,
      body: { lead_id: leadId, reason: 'reply_opt_out', note: 'Fixture opt-out arrived before G4.' },
    });
    assert.equal(suppressed.status, 200);

    const approved = await call('POST', `${OUTREACH_DRAFTS_PATH}/${encodeURIComponent(draftId)}/approve`, {
      token: TOKENS.admin,
      body: { approved_by: 'operator:fixture' },
    });
    assert.ok(approved.status === 409 || approved.status === 422, `G4 refuses after the opt-out, got ${approved.status}`);
    assert.equal(approved.body.error ?? approved.body.refusal, 'suppressed_no_draft');
  }));
