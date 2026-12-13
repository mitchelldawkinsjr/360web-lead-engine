// Resource limits and refusal paths of the QA job.
//
// SITE-QA-AND-ZIP-SAFETY.md §6: a per-pass wall clock, a peak-RSS cap and a
// per-page budget, all fail closed. The host enforces the first two so a
// runaway worker cannot outlive its budget; a breach is a recorded `fail`
// result with partial evidence, never a silent skip or a hanging request.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runQaJob, budgetResult } from '../../../../src/qa/src/implement-qa/run.mjs';
import {
  ARTIFACT_ID,
  WORKSPACE_ID,
  fixtureWorker,
  qaRequest
} from './support.mjs';

const baseRequest = () => qaRequest();

test('limits: a worker that never answers is killed at the wall-clock budget and the pass is recorded as failed', async () => {
  const answer = await runQaJob(baseRequest(), {
    wallClockMs: 75,
    workerPath: fixtureWorker('hold-worker.mjs')
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'qa_budget_exceeded');
  assert.equal(answer.breach, 'wall_clock');
  assert.equal(answer.result.verdict, 'fail');
  assert.equal(answer.result.partial, true);
  assert.ok(answer.result.violations.some((violation) => violation.code === 'qa_budget_exceeded'));
  assert.equal(answer.result.workspace_id, WORKSPACE_ID);
  assert.equal(answer.result.artifact_id, ARTIFACT_ID);
  assert.ok(answer.result.checks.every((check) => check.verdict === 'fail'), 'nothing was verified');
});

test('limits: a worker that exceeds peak RSS is killed and the breach is recorded', async () => {
  const answer = await runQaJob(baseRequest(), {
    peakRssBytes: 48 * 1024 * 1024,
    rssPollMs: 20,
    workerPath: fixtureWorker('allocate-worker.mjs')
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'qa_budget_exceeded');
  assert.equal(answer.breach, 'peak_rss');
  assert.ok(answer.result.budget.peak_rss_bytes >= 0);
  assert.ok(answer.result.violations.some((violation) => violation.code === 'qa_budget_exceeded'));
});

test('limits: an answer over the output budget is killed instead of buffered forever', async () => {
  const answer = await runQaJob(baseRequest(), {
    maxOutputBytes: 1024,
    workerPath: fixtureWorker('flood-worker.mjs')
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'qa_budget_exceeded');
  assert.equal(answer.breach, 'output');
});

test('limits: an oversized request is refused before a worker is spawned', async () => {
  const huge = baseRequest();
  huge.padding = 'x'.repeat(4096);
  const answer = await runQaJob(huge, { maxRequestBytes: 1024 });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'qa_request_too_large');
});

test('limits: the budget record never claims a pass and carries the page list it already knows', () => {
  const report = budgetResult(
    { workspace_id: WORKSPACE_ID, artifact_id: ARTIFACT_ID, generated_at: '2026-12-13T12:00:00.000Z', files: [{ path: 'index.html' }, { path: 'services.html' }] },
    'wall_clock',
    { wallClockMs: 600001, peakRssBytes: 1024 }
  );
  assert.equal(report.verdict, 'fail');
  assert.equal(report.partial, true);
  assert.equal(report.budget.pages, 2);
  assert.equal(report.budget.screenshots, 4);
  assert.equal(report.screenshots.length, 0);
  assert.equal(report.violations.filter((violation) => violation.code === 'screenshot_missing').length, 4);
  assert.ok(report.violations.some((violation) => violation.code === 'qa_budget_exceeded'));
});
