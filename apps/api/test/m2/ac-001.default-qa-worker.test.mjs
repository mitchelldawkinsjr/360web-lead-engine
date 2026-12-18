// PR #214 review regression F-001: the shipped server's own QA worker.
//
// No `qaWorker` is injected here: createApp must wire the isolated QA job
// (implement-qa) itself. With Chromium the three templates are stored `draft`
// with a passing QA record; without it every version fails closed.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS, withApi } from '../helpers.mjs';
import { ROUTES, TEMPLATE_IDS, buildBrief, createTempDir, removeTempDir } from '../../../../tests/helpers/m2-fixture.mjs';
import { chromiumPath } from '../../../../src/qa/src/implement-qa/capture.mjs';

const skip = !chromiumPath() && !process.env.CI && 'no Chromium on this machine';

const withShippedQa = (run) => {
  const artifactsDir = createTempDir('m2-default-qa-');
  return withApi(run, { artifactsDir, copyAdapter: null }).finally(() => removeTempDir(artifactsDir));
};

test('AC-001: with no injected qaWorker, the shipped QA job passes all three templates to draft', { skip }, () => withShippedQa(async ({ call }) => {
  for (const templateId of TEMPLATE_IDS) {
    const { status, body } = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: buildBrief(templateId) });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.qa.result, 'pass', `${templateId}: ${JSON.stringify(body.qa.checks)}`);
    assert.equal(body.approval_state, 'draft', templateId);
  }
}));

test('AC-001: with no injected qaWorker and no Chromium, the version fails closed as qa_failed', () => withShippedQa(async ({ call }) => {
  const saved = process.env.QA_CHROMIUM_PATH;
  process.env.QA_CHROMIUM_PATH = '/nonexistent/chromium-for-test';
  try {
    const { status, body } = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: buildBrief('landscaping') });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(body.qa.result, 'fail');
    assert.equal(body.approval_state, 'qa_failed');
    for (const id of ['responsiveness', 'screenshot_quality']) {
      assert.equal(body.qa.checks.find((check) => check.id === id)?.result, 'fail', id);
    }
  } finally {
    if (saved === undefined) delete process.env.QA_CHROMIUM_PATH;
    else process.env.QA_CHROMIUM_PATH = saved;
  }
}));
