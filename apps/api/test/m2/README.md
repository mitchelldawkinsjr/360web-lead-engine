# M2 acceptance tests (AC-001, AC-002, AC-003) — API surface

This directory is the M2 acceptance suite for the API app: the tests that
prove the milestone's acceptance lines against the shipped server. Every test
is named with its AC id, and every fixture is fictional (`AGENTS.md`: no real
lead, contact, token or credential ever appears; hosts use the reserved
`.invalid` TLD, RFC 2606).

The acceptance lines (milestone M2):

> three template types pass fixtures/QA and L&O mock import

> exact preview-to-ZIP file hashes

> rejected output cannot be contacted

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow and the
milestone gate run exactly that, so this suite must stay green. Every runtime
test is enabled against the shipped `src/server.mjs` wiring; the foundation
property tests exercise the frozen pure rules directly.

## The map: clause → file → status

| AC clause | File | Status today |
|---|---|---|
| AC-001 — three template types render, pass export/QA and the L&O mock import | `ac-001.templates-qa-lo.test.mjs` | **live** |
| AC-001 foundation — renderer determinism, escaping, forbidden facts, tel safety, mock import guards | `ac-001.render.property.test.mjs` | **live** |
| AC-002 — preview file bytes equal ZIP entry bytes equal manifest hashes | `ac-002.preview-zip-hashes.test.mjs` | **live** |
| AC-002 foundation — deterministic ZIP round-trip and per-file hash equality | `ac-002.preview-zip.property.test.mjs` | **live** |
| AC-003 — rejected output cannot be approved, previewed, downloaded or made eligible; cap and budget bind direct generation and regeneration | `ac-003.rejected-not-contactable.test.mjs` | **live** through the shipped server |
| AC-003 outreach probe — a rejected-only lead gets no draft through the real lead gates | same file, separate test | **live** through the shipped server |
| AC-003 G4 re-read — a version revoked after preparation closes G4 and re-preparation; no approved snapshot is stored | same file, separate test | **live** through the shipped server |
| AC-003 outreach shapes — the probe's request and record match the frozen outreach rules | same file | **live** |
| AC-003 foundation — eligibility, human-only decisions, rejection, retry cap and budget | `ac-003.rejected-not-contactable.property.test.mjs` | **live** |

The acceptance files run against the same entry points the deployment uses:
`src/server.mjs` registers the verified-facts store, the renderer, the
portable-export stage and the G3 artifact routes. The deterministic renderer
lives in `src/render/`; the portable export and QA rules in `src/export/` and
`src/qa/`; the approval rules in `src/approval/`. The browser QA worker is the
QA stream's isolated job, which `src/server.mjs` wires as the renderer's
default `config.qaWorker`. Most suites inject an explicit pass/fail stub;
`ac-001.default-qa-worker.test.mjs` injects none and proves the shipped worker
passes the three templates (skipped only with no Chromium outside CI) and
fails closed without Chromium. Renders in the acceptance
suite use template-default copy so no model endpoint is contacted.

The operator-facing half of the G3 flow — the dashboard's approve / reject /
regenerate surface — lives in `apps/dashboard/test/m2/` with its own README.

## Enablement protocol

The M2 runtime tests are enabled. If a future stream changes the landed
surface, adjust the **declared** surface here first, then the test. Contracted
behavior — template inputs, export rules, QA floor, L&O import rules, the
approval decision table, the eligibility derivation, the five-attempt cap and
the $5.00 budget — is asserted as written and is not adjustable here. A
contract change goes through the owning contract's review and re-freeze first.

Never delete a runtime test to make a stream land green: the acceptance
suite is the milestone's proof.

## Declared surface (shipped)

The suites drive the app through the existing `withApi` helper
(`createApp(testConfig(overrides))`) on an ephemeral port. The app talks to
the store and artifact directory through config, never through a test hook.
The declared knobs and routes below are the surface this suite expects; the
contracts named in each row are the frozen behavior.

- **Config knob** — `artifactsDir`: the private artifact directory root for
  the process (ADR 0006: the VPS artifact directory; a temporary directory in
  tests). The store stays `:memory:` or a temporary SQLite file exactly as the
  M1 suites already run it.
- **Config knob** — `copyAdapter`: the renderer's existing copy/model adapter
  port (`src/render/copy.mjs`: `{ id, model, proposeCopy(facts) → { values,
  cost_usd } }`). Unset means the deployment default (Ollama); the acceptance
  suite sets `copyAdapter: null` for the offline template-default path, and
  the budget test injects `createStubCopyAdapter` and counts its calls.
- **Config knob** — `qaWorker`: the renderer's browser-verdict seam
  (`files, context → [{ id, result }]`). Unset means the shipped isolated QA
  job; a function overrides it (the stub suites) and `null` runs with no
  worker. No worker or no Chromium fails closed (`qa_failed`), so a missing
  browser never mints an approvable version.
- **Generation** — `POST /v1/generation/drafts` with an admin-scoped bearer
  token. The body is the contract's own business brief
  (`SITE-TEMPLATES-AND-RENDERER.md` §4): `schema_version`, `kind`,
  `workspace_id`, `lead_ref`, `template_id`, `facts`, optional `copy` and
  `copy_source`. The workspace and actor come from the token; a brief whose
  `workspace_id` disagrees is still scoped to the token's workspace. The
  answer is an artifact record (below) with `approval_state: "draft" | "qa_failed"`.
  A refused brief or pack answers `400`/`422` with `{ error }` from the
  renderer's own vocabulary (`brief_invalid`, `pack_invalid`,
  `template_unknown`, `render_failed`) and writes nothing. The retry limits
  (`GENERATION-APPROVAL.md` §5) bind here too, checked before the adapter is
  called: a sixth attempt for one lead lineage answers `409 cap_exhausted`,
  and an attempt once the lineage's recorded cost is ≥ $5.00 answers
  `409 budget_exhausted`; neither writes a version. The delivered file set
  is the pack's files plus `LICENSES.txt` (storage contract §3.2).
- **Artifact read** — `GET /v1/artifacts` lists the workspace's versions
  (`artifacts` / `results` / `rows`); `GET /v1/artifacts/{artifact_id}` returns
  the version record: `workspace_id`, `artifact_id`, `lead_ref`,
  `template_id`, `template_version`, `lineage_ordinal`, `supersedes`,
  `approval_state`, `generated_at`, `bundle_zip_sha256`, `manifest`
  (`ARTIFACT-AND-CLAIM-RECORDS.md`), `generation` (with `qa` and
  `cost_micro_usd`, `ARTIFACT-VERSIONS-AND-STORAGE.md` §3.3), `files` with
  `{ path, bytes, sha256, text }` for the delivered text files, and
  `outreach_eligible` — derived at read time, never stored (§4: `approved`
  and QA `pass`). Unknown or other-workspace ids answer `404`.
- **G3 decisions** — `POST /v1/artifacts/{artifact_id}/decisions` with an
  admin-scoped token and the contract's decision record
  (`GENERATION-APPROVAL.md` §2): `decision`, `reviewer`, `decided_at`,
  optional `reason`, `bundle_zip_sha256` on approve, `authorizes_attempt` on
  regenerate. The answer is the resulting state or `409` with the frozen
  refusal code (`already_decided`, `hash_mismatch`,
  `approve_requires_qa_pass`, `decision_requires_human`,
  `cap_exhausted`, `budget_exhausted`, …). `GET` on the same path returns the
  append-only decisions (`decisions` / `results` / `rows`), so a duplicate or
  concurrent retry leaves exactly one record.
- **Operator preview files** — `GET /v1/artifacts/{artifact_id}/files/{path}`
  serves the stored `files/<path>` bytes verbatim to an admin-scoped token
  for a `draft` or `approved` version, so G3 reviews the preview before
  deciding. The bytes never render as a page on the API origin (origin
  separation §1.2): `x-content-type-options: nosniff` plus a `sandbox` CSP
  or `content-disposition: attachment`. A `rejected` or `revoked` version
  answers `409` and no bytes. Unknown or other-workspace ids answer `404`; a
  path that does not name a manifest file or tries to climb out of the
  prefix is refused.
- **Bundle ZIP** — `GET /v1/artifacts/{artifact_id}/bundle.zip` serves the
  stored deterministic `bundle.zip` (storage contract §4) only when the
  version is outreach-eligible (`approved` + QA `pass`); otherwise `409`.
  Same workspace rules. The ZIP hash equals
  `bundle_zip_sha256`, its entries are exactly the manifest file set, and its
  entry bytes equal the preview bytes per file.
- **Outreach probe (enabled by the M2 wiring stream)** — the route exists
  and the M3 acceptance suite proves the opt-out refusal.
  The probe uses the M3 suite's declared
  `POST /v1/outreach/drafts` body unchanged (`buildOutreachDraftBody`:
  `lead_id`, `draft_id`, `subject`, `body`; the API supplies workspace,
  recipient, sender, postal address, suppression and instant) and the
  frozen draft record allowlist, which carries no `artifact_id`. Both leads
  walk the real gates `review → site_approved → outreach_ready`. A lead
  whose only version is rejected gets a `409`/`422` (at a gate or at
  preparation) and no stored draft; the approved lead prepares a record that
  passes `checkOutreachDraftRecord`. The lead gates let the rejected lead
  through, so preparation is what refuses: `409 suppressed_no_draft` with
  `reason: "no_outreach_eligible_artifact"` (see
  `src/implement-outreach/README.md`). A second test revokes an approved
  version after preparation and proves that G4 and a fresh preparation both
  refuse, and that no approved snapshot is stored or sent.

## Adversarial cases

- a brief carrying a fake review, testimonial, certification, insurance,
  guarantee or credential is refused fail-closed at every nesting level;
- an unknown template id, an empty file set, an import-unsafe path, a file
  over 2 MiB or a site over 8 MiB is refused by the mock L&O importer;
- the same brief renders byte-identical files and ZIP bytes; a changed byte
  changes both the preview hash and the ZIP hash;
- approval with a stale or substituted `bundle_zip_sha256` is refused and
  changes no state;
- a rejected or revoked version refuses approval, preview, ZIP and outreach;
- a revoked older version stops serving while a newer approved version
  remains the one outreach resolves;
- cross-tenant artifact ids cannot be decided, served or contacted;
- duplicate and concurrent decisions yield one durable record, and a refused
  regeneration leaves the lineage and spend unchanged;
- a decision without a durable instant or a required reason is refused;
- the five-attempt cap and the $5.00 budget are refused on direct
  generation and on regenerate before any version is written or the copy
  adapter is called;
- a brief naming another workspace is scoped to the token's workspace (or
  refused), and the other workspace can neither list nor read it;
- every refusal is observed with the outbound-call guard
  (`tests/helpers/m2-fixture.mjs`), which records and refuses every fetch /
  HTTP request outside the app under test — a guard that is removed makes the
  test fail rather than pass silently.

## Shared fixtures and helpers (reusable by the feature streams)

- `tests/helpers/m2-fixture.mjs` — the fictional workspace ids, reviewer,
  decision instant and route constants; `buildBrief` / `templateBrief` /
  `buildBriefFromIntake` over the frozen three briefs; `buildDecision`,
  `createStubCopyAdapter`, `seedIngestionBody`; `normalizeFiles`,
  `sha256Hex`, `manifestDigest`, `buildManifest`, and `mockLoImport` — an
  independent provider-side mock of Launch & Own's import rules and digest;
  `withHttpApp`, `jsonFetch`, `startStubServer` and `withOutboundGuard`.
- `tests/helpers/property.mjs` — the repo's zero-dependency seeded property
  harness (the fast-check equivalent), with a reproducible failing case in
  every failure message.
- `apps/api/test/helpers.mjs` — the existing frozen-clock HTTP harness used
  by the suites (`withApi`, `TOKENS`, `FIXTURE`).
- `tests/fixtures/templates/` — the three fictional briefs; the invalid
  fake-review brief is the negative fixture.
- `tests/fixtures/artifacts/` and `tests/fixtures/approval/` — the storage
  and approval contracts' own frozen versions and decision log, used by the
  live property tests as independent expected values.

A green run says nothing about a live preview origin, a real R2 / artifact
directory, a real reviewer, a real Launch & Own import or any sent outreach;
those remain human-gated.
