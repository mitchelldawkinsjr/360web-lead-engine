// Isolation guarantees for the QA job.
//
// The requirement is explicit: no untrusted code runs in a privileged
// runtime. These tests prove the two halves of that claim:
//
//   - capability: the worker and API seam hold no interpreter, network
//     client, filesystem write or process-spawn path over delivered bytes;
//   - behaviour: the supervisor strips credentials from the child, disables
//     string code generation, ignores executable-looking request fields, and
//     refuses a substituted answer.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { runQaJob } from '../../../../src/qa/src/implement-qa/run.mjs';
import { createQaService } from '../../src/implement-qa/qa-service.mjs';
import {
  ARTIFACT_ID,
  SITE_FILES,
  WORKSPACE_ID,
  fixtureEvidence,
  fixtureWorker,
  qaRequest
} from './support.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../..');

const WORKER_SOURCES = [
  'src/qa/src/implement-qa/worker.mjs',
  'src/qa/src/implement-qa/job.mjs',
  'src/qa/src/implement-qa/zip-reader.mjs',
  'src/qa/src/implement-qa/zip-writer.mjs'
];
const API_SOURCES = [
  'apps/api/src/implement-qa/qa-service.mjs',
  'apps/api/src/implement-qa/browser-port.mjs'
];
const SUPERVISOR_SOURCE = 'src/qa/src/implement-qa/run.mjs';

const read = (relative) => fs.readFileSync(path.join(REPO_ROOT, relative), 'utf8');

test('isolation: worker and API seam hold no interpreter over delivered bytes', () => {
  const forbidden = [
    { pattern: /\beval\s*\(/, label: 'eval()' },
    { pattern: /\bnew\s+Function\s*\(/, label: 'new Function()' },
    { pattern: /\bFunction\s*\(\s*["'`]/, label: 'Function() constructor' },
    { pattern: /from\s+['"]node:vm['"]/, label: 'node:vm' },
    { pattern: /\bimport\s*\(/, label: 'dynamic import()' },
    { pattern: /\bfetch\s*\(/, label: 'fetch()' },
    { pattern: /from\s+['"]node:http/, label: 'node:http' },
    { pattern: /from\s+['"]node:https/, label: 'node:https' },
    { pattern: /from\s+['"]node:net['"]/, label: 'node:net' },
    { pattern: /from\s+['"]node:fs['"]/, label: 'node:fs' },
    { pattern: /from\s+['"]node:child_process['"]/, label: 'node:child_process' }
  ];
  for (const relative of [...WORKER_SOURCES, ...API_SOURCES]) {
    const source = read(relative);
    for (const { pattern, label } of forbidden) {
      assert.ok(!pattern.test(source), relative + ' must not contain ' + label);
    }
  }
  // The supervisor is the one module allowed to spawn (it starts the worker),
  // but it never parses delivered bytes itself.
  const supervisor = read(SUPERVISOR_SOURCE);
  for (const { pattern, label } of [
    { pattern: /\beval\s*\(/, label: 'eval()' },
    { pattern: /\bnew\s+Function\s*\(/, label: 'new Function()' },
    { pattern: /from\s+['"]node:vm['"]/, label: 'node:vm' },
    { pattern: /\bfetch\s*\(/, label: 'fetch()' },
    { pattern: /from\s+['"]node:http/, label: 'node:http' }
  ]) {
    assert.ok(!pattern.test(supervisor), SUPERVISOR_SOURCE + ' must not contain ' + label);
  }
});

test('isolation: the worker starts with no inherited token, database path or credential', async () => {
  const canaries = {
    API_TOKENS: 'canary-token-shape',
    DATABASE_PATH: '/canary/lead-engine.sqlite',
    CLAIM_EXCHANGE_KEY_HEX: 'a'.repeat(64),
    LIFE_CYCLE_CREDENTIALS: 'canary',
    QA_CANARY: 'must-not-cross'
  };
  const previous = {};
  for (const [key, value] of Object.entries(canaries)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    const answer = await runQaJob(qaRequest({ evidence: null }), {
      workerPath: fixtureWorker('env-probe-worker.mjs')
    });
    assert.equal(answer.ok, false);
    assert.equal(answer.error, 'env_probe');
    const seen = new Set(JSON.parse(answer.detail));
    for (const key of Object.keys(canaries)) {
      assert.ok(!seen.has(key), 'the worker inherited ' + key);
    }
    // macOS injects __CF_USER_TEXT_ENCODING into child processes; no other
    // variable may cross the boundary.
    const allowed = new Set(['LANG', 'LC_ALL', 'TZ', '__CF_USER_TEXT_ENCODING']);
    for (const key of seen) assert.ok(allowed.has(key), 'the worker unexpectedly received ' + key);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('isolation: string code generation is disabled inside the worker process', async () => {
  const answer = await runQaJob(qaRequest(), {
    workerPath: fixtureWorker('eval-probe-worker.mjs')
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'eval_blocked', JSON.stringify(answer));
  assert.match(answer.detail, /EvalError/);
});

test('isolation: an executable-looking request field and a delivered <script> are never run', async () => {
  const marker = path.join(os.tmpdir(), 'qa-isolation-marker-' + process.pid + '-' + Date.now() + '.txt');
  const js = 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "executed")';
  const request = qaRequest({
    // Unknown fields are data, not instructions. A worker that honoured them
    // would write the marker.
    script: js,
    command: 'node -e ' + JSON.stringify(js),
    eval: js,
    files: [
      ...SITE_FILES.map((file) => ({
        path: file.path,
        bytes_base64: file.path === 'index.html'
          ? Buffer.from(file.bytes.toString('utf8').replace('</body>', '<script>' + js + '</script></body>'), 'utf8').toString('base64')
          : file.bytes.toString('base64')
      }))
    ]
  });
  try {
    const answer = await runQaJob(request);
    assert.equal(answer.ok, true, JSON.stringify(answer));
    assert.equal(answer.result.workspace_id, WORKSPACE_ID);
    assert.equal(fs.existsSync(marker), false, 'delivered script bytes and request fields were executed');
  } finally {
    if (fs.existsSync(marker)) fs.unlinkSync(marker);
  }
});

test('isolation: a substituted worker answer is refused, never accepted for the requested version', async () => {
  const answer = await runQaJob(qaRequest(), {
    workerPath: fixtureWorker('stale-worker.mjs')
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'qa_worker_mismatch');
  assert.equal(answer.result, undefined);
});

test('isolation: the worker refuses a malformed request instead of crashing', () => {
  const worker = path.join(REPO_ROOT, 'src/qa/src/implement-qa/worker.mjs');
  const run = (stdin) => spawnSync(process.execPath, [
    '--max-old-space-size=128',
    '--disallow-code-generation-from-strings',
    worker
  ], {
    input: stdin,
    encoding: 'utf8',
    env: { TZ: 'UTC', LANG: 'C', LC_ALL: 'C' }
  });

  const notJson = run('this is not json');
  assert.equal(notJson.status, 0);
  assert.deepEqual(JSON.parse(notJson.stdout), { ok: false, error: 'request_invalid', detail: 'stdin is not JSON' });

  const wrongSchema = run(JSON.stringify({ schema_version: 99, kind: 'site-qa-request' }));
  assert.equal(wrongSchema.status, 0);
  assert.equal(JSON.parse(wrongSchema.stdout).error, 'request_invalid');
});

test('isolation: the API seam refuses an oversized screenshot before the worker starts', async () => {
  let started = 0;
  const service = createQaService({ runQa: async () => { started += 1; return { ok: true, result: {} }; } });
  const answer = await service.run({
    workspaceId: WORKSPACE_ID,
    artifactId: ARTIFACT_ID,
    files: SITE_FILES,
    evidence: {
      browser: 'fixture',
      screenshots: [{
        page: 'index.html',
        viewport: 'mobile',
        bytes: Buffer.alloc(4 * 1024 * 1024 + 1),
        non_blank: true,
        horizontal_overflow: false
      }]
    }
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'request_invalid');
  assert.equal(started, 0, 'no worker is spawned for refused evidence');
});

test('isolation: evidence without the runtime verdicts is refused rather than assumed', async () => {
  const service = createQaService();
  const answer = await service.run({
    workspaceId: WORKSPACE_ID,
    artifactId: ARTIFACT_ID,
    files: SITE_FILES,
    evidence: {
      browser: 'fixture',
      screenshots: [
        {
          page: 'index.html',
          viewport: 'mobile',
          bytes: fixtureEvidence().screenshots[0].bytes,
          // non_blank / horizontal_overflow deliberately missing
        }
      ]
    }
  });
  assert.equal(answer.ok, false);
  assert.equal(answer.error, 'request_invalid');
});
