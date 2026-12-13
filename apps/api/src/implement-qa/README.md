# QA and ZIP safety job (M2)

The `apps/api` seam for
[docs/contracts/SITE-QA-AND-ZIP-SAFETY.md](../../../../docs/contracts/SITE-QA-AND-ZIP-SAFETY.md).
The generation stream calls this between rendering and storing a version; the
artifact stream stores the returned `site-qa-result` on the version and refuses
`approved` without `qa.result: pass`.

The worker, the limits and the rules live in
[`src/qa/src/implement-qa/`](../../../../src/qa/src/implement-qa/). This area
only exposes the caller-facing module; it adds no HTTP route and does not edit
`src/server.mjs` (the wiring stream owns the edge).

## Files

| File | Contents |
|---|---|
| `qa-service.mjs` | `createQaService({ now, browserPort, limits })` → `{ run(input) }` |
| `browser-port.mjs` | Evidence shape validation, the `{ id, capture }` sandbox-host hook and `createSandboxBrowserPort()` (real Chromium, see the worker README) |

## Wiring (owned by the wiring stream)

```js
import { createQaService } from './implement-qa/qa-service.mjs';

// inside createApp, once
const qa = createQaService({
  now,
  // Runs the separate sandbox browser host (no egress, no credentials) and
  // returns { browser, screenshots: [...] }. Unset means no browser pass ran
  // and every QA result fails closed with screenshot_missing.
  browserPort: createSandboxBrowserPort()   // from ./implement-qa/browser-port.mjs
});

// inside the generation route, after a successful render
const qaOutcome = await qa.run({
  workspaceId: ctx.workspaceId,          // from the bearer token, never the body
  artifactId: newArtifactId,
  generatedAt: now(),
  files: rendered.files,                 // [{ path, bytes }]
  archive: storedBundleZipBytes,         // pass at freeze/claim; omit at export stage
  evidence: captureEvidence ?? undefined // or let browserPort.capture run
});
// qaOutcome: { ok: true, result } | { ok: false, error, detail?, result? }
// Store result on qa_failed/draft; ok:false must refuse the generation.
```

## Invariants

- **Workspace comes from the token.** `run()` refuses a missing/non-uuid
  workspace or artifact id. A record can never be produced for another tenant.
- **Fail closed.** No browser evidence means `screenshot_missing` and a `fail`
  verdict, never a pass. A budget breach is a `fail` record with partial
  evidence. A worker error is a refusal, not a draft.
- **One source of truth.** All verdicts and codes come from
  `src/qa/qa-rules.mjs`; this seam adds no second opinion.
- **No untrusted execution.** The API process never evaluates, imports or
  renders a delivered byte. Browser capture is delegated to a separate sandbox
  host; the worker validates the evidence.
- **Partial ≠ pass.** When evidence is incomplete or unreadable, the returned
  record is marked `partial: true` with `verdict: "fail"`; the artifact stream
  may store it as the QA result but must never treat it as approved-eligible.

## Tests

`npm --prefix apps/api test` runs `apps/api/test/implement-qa/`:

- the frozen QA fixture passes all seven gates and produces an envelope
  re-validated against the rules;
- navigation, broken links, accessibility, screenshot and orphan-page
  failures are recorded faithfully;
- path traversal, forged ZIP headers, ZIP64, per-file limits and extraction
  caps refuse at the archive layer;
- the wall-clock, peak-RSS and answer-size kills return a `fail` record;
- the worker inherits no credential, cannot `eval`, never executes a delivered
  `<script>` or executable-looking request field, and refuses a substituted
  answer.
