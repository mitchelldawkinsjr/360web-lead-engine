// AC-003 acceptance properties — qualifying engagement notifies, opt-out
// blocks follow-up.
//
// The target rules already exist in src/notifications/notification-rules.mjs
// and src/outreach/outreach-rules.mjs and stay pinned by
// tests/notifications-check.mjs and tests/outreach-check.mjs. These
// properties generalize the acceptance behavior the API and dashboard must
// expose.
//
// Each test carries a `skip` option naming the M3 notification and outreach
// streams. The implementing streams turn them on with the HTTP suite.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  DASHBOARD_URL_TEMPLATE,
  HUMAN_PACED_TYPES,
  MACHINE_PACED_TYPES,
  QUALIFYING_TYPES,
  checkFollowUpEligibility,
  checkNotificationRecord,
  composeHandoff,
  followUpPriority,
  replayNotifications,
} from '../../../../src/notifications/notification-rules.mjs';
import {
  approveOutreachDraft,
  checkApprovedDraftPreserved,
  prepareOutreachDraft,
} from '../../../../src/outreach/outreach-rules.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import {
  ACTIVITY,
  buildEventRecord,
  buildHandoffDisplay,
  buildOutreachDraftRequest,
  buildSuppressionRow,
} from '../../../../tests/helpers/m3-fixture.mjs';

const SKIP_NOTIFICATION_RULES =
  'AC-003 awaits the M3 notification and outreach streams: the API routes and dashboard queue are not implemented yet. '
  + 'Enable by removing this skip option when they land.';

const WORKSPACE_ID = ACTIVITY.workspace_id;
const LEAD_REF = ACTIVITY.lead_ref;
const HANDOFF_TEMPLATE = 'https://admin.360web-lead-engine.example.invalid/w/{workspace_id}/leads/{lead_id}/follow-up';
const machineType = gen.pick(MACHINE_PACED_TYPES, 'machinePacedType');
const humanType = gen.pick(HUMAN_PACED_TYPES, 'humanPacedType');
const qualifyingType = gen.pick(QUALIFYING_TYPES, 'qualifyingType');

const atOffset = (milliseconds) => new Date(Date.parse(ACTIVITY.human_at) + milliseconds).toISOString();

test('AC-003 (property): raw_visit never notifies and orders no follow-up', { skip: SKIP_NOTIFICATION_RULES }, () => {
  forAll(
    'AC-003: raw_visit is dropped before the cooldown',
    { seed: 20261222, cases: 80 },
    [gen.int(0, 59)],
    () => {
      const raw = buildEventRecord('raw_visit');
      const result = replayNotifications([raw], { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.equal(result.ok, true);
      assert.deepEqual(result.records, []);
      assert.deepEqual(result.drops.map((drop) => drop.drop), ['not_qualifying']);
      assert.deepEqual(
        checkFollowUpEligibility({ workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF, events: [raw], suppression_rows: [] }),
        { ok: false, refusal: 'follow_up_not_qualifying' },
      );
      assert.equal(followUpPriority([raw]), 'none');
    },
  );
});

test('AC-003 (property): every qualifying type yields one valid notification record', { skip: SKIP_NOTIFICATION_RULES }, () => {
  forAll(
    'AC-003: a qualifying event notifies the operator',
    { seed: 20261223, cases: 120 },
    [qualifyingType, gen.int(0, 500000)],
    (eventType, offset) => {
      const event = buildEventRecord(eventType, { at: atOffset(offset) });
      const result = replayNotifications([event], { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.equal(result.ok, true);
      assert.equal(result.records.length, 1, `${eventType} must notify`);
      assert.equal(result.records[0].status, 'notified');
      assert.equal(result.records[0].trigger_event_id, event.event_id);
      assert.equal(checkNotificationRecord(result.records[0]).ok, true, 'the record carries only its allowlist');
    },
  );
});

test('AC-003 (property): the cooldown absorbs machine-paced repetition but never human-paced intent', { skip: SKIP_NOTIFICATION_RULES }, () => {
  forAll(
    'AC-003: a second machine event inside the hour is absorbed',
    { seed: 20261224, cases: 120 },
    [machineType, gen.int(1000, 59 * 60 * 1000)],
    (eventType, delta) => {
      const first = buildEventRecord(eventType, { at: atOffset(0) });
      const second = buildEventRecord(eventType, { at: atOffset(delta) });
      const result = replayNotifications([first, second], { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.deepEqual(result.records.map((record) => record.status), ['notified', 'absorbed']);
    },
  );

  forAll(
    'AC-003: a second human-paced event inside the hour still notifies',
    { seed: 20261225, cases: 120 },
    [humanType, gen.int(1000, 59 * 60 * 1000)],
    (eventType, delta) => {
      const first = buildEventRecord(eventType, { at: atOffset(0) });
      const second = buildEventRecord(eventType, { at: atOffset(delta) });
      const result = replayNotifications([first, second], { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.deepEqual(result.records.map((record) => record.status), ['notified', 'notified']);
    },
  );
});

test('AC-003 (property): replaying a stream over its own records dedupes every trigger', { skip: SKIP_NOTIFICATION_RULES }, () => {
  forAll(
    'AC-003: a duplicate event id decides nothing twice',
    { seed: 20261226, cases: 100 },
    [gen.array(qualifyingType, { min: 1, max: 5, name: 'qualifyingTypes' })],
    (types) => {
      const events = types.map((eventType, index) => buildEventRecord(eventType, { at: atOffset(index * 10 * 60 * 1000) }));
      const first = replayNotifications(events, { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.equal(first.ok, true);
      const second = replayNotifications(events, {
        workspace_id: WORKSPACE_ID,
        lead_ref: LEAD_REF,
        history: first.records,
      });
      assert.equal(second.ok, true);
      assert.deepEqual(second.records, []);
      assert.ok(second.drops.every((drop) => drop.drop === 'deduped_trigger'));
    },
  );
});

test('AC-003 (property): a mixed-workspace stream refuses instead of notifying across tenants', { skip: SKIP_NOTIFICATION_RULES }, () => {
  const otherWorkspace = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
  const local = buildEventRecord('likely_human_interaction');
  const foreign = buildEventRecord('likely_human_interaction', {
    at: atOffset(1000),
    workspaceId: otherWorkspace,
  });
  const result = replayNotifications([local, foreign], { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
  assert.deepEqual(result, { ok: false, refusal: 'notification_record_malformed' });
});

test('AC-003 (property): a suppression row refuses follow-up before any engagement judgment', { skip: SKIP_NOTIFICATION_RULES }, () => {
  forAll(
    'AC-003: opt-out blocks follow-up whatever the activity showed',
    { seed: 20261227, cases: 120 },
    [qualifyingType, gen.bool()],
    (eventType, hasEvent) => {
      const events = hasEvent ? [buildEventRecord(eventType)] : [];
      const suppressed = checkFollowUpEligibility({
        workspace_id: WORKSPACE_ID,
        lead_ref: LEAD_REF,
        events,
        suppression_rows: [buildSuppressionRow()],
      });
      assert.deepEqual(suppressed, { ok: false, refusal: 'suppressed_no_follow_up' });

      const clear = checkFollowUpEligibility({
        workspace_id: WORKSPACE_ID,
        lead_ref: LEAD_REF,
        events,
        suppression_rows: [],
      });
      assert.equal(clear.ok, hasEvent, 'without an opt-out only qualifying activity opens follow-up');
      if (!hasEvent) assert.equal(clear.refusal, 'follow_up_not_qualifying');
    },
  );
});

test('AC-003 (property): the operator handoff can never address the prospect', { skip: SKIP_NOTIFICATION_RULES }, () => {
  const event = buildEventRecord('likely_human_interaction');
  const [notification] = replayNotifications([event], { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF }).records;
  const display = buildHandoffDisplay();

  const handoff = composeHandoff({ notification, display, dashboard_url_template: HANDOFF_TEMPLATE });
  assert.equal(handoff.ok, true);
  assert.equal(DASHBOARD_URL_TEMPLATE.test(HANDOFF_TEMPLATE), true);
  for (const forbidden of ['to', 'cc', 'contact_email', 'phone', 'preview_url', 'token']) {
    assert.ok(!(forbidden in handoff.payload), `handoff must not carry ${forbidden}`);
  }
  assert.match(handoff.payload.dashboard_url, /^https:\/\/admin\./);
  assert.ok(!/preview|token/i.test(handoff.payload.dashboard_url));

  assert.deepEqual(
    composeHandoff({ notification, display: { ...display, contact_email: 'owner@demolawn.invalid' }, dashboard_url_template: HANDOFF_TEMPLATE }),
    { ok: false, refusal: 'handoff_overprivileged' },
  );
  assert.deepEqual(
    composeHandoff({ notification, display, dashboard_url_template: 'https://previews.example.invalid/w/{workspace_id}/leads/{lead_id}/follow-up' }),
    { ok: false, refusal: 'handoff_wrong_origin' },
  );
});

test('AC-003 (property): opt-out re-read at G4 refuses a draft prepared before the opt-out', { skip: SKIP_NOTIFICATION_RULES }, () => {
  forAll(
    'AC-003: suppression added after preparation blocks approval',
    { seed: 20261228, cases: 80 },
    [gen.int(0, 59)],
    () => {
      const request = buildOutreachDraftRequest();
      const prepared = prepareOutreachDraft(request);
      assert.equal(prepared.ok, true, 'the clean request prepares one draft');
      const approved = approveOutreachDraft(prepared.draft, {
        suppression_rows: [buildSuppressionRow()],
        approved_at: atOffset(60000),
        approved_by: 'operator:fixture',
      });
      assert.deepEqual(approved, { ok: false, refusal: 'suppressed_no_draft' });

      const suppressedPreparation = prepareOutreachDraft({
        ...request,
        suppression_rows: [buildSuppressionRow()],
      });
      assert.deepEqual(suppressedPreparation, { ok: false, refusal: 'suppressed_no_draft' });
    },
  );
});

test('AC-003 (property): an approved draft is immutable, so a changed resource cannot ride G4', { skip: SKIP_NOTIFICATION_RULES }, () => {
  const prepared = prepareOutreachDraft(buildOutreachDraftRequest());
  assert.equal(prepared.ok, true);
  const approved = approveOutreachDraft(prepared.draft, {
    suppression_rows: [],
    approved_at: atOffset(60000),
    approved_by: 'operator:fixture',
  });
  assert.equal(approved.ok, true);

  const tampered = { ...approved.draft, body: `${approved.draft.body} changed after approval` };
  assert.deepEqual(checkApprovedDraftPreserved(approved.draft, tampered), {
    ok: false,
    refusal: 'approved_draft_immutable',
  });
  assert.equal(checkApprovedDraftPreserved(approved.draft, approved.draft).ok, true);
});
