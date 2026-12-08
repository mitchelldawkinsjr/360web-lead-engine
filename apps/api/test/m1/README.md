# M1 acceptance tests (AC-001) — API surface

This directory is the M1 acceptance suite for the API app: the tests that
prove the milestone's acceptance line, written before the features exist
(workstream AZ, verification-first). Every test is named with its AC id, and
every fixture is fictional (`AGENTS.md`: no real lead, contact, token or
credential ever appears; URLs use the reserved `.invalid` TLD, RFC 2606).

The acceptance line (milestone M1):

> reproducible fixture migration, duplicate/replay handling, suppression
> persists, operator can qualify a lead without external calls; legacy
> tests still pass.

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow runs
exactly that, so this suite must stay green — the skipped tests skip loudly
with the reason attached, they never fail.

## The map: clause → file → status

| AC clause | File | Status today |
|---|---|---|
| AC-001.1 — reproducible fixture migration | `ac-001.migration.test.mjs` | skipped — awaits the migration CLI |
| AC-001.2 — duplicate/replay handling | `ac-001.replay.test.mjs` | skipped — awaits the ingestion endpoint + admin reads |
| AC-001.3 — suppression persists | `ac-001.suppression.test.mjs` | skipped — awaits the ingestion endpoint + admin reads |
| AC-001.4 — operator qualifies offline | `ac-001.qualification.test.mjs` | skipped — awaits the admin API + operator actions |
| AC-001 foundation — the frozen rules the above re-derive | `ac-001.rules.property.test.mjs` | skipped — born per the protocol (below) |
| AC-001 — legacy tests still pass | `ac-001.legacy.test.mjs` | skipped — born per the protocol (below) |

Every new AC test is born skipped or todo — the AZ verification-first
protocol: the suite lands ahead of the features, so the repo checks stay
green, and each test's skip option names the stream that enables it. The
two foundation files are skipped even though their targets exist: the
frozen V1 rules stay pinned meanwhile by the established checks
(`tests/fixtures-check.mjs`, `tests/check.mjs`), and the legacy clause
keeps being proven by the established entry point — `node
tests/check.mjs` and every `tests/*-check.mjs`, as the AGENTS.md work
loop and the CI validation job already run them. The in-suite mirrors
are enabled with the rest of the suite, never deleted.

The operator-facing half of AC-001.4 — the dashboard's own surface — lives in
`apps/dashboard/test/m1/` with its own README.

## Enablement protocol

Each skipped test carries a `skip` option naming what it waits for. When the
enabling stream lands:

1. If the landed surface matches the declared expectations below, remove the
   file's `skip` options — nothing else should need to change.
2. If the landed contract differs, adjust the **declared** surface here
   first, then enable. Declared expectations are marked in every file's
   header comment and summarized below; **contracted** behaviors (the
   decision tables, the state map, the rule table, audit completeness) are
   asserted exactly as written and are not adjustable here — a contract
   change goes through the owning contract's review and re-freeze first.

Never delete a skipped test to make a stream land green: the acceptance
suite is the milestone's proof, not an obstacle to it.

## Declared expectations (pending the owning contracts)

The four HTTP suites all drive the app through `createApp(loadConfig(env))`
on an ephemeral port, over a throwaway SQLite store file — public surface
only, no test-specific hooks:

- **Config knobs** (`loadConfig(env)`): `PORT` (`'0'` — ephemeral),
  `DB_PATH` (file-backed store for the app), `INGEST_TOKENS` and
  `OPERATOR_TOKENS` — JSON `{ "<token>": "<workspace_id>" }`, offline
  provisioning; the workspace always comes from the credential, never the
  body — and `FIXED_NOW` (ISO-8601 instant): when set, the app's rule
  re-derivation clock is pinned there instead of the wall clock. Every
  ingestion scenario pins `FIXED_NOW` to the same instant its fixture
  builder derived at (`fixedNowIso(atMs)`, default: the frozen fixture
  instant), so the client's frozen qualification and the server's
  re-derivation agree by construction — the HTTP-side counterpart of the
  frozen-clock replay the offline checks perform in-process. The replay
  suite pins a deliberately non-frozen instant in one scenario to prove
  the wiring: only a server honoring the pinned clock can accept that
  row.
- **Ingestion** (AC-001.2/AC-001.3): `POST /v1/ingest/leads` with
  `Authorization: Bearer <ingest token>` — request/response shapes, the
  decision table, outcomes and summary are contracted
  (`docs/contracts/N8N-INGESTION-AND-CUTOVER.md` §2–§5) and asserted as
  written.
- **Operator reads** (AC-001.2/AC-001.3/AC-001.4): `GET /v1/leads/{leadId}`
  detail (state, timeline, evidence, suppression,
  `allowed_next_transitions`) and `GET /v1/queues/suppressed` — the
  suppressed view listing every suppression row joined to its lead when one
  exists (`docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md` §3–§5). The
  suite accepts any of the list-payload field names (`results` / `rows` /
  `items`) for the queue until the admin-API contract fixes one.
- **Persistence probes** (AC-001.3): the suppression suite reopens the app
  — each phase of `withApiPhases` runs against its own app instance over
  the same store file, the previous instance fully closed first. A
  suppression row that only lives in one instance's memory cannot pass
  the reopened phase, and the replay comparisons deep-equal the stored
  row before and after, not just its count and reason.
- **Operator action** (AC-001.4): `POST /v1/leads/{leadId}/transitions`
  with body `{ to_state, actor, reason }` — the §6 action tuple carried over
  a path-versioned surface. The rule table, terminal states and audit
  completeness are contracted and asserted exactly.
- **Migration CLI** (AC-001.1): `node migrations/migrate-v1-leads.mjs --db
  <sqlite-file> --fixture <json>` run from the repo root — provisions the
  frozen store schema into an empty database, loads the fixture rows per
  the contracted column/state map, records one creation audit row per
  lead, and re-creates the discovered-only entry trigger. Idempotent by
  requirement. The six contracted tables and the map itself
  (`V1_STATUS_TO_STATE` in the shared fixture helper) are asserted as
  written (`docs/contracts/LEAD-STORE-AND-LIFECYCLE.md` §2–§4).

## Shared fixtures and helpers (reusable by the feature streams)

The M1 feature streams should reuse these instead of re-deriving:

- `tests/helpers/m1-fixture.mjs` — the fictional workspace ids, actor labels
  and offline token stand-ins; `buildIntakeRow` (a valid V1 `Intake` row),
  `buildIngestionItem` / `buildIngestionRequest` (contract-shaped ingestion
  bodies), `buildV1LeadsRow` (a `Leads` sheet row), `V1_STATUS_TO_STATE`
  (the contracted migration map), `SUPPRESSION_REASONS`, and
  `loadFrozenRules` / `fixedNowIso` / `provisionalKey` — the real frozen
  rules evaluated under a frozen clock (the same replay technique as
  `tests/ingestion-check.mjs`), never a copy. Every builder takes a
  scenario clock `{ atMs }` (default: the frozen fixture instant) and
  derives both the row's registration date and its qualification at that
  instant; pair it with the `FIXED_NOW` knob above and the two sides of
  the wire always share one reference time.
- `tests/helpers/http-app.mjs` — `withHttpApp` (run a scaffold-shaped app on
  an ephemeral port), `jsonFetch` (status-asserting JSON fetch over a
  transport captured at module load, deliberately outside the outbound
  guard), `startStubServer` (recording stand-in for another service).
- `tests/helpers/no-external-calls.mjs` — `guardOutbound`: three guarded
  layers (global fetch, the node:http/https request/get module surfaces,
  and the agent socket-creation layer named-import snapshots still
  traverse), an exact effective-origin allowlist, and a record of every
  attempt; the mechanical proof behind "no external calls".
- `tests/helpers/sqlite-store.mjs` — offline SQLite rehearsal over the
  `sqlite3` CLI (D1's dialect), the same wrapping style as
  `tests/lead-store-check.mjs`: throwaway store dirs, script application,
  queries, and the deterministic logical dump the migration
  reproducibility assertion compares.
- `tests/helpers/property.mjs` — the repo's zero-dependency fast-check
  equivalent: seeded deterministic generators with a reproducible failing
  case in every failure message. Pure rules are proven with properties
  here, never hand-picked examples.
- `tests/fixtures/m1-acceptance/v1-leads-sheet.json` — the fictional V1
  `Leads` sheet the migration suite runs over: one row per contracted V1
  status value, an existing-site hold, a `do_not_contact` row, and
  comma-joined research links to be mapped to evidence rows. Scores and
  offers are derived from the frozen rules under the frozen clock. Not
  digest-pinned: reproducibility is asserted by the test itself (two
  migration runs must agree).
