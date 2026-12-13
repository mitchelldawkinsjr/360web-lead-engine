// AC-003: the outreach draft workflow stays draft-only and one-per-execution.
//
// The V1 graph is preserved (AGENTS.md): every Gmail node remains
// `resource: draft` / `operation: create`, the eligibility code keeps the
// one-draft `slice(0,1)`, the postal-placeholder and unsubscribe refusals, the
// example-domain refusal, and the duplicate-draft guard. The API slice adds no
// send path at all.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import * as outreachRoutes from '../../src/implement-outreach/routes.mjs';
import * as outreachStore from '../../src/implement-outreach/store.mjs';

const ROOT = new URL('../../../../', import.meta.url);
const WORKFLOW = JSON.parse(fs.readFileSync(new URL('workflows/03-gmail-draft.json', ROOT), 'utf8'));

test('AC-003: the shipped draft workflow has one Gmail node and it only creates a draft', () => {
  const gmailNodes = WORKFLOW.nodes.filter((node) => node.type === 'n8n-nodes-base.gmail');
  assert.equal(gmailNodes.length, 1, 'exactly one Gmail node');
  assert.equal(gmailNodes[0].name, 'Create Gmail draft');
  assert.equal(gmailNodes[0].parameters.resource, 'draft');
  assert.equal(gmailNodes[0].parameters.operation, 'create');

  for (const node of WORKFLOW.nodes) {
    assert.notEqual(node.parameters?.operation, 'send', `no node may send: ${node.name}`);
  }
  assert.equal(WORKFLOW.active, false, 'the workflow is inactive by default');
});

test('AC-003: the workflow keeps the one-draft, postal, opt-out, example-domain and duplicate guards', () => {
  const eligibility = WORKFLOW.nodes.find((node) => node.name === 'Select one approved lead');
  assert.ok(eligibility && typeof eligibility.parameters.jsCode === 'string');
  const code = eligibility.parameters.jsCode;
  for (const marker of [
    '!r.draft_id',
    '[INSERT VALID BUSINESS POSTAL ADDRESS]',
    '/unsubscribe/i',
    'example\\.(invalid|com|org|net)',
    'slice(0,1)',
  ]) {
    assert.ok(code.includes(marker), `the eligibility code lost ${marker}`);
  }

  const guard = WORKFLOW.nodes.find((node) => node.name === 'Record draft ID');
  assert.ok(guard && guard.parameters.jsCode.includes('check Gmail before retrying'));
});

test('AC-003: the API slice exports no send, deliver, dispatch or SMTP path', () => {
  const exported = [...Object.keys(outreachRoutes), ...Object.keys(outreachStore)];
  assert.deepEqual(
    exported.filter((name) => /(^|_)(send|deliver|dispatch|smtp)/i.test(name)),
    [],
    'no send-shaped export exists',
  );

  const storeSource = fs.readFileSync(new URL('apps/api/src/implement-outreach/store.mjs', ROOT), 'utf8');
  assert.ok(!/n8n-nodes-base\.gmail|nodemailer|SMTPTransport|sendMail/i.test(storeSource), 'the store never contacts a provider');
  assert.ok(!/\bfetch\s*\(/i.test(storeSource), 'the store makes no network call');
});
