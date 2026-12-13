// AC-003 acceptance tests for outreach and follow-up drafts.
//
// Acceptance line (milestone M3): "operator gets notification on qualifying
// human engagement, opt-out blocks follow-up" — this suite covers the draft
// boundary: suppression at preparation and again at G4, one draft per
// execution, the stored verified channel, accurate sender/subject, the
// business postal address and the opt-out line, and the approved draft held
// immutable.
//
// Surface: `POST /v1/outreach/drafts` takes only the lead and the draft's own
// content. The API supplies the workspace from the bearer token, the recipient
// from the lead's stored verified channel, the sender identity and postal
// address from the workspace's recorded sender, suppression rows and live
// drafts from the store, and the preparation instant from its clock. Each
// adversarial case posts the fields a caller must not decide and asserts they
// changed nothing. Routes are the ones in
// apps/api/src/implement-outreach/routes.mjs; the harness mounts them the way
// the wiring stream will.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkOutreachDraftRecord } from '../../../../src/outreach/outreach-rules.mjs';
import { OTHER_WORKSPACE, TOKENS, WORKSPACE } from '../helpers.mjs';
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
  UNVERIFIED_ITEM,
  VERIFIED_CHANNEL,
  approveDraft,
  getDrafts,
  prepareDraft,
  readDrafts,
  recordOptOut,
  refusalOf,
  seedLead,
} from '../m3/m3-api.mjs';
import { withOutreachApi } from './support.mjs';

const REFUSED = [400, 409, 422];
const draftOf = (body) => body?.draft ?? body;

function assertStoreDecided(draft, label) {
  assert.equal(draft.workspace_id, WORKSPACE, `${label}: the workspace is the bearer token's`);
  assert.equal(draft.recipient_email, VERIFIED_CHANNEL, `${label}: the recipient is the lead's stored verified channel`);
  assert.equal(draft.sender_business, SENDER.business_name, `${label}: the sender is the workspace's recorded identity`);
  assert.equal(draft.status, 'prepared', `${label}: preparation never approves`);
  for (const g4 of ['approved_at', 'approved_by']) assert.ok(!(g4 in draft), `${label}: no ${g4} at preparation`);
}

test('AC-003: a clean draft is addressed to the stored verified channel only', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(prepared.status, 200, `the clean request prepares one draft: ${JSON.stringify(prepared.body)}`);

    const draft = draftOf(prepared.body);
    assertStoreDecided(draft, 'prepared');
    assert.equal(draft.draft_id, OUTREACH_DRAFT_ID, 'the external draft id is recorded, never computed');
    assert.equal(draft.subject, OUTREACH_SUBJECT, 'the subject names the recipient business');
    assert.equal(draft.body, OUTREACH_BODY, 'the body carries the recorded postal address and the opt-out line');
    assert.ok(draft.body.includes(SENDER.postal_address));
    assert.match(draft.body, /unsubscribe/i);
    assert.equal(checkOutreachDraftRecord(draft).ok, true, 'the stored record passes the contract allowlist');

    const stored = await readDrafts(call, leadId);
    assert.equal(stored.length, 1);
    assertStoreDecided(stored[0], 'stored');
  }));

test('AC-003: caller-supplied recipient, verification, suppression, live drafts, sender and approval are ignored', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const body = { ...buildOutreachDraftBody({ leadId }), ...forgedOutreachFields({ otherWorkspaceId: OTHER_WORKSPACE }) };

    const response = await prepareDraft(call, body);
    assert.equal(response.status, 200, `forged fields are ignored, not trusted: ${JSON.stringify(response.body)}`);
    assert.ok(!JSON.stringify(response.body).includes(FORGED_RECIPIENT), 'the forged recipient is never echoed');

    const stored = await readDrafts(call, leadId);
    assert.equal(stored.length, 1);
    assertStoreDecided(stored[0], 'stored');
    assert.ok(!JSON.stringify(stored).includes(FORGED_RECIPIENT), 'no stored draft targets the forged channel');
    assert.ok(!JSON.stringify(stored).includes('Forged Sender'), 'the forged sender is never stored');
    assert.ok(!('approved_by' in stored[0]) && !('approved_at' in stored[0]), 'a body cannot approve');
  }));

test('AC-003: a lead whose channel no human verified is refused, whatever the body claims', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call, { item: UNVERIFIED_ITEM });

    const plain = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.ok(REFUSED.includes(plain.status), `an unverified channel refuses, got ${plain.status}`);
    assert.ok(
      ['recipient_channel_unverified', 'draft_record_malformed'].includes(refusalOf(plain.body)),
      `refused for the missing verified channel, got ${refusalOf(plain.body)}`,
    );

    const forged = await prepareDraft(call, { ...buildOutreachDraftBody({ leadId }), ...forgedOutreachFields() });
    assert.ok(REFUSED.includes(forged.status), `a body cannot verify a channel, got ${forged.status}`);
    assert.ok(!JSON.stringify(forged.body).includes(FORGED_RECIPIENT));

    assert.deepEqual(await readDrafts(call, leadId), [], 'no draft exists for an unverified channel');
  }));

test('AC-003: a stored opt-out refuses preparation even when the body says suppression is clear', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    await recordOptOut(call, leadId, 'Fixture owner reply asking not to be contacted.');

    const response = await prepareDraft(call, { ...buildOutreachDraftBody({ leadId }), suppression_rows: [] });
    assert.ok(response.status === 409 || response.status === 422, `suppressed refuses, got ${response.status}`);
    assert.equal(refusalOf(response.body), 'suppressed_no_draft', 'suppression is read from the store, first');
    assert.deepEqual(await readDrafts(call, leadId), [], 'the refused preparation stored no draft');

    // Suppression is keyed by the provisional key and applies before a lead
    // row exists: an opt-out still refuses, it never falls through to 404.
    const unseeded = 'mi:never ingested:anywhere';
    await recordOptOut(call, unseeded, 'Fixture opt-out for a key with no lead row.');
    const early = await prepareDraft(call, buildOutreachDraftBody({ leadId: unseeded }));
    assert.equal(early.status, 409);
    assert.equal(refusalOf(early.body), 'suppressed_no_draft');
  }));

test('AC-003: a stored live draft refuses a second one even when the body says there is none', () =>
  withOutreachApi(async ({ call }) => {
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

test('AC-003: a suppression row added between preparation and G4 refuses approval', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(prepared.status, 200, `the clean request prepares one draft: ${JSON.stringify(prepared.body)}`);
    const draftId = draftOf(prepared.body).draft_id;

    await recordOptOut(call, leadId, 'Fixture opt-out arrived before G4.');

    const approved = await approveDraft(call, draftId);
    assert.ok(approved.status === 409 || approved.status === 422, `G4 refuses after the opt-out, got ${approved.status}`);
    assert.equal(refusalOf(approved.body), 'suppressed_no_draft');
    const [stored] = await readDrafts(call, leadId);
    assert.equal(stored.status, 'prepared', 'the refused G4 left no approval behind');
    assert.ok(!('approved_by' in stored));
  }));

test('AC-003: another workspace can neither prepare nor approve this lead\'s draft', () =>
  withOutreachApi(async ({ call }) => {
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

    const foreignRead = await getDrafts(call, leadId, TOKENS.otherAdmin);
    assert.ok([403, 404].includes(foreignRead.status), `cross-tenant read refuses, got ${foreignRead.status}`);
    assert.ok(!JSON.stringify(foreignRead.body).includes(OUTREACH_BODY), 'no draft wording crosses workspaces');
  }));

test('AC-003: an approved draft is immutable; supersession retains every word and the G4 record', () =>
  withOutreachApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(prepared.status, 200);
    const preparedDraft = draftOf(prepared.body);

    const approved = await approveDraft(call, preparedDraft.draft_id);
    assert.equal(approved.status, 200, `G4 approves the prepared draft: ${JSON.stringify(approved.body)}`);
    const approvedDraft = draftOf(approved.body);
    assert.equal(approvedDraft.status, 'approved');
    assert.equal(approvedDraft.subject, preparedDraft.subject);
    assert.equal(approvedDraft.body, preparedDraft.body);
    assert.equal(approvedDraft.recipient_email, preparedDraft.recipient_email);
    assert.equal(approvedDraft.sender_business, preparedDraft.sender_business);
    assert.equal(approvedDraft.approved_by, 'operator:fixture');

    // Approval is a one-way gate: a second G4 refuses and changes nothing.
    const again = await approveDraft(call, approvedDraft.draft_id);
    assert.ok([409, 422].includes(again.status), `an approved draft cannot be approved again, got ${again.status}`);
    assert.equal(refusalOf(again.body), 'draft_not_prepared');
    let [stored] = await readDrafts(call, leadId);
    assert.deepEqual(stored, approvedDraft, 'the approved record is byte-for-byte unchanged');

    // The store itself refuses an in-place edit (no code path can rewrite it).
    assert.throws(
      () => db.prepare('UPDATE outreach_draft SET record = ? WHERE workspace_id = ? AND draft_id = ?')
        .run(JSON.stringify({ ...approvedDraft, subject: 'Rewritten after approval' }), WORKSPACE, approvedDraft.draft_id),
      /append-only/,
      'the append-only trigger refuses an UPDATE',
    );

    // A new draft cannot replace the live approved one.
    const second = await prepareDraft(call, buildOutreachDraftBody({ leadId, draftId: 'draft_m3_acceptance_002' }));
    assert.equal(refusalOf(second.body), 'lead_already_drafted');

    // Supersession ends liveness append-only, keeping the words and G4 record.
    const superseded = await call('POST', `/v1/outreach/drafts/${encodeURIComponent(approvedDraft.draft_id)}/supersede`, {
      token: TOKENS.admin,
    });
    assert.equal(superseded.status, 200, JSON.stringify(superseded.body));
    const supersededDraft = draftOf(superseded.body);
    assert.equal(supersededDraft.status, 'superseded');
    assert.equal(supersededDraft.body, approvedDraft.body);
    assert.equal(supersededDraft.subject, approvedDraft.subject);
    assert.equal(supersededDraft.recipient_email, approvedDraft.recipient_email);
    assert.equal(supersededDraft.approved_at, approvedDraft.approved_at);
    assert.equal(supersededDraft.approved_by, approvedDraft.approved_by);

    const optimistic = await approveDraft(call, approvedDraft.draft_id);
    assert.equal(refusalOf(optimistic.body), 'draft_not_prepared', 'a superseded draft can never be approved');

    const supersededAgain = await call('POST', `/v1/outreach/drafts/${encodeURIComponent(approvedDraft.draft_id)}/supersede`, {
      token: TOKENS.admin,
    });
    assert.equal(refusalOf(supersededAgain.body), 'draft_not_live', 'a superseded draft cannot be superseded again');

    [stored] = await readDrafts(call, leadId);
    assert.equal(stored.status, 'superseded');
  }));

test('AC-003: an opt-out blocks a follow-up draft after the first draft was superseded', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const first = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(first.status, 200);
    await call('POST', `/v1/outreach/drafts/${encodeURIComponent(draftOf(first.body).draft_id)}/supersede`, {
      token: TOKENS.admin,
    });

    // Supersession opened the follow-up path; suppression still closes it.
    await recordOptOut(call, leadId, 'Fixture owner reply asking not to be contacted.');
    const followUp = await prepareDraft(call, buildOutreachDraftBody({ leadId, draftId: 'draft_m3_acceptance_002' }));
    assert.ok([409, 422].includes(followUp.status), `a follow-up is refused after an opt-out, got ${followUp.status}`);
    assert.equal(refusalOf(followUp.body), 'suppressed_no_draft', 'suppression is read before every other judgment');

    // A clean follow-up on another lead is still one draft per execution.
    const clean = await prepareDraft(call, buildOutreachDraftBody({ leadId: 'mi:unseeded:anywhere', draftId: 'draft_m3_acceptance_003' }));
    assert.equal(clean.status, 404, 'an unseeded lead is not invented');
  }));

test('AC-003: one draft per execution — two leads or a duplicated lead refuse bulk preparation', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const body = buildOutreachDraftBody({ leadId });

    const two = await prepareDraft(call, { ...body, lead_ids: [leadId, 'mi:demo gutter works:caledonia'] });
    assert.equal(two.status, 422, `two leads refuse, got ${two.status}`);
    assert.equal(refusalOf(two.body), 'bulk_send_forbidden');

    const twice = await prepareDraft(call, { ...body, lead_ids: [leadId, leadId] });
    assert.equal(twice.status, 422, `the same lead twice is a bulk request, got ${twice.status}`);
    assert.equal(refusalOf(twice.body), 'bulk_send_forbidden');

    const none = await prepareDraft(call, { ...body, lead_ids: [] });
    assert.equal(none.status, 422);
    assert.equal(refusalOf(none.body), 'draft_record_malformed');
    assert.deepEqual(await readDrafts(call, leadId), [], 'nothing was stored by a refused batch');
  }));

test('AC-003: the draft route is authenticated admin-only', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);

    const anonymous = await call('POST', '/v1/outreach/drafts', { body: buildOutreachDraftBody({ leadId }) });
    assert.equal(anonymous.status, 401);
    assert.equal(refusalOf(anonymous.body), 'unauthorized');

    const ingest = await call('POST', '/v1/outreach/drafts', {
      token: TOKENS.ingest,
      body: buildOutreachDraftBody({ leadId }),
    });
    assert.equal(ingest.status, 403);
    assert.equal(refusalOf(ingest.body), 'forbidden');

    const readIngest = await call('GET', `/v1/outreach/drafts?lead_id=${encodeURIComponent(leadId)}`, { token: TOKENS.ingest });
    assert.equal(readIngest.status, 403);
    assert.deepEqual(await readDrafts(call, leadId), [], 'no unauthenticated or ingest-scope write exists');
  }));
