# M3 preview, engagement and outreach surfaces

**Status:** Implemented wiring index. The contracts remain the source of
truth; this page names the runtime, config, lazy-schema and workflow surfaces
the M3 streams add or reuse, so every shared-index link resolves to the code
that runs it.

M3 is the preview hosting, engagement and outreach milestone. `apps/preview`
is the untrusted public origin; `apps/api` is the authenticated control plane;
`apps/dashboard` is the operator view; n8n stays the automation surface for
the notification handoff and the draft-only Gmail preparation. No M3 surface
adds a migration: the lead, suppression and lifecycle tables are the existing
[`migrations/0001_lead_store.sql`](../../migrations/0001_lead_store.sql), and
each feature slice provisions its own append-only tables idempotently on
registration.

## Wiring matrix

| M3 stream | Contract | Router and registration | App config | Lazy schema or migration | Tests and checks | Does not apply |
|---|---|---|---|---|---|---|
| A — preview links and safety | [preview links and safety](../contracts/PREVIEW-LINKS-AND-SAFETY.md) | [`apps/preview/src/apps-preview/preview-routes.mjs`](../../apps/preview/src/apps-preview/preview-routes.mjs), registered in [`apps/preview/src/server.mjs`](../../apps/preview/src/server.mjs); issuance [`apps/api/src/implement-preview/link-routes.mjs`](../../apps/api/src/implement-preview/link-routes.mjs), registered in [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs); frozen rules [`src/preview/preview-link-rules.mjs`](../../src/preview/preview-link-rules.mjs) | `PREVIEW_PROJECTION_FILE`, `PREVIEW_ARTIFACT_ROOT`, `PREVIEW_NOW`; issuance re-derives eligibility from `ARTIFACTS_DIR` (or the deployment's `config.previewLinkVersion` seam) | [`apps/api/src/implement-preview/schema.mjs`](../../apps/api/src/implement-preview/schema.mjs) — idempotent link, attribution, revocation, event and request tables; no migration file | [`apps/preview/test/apps-preview/`](../../apps/preview/test/apps-preview/), [`apps/preview/test/m3/`](../../apps/preview/test/m3/), [`apps/api/test/implement-preview/`](../../apps/api/test/implement-preview/), `node tests/preview-links-check.mjs` | no searchable directory, listing, search, feed, form, checkout or payment route exists; no dashboard surface; the claim chrome is not mounted on the preview origin |
| B — origin separation and serve sandbox | [origin separation](../contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) | shipped serve path is [`apps/preview/src/apps-preview/preview-routes.mjs`](../../apps/preview/src/apps-preview/preview-routes.mjs), which imports the frozen policy in [`src/origin/origin-separation-rules.mjs`](../../src/origin/origin-separation-rules.mjs) and the projection reader [`apps/preview/src/apps-preview/projection.mjs`](../../apps/preview/src/apps-preview/projection.mjs); [`apps/preview/src/implement-origin/README.md`](../../apps/preview/src/implement-origin/README.md) is the capability/reference flow — **not mounted** as a second HTTP implementation | the preview knobs above; the API's projection publisher reads [`apps/api/src/implement-origin/projection.mjs`](../../apps/api/src/implement-origin/projection.mjs) and its environment boundary | none — the origin reads a hash-only projection and the private artifact root | [`apps/preview/test/implement-origin/`](../../apps/preview/test/implement-origin/), [`apps/api/test/implement-origin/`](../../apps/api/test/implement-origin/), `node tests/origin-separation-check.mjs` | no auth cookie or secret shared with the admin, API or claim origins; no claim control, anchor or handler on the preview origin; exported files carry no outreach tracking |
| C — preview activity events | [preview activity events](../contracts/PREVIEW-ACTIVITY-EVENTS.md) | origin writer [`apps/preview/src/implement-preview/activity.mjs`](../../apps/preview/src/implement-preview/activity.mjs), called by the serve path; API routes [`apps/api/src/implement-preview/routes.mjs`](../../apps/api/src/implement-preview/routes.mjs), registered in `server.mjs`; out-of-band collector [`apps/api/src/implement-preview/collector.mjs`](../../apps/api/src/implement-preview/collector.mjs) | `PREVIEW_ACTIVITY_LOG_DIR` on the origin; the collector's API origin and `ingest` bearer token on the control plane | [`apps/api/src/implement-preview/schema.mjs`](../../apps/api/src/implement-preview/schema.mjs) — idempotent event, request and attribution tables; no migration file | [`apps/preview/test/implement-preview/`](../../apps/preview/test/implement-preview/), [`apps/api/test/implement-preview/`](../../apps/api/test/implement-preview/), [`apps/api/test/m3/`](../../apps/api/test/m3/), `node tests/preview-activity-check.mjs` | no dashboard page and no API call from the origin: the collector runs out-of-band on the control plane; no event ever confirms identity |
| D — engagement notifications and follow-up queue | [notifications and follow-up](../contracts/NOTIFICATIONS-AND-FOLLOW-UP.md) | API routes [`apps/api/src/implement-notifications/routes.mjs`](../../apps/api/src/implement-notifications/routes.mjs), registered in `server.mjs`; notification decisions [`apps/api/src/implement-notifications/notifications.mjs`](../../apps/api/src/implement-notifications/notifications.mjs) called from activity ingestion; dashboard [`apps/dashboard/src/implement-notifications/follow-up-queue.mjs`](../../apps/dashboard/src/implement-notifications/follow-up-queue.mjs), mounted at `GET /follow-up` and `GET /?queue=follow_up`; n8n [`workflows/05-notify-operator.json`](../../workflows/05-notify-operator.json) | `config.notifications.dashboardUrlTemplate` (or `dashboardUrlTemplate`; the `.invalid` example until a deploy records its own) and `handoffLeaseMs`; dashboard `API_ORIGIN`, `API_TOKEN`, `DASHBOARD_USER`, `DASHBOARD_PASSWORD` | [`apps/api/src/implement-notifications/notifications.mjs`](../../apps/api/src/implement-notifications/notifications.mjs) — idempotent notification, offer and handoff tables; no migration file | [`apps/api/test/implement-notifications/`](../../apps/api/test/implement-notifications/), [`apps/dashboard/test/implement-notifications/`](../../apps/dashboard/test/implement-notifications/), [`apps/dashboard/test/m3/`](../../apps/dashboard/test/m3/), `node tests/notifications-check.mjs` | no send, no prospect address in the handoff, no automatic workflow activation; the mention is operator-only and points at the authenticated dashboard |
| E — outreach and follow-up drafts | [outreach drafts and compliance](../contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md) | API routes [`apps/api/src/implement-outreach/routes.mjs`](../../apps/api/src/implement-outreach/routes.mjs), registered in `server.mjs`; draft-only workflow [`workflows/03-gmail-draft.json`](../../workflows/03-gmail-draft.json); frozen rules [`src/outreach/outreach-rules.mjs`](../../src/outreach/outreach-rules.mjs) | `SENDER_BUSINESS_NAME` and `SENDER_POSTAL_ADDRESS` → `config.sender`; the workflow's own admin Header Auth credential (never in JSON) | [`apps/api/src/implement-outreach/schema.mjs`](../../apps/api/src/implement-outreach/schema.mjs) — idempotent append-only draft snapshots; no migration file | [`apps/api/test/implement-outreach/`](../../apps/api/test/implement-outreach/), [`apps/api/test/m3/`](../../apps/api/test/m3/), `node tests/outreach-check.mjs` | no send path in the API or rules; one draft per manual execution; Gmail stays draft-create-only and a human sends; no bulk send |

## Mount proof

The wiring stream adds the registration calls once, in the shipped entry
points. The exact seams are:

- [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs):
  `registerPreviewLinkRoutes` (preview issuance), `registerPreviewActivityRoutes`
  (origin log ingest and event reads), `registerNotificationRoutes` (notification
  records and paced handoffs) and `registerOutreachRoutes` (draft preparation and
  G4) run inside `createApp`, after the SQLite store is open and after the shared
  `add`, `scoped` and `withJson` edge helpers exist. The lead read routes receive
  the activity store's read seam, so `engagement_score` and `follow_up_tier` are
  derived from the same deduped events.
- [`apps/preview/src/server.mjs`](../../apps/preview/src/server.mjs): calls
  `registerPreviewRoutes({ router, config })` when the preview block is present.
  The serve path calls `appendActivityLog` for each token-bearing request, so the
  control-plane collector can ship the bounded window. `/robots.txt`, the `/p`
  family and the one safe failure are the only response shapes.
- [`apps/dashboard/src/server.mjs`](../../apps/dashboard/src/server.mjs):
  `registerFollowUpQueueRoutes({ add, api })` mounts the `/follow-up` deep link;
  the shared `/` route renders the same view for `?queue=follow_up`. Both use the
  dashboard's existing HTTP client, never an import of API code.

`apps/api/src/implement-preview/store.mjs` is the one producer of the activity
read model (`storedEvents`, `engagementScore`, `followUpPriority`); the lead
query contract's additive exposure reads it rather than maintaining a second
score. Notification decisions read the same events after they are stored, and a
replay of the same log re-decides nothing because the event and notification
ids are deterministic.

## Tests and CI

- API acceptance: [`apps/api/test/m3/`](../../apps/api/test/m3/) runs inside
  `npm --prefix apps/api test` together with the feature slices under
  [`apps/api/test/implement-preview/`](../../apps/api/test/implement-preview/),
  [`apps/api/test/implement-notifications/`](../../apps/api/test/implement-notifications/)
  and [`apps/api/test/implement-outreach/`](../../apps/api/test/implement-outreach/).
- Preview acceptance: [`apps/preview/test/m3/`](../../apps/preview/test/m3/) runs
  inside `npm --prefix apps/preview test` and through
  [`tests/m3-acceptance-check.mjs`](../../tests/m3-acceptance-check.mjs), because
  the milestone command does not call `apps/preview` directly.
- Dashboard acceptance: [`apps/dashboard/test/m3/`](../../apps/dashboard/test/m3/)
  runs inside `npm --prefix apps/dashboard test`.
- Offline contract checks: `preview-links-check`, `origin-separation-check`,
  `preview-activity-check`, `notifications-check`, `outreach-check` and the M3
  acceptance check.
- CI entry point: [`.github/workflows/validate.yml`](../../.github/workflows/validate.yml)
  runs the offline checks including `node tests/m3-acceptance-check.mjs`, and
  [`.github/workflows/apps.yml`](../../.github/workflows/apps.yml) runs the API,
  preview and dashboard suites.

## Surfaces that do not apply

- **`migrations/`** — M3 adds no migration file. The lead, suppression and
  lifecycle tables are the existing `0001`; the preview-link/activity, notification
  and outreach tables are created idempotently by their slices.
- **A searchable preview directory** — not applicable and forbidden. The origin
  exposes `/robots.txt`, the manifest-gated `/p/{token}` family and one safe
  failure only; there is no index, sitemap, feed or enumeration route.
- **Claim control or payment on the preview origin** — not applicable and
  forbidden; the preview origin serves no claim, form, checkout or payment route.
- **The reference origin flow** — [`apps/preview/src/implement-origin/`](../../apps/preview/src/implement-origin/README.md)
  is a frozen capability/response reference exercised by its own suite; the
  shipped server mounts the `apps-preview` serve path, not a second competing
  implementation.
- **Sending, publishing or deploying** — not applicable. The Gmail workflow is
  draft-create-only, both n8n workflows are inactive, and notification handoffs
  address the operator channel only. Those remain human gates (G4/G6/G7).
