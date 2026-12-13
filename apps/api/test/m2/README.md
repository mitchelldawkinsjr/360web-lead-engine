# M2 acceptance tests (AC-001, AC-002, AC-003) — API surface

This directory is the M2 acceptance suite for the API app: the tests that
prove the milestone's acceptance lines, written before the features exist
(workstream H, verification-first). Every test is named with its AC id, and
every fixture is fictional (`AGENTS.md`: no real lead, contact, token or
credential ever appears; hosts use the reserved `.invalid` TLD, RFC 2606).

The acceptance lines (milestone M2):

> three template types pass fixtures/QA and L&O mock import

> exact preview-to-ZIP file hashes

> rejected output cannot be contacted

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow and the
milestone gate run exactly that, so this suite must stay green. Each runtime
test lands with a `skip` option naming the stream that turns it on; the
foundation property tests run today against the already-frozen pure rules.

## The map: clause → file → status

| AC clause | File | Status today |
|---|---|---|
| AC-001 — three template types render, pass export/QA and the L&O mock import | `ac-001.templates-qa-lo.test.mjs` | awaiting the M2 generation route |
| AC-001 foundation — renderer determinism, escaping, forbidden facts, tel safety, mock import guards | `ac-001.render.property.test.mjs` | **live today** |
| AC-002 — preview file bytes equal ZIP entry bytes equal manifest hashes | `ac-002.preview-zip-hashes.test.mjs` | awaiting the M2 artifact routes |
| AC-002 foundation — deterministic ZIP round-trip and per-file hash equality | `ac-002.preview-zip.property.test.mjs` | **live today** |
| AC-003 — rejected output cannot be approved, previewed, downloaded or contacted | `ac-003.rejected-not-contactable.test.mjs` | awaiting the M2 approval + M3 outreach routes |
| AC-003 foundation — eligibility, human-only decisions, rejection, retry cap and budget | `ac-003.rejected-not-contactable.property.test.mjs` | **live today** |

The live files run now because their targets already exist: the deterministic
renderer in `src/render/`, the portable export and QA rules in
`src/export/` and `src/qa/`, and the approval rules in
`src/approval/`. They are the foundation the skipped HTTP suites stand on and
stay valid as the M2 streams land.

The operator-facing half of the G3 flow — the dashboard's approve / reject /
regenerate surface — lives in `apps/dashboard/test/m2/` with its own README.

## Enablement protocol

Each runtime test carries a `skip` option naming the stream that turns it on.
When the enabling stream lands:

1. If the landed surface matches the declared expectations below, remove the
   file's `skip` options — nothing else should need to change.
2. If the landed surface differs, adjust the **declared** surface here first,
   then enable. Contracted behavior — template inputs, export rules, QA
   floor, L&O import rules, the approval decision table, the eligibility
   derivation, the five-attempt cap and the $5.00 budget — is asserted as
   written and is not adjustable here. A contract change goes through the
   owning contract's review and re-freeze first.

Never delete a runtime test to make a stream land green: the acceptance
suite is the milestone's proof.

## Declared expectations (pending the M2 routes)

The suites drive the app through the existing `withApi` helper
(`createApp(testConfig(overrides))`) on an ephemeral port. The app talks to
the store and artifact directory through config, never through a test hook.
The declared knobs and routes below are the surface this suite expects; the
contracts named in each row are the frozen behavior.

- **Config knob** — `artifactsDir`: the private artifact directory root for
  the process (ADR 0006: the VPS artifact directory; a temporary directory in
  tests). The store stays `:memory:` or a temporary SQLite file exactly as the
  M1 suites already run it.
- **Generation** — `POST /v1/generation/drafts` with an admin-scoped bearer
  token. The body is the contract's own business brief
  (`SITE-TEMPLATES-AND-RENDERER.md` §4): `schema_version`, `kind`,
  `workspace_id`, `lead_ref`, `template_id`, `facts`, optional `copy` and
  `copy_source`. The workspace and actor come from the token; a brief whose
  `workspace_id` disagrees is still scoped to the token's workspace. The
  answer is an artifact record (below) with `approval_state: "draft" | "qa_failed"`.
  A refused brief or pack answers `400`/`422` with `{ error }` from the
  renderer's own vocabulary (`brief_invalid`, `pack_invalid`,
  `template_unknown`, `render_failed`) and writes nothing.
- **Artifact read** — `GET /v1/artifacts` lists the workspace's versions
  (`artifacts` / `results` / `rows`); `GET /v1/artifacts/{artifact_id}` returns
  the version record: `workspace_id`, `artifact_id`, `lead_ref`,
  `template_id`, `template_version`, `lineage_ordinal`, `supersedes`,
  `approval_state`, `generated_at`, `bundle_zip_sha256`, `manifest`
  (`ARTIFACT-AND-CLAIM-RECORDS.md`), `generation` (with `qa` and
  `cost_micro_usd`, `ARTIFACT-VERSIONS-AND-STORAGE.md` §3.3) and `files` with
  `{ path, bytes, sha256, text }` for the delivered text files. Unknown or
  other-workspace ids answer `404`.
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
- **Preview files** — `GET /v1/artifacts/{artifact_id}/files/{path}` serves
  the stored `files/<path>` bytes verbatim, with an admin-scoped token, only
  when the version is outreach-eligible (`approved` + QA `pass`); otherwise
  `409` and no bytes. Unknown or other-workspace ids answer `404`; a path that
  does not name a manifest file or tries to climb out of the prefix is
  refused.
- **Bundle ZIP** — `GET /v1/artifacts/{artifact_id}/bundle.zip` serves the
  stored deterministic `bundle.zip` (storage contract §4) under the same
  eligibility and workspace rules. The ZIP hash equals
  `bundle_zip_sha256`, its entries are exactly the manifest file set, and its
  entry bytes equal the preview bytes per file.
- **Outreach preparation** — `POST /v1/outreach/drafts` with an admin-scoped
  token and `{ lead_ref, artifact_id? }` (the M3 outreach surface). A request
  naming a non-eligible artifact is refused (`409`/`422`,
  `version_not_eligible` / `rejected_not_eligible` / `no_eligible_version`)
  with no `draft_id`; the only eligible version a lead may resolve to is its
  newest `approved` + QA `pass` version. This is the contactability probe for
  AC-003.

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
- the five-attempt cap is refused before any new version is created;
- every refusal is observed with the outbound-call guard
  (`tests/helpers/m2-fixture.mjs`), which records and refuses every fetch /
  HTTP request outside the app under test — a guard that is removed makes the
  test fail rather than pass silently.

## Shared fixtures and helpers (reusable by the feature streams)

- `tests/helpers/m2-fixture.mjs` — the fictional workspace ids, reviewer,
  decision instant and route constants; `buildBrief` / `templateBrief` /
  `buildBriefFromIntake` over the frozen three briefs; `buildDecision`,
  `buildOutreachRequest`, `seedIngestionBody`; `normalizeFiles`,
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
