# Dashboard test layout

Run with `npm test` in `apps/dashboard`, or
`npm --prefix apps/dashboard test` from the repo root. The entry point is
`tests/app-test-runner.mjs`, which lists the `test/**/*.test.mjs` files itself
and re-executes them with a local Node matching the declared engine when the
caller is older.

- `leads/` — queue and lead pages against a stub API (the dashboard never
  imports API code): escaping, allowed transitions only, forwarded actions,
  refusal notices, and the cross-origin post guard.
- `m3/` — the M3 acceptance suite: the follow-up priority queue over the
  API's own order, the engagement tier, and the unauthenticated refusal. See
  `m3/README.md` for the map and the declared queue surface.
- `server.test.mjs` — `/healthz`, fail-closed sign-in, the 404 fallback.
- `router.test.mjs`, `config.test.mjs` — matching and configuration.
