#!/usr/bin/env node
// Entry point of the isolated QA worker process.
//
// Protocol: one JSON request on stdin, one JSON answer on stdout. The process
// exits 0 whenever the request produced an answer — including a legitimate QA
// `fail` verdict or a refused request — so a caller distinguishes a bad site
// from a broken worker by the answer's `ok`/`result` shape, not an exit code.
//
// run.mjs spawns this file with a stripped environment, a V8 heap cap and
// string code generation disabled. It holds no database handle, no bearer
// token, no filesystem write path and no network client: see the capability
// scan in apps/api/test/implement-qa/isolation.test.mjs.

import { executeQaJob, QA_REQUEST_SCHEMA_VERSION } from './job.mjs';

const MAX_REQUEST_BYTES = 32 * 1024 * 1024;

const answer = (payload) => {
  process.stdout.write(JSON.stringify(payload));
};

async function readStdin() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) {
      const error = new Error('QA request exceeds ' + MAX_REQUEST_BYTES + ' bytes');
      error.code = 'qa_request_too_large';
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  let raw;
  try {
    raw = await readStdin();
  } catch (error) {
    answer({ ok: false, error: error?.code ?? 'qa_worker_failed', detail: error?.message ?? 'stdin read failed' });
    return;
  }

  let request;
  try {
    request = JSON.parse(raw);
  } catch {
    answer({ ok: false, error: 'request_invalid', detail: 'stdin is not JSON' });
    return;
  }

  if (request?.schema_version !== QA_REQUEST_SCHEMA_VERSION) {
    answer({ ok: false, error: 'request_invalid', detail: 'unsupported request schema_version' });
    return;
  }

  try {
    answer(executeQaJob(request));
  } catch (error) {
    answer({ ok: false, error: 'qa_worker_failed', detail: error?.message ?? 'worker failed' });
  }
}

main().catch((error) => {
  answer({ ok: false, error: 'qa_worker_failed', detail: error?.message ?? 'worker failed' });
});
