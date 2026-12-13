// AC-003 / F-002: runs workflows/03-gmail-draft.json's Code nodes and request
// expressions against the real API over HTTP. The HTTP, Gmail and Sheets nodes
// are stood in for. No live n8n, Gmail or Sheet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { loadConfig } from '../../src/config.mjs';
import { TOKENS } from '../helpers.mjs';
import { SENDER } from '../../../../tests/helpers/m3-fixture.mjs';
import { M3_API_CONFIG, SEED_ITEM, readDrafts, recordOptOut, seedLead } from '../m3/m3-api.mjs';
import { withOutreachApi } from './support.mjs';

const WORKFLOW = JSON.parse(fs.readFileSync(new URL('../../../../workflows/03-gmail-draft.json', import.meta.url), 'utf8'));
const node = (name) => WORKFLOW.nodes.find((entry) => entry.name === name);
const next = (name) => WORKFLOW.connections[name]?.main[0][0].node;

// The workflow's example-domain guard rejects the fixture's example.invalid.
const CHANNEL = 'owner@lawn.test';
const ITEM = structuredClone(SEED_ITEM);
ITEM.intake.public_email = CHANNEL;
const NAME = ITEM.intake.business_name;
const BODY = `Hello, we are ${SENDER.business_name}.\n${SENDER.postal_address}\nReply unsubscribe to stop.`;

async function run({ call, base, leadId, row = {}, gmail = () => 'gmail-draft-1' }) {
  const sheetRow = {
    lead_id: leadId, business_name: NAME, status: 'approved', draft_id: '', contact_verified: 'yes',
    operating_verified: 'yes', website_status: 'not_found_after_review', website_url: '', offer: '$99',
    public_email: CHANNEL, draft_subject: `A website concept for ${NAME}`, draft_body: BODY, ...row,
  };
  const outputs = { 'Read Intake suppression': [], 'Read approved Leads': [{ json: sheetRow }] };
  const seen = { gmail: [], marked: [] };
  const $ = (name) => ({ all: () => outputs[name], first: () => outputs[name][0], item: outputs[name]?.[0] });
  const evaluate = (value, $json) => (value.startsWith('=')
    ? value.slice(1).replace(/\{\{([\s\S]*?)\}\}/g, (_, code) => new Function('$json', '$', `return (${code})`)($json, $))
    : value);

  let items = outputs['Read approved Leads'];
  for (let name = 'Select one approved lead'; name && items.length; name = next(name)) {
    const { type, parameters } = node(name);
    const $json = items[0].json;
    if (type === 'n8n-nodes-base.code') {
      const input = { all: () => items, first: () => items[0] };
      items = [new Function('$input', '$json', '$', parameters.jsCode)(input, $json, $)].flat();
    } else if (type === 'n8n-nodes-base.httpRequest') {
      const response = await fetch(evaluate(parameters.url, $json).replace('REPLACE_WITH_API_ORIGIN', base), {
        method: parameters.method,
        headers: { authorization: `Bearer ${TOKENS.admin}`, 'content-type': 'application/json' },
        body: evaluate(parameters.jsonBody, $json),
      });
      items = [{ json: { statusCode: response.status, body: await response.json() } }];
    } else if (type === 'n8n-nodes-base.gmail') {
      seen.gmail.push({
        to: evaluate(parameters.options.sendTo, $json),
        subject: evaluate(parameters.subject, $json),
        body: evaluate(parameters.message, $json),
      });
      items = [{ json: { id: gmail() } }];
    } else {
      seen.marked.push($json);
    }
    outputs[name] = items;
  }
  return seen;
}

const withRun = (check) => withOutreachApi(async (api) => {
  await check({ ...api, leadId: await seedLead(api.call, { item: ITEM }) });
}, M3_API_CONFIG);

async function refusedBeforeGmail(api, options, pattern) {
  let created = 0;
  await assert.rejects(run({ ...api, ...options, gmail: () => ++created }), pattern);
  assert.equal(created, 0, 'no Gmail draft was created');
  assert.deepEqual(await readDrafts(api.call, api.leadId), []);
}

test('AC-003: the workflow reads the API before Gmail and records after it', () => {
  const order = [];
  for (let name = 'Manual Trigger'; name; name = next(name)) order.push(name);
  const gmail = order.indexOf('Create Gmail draft');
  const requests = order.filter((name) => node(name).type === 'n8n-nodes-base.httpRequest');
  assert.equal(requests.length, 2);
  assert.ok(order.indexOf(requests[0]) < gmail && order.indexOf(requests[1]) > gmail);
  for (const name of requests) {
    const { parameters, onError, continueOnFail } = node(name);
    assert.equal(parameters.method, 'POST');
    assert.ok(parameters.url.endsWith('/v1/outreach/drafts'));
    assert.equal(parameters.authentication, 'genericCredentialType');
    assert.ok(!continueOnFail && !onError, `${name} stops the run on a transport error`);
  }
});

test('AC-003: a clean lead makes one Gmail draft and records exactly its words', () =>
  withRun(async (api) => {
    const seen = await run(api);
    assert.equal(seen.gmail.length, 1);
    assert.equal(seen.marked.length, 1);
    const [stored] = await readDrafts(api.call, api.leadId);
    assert.equal(stored.draft_id, 'gmail-draft-1');
    assert.equal(stored.status, 'prepared');
    assert.deepEqual(seen.gmail[0], { to: stored.recipient_email, subject: stored.subject, body: stored.body });
  }));

test('AC-003: a store opt-out yields no Gmail draft', () =>
  withRun(async (api) => {
    await recordOptOut(api.call, api.leadId, 'Fixture opt-out.');
    await refusedBeforeGmail(api, {}, /suppressed_no_draft/);
  }));

test('AC-003: an unreachable API yields no Gmail draft', () =>
  withRun((api) => refusedBeforeGmail(api, { base: 'http://127.0.0.1:1' }, /fetch failed/)));

for (const [label, row, pattern] of [
  ['no postal address', { draft_body: `${SENDER.business_name}. Reply unsubscribe.` }, /postal_address_invalid/],
  ['a fake reply subject', { draft_subject: `Re: ${NAME}` }, /subject_deceptive/],
  ['a recipient the store never verified', { public_email: 'other@lawn.test' }, /recipient/],
]) {
  test(`AC-003: ${label} yields no Gmail draft`, () => withRun((api) => refusedBeforeGmail(api, { row }, pattern)));
}

test('AC-003: a refused record marks the row drafted and says not to send', () =>
  withRun(async (api) => {
    // The opt-out lands after the preflight, while Gmail is creating the draft.
    const gmail = () => {
      api.db.prepare(`INSERT INTO suppression (workspace_id, lead_id, reason, suppressed_at, suppressed_by, note)
        SELECT workspace_id, lead_id, 'reply_opt_out', '2026-01-01T00:00:00Z', 'fixture', '' FROM lead WHERE lead_id = ?`)
        .run(api.leadId);
      return 'gmail-draft-2';
    };
    await assert.rejects(run({ ...api, gmail }), /Do NOT send Gmail draft gmail-draft-2.*suppressed_no_draft/);
    assert.deepEqual(await readDrafts(api.call, api.leadId), []);
  }));

test('AC-003: the sender identity and postal address load from the environment', () => {
  assert.deepEqual(loadConfig({ SENDER_BUSINESS_NAME: 'Fixture Web', SENDER_POSTAL_ADDRESS: '1 Fixture St' }).sender,
    { business_name: 'Fixture Web', postal_address: '1 Fixture St' });
  assert.equal(loadConfig({}).sender, undefined);
});
