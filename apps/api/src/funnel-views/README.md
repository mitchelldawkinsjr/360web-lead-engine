# Funnel views API slice

`GET /v1/funnel?cohort_from=<instant>&cohort_to=<instant>` over the live
SQLite store. The route reads only the bearer token's workspace, selects the
window's discovered leads (and their stage roots and cost observations), and
delegates every count, ratio, median, dedupe and cost division to the frozen
pure rules in [`src/funnel/funnel-rules.mjs`](../../../../src/funnel/funnel-rules.mjs).
It never writes a row, contacts anyone, renders anything or invents a rate.

## Where each stage comes from

| Stage | Source today |
|---|---|
| `discovered` | the lead store's creation audit row (`lead_lifecycle`, no `from_state`), with `lead.source_url` |
| `qualified` | the lead store's transition into `review` |
| `generated`, `approved` | no producer yet: owed by the generation-approval module's persistence |
| `contacted` | no producer yet: owed by the outreach module's manual-send record |
| `engaged` | no producer yet: owed by the preview-activity persistence |
| `claimed` | no producer yet: owed by the owner-verification persistence |
| `imported`, `published` | no producer yet: owed by the consented lifecycle-event ledger |
| `paid_assistance` | not projected yet: the manual order tracks (stream B) hold the paid orders |
| cost observations | no producer yet: owed by the cost-reporting workstream (#70) |

So on a live store every stage after `qualified`, and every cost, reads zero.
Lead state alone never implies a later stage. No stream has been assigned the
missing producers beyond the two named above. A producer writes
`funnel_stage_entry` for its own stage, never `discovered` or `qualified`, and
must land predecessors first: a later stage without its predecessor refuses the
whole cohort (`entry_out_of_order`), so paid orders cannot be projected until
`claimed` has a producer.

A lead whose business name normalizes to nothing (key `mi::<city>`) fails the
frozen rules' key shape and refuses its cohort with `entry_malformed`.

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
