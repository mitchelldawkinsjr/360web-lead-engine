// AC-003 / F-001: preparation and G4 re-read the lead and refuse ineligible ones.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { STATES } from '../../src/leads/leads.mjs';
import { buildOutreachDraftBody } from '../../../../tests/helpers/m3-fixture.mjs';
import { TOKENS, WORKSPACE } from '../helpers.mjs';
import { approveDraft, prepareDraft, readDrafts, refusalOf, seedLead } from '../m3/m3-api.mjs';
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
