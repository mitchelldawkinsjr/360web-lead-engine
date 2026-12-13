// AC-003 / F-001, F-002: runs workflows/03-gmail-draft.json's Code nodes and
// request expressions against the API that `createApp()` ships — the routes
// apps/api/src/server.mjs registers itself, no test-mounted router. The HTTP,
// Gmail and Sheets nodes are stood in for. No live n8n, Gmail or Sheet.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

import { loadConfig } from '../../src/config.mjs';
import { TOKENS } from '../helpers.mjs';
import { SENDER } from '../../../../tests/helpers/m3-fixture.mjs';
import {
  SEED_ITEM,
  UNVERIFIED_ITEM,
  getDrafts,
  readDrafts,
  recordOptOut,
  seedLead,
} from '../m3/m3-api.mjs';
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
// The V1 provisional key, the Leads sheet's own lead_id for this row.
const SHEET_KEY = `mi:${NAME.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}:${ITEM.intake.city.toLowerCase()}`;

async function run({ base, leadId, row = {}, gmail = () => 'gmail-draft-1' }) {
  const sheetRow = {
    lead_id: leadId, business_name: NAME, status: 'approved', draft_id: '', contact_verified: 'yes',
    operating_verified: 'yes', website_status: 'not_found_after_review', website_url: '', offer: '$99',
    public_email: CHANNEL, draft_subject: `A website concept for ${NAME}`, draft_body: BODY, ...row,
  };
  const outputs = { 'Read Intake suppression': [], 'Read approved Leads': [{ json: sheetRow }] };
  const seen = { gmail: [], marked: [], requests: [] };
  const $ = (name) => ({ all: () => outputs[name], first: () => outputs[name][0], item: outputs[name]?.[0] });
  // `=expression` is n8n's whole-value form: one interpolation, possibly with
  // nested braces inside it (the preflight body builds an object).
  const evaluate = (value, $json) => {
    if (!value.startsWith('=')) return value;
    const expression = value.slice(1).trim();
    const whole = /^\{\{([\s\S]*)\}\}$/.exec(expression);
    if (whole) return new Function('$json', '$', `return (${whole[1]})`)($json, $);
    return expression.replace(/\{\{([\s\S]*?)\}\}/g, (_, code) => new Function('$json', '$', `return (${code})`)($json, $));
  };

  let items = outputs['Read approved Leads'];
  for (let name = 'Select one approved lead'; name && items.length; name = next(name)) {
    const { type, parameters } = node(name);
    const $json = items[0].json;
    if (type === 'n8n-nodes-base.code') {
      const input = { all: () => items, first: () => items[0] };
      items = [new Function('$input', '$json', '$', parameters.jsCode)(input, $json, $)].flat();
    } else if (type === 'n8n-nodes-base.httpRequest') {
      const body = evaluate(parameters.jsonBody, $json);
      seen.requests.push({ name, body: JSON.parse(body) });
      const response = await fetch(evaluate(parameters.url, $json).replace('REPLACE_WITH_API_ORIGIN', base), {
        method: parameters.method,
        headers: { authorization: `Bearer ${TOKENS.admin}`, 'content-type': 'application/json' },
        body,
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
});

// The Sheets bridge: a verified, approved Sheet row and a store that never
// saw the lead (the pre-cutover state `02-research` posts with dry_run).
const withBridgeRun = (check) => withOutreachApi((api) => check({ ...api, leadId: SHEET_KEY }));

async function refusedBeforeGmail(api, options, pattern) {
  let created = 0;
  await assert.rejects(run({ ...api, ...options, gmail: () => ++created }), pattern);
  assert.equal(created, 0, 'no Gmail draft was created');
  const stored = await getDrafts(api.call, api.leadId);
  assert.ok(stored.status === 404 || stored.body.drafts.length === 0, 'the refused run recorded no draft');
}

test('AC-003: the workflow reads the API before Gmail and records after it', () => {
  const order = [];
  for (let name = 'Manual Trigger'; name; name = next(name)) order.push(name);
  const gmail = order.indexOf('Create Gmail draft');
  const requests = order.filter((name) => node(name).type === 'n8n-nodes-base.httpRequest');
  assert.equal(requests.length, 2);
  assert.ok(order.indexOf(requests[0]) < gmail && order.indexOf(requests[1]) > gmail);
  // The Sheets bridge may end the run after the sheet's own draft_id write:
  // the store holds no lead to bind a record to, so it is never asked.
  const bridgeGate = order.indexOf('Record if API holds the lead');
  assert.ok(bridgeGate > order.indexOf('Mark drafted') && bridgeGate < order.indexOf(requests[1]));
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
    assert.equal(seen.requests.length, 2, 'preflight, then the record');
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

test('AC-003: a sheet row without the opt-out line is never selected', () =>
  withRun(async (api) => {
    const seen = await run({ ...api, row: { draft_body: `${SENDER.business_name}. ${SENDER.postal_address}` } });
    assert.equal(seen.gmail.length, 0, 'no Gmail draft');
    assert.equal(seen.requests.length, 0, 'the V1 opt-out guard stops the run before the API');
    assert.equal(seen.marked.length, 0);
  }));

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

test('AC-003: a verified Sheet row with no stored lead still makes one Gmail draft', () =>
  withBridgeRun(async (api) => {
    const seen = await run(api);
    assert.equal(seen.gmail.length, 1, 'exactly one Gmail draft');
    assert.deepEqual(seen.gmail[0], { to: CHANNEL, subject: `A website concept for ${NAME}`, body: BODY });
    assert.equal(seen.requests.length, 1, 'the bridge preflight runs; no record is written for a lead the store lacks');
    assert.equal(seen.requests[0].body.dry_run, true);
    assert.equal(seen.marked.length, 1, 'the sheet row is marked drafted, as V1 did');
    assert.equal(seen.marked[0].status, 'drafted');
    assert.equal(seen.marked[0].draft_id, 'gmail-draft-1');
    assert.equal((await getDrafts(api.call, api.leadId)).status, 404, 'the store holds no lead, so it holds no draft');
  }));

test('AC-003: a store opt-out for a lead the store never saw creates no Gmail draft', () =>
  withBridgeRun(async (api) => {
    await recordOptOut(api.call, api.leadId, 'Fixture reply opt-out, keyed by the provisional key.');
    await refusedBeforeGmail(api, {}, /suppressed_no_draft/);
  }));

test('AC-003: a lead ingested before the human verified it still drafts from the verified sheet', () =>
  withOutreachApi(async (api) => {
    const leadId = await seedLead(api.call, { item: UNVERIFIED_ITEM });
    const seen = await run({ ...api, leadId });
    assert.equal(seen.gmail.length, 1, 'the sheet is still the gate until cutover');
    assert.equal(seen.requests.length, 1);
    assert.deepEqual(await getDrafts(api.call, leadId).then((r) => r.body.drafts), [], 'nothing is recorded for an unverified store lead');
    assert.equal(seen.marked.length, 1);
  }));

test('AC-003: a missing route is not a missing lead — no route means no draft', () =>
  withBridgeRun(async (api) => {
    // An API that answers the scaffold's uniform 404 for an unregistered path.
    // Only an explicit lead_not_in_store answer may bridge; this must refuse.
    const bare = http.createServer((_req, res) => {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
    });
    await new Promise((resolve) => bare.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = bare.address();
      await refusedBeforeGmail(api, { base: `http://127.0.0.1:${port}` }, /not_found/);
    } finally {
      await new Promise((resolve) => bare.close(resolve));
    }
  }));

test('AC-003: the sender identity and postal address load from the environment', () => {
  assert.deepEqual(loadConfig({ SENDER_BUSINESS_NAME: 'Fixture Web', SENDER_POSTAL_ADDRESS: '1 Fixture St' }).sender,
    { business_name: 'Fixture Web', postal_address: '1 Fixture St' });
  assert.equal(loadConfig({}).sender, undefined);
});
