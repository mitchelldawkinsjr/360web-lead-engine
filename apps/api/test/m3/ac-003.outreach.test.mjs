// AC-003 acceptance tests — opt-out blocks follow-up, over the outreach
// draft route, with every guard input read from the store.
//
// Acceptance line (milestone M3): "operator gets notification on qualifying
// human engagement, opt-out blocks follow-up".
//
// Surface: `POST /v1/outreach/drafts` takes only the lead and the draft's own
// content (buildOutreachDraftBody). The API supplies the rest itself: the
// workspace from the bearer token, the recipient from the lead's stored
// verified channel, sender identity and postal address from the workspace's
// recorded sender (M3_API_CONFIG), suppression rows and live drafts from the
// store, and the preparation instant from its clock (outreach contract §2).
// Each adversarial case below posts the fields a caller must not decide and
// asserts they changed nothing. Routes are declared in ./m3-api.mjs.
//
// SKIP option: awaiting the M3 outreach stream.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkOutreachDraftRecord } from '../../../../src/outreach/outreach-rules.mjs';
import { OTHER_WORKSPACE, TOKENS, WORKSPACE, withApi } from '../helpers.mjs';
import {
  FORGED_RECIPIENT,
  OUTREACH_BODY,
  OUTREACH_DRAFT_ID,
  OUTREACH_SUBJECT,
  SENDER,
  buildOutreachDraftBody,
  forgedOutreachFields,
} from '../../../../tests/helpers/m3-fixture.mjs';
import {
  M3_API_CONFIG,
  UNVERIFIED_ITEM,
  VERIFIED_CHANNEL,
  approveDraft,
  prepareDraft,
  readDrafts,
  recordOptOut,
  refusalOf,
  seedLead,
} from './m3-api.mjs';

const SKIP_OUTREACH_API =
  'AC-003 awaits the M3 outreach stream: the API has no outreach draft route yet. Enable by removing this skip '
  + 'option once it lands; adjust the declared routes and the sender config knob in ./m3-api.mjs first if the '
  + 'outreach contract differs.';

const withM3Api = (run) => withApi(run, M3_API_CONFIG);
const REFUSED = [400, 409, 422];
const draftOf = (body) => body?.draft ?? body;

function assertStoreDecided(draft, label) {
  assert.equal(draft.workspace_id, WORKSPACE, `${label}: the workspace is the bearer token's`);
  assert.equal(draft.recipient_email, VERIFIED_CHANNEL, `${label}: the recipient is the lead's stored verified channel`);
  assert.equal(draft.sender_business, SENDER.business_name, `${label}: the sender is the workspace's recorded identity`);
  assert.equal(draft.status, 'prepared', `${label}: preparation never approves`);
  for (const g4 of ['approved_at', 'approved_by']) assert.ok(!(g4 in draft), `${label}: no ${g4} at preparation`);
}

test('AC-003: a clean draft is addressed to the stored verified channel only', { skip: SKIP_OUTREACH_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call);
    const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(prepared.status, 200, `the clean request prepares one draft: ${JSON.stringify(prepared.body)}`);

    const draft = draftOf(prepared.body);
    assertStoreDecided(draft, 'prepared');
    assert.equal(draft.draft_id, OUTREACH_DRAFT_ID, 'the external draft id is recorded, never computed');
    assert.equal(draft.subject, OUTREACH_SUBJECT);
    assert.equal(draft.body, OUTREACH_BODY);
    assert.equal(checkOutreachDraftRecord(draft).ok, true, 'the stored record passes the contract allowlist');

    const stored = await readDrafts(call, leadId);
    assert.equal(stored.length, 1);
    assertStoreDecided(stored[0], 'stored');
  }));

test('AC-003: caller-supplied recipient, verification, suppression, live drafts and sender are ignored', { skip: SKIP_OUTREACH_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call);
    const body = { ...buildOutreachDraftBody({ leadId }), ...forgedOutreachFields({ otherWorkspaceId: OTHER_WORKSPACE }) };

    const response = await prepareDraft(call, body);
    assert.ok(response.status === 200 || REFUSED.includes(response.status), `ignored or refused, got ${response.status}`);
    assert.ok(!JSON.stringify(response.body).includes(FORGED_RECIPIENT), 'the forged recipient is never echoed as a draft');

    const stored = await readDrafts(call, leadId);
    if (response.status === 200) {
      assertStoreDecided(draftOf(response.body), 'response');
      assert.equal(stored.length, 1);
      assertStoreDecided(stored[0], 'stored');
    } else {
      assert.deepEqual(stored, [], 'a refused request stores nothing');
    }
    assert.ok(!JSON.stringify(stored).includes(FORGED_RECIPIENT), 'no stored draft targets the forged channel');
  }));

test('AC-003: a lead whose channel no human verified is refused, whatever the body claims', { skip: SKIP_OUTREACH_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call, { item: UNVERIFIED_ITEM });

    // The ingestion fixture stores no channel fields for an unverified lead,
    // so the store has no channel to name: the contract's ordered verdicts
    // refuse at #1 (no channel: draft_record_malformed) or, where a channel
    // row exists unverified, at #4 (recipient_channel_unverified).
    const plain = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.ok(REFUSED.includes(plain.status), `an unverified channel refuses, got ${plain.status}`);
    assert.ok(
      ['recipient_channel_unverified', 'draft_record_malformed'].includes(refusalOf(plain.body)),
      `refused for the missing verified channel, got ${refusalOf(plain.body)}`,
    );

    // The caller asserts verification and names a recipient: still refused.
    const forged = await prepareDraft(call, { ...buildOutreachDraftBody({ leadId }), ...forgedOutreachFields() });
    assert.ok(REFUSED.includes(forged.status), `a body cannot verify a channel, got ${forged.status}`);
    assert.ok(!JSON.stringify(forged.body).includes(FORGED_RECIPIENT));

    assert.deepEqual(await readDrafts(call, leadId), [], 'no draft exists for an unverified channel');
  }));

test('AC-003: a stored opt-out refuses preparation even when the body says suppression is clear', { skip: SKIP_OUTREACH_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call);
    await recordOptOut(call, leadId, 'Fixture owner reply asking not to be contacted.');

    const response = await prepareDraft(call, { ...buildOutreachDraftBody({ leadId }), suppression_rows: [] });
    assert.ok(response.status === 409 || response.status === 422, `suppressed refuses, got ${response.status}`);
    assert.equal(refusalOf(response.body), 'suppressed_no_draft', 'suppression is read from the store, first');
    assert.deepEqual(await readDrafts(call, leadId), [], 'the refused preparation stored no draft');
  }));

test('AC-003: a stored live draft refuses a second one even when the body says there is none', { skip: SKIP_OUTREACH_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call);
    assert.equal((await prepareDraft(call, buildOutreachDraftBody({ leadId }))).status, 200);

    const second = await prepareDraft(call, {
      ...buildOutreachDraftBody({ leadId, draftId: 'draft_m3_acceptance_002' }),
      live_drafts: [],
    });
    assert.ok(second.status === 409 || second.status === 422, `one live draft per lead, got ${second.status}`);
    assert.equal(refusalOf(second.body), 'lead_already_drafted');
    const stored = await readDrafts(call, leadId);
    assert.deepEqual(stored.map((draft) => draft.draft_id), [OUTREACH_DRAFT_ID], 'still exactly the first draft');
  }));

test('AC-003: a suppression row added between preparation and G4 refuses approval', { skip: SKIP_OUTREACH_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call);
    const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(prepared.status, 200, `the clean request prepares one draft: ${JSON.stringify(prepared.body)}`);
    const draftId = draftOf(prepared.body).draft_id;
    assert.ok(draftId, 'the prepared draft is addressable');

    await recordOptOut(call, leadId, 'Fixture opt-out arrived before G4.');

    const approved = await approveDraft(call, draftId);
    assert.ok(approved.status === 409 || approved.status === 422, `G4 refuses after the opt-out, got ${approved.status}`);
    assert.equal(refusalOf(approved.body), 'suppressed_no_draft');
    const [stored] = await readDrafts(call, leadId);
    assert.equal(stored.status, 'prepared', 'the refused G4 left no approval behind');
    assert.ok(!('approved_by' in stored));
  }));

test('AC-003: another workspace can neither prepare nor approve this lead\'s draft', { skip: SKIP_OUTREACH_API }, () =>
  withM3Api(async ({ call }) => {
    const leadId = await seedLead(call);

    const foreignPrepare = await prepareDraft(call, buildOutreachDraftBody({ leadId }), TOKENS.otherAdmin);
    assert.ok([403, 404].includes(foreignPrepare.status), `cross-tenant preparation refuses, got ${foreignPrepare.status}`);
    assert.deepEqual(await readDrafts(call, leadId), [], 'the foreign attempt stored nothing');

    const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(prepared.status, 200);
    const draftId = draftOf(prepared.body).draft_id;

    const foreignApprove = await approveDraft(call, draftId, TOKENS.otherAdmin);
    assert.ok([403, 404].includes(foreignApprove.status), `cross-tenant G4 refuses, got ${foreignApprove.status}`);
    const [stored] = await readDrafts(call, leadId);
    assert.equal(stored.status, 'prepared', 'a foreign approval changed nothing');
    assert.ok(!('approved_by' in stored));
  }));
