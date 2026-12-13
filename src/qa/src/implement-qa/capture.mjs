// Host side of the sandbox browser pass: starts capture-host.mjs (which owns
// the local server and Chromium) as its own process group with a stripped
// environment and a throwaway HOME, and kills the whole group at the time or
// memory limit. The API process never renders a delivered byte.

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { QA_BUDGET } from '../../qa-rules.mjs';

const HOST_PATH = fileURLToPath(new URL('./capture-host.mjs', import.meta.url));
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const RSS_POLL_MS = 500;
// shortcut: summed RSS counts Chromium's shared pages once per process, so this
// cap is far above the worker's 512 MiB; use a cgroup limit on the VPS if it
// has to be tight.
const BROWSER_RSS_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export function chromiumPath(env = process.env) {
  if (env.QA_CHROMIUM_PATH) return fs.existsSync(env.QA_CHROMIUM_PATH) ? env.QA_CHROMIUM_PATH : null;
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].find((candidate) => fs.existsSync(candidate)) ?? null;
}

const failure = (message, code = 'qa_browser_failed', extra = {}) =>
  Object.assign(new Error(message), { code, ...extra });

/**
 * @param {{files: {path: string, bytes?: Uint8Array, bytes_base64?: string}[]}} input
 * @returns {Promise<{browser: string, screenshots: object[]}>} QA evidence
 */
export async function captureSite({ files }, { chromium = chromiumPath(), wallClockMs = QA_BUDGET.wallClockMaxMs } = {}) {
  if (!chromium || !fs.existsSync(chromium)) throw failure('no Chromium binary; set QA_CHROMIUM_PATH');
  // Chromium's own sandbox needs an unprivileged user; it is never disabled.
  if (process.getuid?.() === 0) throw failure('the capture host must not run as root');

  const payload = JSON.stringify({
    chromium,
    files: files.map((file) => ({
      path: file.path,
      bytes_base64: file.bytes_base64 ?? Buffer.from(file.bytes ?? file.text).toString('base64')
    }))
  });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-capture-'));
  const started = Date.now();
  let child;
  let breach = null;
  let peakRssBytes = 0;
  const killGroup = () => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  };
  const stop = (reason) => {
    breach ??= reason;
    killGroup();
  };
  let wallTimer;
  let rssTimer;
  try {
    return await new Promise((resolve, reject) => {
      child = spawn(process.execPath, [
        '--max-old-space-size=256', '--disallow-code-generation-from-strings', HOST_PATH
      ], {
        cwd: home,
        detached: true,
        // PATH: Linux Chrome is started through a shell wrapper script.
        env: { TZ: 'UTC', LANG: 'C', LC_ALL: 'C', PATH: '/usr/bin:/bin', HOME: home, TMPDIR: home },
        stdio: ['pipe', 'pipe', 'ignore']
      });
      wallTimer = setTimeout(() => stop('wall_clock'), wallClockMs);
      rssTimer = setInterval(() => {
        execFile('ps', ['-A', '-o', 'pgid=,rss='], (error, stdout) => {
          if (error) return;
          let total = 0;
          for (const line of stdout.split('\n')) {
            const [pgid, kib] = line.trim().split(/\s+/).map(Number);
            if (pgid === child.pid) total += kib * 1024;
          }
          peakRssBytes = Math.max(peakRssBytes, total);
          if (total > BROWSER_RSS_MAX_BYTES) stop('peak_rss');
        });
      }, RSS_POLL_MS);

      const chunks = [];
      let size = 0;
      child.stdout.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_OUTPUT_BYTES) stop('output');
        else chunks.push(chunk);
      });
      child.stdin.on('error', () => {});
      child.on('error', (error) => reject(failure('could not start the capture host: ' + error.message)));
      child.on('close', () => {
        if (breach) {
          reject(failure('the browser pass was stopped at its ' + breach + ' limit', 'qa_budget_exceeded', {
            breach,
            measured: { wallClockMs: Date.now() - started, peakRssBytes }
          }));
          return;
        }
        let answer;
        try {
          answer = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          reject(failure('the capture host ended without an answer'));
          return;
        }
        if (answer.ok === true) resolve(answer.evidence);
        else reject(failure(String(answer.detail)));
      });
      child.stdin.end(payload);
    });
  } finally {
    clearTimeout(wallTimer);
    clearInterval(rssTimer);
    if (child?.pid) killGroup(); // no Chromium helper outlives its pass
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
