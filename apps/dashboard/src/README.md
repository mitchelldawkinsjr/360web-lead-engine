# Dashboard source layout

Feature slices add one directory per area — `src/<area>/` — and register that
area's routes in [`server.mjs`](server.mjs) through the router. The M1
operator views land here (for example `src/leads/`, `src/review-queues/`),
each behind its signed-off contract in
[docs/contracts/](../../../docs/contracts/).

Scaffold-owned files — keep them in place when adding an area:

- `server.mjs` — entry point: HTTP edge, route registration, start.
- `router.mjs` — exact method + path matching; authentication and workspace
  scoping will be added once at this edge by the owning M1 stream, not per
  route.
- `config.mjs` — environment-driven settings; areas extend it rather than
  reading `process.env` directly.

House rules: every model and query is scoped by `workspace_id` from day one
([AGENTS.md](../../../AGENTS.md)); the dashboard calls the API over HTTP and
never imports API or migration code ([V2
architecture](../../../docs/architecture/V2-ARCHITECTURE.md) — modules
communicate through contracts).
