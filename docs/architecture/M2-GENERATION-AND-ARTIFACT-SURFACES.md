# M2 website generation and artifact surfaces

Milestone M2 turns a structured business brief into one immutable, QA'd website
version in private storage, then puts a human G3 gate in front of delivery and
outreach. This index is the stream-by-stream map the wiring workstream (I)
maintains: what each stream adds or reuses, where it mounts, which config and
migration apply, which suite proves it, and which surfaces deliberately do not
apply.

Contracts:

- [Site templates and renderer](../contracts/SITE-TEMPLATES-AND-RENDERER.md)
- [Business facts and assets](../contracts/BUSINESS-FACTS-AND-ASSETS.md)
- [Portable site export](../contracts/PORTABLE-SITE-EXPORT.md)
- [Site QA and ZIP safety](../contracts/SITE-QA-AND-ZIP-SAFETY.md)
- [Artifact versions and storage](../contracts/ARTIFACT-VERSIONS-AND-STORAGE.md)
- [Generation approval](../contracts/GENERATION-APPROVAL.md)

## Wiring matrix

Every path in the matrix is relative to the repository root. A linked module
under `apps/api/src/` is registered by
[`apps/api/src/server.mjs`](../../apps/api/src/server.mjs); a linked module
under `apps/dashboard/src/` is registered by
[`apps/dashboard/src/server.mjs`](../../apps/dashboard/src/server.mjs).

| M2 stream | Routes or entry point | App config | Migration or lazy schema | Tests and checks | Does not apply |
|---|---|---|---|---|---|
| A — renderer runtime | [`apps/api/src/implement-renderer/README.md`](../../apps/api/src/implement-renderer/README.md), [`src/render/`](../../src/render/), [`templates/sites/`](../../templates/sites/) — `POST /v1/generation/drafts` | `ARTIFACTS_DIR` (existing `config.artifactsDir`), `config.copyAdapter`, `config.qaWorker`, `RENDER_COPY_ADAPTER`, `RENDER_OLLAMA_URL`, `RENDER_OLLAMA_MODEL`, `RENDER_OLLAMA_TIMEOUT_MS`, `RENDER_MAX_ADAPTER_COST_USD` | none — writes the storage contract's private file layout through [`apps/api/src/implement-renderer/artifact-store.mjs`](../../apps/api/src/implement-renderer/artifact-store.mjs) | [`apps/api/test/implement-renderer/`](../../apps/api/test/implement-renderer/), [`apps/api/test/m2/ac-001.templates-qa-lo.test.mjs`](../../apps/api/test/m2/ac-001.templates-qa-lo.test.mjs), [`tests/render-check.mjs`](../../tests/render-check.mjs) | no dashboard view, no n8n workflow, no public origin |
| B — verified facts and licensed assets | [`apps/api/src/implement-verified/README.md`](../../apps/api/src/implement-verified/README.md) — `POST /v1/business/briefs`, `GET /v1/business/briefs`, `GET /v1/business/brief`, `GET /v1/business/brief/latest` | none beyond the bearer token and store | [`migrations/0004_business_facts_and_assets.sql`](../../migrations/0004_business_facts_and_assets.sql) (applied by `openStore`) | [`apps/api/test/implement-verified/`](../../apps/api/test/implement-verified/), [`tests/facts-check.mjs`](../../tests/facts-check.mjs) | no renderer, artifact bytes, ZIP, preview or outreach |
| C — portable static export | [`apps/api/src/implement-portable/README.md`](../../apps/api/src/implement-portable/README.md), [`src/export/`](../../src/export/) — `POST /v1/portable-exports`, `GET /v1/portable-exports?export_id=` | `PORTABLE_EXPORTS_DIR` (or the existing `config.artifactsDir` fallback) | none — private export directories under the configured root | [`apps/api/test/implement-portable/`](../../apps/api/test/implement-portable/), [`tests/export-check.mjs`](../../tests/export-check.mjs) | no model, no ZIP delivery, no approval decision |
| D — QA and ZIP safety job | [`apps/api/src/implement-qa/README.md`](../../apps/api/src/implement-qa/README.md), [`src/qa/`](../../src/qa/) — mounted as the generation route's default `config.qaWorker`: [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs) builds it from `createQaService` + `createSandboxBrowserPort`, which start the isolated worker as a separate resource-limited process | `config.qaWorker` (an injected function overrides the default; `null` runs with no worker), `QA_CHROMIUM_PATH`; the isolated worker's own limits live in `src/qa/src/implement-qa/` | none — a QA result is recorded on the version, never in its own table | [`apps/api/test/implement-qa/`](../../apps/api/test/implement-qa/), [`apps/api/test/m2/ac-001.default-qa-worker.test.mjs`](../../apps/api/test/m2/ac-001.default-qa-worker.test.mjs), [`tests/qa-check.mjs`](../../tests/qa-check.mjs) | no HTTP route and no dashboard view; the worker never runs untrusted bytes in the API process |
| E — immutable artifact versions | [`apps/api/src/implement-immutable/README.md`](../../apps/api/src/implement-immutable/README.md) — store seam shared with the storage layout; no HTTP route of its own | `config.artifactsDir` | [`migrations/0005_artifact_versions.sql`](../../migrations/0005_artifact_versions.sql) (applied by `openStore`) | [`apps/api/test/implement-immutable/`](../../apps/api/test/implement-immutable/), [`tests/artifact-check.mjs`](../../tests/artifact-check.mjs) | no router, dashboard or n8n surface; the shipped generation route commits the identical on-disk layout, and the SQLite-backed store is exercised by its own suite |
| F — G3 approve/reject/regenerate (API) | [`apps/api/src/g3-approve/README.md`](../../apps/api/src/g3-approve/README.md), [`src/approval/`](../../src/approval/) — `GET /v1/artifacts`, `GET /v1/artifacts/{artifact_id}`, `GET/POST /v1/artifacts/{artifact_id}/decisions`, `GET /v1/artifacts/{artifact_id}/files/{path}`, `GET /v1/artifacts/{artifact_id}/bundle.zip` | `config.artifactsDir`; tokens carry the workspace and reviewer scope is `admin` | none — human decisions are append-only JSON records beside the version at `<root>/.approval/<workspace>/<artifact>/` | [`apps/api/test/g3-approve/`](../../apps/api/test/g3-approve/), [`apps/api/test/m2/ac-002.preview-zip-hashes.test.mjs`](../../apps/api/test/m2/ac-002.preview-zip-hashes.test.mjs), [`apps/api/test/m2/ac-003.rejected-not-contactable.test.mjs`](../../apps/api/test/m2/ac-003.rejected-not-contactable.test.mjs), [`tests/approval-check.mjs`](../../tests/approval-check.mjs) | no outreach send, publish or deploy path; eligibility is derived, never stored |
| F — G3 operator view (dashboard) | [`apps/dashboard/src/g3-approve/README.md`](../../apps/dashboard/src/g3-approve/README.md) — `GET /artifacts`, `GET /artifact`, `POST /artifact/decision`, `GET /artifact/preview` | existing `API_ORIGIN`, `API_TOKEN`, `DASHBOARD_USER` (the signed-in operator is the recorded reviewer), `DASHBOARD_PASSWORD` | none — the dashboard holds no artifact state | [`apps/dashboard/test/g3-approve/`](../../apps/dashboard/test/g3-approve/), [`apps/dashboard/test/m2/`](../../apps/dashboard/test/m2/) | no artifact bytes stored in the dashboard, no API import, no contact control on a rejected version |

## Mount proof

The wiring stream adds the registration calls once, in the shipped entry
points. The exact lines are:

- [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs):
  `registerVerifiedFactsRoutes`, `registerRendererRoutes`,
  `registerPortableExportRoutes` and `registerG3ApproveRoutes` run inside
  `createApp`, after the SQLite store is open and after the shared `add`,
  `scoped` and `withJson` edge helpers exist. Bearer authentication and
  workspace scoping stay in that file.
- [`apps/dashboard/src/server.mjs`](../../apps/dashboard/src/server.mjs):
  `registerG3ApproveRoutes` runs inside `createApp` with the dashboard's
  existing API client, so the signed-in operator is the reviewer and the
  dashboard still talks to the API only over HTTP.

Stream E's SQLite-backed store is not injected at the HTTP edge in this
slice: migration `0005`'s foreign key requires a provisioned `workspace` row
for every token workspace, while `createApp` provisions only `WORKSPACE_ID`.
The shipped renderer writes the same on-disk version layout and the G3 reader
reads it directly, so preview and ZIP behavior is unchanged. The SQLite store
and its migration are exercised by
[`apps/api/test/implement-immutable/`](../../apps/api/test/implement-immutable/).

## Shared fixtures and acceptance wiring

- [`tests/helpers/m2-fixture.mjs`](../../tests/helpers/m2-fixture.mjs) — the
  fictional workspaces, reviewer, briefs, artifact versions, decision builder,
  copy-adapter stub, ZIP/manifest helpers, independent L&O mock importer and
  the outbound-call guard.
- [`tests/fixtures/templates/`](../../tests/fixtures/templates/),
  [`tests/fixtures/facts/`](../../tests/fixtures/facts/),
  [`tests/fixtures/qa/`](../../tests/fixtures/qa/) and
  [`tests/fixtures/artifacts/`](../../tests/fixtures/artifacts/) — the frozen
  contract fixtures.
- [`tests/m2-acceptance-check.mjs`](../../tests/m2-acceptance-check.mjs) —
  the milestone-gate check: every AC id has a named, enabled test, this index's
  links resolve, and the shipped servers register the slices the matrix says
  are mounted.

The three acceptance lines map to:

- **AC-001 — three template types pass fixtures/QA and L&O mock import**:
  `apps/api/test/m2/ac-001.templates-qa-lo.test.mjs` plus the renderer property
  suite and `tests/render-check.mjs`.
- **AC-002 — exact preview-to-ZIP file hashes**:
  `apps/api/test/m2/ac-002.preview-zip-hashes.test.mjs` plus the artifact
  property suite and `tests/artifact-check.mjs`.
- **AC-003 — rejected output cannot be contacted**:
  `apps/api/test/m2/ac-003.rejected-not-contactable.test.mjs`,
  `apps/dashboard/test/m2/ac-003.approval-flow.test.mjs`, the G3 suites and
  `tests/approval-check.mjs`. With the M3 outreach route mounted, the outreach
  probe is enabled. `apps/api/src/server.mjs` shares one G3 approval service
  between the G3 routes and
  [`apps/api/src/implement-outreach/`](../../apps/api/src/implement-outreach/README.md),
  which refuses preparation and G4 for a lead whose versions are all
  ineligible (rejected, revoked, draft or QA-failed). A second probe proves
  that revoking a version after preparation closes G4.

## Surfaces that do not apply

- **No n8n workflow changes.** M2 is called by `apps/api`; the existing V1
  workflows are untouched.
- **No preview-origin change.** The public preview origin belongs to M3. The
  M2 operator preview is an authenticated API route that serves stored bytes
  under a sandbox CSP / attachment disposition.
- **No new dashboard surface for A–E.** Only the G3 operator view (F) adds a
  dashboard route.
- **No new migration for A, C, D or F.** A commits the existing private file
  layout; C writes private export directories; D records its result on the
  version; F appends decision files beside the version. B adds `0004` and E
  adds `0005`.
- **No external provider call at request time in the offline suite.** Ollama
  is the deployment default on the VPS private network; the acceptance suite
  selects template-default copy, and the adapter tests inject a transport.
- **No send, publish or deploy path.** M2 stops at an approved, QA-passed
  version in private storage; outreach stays the M3 manual gate.

## Commands

```bash
set -e
npm --prefix apps/api test
npm --prefix apps/dashboard test
for f in tests/check.mjs tests/*-check.mjs; do node "$f"; done
```

The app suites run through the existing [Apps workflow](../../.github/workflows/apps.yml);
the check scripts run through the existing
[Validate workflow](../../.github/workflows/validate.yml).
