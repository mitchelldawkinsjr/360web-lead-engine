// AC-003 acceptance tests — the operator is notified on qualifying human
// engagement, and an opt-out blocks follow-up.
//
// Acceptance line (milestone M3): "operator gets notification on qualifying
// human engagement, opt-out blocks follow-up".
//
// Surface: the API's existing ingestion route seeds a fictional lead; the
// declared preview-links route issues its link; the preview-activity route
// classifies a human log attributed from that stored link and decides
// notifications; the notification read surface is what the operator's n8n
// handoff and dashboard consume. Preparation is the outreach route (see
// ac-003.outreach.test.mjs), where the store's suppression read refuses
// fail-closed. Routes and response fields are declared in ./m3-api.mjs.
//
// SKIP option: awaiting the M3 notification and outreach streams.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkNotificationRecord } from '../../../../src/notifications/notification-rules.mjs';
import { TOKENS, withApi } from '../helpers.mjs';
import {
  OUTREACH_BODY,
  buildActivityBatch,
  buildHumanActivityLog,
  buildOutreachDraftBody,
  buildScannerActivityLog,
  buildSingleGetLog,
} from '../../../../tests/helpers/m3-fixture.mjs';
import {
  M3_API_CONFIG,
  assertNothingVisible,
  getDrafts,
  getNotifications,
  issuePreviewLink,
  postActivity,
  prepareDraft,
  readDrafts,
  readLead,
  readNotifications,
  recordOptOut,
  refusalOf,
  seedLead,
} from './m3-api.mjs';

const SKIP_NOTIFICATION_API =
  'AC-003 awaits the M3 notification and outreach streams: the API has no preview-links, preview-activity, '
  + 'notification or outreach route yet. Enable by removing this skip option once they land; adjust the declared '
  + 'routes and response fields in ./m3-api.mjs first if the contracts differ.';

const withM3Api = (run) => withApi(run, M3_API_CONFIG);

async function seedLinkedLead(call) {
  const leadId = await seedLead(call);
  const token = await issuePreviewLink(call, leadId);
  return { leadId, token };
}

test('AC-003: qualifying human engagement notifies the operator with a minimized record', { skip: SKIP_NOTIFICATION_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    const response = await postActivity(call, buildActivityBatch(buildHumanActivityLog({ token })));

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
    assert.ok(!JSON.stringify(notifications).includes(token), 'no notification carries the cleartext link token');

    const detail = await readLead(call, leadId);
    assert.equal(detail.status, 200);
    assert.ok(Number(detail.body.lead.engagement_score ?? 0) > 0, 'engagement is reflected on the lead read');
    assert.ok(
      ['pricing-interest', 'explicit-intent', 'claim', 'returning'].includes(detail.body.lead.follow_up_tier),
      'qualifying engagement orders follow-up attention',
    );
  }));

test('AC-003: a scanner-like GET and a single raw visit notify nobody', { skip: SKIP_NOTIFICATION_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);

    const scanner = await postActivity(call, buildActivityBatch(buildScannerActivityLog({ token })));
    assert.equal(scanner.status, 200);
    assert.deepEqual(scanner.body.events, []);
    assert.deepEqual(await readNotifications(call, leadId), []);

    const raw = await postActivity(call, buildActivityBatch(buildSingleGetLog({ token })));
    assert.equal(raw.status, 200);
    assert.deepEqual(raw.body.events.map((event) => event.event_type), ['raw_visit']);
    assert.deepEqual(await readNotifications(call, leadId), [], 'raw_visit notifies nobody');

    const detail = await readLead(call, leadId);
    assert.equal(Number(detail.body.lead.engagement_score ?? 0), 0);
    assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none');
  }));

test('AC-003: another workspace cannot read this lead\'s notifications or drafts', { skip: SKIP_NOTIFICATION_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);
    assert.equal((await postActivity(call, buildActivityBatch(buildHumanActivityLog({ token })))).status, 200);
    assert.ok((await readNotifications(call, leadId)).length > 0, 'the owning workspace has a notification to protect');
    assert.equal((await prepareDraft(call, buildOutreachDraftBody({ leadId }))).status, 200, 'and a draft to protect');
    assert.equal((await readDrafts(call, leadId)).length, 1);

    const foreignNotifications = await getNotifications(call, leadId, TOKENS.otherAdmin);
    assertNothingVisible(foreignNotifications, 'notifications', 'cross-tenant notification read');
    assert.ok(!JSON.stringify(foreignNotifications.body).includes(leadId), 'the refusal does not echo the lead');

    const foreignDrafts = await getDrafts(call, leadId, TOKENS.otherAdmin);
    assertNothingVisible(foreignDrafts, 'drafts', 'cross-tenant draft read');
    assert.ok(!JSON.stringify(foreignDrafts.body).includes(OUTREACH_BODY), 'no draft wording crosses workspaces');
  }));

test('AC-003: an opt-out blocks a follow-up draft even after qualifying engagement', { skip: SKIP_NOTIFICATION_API }, () =>
  withM3Api(async ({ call }) => {
    const { leadId, token } = await seedLinkedLead(call);

    const engagement = await postActivity(call, buildActivityBatch(buildHumanActivityLog({ token })));
    assert.equal(engagement.status, 200);
    assert.ok((await readNotifications(call, leadId)).length > 0, 'the lead has qualifying engagement first');

    await recordOptOut(call, leadId, 'Fixture owner reply asking not to be contacted.');

    // The body carries only the lead and the wording: suppression is read
    // from the store, so there is nothing for the caller to forge here.
    const draft = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.ok(draft.status === 409 || draft.status === 422, `a suppressed lead refuses draft preparation, got ${draft.status}`);
    assert.equal(refusalOf(draft.body), 'suppressed_no_draft');
    assert.ok(!JSON.stringify(draft.body).includes('unsubscribe'), 'no draft body is returned after refusal');
    assert.deepEqual(await readDrafts(call, leadId), [], 'the refused preparation stored no draft');

    const detail = await readLead(call, leadId);
    assert.ok(detail.body.suppression.some((row) => row.reason === 'reply_opt_out'), 'the opt-out is stored');
    assert.equal(detail.body.lead.follow_up_tier ?? 'none', 'none', 'suppression outranks every follow-up tier');
  }));
