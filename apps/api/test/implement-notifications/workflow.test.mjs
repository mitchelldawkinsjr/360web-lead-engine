// M3 workstream D regression — the n8n operator-notification workflow.
//
// The workflow is a committed, inactive export (no credentials, no prospect
// recipient). This test parses the same file tests/check.mjs validates and
// runs its dedupe node in isolation with a stub static store, so a repeat poll
// or a retried handoff cannot double-ping and a prospect-shaped payload is
// dropped before the operator channel is called.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const WORKFLOW_PATH = new URL('../../../../workflows/05-notify-operator.json', import.meta.url);
const workflow = JSON.parse(fs.readFileSync(WORKFLOW_PATH, 'utf8'));
const byName = (name) => workflow.nodes.find((node) => node.name === name);

test('the notification workflow is committed inactive, credential-free and without a send node', () => {
  assert.equal(workflow.active, false, 'the owner activates workflows, never a commit');
  const names = workflow.nodes.map((node) => node.name);
  assert.equal(new Set(names).size, names.length, 'node names are unique');
  for (const [from, edges] of Object.entries(workflow.connections)) {
    assert.ok(names.includes(from), `${from} exists`);
    for (const group of edges.main) for (const edge of group) assert.ok(names.includes(edge.node), `${edge.node} exists`);
  }
  for (const node of workflow.nodes) {
    if (node.type === 'n8n-nodes-base.code') new Function(node.parameters.jsCode);
    assert.ok(!node.type.endsWith('.gmail'), 'no Gmail node: the workflow notifies, it never drafts or sends outreach');
  }
  const serialized = JSON.stringify(workflow);
  assert.ok(!/bearer\s+[a-z0-9._-]+/i.test(serialized), 'no bearer token is committed');
  assert.ok(!/"credentials"\s*:/.test(serialized), 'credentials are n8n-managed, never in the export');
  assert.match(byName('Pull due handoffs').parameters.url, /\/v1\/notifications\/handoffs$/);
  assert.equal(byName('Pull due handoffs').parameters.authentication, 'genericCredentialType');
  assert.equal(byName('Pull due handoffs').parameters.genericAuthType, 'httpHeaderAuth');
});

test('the dedupe node pings once per notification_id and drops unsafe payloads', () => {
  const code = byName('Dedupe notifications').parameters.jsCode;
  const run = new Function('$input', '$getWorkflowStaticData', code);
  const staticData = {};
  const safe = {
    schema_version: 1,
    kind: 'engagement-notification-handoff',
    notification_id: 'a'.repeat(64),
    workspace_id: '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41',
    lead_ref: 'mi:demo lawn care:caledonia',
    trigger_event_type: 'likely_human_interaction',
    decided_at: '2026-12-12T00:00:00.000Z',
    business_name: 'Demo Lawn Care',
    city: 'Caledonia',
    dashboard_url: 'https://admin.example.invalid/w/5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41/leads/mi%3Ademo%20lawn%20care%3Acaledonia/follow-up',
  };
  const withRecipient = { ...safe, notification_id: 'b'.repeat(64), contact_email: 'owner@example.invalid' };
  const withPreviewLink = { ...safe, notification_id: 'c'.repeat(64), dashboard_url: 'https://previews.example.invalid/p/token' };
  const duplicate = { ...safe };

  const input = [{ json: { handoffs: [safe, duplicate, withRecipient, withPreviewLink] } }];
  const first = run({ all: () => input }, () => staticData);
  assert.deepEqual(first.map((item) => item.json.notification_id), [safe.notification_id]);
  assert.deepEqual(staticData, {}, 'no id is remembered across runs: redelivery after a failed ping is the API lease\'s job');

  const second = run({ all: () => input }, () => staticData);
  assert.deepEqual(second.map((item) => item.json.notification_id), [safe.notification_id],
    'a re-offered handoff is pinged again; only the acknowledge call retires it');
});

test('the operator ping is acknowledged only after it succeeds', () => {
  const ack = byName('Acknowledge handoff');
  assert.match(ack.parameters.url, /\/v1\/notifications\/handoffs\/ack\?notification_id=/);
  assert.equal(ack.parameters.authentication, 'genericCredentialType');
  assert.deepEqual(workflow.connections['Notify operator channel'].main[0].map((edge) => edge.node), ['Acknowledge handoff']);
  const upstream = Object.entries(workflow.connections)
    .filter(([, edges]) => edges.main.some((group) => group.some((edge) => edge.node === 'Acknowledge handoff')))
    .map(([from]) => from);
  assert.deepEqual(upstream, ['Notify operator channel'], 'nothing but a successful ping reaches the ack');
});

test('the operator channel receives the allowlisted payload, not a prospect address', () => {
  const node = byName('Notify operator channel');
  assert.equal(node.parameters.method, 'POST');
  assert.match(node.parameters.jsonBody, /\$json/);
  assert.match(node.notes, /No prospect address exists/);
  assert.equal(node.parameters.authentication, 'genericCredentialType');
  assert.equal(node.parameters.genericAuthType, 'httpHeaderAuth');
});
