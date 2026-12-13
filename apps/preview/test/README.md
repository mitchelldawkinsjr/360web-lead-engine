# Preview test layout

Run with `npm test` in `apps/preview`, or
`npm --prefix apps/preview test` from the repo root:
`node --test 'test/**/*.test.mjs'`.

Feature slices add one directory per area — `test/<area>/` — beside the
scaffold checks:

- `server.test.mjs` — `/healthz`, the uniform 404 fallback, and the scaffold
  trust boundary: the origin sets no cookie and exposes no authenticated or
  directory route.
- `router.test.mjs`, `config.test.mjs` — matching and configuration.

Every test uses fictional data and no external service. A green test says
nothing about a live preview origin, a real link or a real browser; per-site
evidence belongs to the M3 preview contracts.
