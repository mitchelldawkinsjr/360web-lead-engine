# API test layout

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root. That entry point is `tests/app-test-runner.mjs`, which lists every
`test/**/*.test.mjs` file itself (glob patterns only expand on Node 22+) and
re-executes the suite with a local Node matching the declared engine when the
caller is older. The store imports `node:sqlite`, so the API suite needs
Node >= 22.13. Every test uses fictional fixture data, throwaway tokens and
an in-memory or temporary SQLite file.

- `store/` — migration 0001 is the frozen fixture DDL; the rule seed matches
  the fixture; migrations and provisioning are idempotent; store triggers hold.
- `m2/` — the M2 acceptance suite: three template types through
  export/QA/L&O mock import, exact preview-to-ZIP hashes, and rejected output
  that cannot be contacted. Runtime tests run against the shipped
  `src/server.mjs` wiring. See `m2/README.md`.
- `m3/` — the M3 acceptance suite: scanner-like GET, repeat-event dedupe,
  qualifying-engagement notifications and opt-out follow-up refusal. See
  `m3/README.md` for the map and the declared activity/notification surfaces.
- `ingestion/` — every case of `tests/fixtures/n8n-ingestion.json` replayed
  over HTTP (plus replay and dry-run no-write checks), token scoping, the
  prohibited-kind refusal, and the adapted `02-research` dry-run branch.
- `leads/` — manual qualification with audit, rule refusals, suppression
  before a lead exists and across restarts, workspace isolation.
- `server.test.mjs`, `router.test.mjs`, `config.test.mjs` — the HTTP edge.
- `implement-renderer/`, `implement-verified/`, `implement-portable/`,
  `implement-qa/`, `implement-immutable/` and `g3-approve/` — each M2 stream's
  runtime suite over the real app and store, linked from
  [M2 website generation and artifact surfaces](../../../docs/architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md).
