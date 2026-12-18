# Dashboard test layout

Run with `npm test` in `apps/dashboard`, or
`npm --prefix apps/dashboard test` from the repo root. The entry point is
`tests/app-test-runner.mjs`, which lists the `test/**/*.test.mjs` files itself
and re-executes them with a local Node matching the declared engine when the
caller is older.

- `leads/` — queue and lead pages against a stub API (the dashboard never
  imports API code): escaping, allowed transitions only, forwarded actions,
  refusal notices, and the cross-origin post guard.
- `m2/` — the dashboard half of the M2 acceptance suite: the G3 approve /
  reject / regenerate surface, the session reviewer, and the no-contact
  guarantee for a rejected version. See `m2/README.md`.
- `g3-approve/` — the shipped G3 dashboard routes over a recording stub API;
  queue, detail, preview, decision relay, cross-origin refusal. See
  [`../src/g3-approve/README.md`](../src/g3-approve/README.md).
- `m3/` — the M3 acceptance suite: the follow-up priority queue over the
  API's own order, the engagement tier, and the unauthenticated refusal. See
  `m3/README.md` for the map and the declared queue surface.
- `m5/` — the dashboard half of the M5 acceptance suite: the funnel view
  renders the API projection verbatim over a recording stub API. See
  `m5/README.md`.
- `funnel-views/` and `implement-cost/` — the shipped M5 funnel and economics
  dashboard routes over the recording stub API, linked from
  [M5 revenue conversion and measured pilot surfaces](../../../docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md).
- `server.test.mjs` — `/healthz`, fail-closed sign-in, the 404 fallback.
- `router.test.mjs`, `config.test.mjs` — matching and configuration.
