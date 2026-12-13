# Preview test layout

Run with `npm test` in `apps/preview`, or
`npm --prefix apps/preview test` from the repo root. The entry point is
`tests/app-test-runner.mjs`, which lists the `test/**/*.test.mjs` files itself
and re-executes them with a local Node matching the declared engine when the
caller is older.

Feature slices add one directory per area — `test/<area>/` — beside the
scaffold checks:

- `m3/` — the M3 acceptance suite: the preview link on phone and desktop, the
  one safe failure for every refusal, and the link-safety properties. See
  `m3/README.md` for the map and the declared serving surface.
- `server.test.mjs` — `/healthz`, the uniform 404 fallback, and the scaffold
  trust boundary: the origin sets no cookie and exposes no authenticated or
  directory route.
- `router.test.mjs`, `config.test.mjs` — matching and configuration.

Every test uses fictional data and no external service. A green test says
nothing about a live preview origin, a real link or a real browser; per-site
evidence belongs to the M3 preview contracts.
