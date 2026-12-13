# Funnel views API slice

`GET /v1/funnel?cohort_from=<instant>&cohort_to=<instant>` over the live
SQLite store. The route reads only the bearer token's workspace, selects the
window's discovered leads (and their stage entries and cost observations), and
delegates every count, ratio, median, dedupe and cost division to the frozen
pure rules in [`src/funnel/funnel-rules.mjs`](../../../../src/funnel/funnel-rules.mjs).
It never writes a row, contacts anyone, renders anything or invents a rate.

## Wiring (stream G)

Inside `apps/api/src/server.mjs`'s `createApp`, after the `db` and `router`
exist:

```js
import { registerFunnelViews } from './funnel-views/funnel-views.mjs';
// ...
registerFunnelViews({ router, db, config });
```

The registration mirrors the existing `scoped('admin', ...)` edge: the token's
role must be `admin`, and its `workspace_id` supplies the tenancy scope. The
module creates the two declared persistence tables idempotently; a migration
may replace their DDL with the same shape.

The AC-002 live-store tests in `apps/api/test/funnel-views/` register the slice
the same way and compare only the public response with
`tests/fixtures/funnel/funnel-metrics.json`'s canonical expected projection.
