# Renderer runtime (`apps/api/src/implement-renderer/`)

The `apps/api` face of the M2 website-generation pipeline: one structured
business brief in, one immutable, QA'd artifact version out — rendered by the
deterministic renderer in [`src/render/`](../../../../src/render/) with a
configurable copy/model adapter (Ollama on the VPS private network by default).

Contracts implemented:

- [`SITE-TEMPLATES-AND-RENDERER.md`](../../../../docs/contracts/SITE-TEMPLATES-AND-RENDERER.md)
  §4 brief, §5 deterministic render, §6 copy/model adapter, §7 provenance.
- [`ARTIFACT-VERSIONS-AND-STORAGE.md`](../../../../docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md)
  §2 layout and write-once, §3 records, §4 deterministic ZIP.
- [`SITE-QA-AND-ZIP-SAFETY.md`](../../../../docs/contracts/SITE-QA-AND-ZIP-SAFETY.md)
  §7's offline checks (the browser worker's responsive/screenshot checks are
  the QA workstream's).
- [`GENERATION-APPROVAL.md`](../../../../docs/contracts/GENERATION-APPROVAL.md)
  §5 cap and budget, checked before any model call.
- [`PORTABLE-SITE-EXPORT.md`](../../../../docs/contracts/PORTABLE-SITE-EXPORT.md)
  as the import-path/relative-reference gate on the emitted bytes.
- [`ADR 0006`](../../../../docs/adr/0006-vps-node-sqlite-stack.md): a plain Node
  process on the VPS, SQLite store, private artifact directory.

## Surface

| Route | Scope | Body | Answer |
|---|---|---|---|
| `POST /v1/generation/drafts` | `admin` | the contract's business brief | `200` artifact record (with `files`, `manifest`, `generation`, `qa`) |

The workspace and actor come from the bearer token. A brief that names another
workspace is re-scoped to the token's workspace; the body never chooses
tenancy. `note`, `copy` and `copy_source` are passed through to the renderer's
own §4 validation untouched.

Refusals (fail closed — nothing is written):

| Code | Status | When |
|---|---|---|
| `brief_invalid` | 400 | §4 violation, including a forbidden review/credential field at any depth. Checked **before** the adapter. |
| `template_unknown` | 400 | `template_id` is not one of the loaded packs. Checked before the adapter. |
| `pack_invalid` | 422 | a pack's manifest and files disagree; the renderer refuses. |
| `slot_unknown` / `render_failed` | 422 | the adapter or template named an undeclared slot, or any other render failure. |
| `budget_exceeded` | 409 | the proposal's cost exceeds `maxAdapterCostUsd` for this render. |
| `cap_exhausted` | 409 | the lead already has 5 stored versions. |
| `budget_exhausted` | 409 | the lead's recorded spend is already ≥ $5.00. |
| `adapter_unavailable` | 502 | a *configured* adapter failed in transport; no partial site. |
| `artifacts_unconfigured` | 503 | `ARTIFACTS_DIR` is not set, so there is nowhere to write an immutable version. |

## Wiring

`src/server.mjs` is the scaffold's entry point (owned by the wiring stream).
Add one call inside `createApp` after the store is open, with the same clock:

```js
import { registerRendererRoutes } from './implement-renderer/routes.mjs';

registerRendererRoutes({
  add: (method, path, handler) => router.add(method, path, handler),
  scoped, withJson, db, config, now,
});
```

`db` is accepted for symmetry and intentionally unused: this slice writes no D1
mirror (storage §3.3 defers it to the platform workstream), so it needs no
table and no migration.

## Configuration

`config.artifactsDir` (already loaded by `src/config.mjs` from `ARTIFACTS_DIR`)
is the private artifact root. The adapter knobs live beside it because
`src/config.mjs` is scaffold-owned; the wiring stream may fold them into
`loadConfig`:

| Env | Default | Meaning |
|---|---|---|
| `RENDER_COPY_ADAPTER` | `ollama` | `ollama` or `template-default`. |
| `RENDER_OLLAMA_URL` | `http://ollama:11434` | Private Docker-network Ollama. Never a public host; kept off the public internet (ADR 0006). |
| `RENDER_OLLAMA_MODEL` | `llama3.1:8b` | Model tag. The recorded provenance label is tag-safe (`llama3.1-8b`) and matches `copy_source`; the wire request keeps the real tag. |
| `RENDER_OLLAMA_TIMEOUT_MS` | `60000` | Per-call timeout. |
| `RENDER_MAX_ADAPTER_COST_USD` | `5` | Per-render proposal budget. |

`config.copyAdapter` (an adapter object or a `(pack) => adapter` factory)
overrides all of the above; the M2 acceptance suites inject their stub that
way.

### Copy policy

1. A brief that carries `copy` is operator copy: the adapter is never
   constructed or called.
2. A brief without `copy` uses the configured adapter. Ollama's HTTP call is
   awaitable, so the runtime awaits the proposal and hands the renderer the
   values as model-labelled copy; the renderer then applies the same §4 copy
   rules (declared slots, final text ≤ 500 chars, no slot tokens) as operator
   copy. The proposal's shape, cost and budget are checked with the port's own
   vocabulary.
3. A **deployment-default** Ollama endpoint that cannot be reached falls back
   to the pack's deterministic `copy_defaults`, recorded truthfully as
   `copy_source: template-default` with no adapter and no cost. This keeps a
   deployment without a model (CI, a fresh VPS before Ollama is up) rendering
   the frozen fixture briefs instead of failing the render. A *configured*
   adapter (injected object/factory) never falls back: transport failure is
   `adapter_unavailable`.
4. Anything else (`template-default`) resolves from `copy_defaults`.

## What a version is

Written under the configured private root, exactly the storage contract's
layout:

```text
<root>/<workspace_id>/<artifact_id>/files/<path>
<root>/<workspace_id>/<artifact_id>/manifest.json
<root>/<workspace_id>/<artifact_id>/asset-licenses.json
<root>/<workspace_id>/<artifact_id>/generation.json
<root>/<workspace_id>/<artifact_id>/bundle.zip
```

- The delivered set is the pack's files plus `LICENSES.txt` (storage §3.2),
  sorted. No preview chrome, analytics, model prompt or artifact id enters a
  delivered byte.
- `manifest.json` is the artifact record; `bundle_sha256` uses the Launch & Own
  digest formula from `implement-versioned/zip.mjs`, and `bundle.zip` is the
  same deterministic profile — so `implement-versioned/storage.mjs` can verify
  a version this route wrote without changes.
- `asset-licenses.json` records `generated-original` for every file (v1 packs
  ship no third-party assets).
- `generation.json` records template/version, renderer version, model/adapter,
  cost in micro-USD, seed, lineage ordinal, supersedes, QA result/checks and
  the ZIP hash.
- Lineage (attempts, spend, next ordinal, supersedes) is derived from the
  workspace's immutable `generation.json` records. Per-lead generation is
  serialized in-process, so concurrent attempts for one lead cannot share an
  ordinal or both pass the cap.

A version is staged and renamed into place: an artifact id can be committed
exactly once, and a refused or failed render leaves no visible version.

## QA before storage

`qa.mjs` obtains all seven frozen gate checks on the exact bytes before the
write-once record is committed, so `qa.result` is only ever `pass` or `fail`.
`zip_safety`, `lo_compatibility`, `navigation`, `accessibility` and
`broken_links` run offline. `responsiveness` and `screenshot_quality` come from
the isolated browser worker through `config.qaWorker`:

```js
qaWorker(files: [{ path, bytes }], { workspaceId, artifactId, generatedAt }) => Promise<[{ id, result: 'pass' | 'fail' }]>
```

No worker, a worker that throws, or anything but an explicit `pass` records the
check as `fail`. A failed check stores the version as `qa_failed`, which G3 can
never approve and outreach can never resolve.

`src/server.mjs` supplies the default worker: the isolated QA job
(`implement-qa`) with the sandbox Chromium port, its `{ code, verdict }` checks
mapped to `{ id, result }`. A host without Chromium stores every render
`qa_failed`, and each one counts toward the lead's 5-attempt cap.

## Tests

`apps/api/test/implement-renderer/` starts the real `createApp` server (real
tokens, real store, real HTTP) and mounts this slice on its live router; see
`support.mjs` for why the edge's two wrappers are mirrored in the harness.

```bash
node --test 'test/implement-renderer/*.test.mjs'   # from apps/api
npm --prefix apps/api test                          # from the repo root
```

## Ownership notes (for the merging human)

- Artifact **reads** (`GET /v1/artifacts`, `/{id}`, preview files,
  `bundle.zip`) and the **G3 decisions** routes are the artifact and approval
  streams' surface. This slice writes the versions they read.
- The M2 acceptance suites (`apps/api/test/m2/`) now run enabled against the
  shipped `src/server.mjs` wiring; most supply a QA verdict stub through
  `config.qaWorker`, and `ac-001.default-qa-worker.test.mjs` runs the shipped
  worker with no stub. All use template-default copy.
- `docs/` action: the M2 acceptance README's copy-policy note records the
  deployment-default fallback; §"Copy policy" above is the source.
