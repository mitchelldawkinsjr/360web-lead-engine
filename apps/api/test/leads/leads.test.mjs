import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIXTURE, TOKENS, withApi, count } from '../helpers.mjs';

const ITEM = FIXTURE.cases.find((c) => c.name === 'create_eligible_from_intake').request.items[0];
const seed = (call) => call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body: { schema_version: 1, items: [ITEM] } })
  .then((r) => r.body.results[0].lead_id);
const detail = (call, leadId, token = TOKENS.admin) => call('GET', `/v1/lead?lead_id=${encodeURIComponent(leadId)}`, { token });

test('an operator qualifies a lead from recorded evidence, audited, with no external call', () =>
  withApi(async ({ call }) => {
    const leadId = await seed(call);
    const before = await detail(call, leadId);
    assert.equal(before.status, 200);
    assert.equal(before.body.lead.engagement_score, null, 'engagement score reserved, never merged');
    assert.equal(before.body.lead.opportunity_score, 100);
    assert.deepEqual(before.body.allowed_next_transitions, ['hold', 'review', 'suppressed']);
    assert.equal(before.body.evidence.length, 5);

    const moved = await call('POST', '/v1/lead/transitions', {
      token: TOKENS.admin, body: { lead_id: leadId, to_state: 'review', reason: 'searches reviewed; not_found_after_review recorded' },
    });
    assert.equal(moved.status, 200);
    const after = await detail(call, leadId);
    assert.equal(after.body.lead.state, 'review');
    assert.deepEqual(after.body.timeline.map((t) => [t.from_state, t.to_state, t.actor]),
      [[null, 'needs_review', 'n8n:02-research'], ['needs_review', 'review', 'operator:fixture']]);
  }));

test('transitions follow the frozen rules; the rule error wins over the trigger', () =>
  withApi(async ({ call, db }) => {
    const leadId = await seed(call);
    const post = (body) => call('POST', '/v1/lead/transitions', { token: TOKENS.admin, body: { lead_id: leadId, ...body } });
    assert.deepEqual((await post({ to_state: 'sent', reason: 'skip the gates' })).body,
      { error: 'transition_not_allowed', from_state: 'needs_review', to_state: 'sent' });
    assert.equal((await post({ to_state: 'review', reason: '' })).body.error, 'reason_required');
    assert.equal((await post({ to_state: 'bogus', reason: 'x' })).body.error, 'invalid_state');
    assert.equal((await call('POST', '/v1/lead/transitions', { token: TOKENS.admin, body: { lead_id: 'mi:none:hastings', to_state: 'review', reason: 'x' } })).status, 404);
    // A retried action is refused, never double-applied.
    assert.equal((await post({ to_state: 'suppressed', reason: 'owner asked' })).status, 200);
    assert.equal((await post({ to_state: 'suppressed', reason: 'owner asked' })).status, 409);
    assert.deepEqual((await detail(call, leadId)).body.allowed_next_transitions, [], 'terminal state offers nothing');
    assert.equal(count(db, 'lead_lifecycle'), 2);
  }));

test('suppression applies before a lead exists, is insert-once, and blocks later ingestion', () =>
  withApi(async ({ call }) => {
    const add = (body) => call('POST', '/v1/suppression', { token: TOKENS.admin, body });
    const key = 'mi:demo lawn care:caledonia';
    assert.equal((await add({ lead_id: key, reason: 'reply_opt_out' })).body.action, 'recorded');
    assert.equal((await add({ lead_id: key, reason: 'reply_opt_out' })).body.action, 'already_present');
    assert.equal((await add({ lead_id: key, reason: 'other' })).body.error, 'note_required');
    assert.equal((await add({ lead_id: 'not-a-key', reason: 'complaint' })).body.error, 'invalid_lead_id');
    const res = await call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body: { schema_version: 1, items: [ITEM] } });
    assert.deepEqual(res.body.results[0].suppression, { action: 'already_present', reason: 'reply_opt_out' });
  }));

test('suppression persists across a restart of the store file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-api-'));
  const databasePath = path.join(dir, 'store.sqlite');
  try {
    await withApi(({ call }) => call('POST', '/v1/suppression', { token: TOKENS.admin, body: { lead_id: 'mi:demo lawn care:caledonia', reason: 'complaint' } }), { databasePath });
    await withApi(async ({ call }) => {
      const res = await call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body: { schema_version: 1, items: [ITEM] } });
      assert.equal(res.body.results[0].outcome, 'suppressed');
    }, { databasePath });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lists are workspace-scoped, ordered, bounded, and flag suppression', () =>
  withApi(async ({ call }) => {
    const leadId = await seed(call);
    await call('POST', '/v1/suppression', { token: TOKENS.admin, body: { lead_id: leadId, reason: 'complaint' } });
    const list = await call('GET', '/v1/leads?state=needs_review', { token: TOKENS.admin });
    assert.equal(list.body.leads.length, 1);
    assert.deepEqual(list.body.leads[0].suppression_reasons, ['complaint']);
    assert.equal(list.body.leads[0].engagement_score, null);
    assert.equal((await call('GET', '/v1/leads?page_size=201', { token: TOKENS.admin })).status, 422);
    assert.equal((await call('GET', '/v1/leads?state=nope', { token: TOKENS.admin })).status, 422);
    assert.equal((await call('GET', '/v1/leads', { token: TOKENS.otherAdmin })).body.leads.length, 0, 'other workspace sees nothing');
    assert.equal((await detail(call, leadId, TOKENS.otherAdmin)).status, 404);
    assert.equal((await call('GET', '/v1/leads', { token: TOKENS.ingest })).status, 403, 'ingest tokens cannot read');
  }));
