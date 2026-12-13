# Engagement notifications API slice (M3 workstream D)

Implements the platform half of
[`docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md`](../../../../docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md)
on top of the frozen, offline rules in
[`src/notifications/notification-rules.mjs`](../../../../src/notifications/notification-rules.mjs)
(pinned by `node tests/notifications-check.mjs`).

## What this slice owns

- `notifications.mjs` — the append-only SQLite record (`engagement_notification`),
  the handoff ledger (`engagement_notification_handoff`), the per-lead cooldown
  history read, the workspace handoff pacing, and `recordNotifications` for the
  activity stream.
- `routes.mjs` — `registerNotificationRoutes({ add, scoped, db, config })`, the
  single wiring seam stream G calls from `apps/api/src/server.mjs`.

Nothing here sends, drafts, calls an external service or touches a prospect
channel. The handoff payload is the contract allowlist: the notification
record's fields, `business_name`, `city`, and one authenticated dashboard deep
link. Any recipient-shaped field or preview-origin link refuses
`handoff_overprivileged` / `handoff_wrong_origin`.

## HTTP surface

| Method | Path | Scope | Purpose |
|---|---|---|---|
| `GET` | `/v1/notifications?lead_id=` | admin | one lead's notification records (the contract allowlist) |
| `POST` | `/v1/notifications/handoffs` | admin | lease the next paced n8n handoff (one per six-minute slot, at most ten offers per rolling hour, re-offers included) |
| `POST` | `/v1/notifications/handoffs/ack?notification_id=` | admin | the workflow confirms the operator channel succeeded; only an offered notification of the token's workspace can be acknowledged; idempotent |

A handoff is a lease, not a delivery. Offers are recorded in
`engagement_notification_offer`; acknowledgements in
`engagement_notification_handoff`. An unacknowledged offer is offered again
after the lease (10 minutes, `notifications.handoffLeaseMs`), still inside the
spacing and the ten-per-hour cap, so a lost response or a failed operator
webhook never drops a notification. Delivery is at-least-once: an ack that
fails after a successful ping can ping the operator twice.

The workspace always comes from the bearer token; `lead_id` is the only query
input.

## Wiring (stream G)

In `apps/api/src/server.mjs`, after the existing `scoped`/`withJson` closures:

```js
import { registerNotificationRoutes } from './implement-notifications/routes.mjs';
registerNotificationRoutes({ add: (m, p, h) => router.add(m, p, h), scoped, db, config });
```

The activity stream calls the module API once per ingested batch, after storing
its own event records:

```js
import { recordNotifications } from '../implement-notifications/notifications.mjs';
recordNotifications(db, { workspace_id, lead_ref, events });
```

`events` are the frozen `engagement-event-record`s. The function reads the
lead's prior history, replays the frozen rules, and appends only new records
(`INSERT OR IGNORE` on the deterministic `notification_id`). It returns
`{ ok: true, records, drops }` or the rules' refusal; a mixed-workspace stream
refuses and stores nothing.

## Config

`config.notifications.dashboardUrlTemplate` (or `dashboardUrlTemplate`) is the
workspace's authenticated admin origin in the contract's template shape:
`https://admin.example/w/{workspace_id}/leads/{lead_id}/follow-up`. Until a
deploy records its own, the contract's `.invalid` example is used.

## Tests

`apps/api/test/implement-notifications/` runs over the real SQLite store and
the mounted routes: notification/raw-visit/dedupe/cooldown behavior, workspace
scoping, the allowlisted handoff, and the six-minute/ten-per-hour pacing. The
milestone acceptance suite in `apps/api/test/m3/` stays skipped until every M3
stream and the wiring stream land (AC-003 also needs the activity, preview-link
and outreach routes).
