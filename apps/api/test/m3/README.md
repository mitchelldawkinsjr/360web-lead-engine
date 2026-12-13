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
| AC-002 — replay and concurrent retries dedupe (same id set, stored once) | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — workspace comes from the token | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — lead comes from the link, never the body | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — another workspace's token, or an unissued token, attributes nothing | `ac-002.scanner-and-dedupe.test.mjs` | awaiting the M3 activity stream |
| AC-002 — classification, bot filtering and retry properties | `ac-002.activity.property.test.mjs` | awaiting the M3 activity stream |
| AC-003 — qualifying engagement notifies with a minimized record | `ac-003.notifications.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — scanner-like GET and raw visit notify nobody | `ac-003.notifications.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — another workspace cannot read notifications or drafts | `ac-003.notifications.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — opt-out blocks a follow-up draft | `ac-003.notifications.test.mjs`, `ac-003.outreach.test.mjs` | awaiting the M3 notification/outreach streams |
| AC-003 — recipient is the stored verified channel; body fields ignored | `ac-003.outreach.test.mjs` | awaiting the M3 outreach stream |
| AC-003 — unverified channel refused whatever the body claims | `ac-003.outreach.test.mjs` | awaiting the M3 outreach stream |
| AC-003 — stored suppression / live draft refuse despite the body | `ac-003.outreach.test.mjs` | awaiting the M3 outreach stream |
| AC-003 — suppression added between preparation and G4 blocks approval | `ac-003.outreach.test.mjs` | awaiting the M3 outreach stream |
| AC-003 — another workspace cannot prepare or approve | `ac-003.outreach.test.mjs` | awaiting the M3 outreach stream |
| AC-003 — notification, cooldown, handoff and draft properties | `ac-003.notifications.property.test.mjs` | awaiting the M3 notification/outreach streams |

Each test carries a `skip` option naming the stream that turns it on. The
implementing stream removes the option when the route lands. If the landed
shape differs, adjust the declared expectations in `m3-api.mjs` and this table
first; the contract behavior asserted by the tests is not adjustable here.

## Invariants the HTTP suites hold

- **Attribution comes from the stored link.** The activity batch names no
  workspace and no lead. The API hashes each entry's token, finds the link
  it issued in the bearer token's workspace, and attributes to that link's
  lead. A token from another workspace, or one never issued, attributes
  nothing; a lead the body names is ignored or refused, never used.
- **Outreach guard inputs come from the store.** The draft body is only
  `{ lead_id, draft_id, subject, body }`. The recipient is the lead's stored
  verified channel; `contact_verified`, `suppression_rows`, `live_drafts`,
  sender, postal address, workspace and approval fields in the body are
  ignored or refused, never trusted.
- **Dedupe is by deterministic id.** Identical posts (replayed or concurrent)
  answer the same id set, and the store, notifications and score match a
  single post into a fresh store.

## Declared expectations (pending the M3 streams)

All of these are named once in `m3-api.mjs` (plus the path constants in
`tests/helpers/m3-fixture.mjs`). The suites seed through the existing API
entry points (`POST /v1/ingest/leads`, `POST /v1/suppression`,
`GET /v1/lead`) and declare:

- **Sender config** — `withApi(run, M3_API_CONFIG)` passes
  `config.sender = { business_name, postal_address }`, the workspace's
  recorded sender identity (outreach contract §5).
- **Link issuance** — `POST /v1/preview-links` (admin) with
  `{ lead_id, artifact_id }` issues the lead's link in the caller's workspace
  and answers the issued `url` ending `/p/{token}`. The test never chooses
  the token.
- **Activity ingestion** — `POST /v1/events/preview-activity` (ingest) with
  `{ schema_version: 1, kind: 'preview-activity-batch', entries }`. Each entry
  is an origin-log request (`at`, `method`, `token`, `path`, `status`,
  `user_agent`). The answer carries `workspace_id`, `events`, `drops` and an
  optional `summary` with `created`.
- **Event read** — `GET /v1/events?lead_id=` (admin): the stored
  engagement-event records under `events`, `results` or `rows`.
- **Notification read** — `GET /v1/notifications?lead_id=` (admin). The records
  are under `notifications`, `results` or `rows`; each is the notification
  contract's record allowlist. Another workspace gets 403/404 or an empty list.
- **Lead read additions** — `GET /v1/lead?lead_id=` carries
  `lead.engagement_score` as a number (zero when no qualifying activity) and
  `lead.follow_up_tier` as one of `claim`, `explicit-intent`,
  `pricing-interest`, `returning`, `none`.
- **Outreach preparation** — `POST /v1/outreach/drafts` (admin) with
  `buildOutreachDraftBody` prepares at most one draft and answers the record
  (or `{ draft }`). Refusals answer 409/422 with the contract code under
  `error` or `refusal`.
- **Draft read** — `GET /v1/outreach/drafts?lead_id=` (admin): records under
  `drafts`, `results` or `rows`.
- **Outreach approval** — `POST /v1/outreach/drafts/{draft_id}/approve` with
  `{ approved_by }` re-reads suppression; an opt-out added after preparation
  refuses `suppressed_no_draft`. Another workspace gets 403/404.

The event vocabulary, allowlists, drop reasons, cooldown, handoff allowlist
and outreach refusal codes are contract behavior and are asserted exactly as
written.

## Adversarial cases

- bot declarations (Googlebot, email security gateway, curl, headless, Python
  requests) never become activity;
- HEAD, POST and refused (non-200) requests are never activity;
- the same path inside the sixty-second window is one event;
- an identical replay and two concurrent identical posts share the same
  deterministic event ids, store each once and never double-notify;
- a body naming another lead, a token issued in another workspace, and a
  token never issued all leave every lead untouched;
- another workspace cannot read notifications or drafts, nor prepare or
  approve a draft;
- a forged recipient, `contact_verified`, empty `suppression_rows`, empty
  `live_drafts`, sender, postal address, workspace and approval fields in a
  draft body change nothing;
- a mixed-workspace event stream refuses instead of notifying across tenants;
- an opt-out added after draft preparation refuses at G4;
- an approved draft changed afterwards refuses `approved_draft_immutable`;
- the notification handoff refuses a recipient field and a preview-origin
  deep link.

## Shared fixtures and helpers

The feature streams can reuse these instead of re-deriving:

- `apps/api/test/m3/m3-api.mjs` — the declared M3 HTTP seam: `seedLead`,
  `seedOtherWorkspaceLead`, `secondLeadItem`, `issuePreviewLink`,
  `postActivity`, `readStoredEvents`, `readNotifications`, `prepareDraft`,
  `approveDraft`, `readDrafts`, `recordOptOut`, `M3_API_CONFIG`.
- `tests/helpers/m3-fixture.mjs` — `buildHumanActivityLog`,
  `buildScannerActivityLog`, `buildSingleGetLog`, `buildNonActivityLog` (all
  take the link token explicitly), `buildActivityBatch` (no lead; forged
  attribution only on request), `buildEventRecord`, `buildSuppressionRow`,
  `buildOutreachDraftBody` (HTTP), `buildOutreachRuleRequest` (pure rule
  only), `forgedOutreachFields`, `buildHandoffDisplay`, the declared route
  constants, and the fictional scenario constants.
- `tests/helpers/http-app.mjs` and `tests/helpers/property.mjs` — the HTTP
  and seeded-property harnesses.
- `apps/api/test/helpers.mjs` — the existing frozen-clock HTTP harness used
  by the suites (`withApi`, `TOKENS`, `FIXTURE`).

A green test says nothing about a live n8n instance, a delivered alert, a
real operator or a sent email; those remain human-gated.
