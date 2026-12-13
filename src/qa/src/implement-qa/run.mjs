// Host side of the isolated QA job.
//
// `apps/api` calls runQaJob(); this module starts the worker as a separate
// Node process and supervises it. The privileged API process never parses,
// renders or executes a delivered byte — it only relays base64 inputs and
// receives one JSON answer.
//
// Resource discipline (SITE-QA-AND-ZIP-SAFETY.md §6), enforced by the host so
// a runaway worker cannot outlive its budget:
//
//   - a wall-clock kill at 10 minutes (QA_BUDGET.wallClockMaxMs),
//   - a peak-RSS watchdog at 512 MiB (QA_BUDGET.peakRssMaxBytes),
//   - a V8 heap cap on the child,
//   - a bound on the answer size,
//   - string code generation disabled in the child
//     (`--disallow-code-generation-from-strings`), so even a defect cannot
//     eval a delivered page.
//
// A breach is a result, never a silent skip: the host returns a faithful
// `fail` site-qa-result carrying `qa_budget_exceeded` and the partial
// evidence it has (the page list), exactly as the contract requires.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHECK_CODES,
  QA_BUDGET,
  QA_RULES_VERSION,
  QA_VIEWPORTS
} from '../../qa-rules.mjs';

const WORKER_PATH = fileURLToPath(new URL('./worker.mjs', import.meta.url));
const QA_WORKER_VERSION = '0.1.0';

export const QA_RUN_LIMITS = Object.freeze({
  wallClockMs: QA_BUDGET.wallClockMaxMs,
  peakRssBytes: QA_BUDGET.peakRssMaxBytes,
  maxHeapMb: 256,
  maxOutputBytes: 2 * 1024 * 1024,
  maxRequestBytes: 32 * 1024 * 1024,
  rssPollMs: 50
});

const isHtmlPath = (path) => /\.html?$/i.test(path);
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

// The partial, honest record a killed pass can still produce. Every gate is
// `fail` because nothing was verified; the page list is the evidence the host
// already owns without touching delivered bytes.
function budgetResult(request, breach, measured) {
  const files = Array.isArray(request?.files) ? request.files : [];
  const pages = files
    .filter((file) => typeof file?.path === 'string' && isHtmlPath(file.path))
    .map((file) => file.path)
    .sort(byPath);
  const violations = [{
    code: 'qa_budget_exceeded',
    path: '(qa)',
    detail: breach === 'wall_clock'
      ? 'the QA pass exceeded its wall-clock budget and was killed'
      : breach === 'peak_rss'
        ? 'the QA pass exceeded its peak-RSS budget and was killed'
        : 'the QA pass exceeded its answer-size budget and was killed'
  }];
  for (const page of pages) {
    for (const viewport of Object.keys(QA_VIEWPORTS)) {
      violations.push({
        code: 'screenshot_missing',
        path: page,
        detail: page + ' @ ' + viewport + ' has no screenshot: the pass was killed at its resource limit'
      });
    }
  }
  const report = {
    schema_version: 1,
    kind: 'site-qa-result',
    qa_rules_version: QA_RULES_VERSION,
    workspace_id: request.workspace_id,
    artifact_id: request.artifact_id,
    generated_at: Number.isFinite(Date.parse(request.generated_at ?? '')) ? request.generated_at : new Date().toISOString(),
    verdict: 'fail',
    environment: {
      runtime: 'isolated-qa-worker',
      browser: typeof request?.evidence?.browser === 'string' && request.evidence.browser.trim() ? request.evidence.browser.trim() : 'none',
      qa_worker_version: QA_WORKER_VERSION,
      egress: 'none'
    },
    budget: {
      pages: pages.length,
      screenshots: pages.length * Object.keys(QA_VIEWPORTS).length,
      wall_clock_ms: Math.max(0, Math.round(measured.wallClockMs ?? 0)),
      peak_rss_bytes: Math.max(0, Math.round(measured.peakRssBytes ?? 0))
    },
    checks: CHECK_CODES.map((code) => ({ code, verdict: 'fail' })),
    screenshots: [],
    violations,
    // SITE-QA-AND-ZIP-SAFETY.md §6: a budget breach is recorded with the
    // partial evidence the pass managed to produce. It is a fail, never a
    // silent skip, and it may be missing the screenshot set the complete
    // envelope would carry.
    partial: true
  };
  return report;
}

function samplePeakRss(pid) {
  // Linux first (the VPS), then a portable ps fallback for development.
  try {
    const status = fs.readFileSync('/proc/' + pid + '/status', 'utf8');
    const match = /\bVmRSS:\s+(\d+)\s+kB/i.exec(status);
    if (match) return Number(match[1]) * 1024;
  } catch {
    // not Linux, or the process already exited
  }
  try {
    const output = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const kiloBytes = Number.parseInt(output.trim(), 10);
    return Number.isFinite(kiloBytes) ? kiloBytes * 1024 : 0;
  } catch {
    return 0;
  }
}

/**
 * Run one QA pass in an isolated worker.
 *
 * @param {object} request the `site-qa-request` payload (already scoped by the
 *   caller's workspace).
 * @param {object} [options] host limits and test seams. `workerPath` and
 *   `nodeArgs` exist so the runner's own kill paths can be exercised against
 *   fixture workers; production uses the defaults.
 * @returns {Promise<{ok: true, result: object, answer: object}
 *   | {ok: false, error: string, detail?: string, result?: object, breach?: string}>}
 */
export function runQaJob(request, options = {}) {
  const limits = {
    wallClockMs: Math.min(QA_BUDGET.wallClockMaxMs, options.wallClockMs ?? QA_RUN_LIMITS.wallClockMs),
    peakRssBytes: Math.min(QA_BUDGET.peakRssMaxBytes, options.peakRssBytes ?? QA_RUN_LIMITS.peakRssBytes),
    maxHeapMb: Math.min(512, options.maxHeapMb ?? QA_RUN_LIMITS.maxHeapMb),
    maxOutputBytes: options.maxOutputBytes ?? QA_RUN_LIMITS.maxOutputBytes,
    maxRequestBytes: options.maxRequestBytes ?? QA_RUN_LIMITS.maxRequestBytes,
    rssPollMs: options.rssPollMs ?? QA_RUN_LIMITS.rssPollMs
  };
  const workerPath = options.workerPath ? path.resolve(options.workerPath) : WORKER_PATH;
  const childNodeArgs = [
    '--max-old-space-size=' + limits.maxHeapMb,
    '--disallow-code-generation-from-strings',
    ...(options.nodeArgs ?? []),
    workerPath
  ];
  // No token, database path, API key, HOME or PATH is inherited: the worker
  // needs none of them, and a leaked bearer token in the sandbox process
  // would defeat the contract's "no privileged credentials" rule.
  const env = options.env ?? { TZ: 'UTC', LANG: 'C', LC_ALL: 'C' };

  let payload;
  try {
    payload = JSON.stringify(request);
  } catch (error) {
    return Promise.resolve({ ok: false, error: 'request_invalid', detail: 'request is not serializable: ' + error.message });
  }
  if (Buffer.byteLength(payload, 'utf8') > limits.maxRequestBytes) {
    return Promise.resolve({ ok: false, error: 'qa_request_too_large', detail: 'request exceeds ' + limits.maxRequestBytes + ' bytes' });
  }

  return new Promise((resolve) => {
    let settled = false;
    let breach = null;
    let wallClockMs = 0;
    let peakRssBytes = 0;
    let stdout = '';
    let stderr = '';
    let outputExceeded = false;
    const started = Date.now();

    const child = spawn(process.execPath, childNodeArgs, {
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(wallTimer);
      clearInterval(rssTimer);
      resolve(value);
    };

    const kill = (reason) => {
      if (breach) return;
      breach = reason;
      wallClockMs = Date.now() - started;
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
    };

    const wallTimer = setTimeout(() => kill('wall_clock'), limits.wallClockMs);
    const rssTimer = setInterval(() => {
      const sample = samplePeakRss(child.pid);
      if (sample > peakRssBytes) peakRssBytes = sample;
      if (sample > limits.peakRssBytes) kill('peak_rss');
    }, limits.rssPollMs);
    if (typeof rssTimer.unref === 'function') rssTimer.unref();

    child.stdout.on('data', (chunk) => {
      if (outputExceeded) return;
      stdout += chunk.toString('utf8');
      if (Buffer.byteLength(stdout, 'utf8') > limits.maxOutputBytes) {
        outputExceeded = true;
        // Truncate before the check so a huge answer never grows unbounded.
        stdout = stdout.slice(0, limits.maxOutputBytes);
        kill('output');
      }
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8');
    });
    child.stdin.on('error', () => {
      // EPIPE when the child dies first; the close handler owns the verdict.
    });
    child.on('error', (error) => {
      finish({ ok: false, error: 'qa_worker_failed', detail: 'could not start the QA worker: ' + error.message });
    });

    child.on('close', (code, signal) => {
      wallClockMs = Math.max(wallClockMs, Date.now() - started);
      if (breach) {
        const result = budgetResult(request, breach, { wallClockMs, peakRssBytes });
        finish({
          ok: false,
          error: 'qa_budget_exceeded',
          breach,
          detail: 'QA worker stopped at its ' + breach + ' limit (' + (signal ?? code) + ')',
          ...(result ? { result } : {})
        });
        return;
      }

      let answer;
      try {
        answer = JSON.parse(stdout);
      } catch {
        finish({
          ok: false,
          error: 'qa_worker_failed',
          detail: 'worker exited ' + (signal ?? code) + ' without a JSON answer' + (stderr ? ': ' + stderr.trim().slice(0, 500) : '')
        });
        return;
      }
      if (answer?.ok === true) {
        // A stale or substituted record must never authorize another
        // artifact: pin the answer to the request's own workspace and version.
        if (answer.result?.workspace_id !== request.workspace_id || answer.result?.artifact_id !== request.artifact_id) {
          finish({ ok: false, error: 'qa_worker_mismatch', detail: 'the QA answer does not belong to the requested workspace/artifact' });
          return;
        }
        finish({ ok: true, result: answer.result, answer, ...(answer.archive ? { archive: answer.archive } : {}) });
        return;
      }
      finish({
        ok: false,
        error: typeof answer?.error === 'string' ? answer.error : 'qa_worker_failed',
        detail: typeof answer?.detail === 'string' ? answer.detail : undefined,
        ...(Array.isArray(answer?.violations) ? { violations: answer.violations } : {})
      });
    });

    child.stdin.end(payload);
  });
}

export { budgetResult };
