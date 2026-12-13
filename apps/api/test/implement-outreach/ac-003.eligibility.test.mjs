// AC-003 / F-001: preparation and G4 re-read the lead and refuse ineligible ones.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { STATES } from '../../src/leads/leads.mjs';
import { SENDER, buildOutreachDraftBody } from '../../../../tests/helpers/m3-fixture.mjs';
import { TOKENS, WORKSPACE } from '../helpers.mjs';
import { approveDraft, getDrafts, prepareDraft, readDrafts, refusalOf, seedLead } from '../m3/m3-api.mjs';
import { withOutreachApi } from './support.mjs';

const ELIGIBLE = ['needs_review', 'review', 'site_approved', 'outreach_ready', 'approved', 'sent', 'engaged'];
const INELIGIBLE = [
  ...STATES.filter((state) => !ELIGIBLE.includes(state)).map((state) => ['state', state]),
  ['website_status', 'existing'],
  ['website_status', 'unknown'],
  ['website_url', 'https://example.invalid/site'],
  ['operating_verified', 'no'],
];

// Direct writes reach every state; the lifecycle triggers only allow legal walks.
function force(db, leadId, column, value) {
  const triggers = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'lead'").all();
  for (const { name } of triggers) db.exec(`DROP TRIGGER ${name}`);
  if (value === 'existing') db.prepare("UPDATE lead SET segment = 'hold' WHERE lead_id = ?").run(leadId); // store CHECK
  db.prepare(`UPDATE lead SET ${column} = ? WHERE workspace_id = ? AND lead_id = ?`).run(value, WORKSPACE, leadId);
  for (const { sql } of triggers) db.exec(sql);
}

for (const [column, value] of INELIGIBLE) {
  test(`AC-003: ${column}=${value} refuses preparation and stores nothing`, () =>
    withOutreachApi(async ({ call, db }) => {
      const leadId = await seedLead(call);
      force(db, leadId, column, value);
      const refused = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      assert.equal(refusalOf(refused.body), 'suppressed_no_draft');
      assert.deepEqual(await readDrafts(call, leadId), []);
    }));

  test(`AC-003: ${column}=${value} after preparation refuses G4`, () =>
    withOutreachApi(async ({ call, db }) => {
      const leadId = await seedLead(call);
      const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
      assert.equal(prepared.status, 200);
      force(db, leadId, column, value);
      const refused = await approveDraft(call, prepared.body.draft.draft_id);
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      assert.equal(refusalOf(refused.body), 'suppressed_no_draft');
      assert.equal(db.prepare('SELECT count(*) AS n FROM outreach_draft').get().n, 1, 'no approval snapshot');
    }));
}

test('AC-003: hold through the real transition route refuses', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const moved = await call('POST', '/v1/lead/transitions', {
      token: TOKENS.admin,
      body: { lead_id: leadId, to_state: 'hold', reason: 'fixture hold' },
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const refused = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
    assert.equal(refusalOf(refused.body), 'suppressed_no_draft');
    assert.deepEqual(await readDrafts(call, leadId), []);
  }));

test('AC-003: dry_run runs every verdict and stores nothing', () =>
  withOutreachApi(async ({ call, db }) => {
    const leadId = await seedLead(call);
    const { draft_id: _unused, ...body } = buildOutreachDraftBody({ leadId });
    const ok = await prepareDraft(call, { ...body, dry_run: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.dry_run, true);
    assert.ok(!('draft_id' in ok.body.draft));
    const bad = await prepareDraft(call, { ...body, body: 'unsubscribe', dry_run: true });
    assert.equal(refusalOf(bad.body), 'postal_address_invalid');
    assert.equal(db.prepare('SELECT count(*) AS n FROM outreach_draft').get().n, 0);
  }));

for (const [column, value] of [['contact_verified', 'no'], ['public_email', 'changed@example.invalid']]) {
  test(`AC-003: a changed ${column} after preparation refuses G4`, () =>
    withOutreachApi(async ({ call, db }) => {
      const leadId = await seedLead(call);
      const prepared = await prepareDraft(call, buildOutreachDraftBody({ leadId }));
      force(db, leadId, column, value);
      const refused = await approveDraft(call, prepared.body.draft.draft_id);
      assert.equal(refused.body.error, 'recipient_channel_unverified');
      assert.equal((await readDrafts(call, leadId))[0].status, 'prepared');
    }));
}

// The Sheets bridge (ingestion contract §5/§6): until the reviewed cutover
// `02-research` writes the sheet, not the store, so a dry-run preflight may
// carry the sheet's own verified facts. They are judged by the same rules and
// never authorize a stored draft.
const SHEET_NAME = 'Sheet Only Lawn Care';
const SHEET_KEY = 'mi:sheet only lawn care:anywhere';
const SHEET_BODY = {
  subject: `A website concept for ${SHEET_NAME}`,
  body: `Hello, we are ${SENDER.business_name}.\n${SENDER.postal_address}\nReply unsubscribe to stop.`,
};
const sheet = (overrides = {}) => ({
  business_name: SHEET_NAME,
  recipient_email: 'owner@sheet-only.test',
  contact_verified: 'yes',
  operating_verified: 'yes',
  website_status: 'not_found_after_review',
  website_url: '',
  ...overrides,
});

test('AC-003: a dry-run preflight for an unstored lead clears on the sheet facts and stores nothing', () =>
  withOutreachApi(async ({ call }) => {
    const response = await prepareDraft(call, { lead_id: SHEET_KEY, ...SHEET_BODY, dry_run: true, sheet: sheet() });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.dry_run, true);
    assert.equal(response.body.bridge, true);
    assert.equal(response.body.storable, false);
    assert.equal(response.body.draft.recipient_email, 'owner@sheet-only.test');
    assert.equal(response.body.draft.body, SHEET_BODY.body);
    assert.ok(!('draft_id' in response.body.draft));
    const read = await getDrafts(call, SHEET_KEY);
    assert.equal(read.status, 404, 'no lead row exists, so no draft row exists');
  }));

test('AC-003: sheet facts never authorize a stored draft', () =>
  withOutreachApi(async ({ call }) => {
    const refused = await prepareDraft(call, {
      lead_id: SHEET_KEY, draft_id: 'gmail-draft-sheet', ...SHEET_BODY, sheet: sheet(),
    });
    assert.equal(refused.status, 404, JSON.stringify(refused.body));
    assert.equal(refusalOf(refused.body), 'lead_not_in_store');
    assert.equal((await getDrafts(call, SHEET_KEY)).body.error, 'not_found');
  }));

test('AC-003: an unstored lead with no sheet facts is not a routing 404', () =>
  withOutreachApi(async ({ call }) => {
    const response = await prepareDraft(call, { ...buildOutreachDraftBody({ leadId: SHEET_KEY }), dry_run: true });
    assert.equal(response.status, 404);
    assert.equal(refusalOf(response.body), 'lead_not_in_store');
  }));

for (const [label, row, expected] of [
  ['not operating-verified', { operating_verified: 'no' }, 'suppressed_no_draft'],
  ['an existing website', { website_url: 'https://sheet-only.test' }, 'suppressed_no_draft'],
  ['a website never reviewed', { website_status: 'unknown' }, 'suppressed_no_draft'],
  ['an unverified channel', { contact_verified: 'no' }, ['recipient_channel_unverified', 'draft_record_malformed']],
]) {
  test(`AC-003: a sheet row with ${label} clears no draft`, () =>
    withOutreachApi(async ({ call }) => {
      const response = await prepareDraft(call, { lead_id: SHEET_KEY, ...SHEET_BODY, dry_run: true, sheet: sheet(row) });
      assert.ok([409, 422].includes(response.status), JSON.stringify(response.body));
      assert.ok([expected].flat().includes(refusalOf(response.body)), refusalOf(response.body));
      assert.equal((await getDrafts(call, SHEET_KEY)).status, 404);
    }));
}

test('AC-003: the compliance rules run on the sheet facts too', () =>
  withOutreachApi(async ({ call }) => {
    const response = await prepareDraft(call, {
      lead_id: SHEET_KEY, ...SHEET_BODY, body: `${SENDER.business_name}. Reply unsubscribe.`,
      dry_run: true, sheet: sheet(),
    });
    assert.equal(refusalOf(response.body), 'postal_address_invalid');
  }));

test('AC-003: a stored lead decides, never the sheet facts beside it', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const cleared = await prepareDraft(call, {
      ...buildOutreachDraftBody({ leadId }), dry_run: true, sheet: sheet({ recipient_email: 'forged@sheet-only.test' }),
    });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
    assert.equal(cleared.body.bridge, false);
    assert.equal(cleared.body.storable, true);
    assert.notEqual(cleared.body.draft.recipient_email, 'forged@sheet-only.test');
  }));

test('AC-003: a stored lifecycle state is never bridged', () =>
  withOutreachApi(async ({ call }) => {
    const leadId = await seedLead(call);
    const moved = await call('POST', '/v1/lead/transitions', {
      token: TOKENS.admin,
      body: { lead_id: leadId, to_state: 'hold', reason: 'fixture hold' },
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const refused = await prepareDraft(call, {
      ...buildOutreachDraftBody({ leadId }), dry_run: true, sheet: sheet({ business_name: 'Demo Lawn Care' }),
    });
    assert.equal(refused.status, 409);
    assert.equal(refusalOf(refused.body), 'suppressed_no_draft');
  }));
