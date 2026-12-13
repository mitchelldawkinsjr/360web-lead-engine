# Dashboard follow-up priority queue (M3 workstream D)

The operator-facing half of
[`docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md`](../../../../docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md)
§4. The API owns the priority order, the engagement score, and suppression
exclusion; this view asks for the queue and renders the answer. It invents no
lead and recomputes no score.

## Surface

- `GET /follow-up` — server-rendered, no client script, escaped values.
- API query: `GET /v1/leads?state=follow_up&page_size=200` with the dashboard's
  configured admin bearer token.
- Rendered columns include `business_name`, `city`, `industry`,
  `follow_up_tier`, `engagement_score`, `state`, `updated_at`, and any
  suppression flag the API returned.
- An empty answer renders `No leads in this queue.` exactly.

## Wiring (stream H)

In `apps/dashboard/src/server.mjs`, next to the existing queue route:

```js
import { followUpQueueView, registerFollowUpQueueRoutes } from './implement-notifications/follow-up-queue.mjs';
registerFollowUpQueueRoutes({ add: (m, p, h) => router.add(m, p, h), api });
```

`api(method, path)` is the dashboard's existing HTTP client over the configured
`API_ORIGIN`. The shared `QUEUES` list also carries `follow_up`, so the
milestone's declared `/?queue=follow_up` URL renders through
`followUpQueueView` as well as the `/follow-up` deep link.

## Tests

`apps/dashboard/test/implement-notifications/` stands up a recording stub API
and asserts the exact query, the rendered tier/score, the empty state, the
no-script/security headers, and the unauthenticated refusal before the API is
called. The milestone acceptance suite in `apps/dashboard/test/m3/` stays
skipped until the wiring stream mounts the queue into the shared `/` route.
