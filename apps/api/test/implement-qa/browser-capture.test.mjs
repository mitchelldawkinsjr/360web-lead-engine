// PR #210 review regression F-002: the production browser port, no fixture
// evidence. Skips only on a machine with no Chromium; CI must have one.
import http from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { QA_VIEWPORTS, validateScreenshot } from '../../../../src/qa/qa-rules.mjs';
import { captureSite, chromiumPath } from '../../../../src/qa/src/implement-qa/capture.mjs';
import { createSandboxBrowserPort } from '../../src/implement-qa/browser-port.mjs';
import { createQaService } from '../../src/implement-qa/qa-service.mjs';
import { ARTIFACT_ID, SITE_FILES, WORKSPACE_ID } from './support.mjs';

const skip = !chromiumPath() && !process.env.CI && 'no Chromium on this machine';

const run = (files, options) => createQaService({ browserPort: createSandboxBrowserPort(options) })
  .run({ workspaceId: WORKSPACE_ID, artifactId: ARTIFACT_ID, files });

const page = (body) => [{
  path: 'index.html',
  bytes: Buffer.from('<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><title>T</title></head>'
    + '<body><h1>Fictional offline capture page</h1>' + body + '</body></html>')
}];

const codes = (answer) => new Set(answer.result.violations.map((violation) => violation.code));

test('F-002: the frozen site is rendered at both viewports and passes', { skip }, async () => {
  const evidence = await captureSite({ files: SITE_FILES });
  assert.equal(evidence.screenshots.length, 4);
  for (const shot of evidence.screenshots) {
    const bytes = Buffer.from(shot.bytes_base64, 'base64');
    assert.deepEqual(validateScreenshot(bytes, QA_VIEWPORTS[shot.viewport]).violations, []);
  }

  const answer = await run(SITE_FILES);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.result.verdict, 'pass', JSON.stringify(answer.result.violations));
  assert.equal(answer.result.screenshots.length, 4);
  assert.match(answer.result.environment.browser, /Chrom/);
});

test('F-002: asset names with URL-special characters are served to the page', { skip }, async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300"/></svg>';
  const answer = await run([
    ...page('<img src="assets/a+b (1)@x.svg" alt="" onerror="throw new Error(\'missing\')">'),
    { path: 'assets/a+b (1)@x.svg', bytes: Buffer.from(svg) }
  ]);
  assert.equal(answer.result.verdict, 'pass', JSON.stringify(answer.result.violations));
});

test('F-002: a page wider than the mobile viewport fails with horizontal_overflow', { skip }, async () => {
  const answer = await run(page('<div style="width:600px;height:40px;background:#123">wide</div>'));
  assert.deepEqual([...codes(answer)], ['horizontal_overflow'], JSON.stringify(answer));
  assert.ok(answer.result.violations.every((violation) => violation.detail.includes('mobile')));
});

test('F-002: a uniform page and a thrown script error are measured, not assumed', { skip }, async () => {
  const blank = await run([{ path: 'index.html', bytes: Buffer.from('<!doctype html><title>b</title>') }]);
  assert.ok(codes(blank).has('blank_screenshot'), JSON.stringify(blank));
  const thrown = await run(page('<script>throw new Error("boom")</script>'));
  assert.ok(codes(thrown).has('js_error'), JSON.stringify(thrown));
});

test('F-002: delivered script cannot reach the network, not even loopback', { skip }, async () => {
  const hits = [];
  const canary = http.createServer((req, res) => { hits.push(req.url); res.end(); });
  canary.on('upgrade', (req, socket) => { hits.push(req.url); socket.destroy(); });
  canary.on('connection', () => hits.push('connection'));
  await new Promise((resolve) => canary.listen(0, '127.0.0.1', resolve));
  const host = '127.0.0.1:' + canary.address().port;
  try {
    const evidence = await captureSite({ files: page(
      `<img src="http://${host}/img" alt=""><script>fetch('http://${host}/fetch');`
      + `new WebSocket('ws://${host}/ws');window.open('http://${host}/popup')</script>`
    ) });
    assert.equal(evidence.screenshots.length, 2);
    assert.deepEqual(hits, []);
  } finally {
    canary.close();
  }
});

test('F-002: the capture host is killed at its time limit and the pass is recorded as failed', { skip }, async () => {
  const answer = await run(SITE_FILES, { wallClockMs: 50 });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'qa_budget_exceeded');
  assert.equal(answer.result.verdict, 'fail');
});

test('F-002: an unavailable browser is a refusal, never a pass', async () => {
  const answer = await run(SITE_FILES, { chromium: '/nonexistent/chrome' });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'qa_browser_failed');
});
