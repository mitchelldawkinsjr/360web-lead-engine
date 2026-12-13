# Isolated QA worker

The runtime half of
[docs/contracts/SITE-QA-AND-ZIP-SAFETY.md](../../../../docs/contracts/SITE-QA-AND-ZIP-SAFETY.md).
`apps/api` hands a rendered file set (and optionally the stored archive bytes
plus browser evidence) to this job; the job validates the bytes and returns one
faithful `site-qa-result` envelope, or a refusal.

The rules themselves are not re-implemented here. `src/qa/qa-rules.mjs` (pure,
`QA_RULES_VERSION = 1`) owns every verdict and every failure code; this module
adds only what the pure rules cannot do for themselves: read the ZIP central
directory, stream entries under hard caps, collect browser evidence, and run
all of it in a separate process with resource limits.

## Files

| File | Contents |
|---|---|
| `worker.mjs` | Child-process entry point: one JSON request on stdin, one JSON answer on stdout |
| `job.mjs` | `executeQaJob(request)` — archive → smoke → screenshots → budget → faithful envelope |
| `zip-reader.mjs` | Central-directory metadata, bounded extraction, real inflated-byte counts |
| `zip-writer.mjs` | Canonical deterministic ZIP for the export-stage rehearsal only |
| `run.mjs` | Host supervisor: spawn, stripped env, wall-clock/RSS/output limits, stale-answer pinning |

## Protocol

Request (`schema_version: 1`, `kind: "site-qa-request"`):

```js
{
  workspace_id, artifact_id, generated_at,
  files: [{ path, bytes_base64 }],            // the delivered export set
  archive?: { bytes_base64 },                 // the stored bundle at freeze/claim
  evidence?: {                                // the sandbox browser's capture
    browser: 'chromium',
    screenshots: [{
      page, viewport,                          // 'mobile' | 'desktop'
      bytes_base64, non_blank, horizontal_overflow,
      page_timeout?, js_error?
    }]
  },
  budget?: { wall_clock_ms?, peak_rss_bytes? } // may lower, never raise, the cap
}
```

Answer: `{ ok: true, result, archive }` where `result` is the contract's
`site-qa-result`, or `{ ok: false, error, detail? }`.

At the export stage no archive is supplied, so the job builds the canonical
deterministic profile (stored, fixed timestamp, sorted, UTF-8 names) and runs
the archive rules on it. At freeze/claim the caller **must** pass the stored
`bundle.zip` bytes: the rules then validate the delivered archive, never a
rebuild.

## Isolation

- The worker is a separate Node process. The privileged API process relays
  base64 and receives JSON; it never parses or renders a delivered byte.
- The child starts with `--disallow-code-generation-from-strings`, a V8 heap
  cap, and an environment containing only `TZ`, `LANG` and `LC_ALL` — no
  bearer token, database path, API key or `HOME`.
- No worker module imports `node:fs`, `node:vm`, `node:http(s)`, `node:net`,
  `node:child_process` or a network client. Delivered JS is never executed:
  browser verdicts arrive from the sandbox host. The capability scan in
  `apps/api/test/implement-qa/isolation.test.mjs` enforces this.
- The host kills the child at the wall-clock cap (10 min), the peak-RSS cap
  (512 MiB), or the answer-size cap. A breach returns a `fail` record with
  `qa_budget_exceeded` and the partial evidence it already has — never a
  silent skip. The child's own per-page timeout and blank/overflow verdicts
  are validated from the browser evidence.
- A worker answer whose `workspace_id`/`artifact_id` do not match the request
  is refused (`qa_worker_mismatch`), so a stale or substituted record can
  never authorize a different version.

## What is *not* here

- The sandbox browser itself (the VPS Playwright host) is a separate process
  configured by the wiring stream through
  `apps/api/src/implement-qa/browser-port.mjs`. This job never launches a
  browser in the API runtime.
- Storage of the QA result on the artifact version belongs to the artifact
  stream; the G3 decision belongs to the approval stream.
- A green job run is offline evidence. It says nothing about a live preview
  origin, a real business or a live Launch & Own import.
