// The untrusted preview origin's half of the activity slice (M3, workstream C).
//
// Two things are proven here: the origin's request log is minimized and
// bounded (the only signal a visit produces, and the seam the control plane's
// collector reads), and the served page carries the contract's transparent
// notice in canonical bytes directly after the unofficial banner — while the
// one safe failure carries neither.
//
// The module under test opens no network route and holds no credential: an
// assertion below reads its own source to keep it that way. A green run says
// nothing about a deployed origin, a real reverse proxy or a real prospect.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ACTIVITY_NOTICE_HTML,
  checkActivityNotice,
} from '../../../../src/events/preview-activity-rules.mjs';
import { checkServedPage } from '../../../../src/preview/preview-link-rules.mjs';
import {
  ACTIVITY_LOG_FIELDS,
  ACTIVITY_LOG_FILENAME,
  appendActivityLog,
  composeServedPage,
  minimizeActivityEntry,
  readActivityLog,
  refusedPreview,
} from '../../src/implement-preview/activity.mjs';

const PAGE = '<!doctype html><html><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1"></head>'
  + '<body><header><h1>Green Ridge Landscaping</h1></header></body></html>';

function withLogDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-preview-activity-'));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const entry = (overrides = {}) => ({
  at: '2026-12-12T19:30:00.000Z',
  method: 'GET',
  token: 'Vq3Lx8Tn2Wb6Ys9Kd4Hm7Rf1',
  path: 'index.html',
  status: 200,
  user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
  ...overrides,
});

test('AC-002: the origin writes only the contract\'s six request fields', () => withLogDir((dir) => {
  const result = appendActivityLog(entry({
    ip: '203.0.113.10',
    referrer: 'https://admin.example.invalid/w/secret',
    cookie: 'session=abc',
    session_id: 'sess-1',
  }), { dir });
  assert.equal(result.ok, true);

  const lines = fs.readFileSync(path.join(dir, ACTIVITY_LOG_FILENAME), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const written = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(written).sort(), [...ACTIVITY_LOG_FIELDS].sort());
  for (const forbidden of ['ip', 'referrer', 'cookie', 'session_id']) {
    assert.ok(!(forbidden in written), `the log may not store ${forbidden}`);
  }
}));

test('AC-002: a request the origin could not have served is not written', () => withLogDir((dir) => {
  assert.equal(minimizeActivityEntry(null), null);
  assert.equal(minimizeActivityEntry(entry({ at: 'not-an-instant' })), null);
  assert.equal(appendActivityLog(entry({ at: 'not-an-instant' }), { dir }).refusal, 'not_activity');
  assert.equal(appendActivityLog(entry({ method: '' }), { dir }).refusal, 'not_activity');
  assert.equal(appendActivityLog(entry({ token: '' }), { dir }).refusal, 'not_activity');
  assert.equal(appendActivityLog(entry(), { dir: '' }).refusal, 'log_dir_required');

  const { ok, text } = readActivityLog({ dir });
  assert.equal(ok, true);
  assert.equal(text, '', 'nothing invalid was written');
}));

test('AC-002: the log stays inside its retention bound, newest served entries kept', () => withLogDir((dir) => {
  for (let index = 0; index < 9; index += 1) {
    const at = new Date(Date.parse('2026-12-12T19:30:00.000Z') + index * 1000).toISOString();
    assert.equal(appendActivityLog(entry({ at, path: `p${index}.html` }), { dir, maxEntries: 5 }).ok, true);
  }
  const lines = fs.readFileSync(path.join(dir, ACTIVITY_LOG_FILENAME), 'utf8').trim().split('\n');
  assert.equal(lines.length, 5, 'the bound is hard');
  assert.deepEqual(
    lines.map((line) => JSON.parse(line).path),
    ['p4.html', 'p5.html', 'p6.html', 'p7.html', 'p8.html'],
    'the newest window survives, in order',
  );
}));

test('AC-002: the served page carries the canonical notice directly after the banner', () => {
  const composed = composeServedPage(PAGE, { business_name: 'Green Ridge Landscaping' });
  assert.equal(composed.ok, true, JSON.stringify(composed));
  assert.ok(composed.html.includes(ACTIVITY_NOTICE_HTML), 'the canonical notice bytes are injected');
  assert.ok(
    composed.html.indexOf('unofficial-preview-banner') < composed.html.indexOf('preview-activity-notice'),
    'the notice follows the banner',
  );
  assert.equal(checkActivityNotice(composed.html).ok, true, 'the notice is visible, worded and text-only');
  assert.equal(checkServedPage(composed.html).ok, true, 'the preview chrome and content rules still hold');
  assert.ok(composed.html.includes('<meta name="robots" content="noindex, noarchive">'));
});

test('AC-002: a page that cannot carry the disclosure is refused, never served without the notice', () => {
  assert.deepEqual(composeServedPage('not html', { business_name: 'Green Ridge Landscaping' }), {
    ok: false,
    refusal: 'not_html_page',
  });
  assert.deepEqual(composeServedPage(PAGE, {}), { ok: false, refusal: 'business_name_required' });
  const hidden = composeServedPage(PAGE, { business_name: '   ' });
  assert.equal(hidden.ok, false);
});

test('AC-002: the one safe failure carries neither banner nor notice', () => {
  const refused = refusedPreview();
  assert.equal(refused.status, 404);
  assert.ok(!refused.html.includes('preview-activity-notice'), 'nothing is previewed, so nothing is disclosed');
  assert.ok(!refused.html.includes('unofficial-preview-banner'));
  assert.equal(checkActivityNotice(refused.html).refusal, 'activity_notice_missing');
});

test('AC-002: the origin module opens no network route and holds no credential', () => {
  const source = fs.readFileSync(new URL('../../src/implement-preview/activity.mjs', import.meta.url), 'utf8');
  for (const forbidden of [
    /await fetch\(/,
    /globalThis\.fetch/,
    /from 'node:http'/,
    /from 'node:https'/,
    /process\.env/,
    /authorization/i,
    /preview-activity-batch/,
    /bearer/i,
  ]) {
    assert.ok(!forbidden.test(source), `the untrusted origin may not carry ${forbidden}`);
  }
});
