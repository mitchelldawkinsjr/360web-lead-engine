# Preview activity events — API slice (M3)

The control-plane half of [preview activity events](../../../../docs/contracts/PREVIEW-ACTIVITY-EVENTS.md)
(`schema_version: 1`): classify the untrusted origin's request log into the
frozen event stream, persist it minimized and append-only, and derive the
engagement measure and follow-up tier the operator read model consumes.

The vocabulary, the drop filters, the record allowlist, the deterministic
`event_id` and the serve-time notice are **not** re-implemented here — they are
imported from [`src/events/preview-activity-rules.mjs`](../../../../src/events/preview-activity-rules.mjs),
which `node tests/preview-activity-check.mjs` pins. This slice owns only the
runtime the contract leaves open: an HTTP edge, a store, and the out-of-band
transport's control-plane half.

## Surface

| Method | Path | Scope | What it does |
|---|---|---|---|
| `POST` | `/v1/preview-links` | `admin` | issues one opaque per-prospect link for an eligible version, recording only its SHA-256 (`link-routes.mjs`) |
| `POST` | `/v1/events/preview-activity` | `ingest` | one `preview-activity-batch` of origin-log entries → classified, attributed, stored, and notifications decided |
| `GET` | `/v1/events?lead_id=` | `admin` | the lead's stored events, `engagement_score` and `follow_up_tier` |
| `POST` | `/v1/events` | `admin` | a named operator logs explicit intent (`assistance_request`, `consultation_request`) |

The batch body names **no workspace and no lead**:

```json
{ "schema_version": 1, "kind": "preview-activity-batch",
  "entries": [{ "at": "...", "method": "GET", "token": "...", "path": "index.html",
                "status": 200, "user_agent": "..." }] }
```

The workspace comes from the bearer token; each entry's prospect comes from the
link its token hashes to, in that workspace. A token issued elsewhere, or never
issued, attributes nothing (counted in `summary.unattributed`). A forged
`workspace_id`, `lead_ref` or `lead_id` in the body is never read. The answer is
`{ workspace_id, events, drops, summary: { created, deduped, unattributed, late } }`.

`GET /v1/events` answers
`{ workspace_id, lead_id, events, engagement_score, follow_up_tier }`; another
workspace's lead is `404 not_found`.

## The record freeze

`checkEventRecord` gates every row before it is written, and the read is built
from the same allowlist (`eventEnvelope + EVENT_RECORD_FIELDS[event_type]`), so
an address, user agent, referrer, cookie or session id, contact channel or
message body has no column to live in. The classifier reads the declared user
agent to filter bots and never persists it.

Stored in `preview_activity_event`, append-only (`UPDATE`/`DELETE` abort), keyed
on the rules' own deterministic `event_id` — the primary key *is* the dedupe, so
a replay or a concurrent retry inserts nothing twice.

## `engagement_score` and `follow_up_tier`

Both are read-time derivations over the deduped stored set, never stored values:

- `follow_up_tier` is `followUpPriority(events)` from
  [`src/notifications/notification-rules.mjs`](../../../../src/notifications/notification-rules.mjs)
  — the contract that freezes the ordering (claim → explicit-intent →
  pricing-interest → returning → none). It is imported, never restated.
- `engagement_score` is additive per-type weight, capped at 100:
  `raw_visit` 0, `likely_human_interaction` 25, `return_visit` 30,
  `pricing_view` 30, `claim_started` 60, `assistance_request` 70,
  `consultation_request` 80, `claim_completed` 90. A replay cannot inflate it
  because the event set is deduped first. `raw_visit` weighing zero is the
  milestone's acceptance line expressed as a number: a scanner-like GET does not
  trigger hot-lead status.

The measure's **exposure** on the lead payload (`lead.engagement_score`) is the
lead query contract's additive change (preview activity §7) and lives in
`apps/api/src/leads/leads.mjs`, which this workstream does not own. That module
already reserves `engagement_score` (currently `null`); the wiring/lead-query
stream should read it from `engagementScore(storedEvents(workspaceId, leadId))`.

## The two seams this slice publishes

1. **Link attribution — `store.bindLink({ workspaceId, leadId, token })`.**
   The preview-links issuance (the first M3 bullet) records the link it issued
   here, storing only the SHA-256. A malformed token (`malformed_token`) or a
   lead outside the workspace (`not_found`) refuses. The unique key is
   `(workspace_id, token_sha256)`; supersession simply binds a new token, and
   rows are never updated or deleted. This keeps attribution with the events
   slice without a second copy of the link record, and leaves the link's own
   lifecycle record to the stream that owns it.
2. **Claim projection — `store.recordClaimActivity({ workspaceId, leadId,
   claimRef, eventType, occurredAt, actor })`.** The claim flow projects
   `claim_started` / `claim_completed` from its own state instants. It is an
   in-process function, deliberately not a route: a claim event a caller types
   in would be forged claim evidence.

## Out-of-band transport

The untrusted preview origin may not open a route to the control plane and
holds no API credential (origin separation §2, §5), so it cannot ship its own
log. `apps/preview` writes a local minimized, bounded NDJSON log;
[`collector.mjs`](collector.mjs) runs on the control plane (a timer the
deployment owns), re-checks the log's field allowlist, and posts batches to the
route with the `ingest` token. Shipping is retry-safe — re-shipping an
overlapping window creates nothing new — and a line carrying an ip, referrer or
cookie is refused before it leaves the control plane.

This slice's origin-side writer and notice composition live in
`apps/preview/src/implement-preview/activity.mjs`; the shipped preview serve
path writes the local window and composes the notice.

## Wiring (stream H)

The shipped entry points mount the slice once:

```js
import { registerPreviewActivityRoutes } from './implement-preview/routes.mjs';
import { registerPreviewLinkRoutes } from './implement-preview/link-routes.mjs';
// inside createApp, after db and the scoped/withJson closures exist:
const previewActivity = createPreviewActivityStore(db);
registerPreviewLinkRoutes({ add, scoped, withJson, db, config });
registerPreviewActivityRoutes({ add, scoped, withJson, db, store: previewActivity });
```

The server also passes `{ storedEvents, score, tier }` from that store to the
lead read routes, so `engagement_score` and `follow_up_tier` are the same
derived read the events route answers. The preview origin's serve path calls
`appendActivityLog(entry, { dir: config.preview.activityLogDir })` on response
finish when `PREVIEW_ACTIVITY_LOG_DIR` is configured, and composes the notice
before sending bytes. The collector remains an out-of-band control-plane timer,
never an origin route.

## Tests

`node --test 'apps/api/test/implement-preview/**/*.test.mjs'` — AC-002 clauses over the real
HTTP edge and the real SQLite store: scanner GETs, raw visits, non-GET/refused
requests, replay and concurrent dedupe, workspace-from-token, attribution from
the stored link, unknown and foreign tokens, the record allowlist, the closed
vocabulary, operator intent, claim projection, append-only triggers, the
scope surface, and the collector shipping over HTTP.

## Delivery windows

A batch is only a delivery. Each link's served, non-bot GETs are kept in
`preview_activity_request` (instant and path; no user agent, no clear token,
append-only) and every ingest replays that link's whole history, so re-shipping
a slid window stores nothing new, and a session or return visit split across
batches classifies the same as in one. The answer's `events` and `drops` cover
the delivered requests.

A new request older than the newest one stored for its link is left out and
counted in `summary.late`: the events already stored cannot be removed. The
collector ships oldest first and stops on a failure, so this takes out-of-order
delivery, and the result is an undercount.

Known limit: the request history has no retention yet.

A green run says nothing about a live origin, a real prospect, a delivered
notification or a sent email; those remain human-gated.
