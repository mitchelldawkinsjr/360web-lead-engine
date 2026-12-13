# Preview source layout

Feature slices add one directory per area — `src/<area>/` — and register that
area's routes in [`server.mjs`](server.mjs) through the router. The preview
areas land here (for example `src/links/`, `src/serve/`, `src/activity/`),
each behind its signed-off contract in [docs/contracts/](../../../docs/contracts/):

- [preview links and safety](../../../docs/contracts/PREVIEW-LINKS-AND-SAFETY.md)
- [origin separation and serve sandbox](../../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
- [preview activity events](../../../docs/contracts/PREVIEW-ACTIVITY-EVENTS.md)

Scaffold-owned files — keep them in place when adding an area:

- `server.mjs` — entry point: HTTP edge, route registration, start.
- `router.mjs` — exact method + path matching; the one indistinguishable safe
  failure is added once at this edge, not per route.
- `config.mjs` — environment-driven settings; areas extend it rather than
  reading `process.env` directly.

House rules: this is the untrusted public origin. It holds no admin, API or
claim session cookie, no session key and no provider credential
([origin separation](../../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)),
it serves no directory, form or payment route
([preview safety](../../../docs/contracts/PREVIEW-LINKS-AND-SAFETY.md) §1),
and every model it reads is scoped by `workspace_id` from day one
([AGENTS.md](../../../AGENTS.md)). It calls the control plane through a
versioned projection, never by importing API or migration code
([V2 architecture](../../../docs/architecture/V2-ARCHITECTURE.md) —
modules communicate through contracts).
