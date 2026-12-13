# Dashboard test layout

Run with `npm test` in `apps/dashboard`, or
`npm --prefix apps/dashboard test` from the repo root:
`node --test 'test/**/*.test.mjs'`.

- `leads/` — queue and lead pages against a stub API (the dashboard never
  imports API code): escaping, allowed transitions only, forwarded actions,
  refusal notices, and the cross-origin post guard.
- `m2/` — the dashboard half of the M2 acceptance suite (workstream H): the
  G3 approve / reject / regenerate surface, the session reviewer, and the
  no-contact guarantee for a rejected version. See `m2/README.md`.
- `server.test.mjs` — `/healthz`, fail-closed sign-in, the 404 fallback.
- `router.test.mjs`, `config.test.mjs` — matching and configuration.
