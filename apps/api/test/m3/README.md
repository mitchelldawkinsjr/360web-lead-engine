# M3 acceptance tests (AC-002, AC-003) — API surface

This directory holds the API's half of the M3 acceptance suite (workstream G,
verification-first). Every test is named with its AC id and every fixture is
fictional (`AGENTS.md`: no real lead, contact, token or credential; hosts use
the reserved `.invalid` TLD, RFC 2606).

The acceptance lines:

> scanner-like GET does not trigger hot-lead status, repeat events dedupe

> operator gets notification on qualifying human engagement, opt-out blocks
> follow-up

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow runs
exactly that.

## The map: clause → file → status

| AC clause | File | Status today |
|---|---|---|
| AC-002 — scanner-like GET produces no event, notification or tier | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — one raw visit is recorded but never notifies or promotes | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — non-GET/refused requests are never activity | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — replay and concurrent retries dedupe | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — workspace comes from the token | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — classification, bot filtering and retry properties | `ac-002.activity.property.test.mjs` | awaiting the M3 activity stream |
| AC-003 — qualifying engagement notifies with a minimized record | `ac-003.notifications.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — scanner-like GET and raw visit notify nobody | `ac-003.notifications.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — opt-out blocks a follow-up draft | `ac-003.notifications.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — suppression added between preparation and G4 blocks approval | `ac-003.notifications.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — notification, cooldown, handoff and draft properties | `ac-003.notifications.property.test.mjs` | awaiting the M3 notification/outreach streams |

Each test carries a `skip` option naming the stream that turns it on. The
implementing stream removes the option when the route lands. If the landed
shape differs, adjust the declared expectations below and this table first;
the contract behavior asserted by the tests is not adjustable here.

## Declared expectations (pending the M3 streams)

The suites seed and read through the existing API entry points
(`POST /v1/ingest/leads`, `POST /v1/suppression`, `GET /v1/lead`) and declare
the following new surfaces:

- **Activity ingestion** — `POST /v1/events/preview-activity` with an
  ingest-scoped bearer token and a body
  `{ schema_version: 1, kind: 'preview-activity-batch', lead_ref, entries }`.
  Each entry is an origin-log request (`at`, `method`, `token`, `path`,
  `status`, `user_agent`). The answer carries `workspace_id`, `events`,
  `drops`, `notifications` and an optional `summary` with `created`.
- **Notification read** — `GET /v1/notifications?lead_id=` with an
  admin-scoped token. The records are under `notifications`, `results` or
  `rows`; each is the notification contract's record allowlist.
- **Lead read additions** — `GET /v1/lead?lead_id=` carries
  `lead.engagement_score` as a number (zero when no qualifying activity) and
  `lead.follow_up_tier` as one of `claim`, `explicit-intent`,
  `pricing-interest`, `returning`, `none`.
- **Outreach preparation** — `POST /v1/outreach/drafts` with an admin-scoped
  token prepares at most one draft and answers with its `draft_id` (or
  `draft.draft_id`). With any suppression row for the key it refuses
  `suppressed_no_draft`.
- **Outreach approval** — `POST /v1/outreach/drafts/{draft_id}/approve` with
  `{ approved_by }` re-reads suppression; an opt-out added after preparation
  refuses `suppressed_no_draft`.

The event vocabulary, allowlists, drop reasons, cooldown, handoff allowlist
and outreach refusal codes are contract behavior and are asserted exactly as
written.

## Adversarial cases

- bot declarations (Googlebot, email security gateway, curl, headless, Python
  requests) never become activity;
- HEAD, POST and refused (non-200) requests are never activity;
- the same path inside the sixty-second window is one event;
- an identical replay and two concurrent identical posts share the same
  deterministic event ids and never double-notify;
- a mixed-workspace event stream refuses instead of notifying across tenants;
- an opt-out added after draft preparation refuses at G4;
- an approved draft changed afterwards refuses `approved_draft_immutable`;
- the notification handoff refuses a recipient field and a preview-origin
  deep link.

## Shared fixtures and helpers

The feature streams can reuse these instead of re-deriving:

- `tests/helpers/m3-fixture.mjs` — `buildHumanActivityLog`,
  `buildScannerActivityLog`, `buildSingleGetLog`, `buildNonActivityLog`,
  `buildActivityBatch`, `buildEventRecord`, `buildSuppressionRow`,
  `buildOutreachDraftRequest`, `buildHandoffDisplay`, the declared route
  constants, and the fictional scenario constants.
- `tests/helpers/http-app.mjs` and `tests/helpers/property.mjs` — the HTTP
  and seeded-property harnesses.
- `apps/api/test/helpers.mjs` — the existing frozen-clock HTTP harness used
  by the suites (`withApi`, `TOKENS`, `FIXTURE`).

A green test says nothing about a live n8n instance, a delivered alert, a
real operator or a sent email; those remain human-gated.
