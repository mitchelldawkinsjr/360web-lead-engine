# API test layout

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root: `node --test 'test/**/*.test.mjs'`. Every test uses fictional
fixture data, throwaway tokens and an in-memory or temporary SQLite file.

- `store/` — migration 0001 is the frozen fixture DDL; the rule seed matches
  the fixture; migrations and provisioning are idempotent; store triggers hold.
- `m3/` — the M3 acceptance suite: scanner-like GET, repeat-event dedupe,
  qualifying-engagement notifications and opt-out follow-up refusal. See
  `m3/README.md` for the map and the declared activity/notification surfaces.
- `ingestion/` — every case of `tests/fixtures/n8n-ingestion.json` replayed
  over HTTP (plus replay and dry-run no-write checks), token scoping, the
  prohibited-kind refusal, and the adapted `02-research` dry-run branch.
- `leads/` — manual qualification with audit, rule refusals, suppression
  before a lead exists and across restarts, workspace isolation.
- `server.test.mjs`, `router.test.mjs`, `config.test.mjs` — the HTTP edge.
