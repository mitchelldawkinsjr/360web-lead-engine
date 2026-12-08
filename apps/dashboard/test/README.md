# Dashboard test layout

Run with `npm test` in `apps/dashboard`, or
`npm --prefix apps/dashboard test` from the repo root:
`node --test 'test/**/*.test.mjs'`.

Feature slices add one directory per area mirroring `src/<area>/` —
`test/<area>/` — for example `test/leads/`. The scaffold's own tests stay at
the top level:

- `server.test.mjs` — starts the server on an ephemeral port and probes the
  placeholder page, `/healthz`, and the 404 fallback.
- `router.test.mjs` — matching semantics of the router.
- `config.test.mjs` — defaults, overrides, and fail-closed validation.
