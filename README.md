# 360Web Lead Engine

Self-hosted n8n starter kit for 360 Web Solutions / Launch & Own. Discover West Michigan businesses through Google Places, research verified registration rows, score website opportunities, and prepare manually approved Gmail drafts. No workflow sends email.

## Quick start

1. Import `workflows/00-demo.json` using n8n's workflow menu → Import from File. Run manually: three fictional rows, one $299 candidate and two holds. No credentials.
2. Create a private Google spreadsheet with tabs Intake, Leads and Sources. Paste headers from the corresponding CSV files in templates. Format registered_date as plain text YYYY-MM-DD.
3. Configure Google Sheets OAuth2 in n8n and enable the Sheets/Drive APIs as appropriate. Replace REPLACE_WITH_SPREADSHEET_ID in each Sheets node, select the credential and correct tab; refresh mappings.
4. Create a Tavily HTTP Header Auth credential: Authorization = Bearer YOUR_TAVILY_KEY. Select it in the Tavily research node in 02. Create a Google Places HTTP Header Auth credential: X-Goog-Api-Key = YOUR_PLACES_KEY, and select it in the Places text search node in 01. In Google Cloud, restrict that key to Places API (New) and the VPS IP, and set the Places API (New) requests-per-day quota to about 30 (see [Places discovery](docs/contracts/PLACES-DISCOVERY.md)). Keep keys out of Git.
5. Import 01-discovery, 02-research, 04-requalify and optionally 03-gmail-draft. In 02, set the Ollama internal URL (example http://ollama:11434/api/chat) and installed model (example llama3.1:8b). Keep Ollama private, on a reachable internal Docker network.
6. Run discovery manually. Review Sources and enter five verified registration rows in Intake. Run research manually, then rerun to test deduplication. Review Leads and edit verification fields there. Run 04 to requalify.
7. Only after validation activate/publish 01 and 02, scheduled daily at 6 and 7 AM America/Detroit. Keep executions serial. 03 and 04 are manual.

## V2 direction (docs-first)

V2 evolves this starter kit into an independently deployable, API-first
prospect-to-website-to-customer platform. The website comes first: a verified
owner can claim the actual generated site for free, download its ZIP, and launch
it independently or through Launch & Own. Optional guided and done-for-you
launches, plus growth services, are separate. Pricing is configuration, not
scoring.

This section describes the direction; **the V1 workflows, scoring, approvals and
commands below remain the shipped behavior** until a component is explicitly
migrated. Existing-site leads still hold in V1; redesign is a separate, separately
reviewed segment.

Start with [`docs/`](docs/README.md), then the
[V2 architecture](docs/architecture/V2-ARCHITECTURE.md),
[ownership boundaries](docs/architecture/OWNERSHIP-BOUNDARIES.md), and
[lifecycle and review gates](docs/architecture/LIFECYCLE-AND-REVIEW-GATES.md).
Agent instructions are in [`AGENTS.md`](AGENTS.md).

## V2 M1 lead platform

[`apps/api`](apps/api/README.md) and [`apps/dashboard`](apps/dashboard/README.md)
are plain Node processes with a SQLite store ([ADR 0006](docs/adr/0006-vps-node-sqlite-stack.md)):
the workspace-scoped lead store, the authenticated idempotent ingestion
endpoint `02-research` posts to, and server-rendered operator queues where a
lead is qualified or suppressed with an audit row. Configure them from
[`.env.example`](.env.example); keys and tokens live only in the environment
and in n8n credentials. Run `npm --prefix apps/api test` and
`npm --prefix apps/dashboard test`. The Sheets path stays the system of record
until the reviewed cutover in the
[ingestion contract](docs/contracts/N8N-INGESTION-AND-CUTOVER.md).

## V2 M3 preview, engagement and outreach

The M3 streams are wired into `apps/preview`, `apps/api`, `apps/dashboard` and
the two n8n workflows. The runtime index — every router, config knob, lazy
schema or migration, test suite and the surfaces that do not apply — is
[docs/architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md](docs/architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md).

- Preview links and safety: [contract](docs/contracts/PREVIEW-LINKS-AND-SAFETY.md),
  [`apps/preview/src/apps-preview/README.md`](apps/preview/src/apps-preview/README.md),
  issuance [`apps/api/src/implement-preview/link-routes.mjs`](apps/api/src/implement-preview/link-routes.mjs).
- Origin separation and sandbox: [contract](docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md),
  [`apps/preview/src/implement-origin/README.md`](apps/preview/src/implement-origin/README.md)
  (reference flow, not a second mount).
- Preview activity events: [contract](docs/contracts/PREVIEW-ACTIVITY-EVENTS.md),
  origin writer [`apps/preview/src/implement-preview/activity.mjs`](apps/preview/src/implement-preview/activity.mjs),
  API routes [`apps/api/src/implement-preview/README.md`](apps/api/src/implement-preview/README.md).
- Notifications and follow-up: [contract](docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md),
  [`apps/api/src/implement-notifications/README.md`](apps/api/src/implement-notifications/README.md),
  dashboard [`apps/dashboard/src/implement-notifications/README.md`](apps/dashboard/src/implement-notifications/README.md),
  workflow [`workflows/05-notify-operator.json`](workflows/05-notify-operator.json).
- Outreach and follow-up drafts: [contract](docs/contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md),
  [`apps/api/src/implement-outreach/README.md`](apps/api/src/implement-outreach/README.md),
  workflow [`workflows/03-gmail-draft.json`](workflows/03-gmail-draft.json).

Run `npm --prefix apps/api test`, `npm --prefix apps/preview test`,
`npm --prefix apps/dashboard test`, and `node tests/m3-acceptance-check.mjs`
for the milestone suites. Both workflows stay inactive and draft-only; a human
reads every draft and sends it manually.
## V2 M2 website generation and artifacts
The M2 streams are wired into `apps/api` and the dashboard: verified business
facts and licensed assets, the landscaping / cleaning / auto-detailing
renderer with a configurable copy/model adapter (Ollama on the VPS private
network by default), portable static export, the isolated QA and ZIP safety
job, immutable artifact versions in the private artifact directory, and the
G3 approve / reject / regenerate gate. The runtime index — every router,
config knob, migration or lazy schema, test suite and the surfaces that do not
apply — is
[docs/architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md](docs/architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md).
- Renderer: [contract](docs/contracts/SITE-TEMPLATES-AND-RENDERER.md),
  [`apps/api/src/implement-renderer/README.md`](apps/api/src/implement-renderer/README.md),
  templates [`templates/sites/`](templates/sites/).
- Verified facts and assets: [contract](docs/contracts/BUSINESS-FACTS-AND-ASSETS.md),
  [`apps/api/src/implement-verified/README.md`](apps/api/src/implement-verified/README.md),
  [`migrations/0004_business_facts_and_assets.sql`](migrations/0004_business_facts_and_assets.sql).
- Portable export: [contract](docs/contracts/PORTABLE-SITE-EXPORT.md),
  [`apps/api/src/implement-portable/README.md`](apps/api/src/implement-portable/README.md).
- QA and ZIP safety: [contract](docs/contracts/SITE-QA-AND-ZIP-SAFETY.md),
  [`apps/api/src/implement-qa/README.md`](apps/api/src/implement-qa/README.md).
- Immutable versions: [contract](docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md),
  [`apps/api/src/implement-immutable/README.md`](apps/api/src/implement-immutable/README.md),
  [`migrations/0005_artifact_versions.sql`](migrations/0005_artifact_versions.sql).
- G3 operator gate: [contract](docs/contracts/GENERATION-APPROVAL.md),
  [`apps/api/src/g3-approve/README.md`](apps/api/src/g3-approve/README.md),
  dashboard [`apps/dashboard/src/g3-approve/README.md`](apps/dashboard/src/g3-approve/README.md).
Run `npm --prefix apps/api test`, `npm --prefix apps/dashboard test` and
`node tests/m2-acceptance-check.mjs` for the milestone suites. `createApp`
wires the isolated QA job (sandbox Chromium) as the renderer's default
`config.qaWorker`; with no Chromium on the host (or `QA_CHROMIUM_PATH` unset
and none found) every render fails closed as `qa_failed`.

## V2 M4 claim and L&O handoff

The M4 streams are wired into `apps/api`, the preview origin and the claim
origin (`apps/claim`), where the owner signs in with the emailed link and code
and gets the claim page: see
[docs/architecture/CLAIM-ORIGIN.md](docs/architecture/CLAIM-ORIGIN.md). The runtime index — every router, config knob, migration or lazy schema, test
suite and the surfaces that do not apply — is
[docs/architecture/M4-CLAIM-AND-LO-SURFACES.md](docs/architecture/M4-CLAIM-AND-LO-SURFACES.md).

- Claim CTA and offers: [contract](docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md),
  [`apps/api/src/serve-claim/README.md`](apps/api/src/serve-claim/README.md),
  claim origin [`apps/claim/README.md`](apps/claim/README.md).
- Owner verification and binding: [contract](docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md),
  [`apps/api/src/implement-owner/README.md`](apps/api/src/implement-owner/README.md),
  [`migrations/0002_owner_verification_claim_binding.sql`](migrations/0002_owner_verification_claim_binding.sql).
- Direct ZIP download and rights: [contract](docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md),
  [`apps/api/src/implement-direct/README.md`](apps/api/src/implement-direct/README.md).
- Versioned claim exchange: [contract](docs/contracts/VERSIONED-CLAIM-EXCHANGE.md),
  [`apps/api/src/implement-versioned/README.md`](apps/api/src/implement-versioned/README.md).
- L&O adapter and manual fallback: [contract](docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md),
  [`apps/api/src/implement-l/README.md`](apps/api/src/implement-l/README.md).
- Consented lifecycle events: [contract](docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md),
  [`apps/api/src/implement-consented/README.md`](apps/api/src/implement-consented/README.md).
- Preview bytes and the M3 serve surface the claim must match:
  [`apps/preview/src/apps-preview/README.md`](apps/preview/src/apps-preview/README.md).

Run `npm --prefix apps/api test`, `npm --prefix apps/preview test`,
`npm --prefix apps/dashboard test` (regression only; M4 adds no dashboard
surface), and `node tests/m4-acceptance-check.mjs` for the milestone suites.

## V2 M5 revenue conversion and measured pilot

The M5 streams are wired into `apps/api` and `apps/dashboard`: guided/done-for-you
requests and consultations, the manual order/payment/fulfilment tracks over the
append-only price history, the funnel views over the live SQLite store, and the
unit-economics cost and revenue report with observed and estimate lines kept
apart. The runtime index — every router, config knob, migration or lazy schema,
test suite and the surfaces that do not apply — is
[docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md](docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md).

- Guided requests, consultations and manual order tracks:
  [contract](docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md),
  [`apps/api/src/implement-guided/guided.mjs`](apps/api/src/implement-guided/guided.mjs),
  [`apps/api/src/implement-manual/README.md`](apps/api/src/implement-manual/README.md),
  [`migrations/0003_guided_service_intent.sql`](migrations/0003_guided_service_intent.sql).
- Funnel views: [contract](docs/contracts/FUNNEL-METRICS.md),
  [`apps/api/src/funnel-views/README.md`](apps/api/src/funnel-views/README.md),
  [`apps/dashboard/src/funnel-views/README.md`](apps/dashboard/src/funnel-views/README.md).
- Cost and revenue reporting: [contract](docs/contracts/UNIT-ECONOMICS.md),
  [`apps/api/src/implement-cost/README.md`](apps/api/src/implement-cost/README.md),
  [`apps/dashboard/src/implement-cost/README.md`](apps/dashboard/src/implement-cost/README.md).

Run `npm --prefix apps/api test`, `npm --prefix apps/dashboard test` and
`node tests/m5-acceptance-check.mjs` for the milestone suites. There is no
checkout, card or provider surface, and a paid order is reachable only through
a named-operator payment transaction.

## Workflows

| File | Purpose |
|---|---|
| 00-demo | Offline scoring demonstration |
| 01-discovery | Google Places Text Search by business type and town (≤ 30/day, ≤ 900/month); upsert candidate businesses by place id |
| 02-research | Research up to ten new Intake rows; advisory Ollama notes; upsert Leads. Also posts the same batch to the V2 API as a **dry run** for the pre-cutover V1 comparison; the Sheets upsert stays the write path |
| 03-gmail-draft | Create at most one approved draft; never send |
| 04-requalify | Recompute qualification for manually verified rows |

Discovery lists businesses from Google Places, not a government data feed. Sources do not automatically become registered businesses, and a missing website in Places is not proof of no website. Verify filing date and city using Michigan LARA (https://mibusinessregistry.lara.state.mi.us/), then populate Intake or use a permitted CSV export. Check automated access terms before scraping LLC Records (https://llcrecords.com/michigan/filed). Chamber ribbon cuttings may identify openings but a filing date is still required in this MVP. Do not ingest personal or registered-agent addresses or private contacts.

## Review and scoring

Required Intake fields: business_name, city, registered_date, source_url. City allowlist and 90-day window are in src/lead-rules.js. Name + city is a provisional dedupe key. A filing is not proof of operation. Set operating_verified=yes only after credible evidence, website_status to unknown/existing/not_found_after_review, contact_verified=yes only for publicly advertised business contact channels. A missing search result is not proof of no website. Keep opt-outs in Intake AND Leads; do not delete suppression rows. Review sources before changing verification fields. Ollama notes are advisory only.

Score: +5 local, +15 age ≤30 days, +30 website not found after review, +20 operating, +15 verified contact, +15 service industry, −40 existing site. Hold when verification incomplete, website exists or opt-out. Eligible scores ≥80 suggest $299, ≥60 $99, ≥40 free DIY. Suggestions are heuristic; choose package based on actual customer needs.

Research does not overwrite existing Leads. Edit verification in Leads and run 04 for needs_review rows. Requalify only updates scoring/draft columns. Manually review other statuses when facts change.

## Gmail and compliance

Configure Gmail OAuth2, select it in Create Gmail draft. Review recipient and edit subject/body; replace [INSERT VALID BUSINESS POSTAL ADDRESS] with a valid business postal address; retain unsubscribe instructions; set status=approved. Workflow 03 checks suppression and creates at most one draft per manual execution. Review in Gmail and send manually only if appropriate. Track contacted/converted/opted_out manually. If Gmail succeeds but Sheets update fails, check Gmail before retrying to prevent duplicate drafts. No automatic contact-form submissions. Use publicly advertised business contact channels and comply with applicable law including CAN-SPAM (https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business).

## Sheets mappings and operations

Sources append/update by source_id; Leads append/update by lead_id. Requalify update only lead_id,score,offer,status,draft_subject,draft_body. Gmail update only lead_id,status,draft_id. Confirm partial writes do not blank other fields. Prefer raw values; formula-like text is escaped by Code nodes. Keep Sheets, credentials and live prospect records private. Default schedule makes up to 10 Tavily basic search requests/day (~300 per 30 days) and up to 30 Google Places requests/day, capped at 900 a month to stay inside Google's 1,000 free Text Search Enterprise events; verify quotas. No paid CRM or AI API required to test.

## Version control and validation

Run `node tests/check.mjs`, `node tests/discovery-check.mjs`, `node tests/docs-check.mjs`, `node tests/fixtures-check.mjs`, `node tests/handoff-check.mjs`, `node tests/mock-adapter-check.mjs`, `node tests/lead-store-check.mjs`, `node tests/public-contact-check.mjs`, `node tests/ingestion-check.mjs`, `node tests/lead-query-check.mjs`, `node tests/approval-check.mjs`, `node tests/preview-links-check.mjs`, `node tests/origin-separation-check.mjs`, `node tests/preview-activity-check.mjs`, `node tests/notifications-check.mjs`, `node tests/outreach-check.mjs`, `node tests/orders-check.mjs`, `node tests/funnel-check.mjs`, `node tests/economics-check.mjs`, `node tests/claim-cta-check.mjs`, `node tests/owner-verification-check.mjs`, `node tests/direct-download-check.mjs`, `node tests/claim-exchange-check.mjs`, `node tests/lo-import-check.mjs`, `node tests/lifecycle-events-check.mjs`, `node tests/m3-acceptance-check.mjs`, `node tests/m4-acceptance-check.mjs`, `node tests/m5-acceptance-check.mjs`, `node tests/render-check.mjs`, `node tests/facts-check.mjs`, `node tests/export-check.mjs`, `node tests/qa-check.mjs`, `node tests/artifact-check.mjs` and `node tests/m2-acceptance-check.mjs`. Workflows are inactive by default. Tests cover graph edges, Code syntax, scoring, the offline demo, the frozen scoring fixture (see the [V1 baseline inventory](docs/contracts/V1-BASELINE-INVENTORY.md)), the frozen claim-bundle fixture (see the [site bundle and claim handoff contract](docs/contracts/SITE-BUNDLE-AND-CLAIM-HANDOFF.md) and the [artifact and claim records contract](docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md), which the offline mock L&O adapter exercises end to end), and the frozen lead-store fixture (see the [lead store and lifecycle contract](docs/contracts/LEAD-STORE-AND-LIFECYCLE.md), rehearsed offline against SQLite), and the frozen contact-boundary fixture (see the [public contact verification and suppression contract](docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)), and the frozen n8n-ingestion fixture (see the [n8n ingestion and cutover contract](docs/contracts/N8N-INGESTION-AND-CUTOVER.md), which rehearses the idempotent ingestion decision table and the dry-run V1 comparison offline), and the frozen lead-query fixture (see the [lead query and operator views contract](docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md), rehearsed offline against SQLite on top of the frozen lead-store schema), and the frozen generation-approval fixture (see the [generation approval contract](docs/contracts/GENERATION-APPROVAL.md), which rehearses the G3 approve/reject/regenerate decision table, the derived outreach eligibility that keeps rejected output un-contactable, and the retry cap and generation budget offline), and the frozen preview-links fixture (see the [preview links and safety contract](docs/contracts/PREVIEW-LINKS-AND-SAFETY.md), which rehearses opaque per-prospect link issuance and supersession, the fail-closed resolution that makes every revoked, expired, unknown or suppressed link answer with one indistinguishable safe failure, and the serve-time unofficial banner with noindex/noarchive and no-store chrome offline), and the frozen origin-separation fixture (see the [origin separation and serve sandbox contract](docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md), which rehearses the untrusted preview origin's byte-frozen sandbox CSP and composed response-header policy, manifest-gated asset paths, the cookie/session/projection boundaries that keep no auth cookie or secret shared across origins, and the preview/claim chrome separation that keeps exported files free of outreach tracking offline), and the frozen preview-activity fixture (see the [preview activity events contract](docs/contracts/PREVIEW-ACTIVITY-EVENTS.md), which replays a fictional request log into the closed event vocabulary with deterministic ids so repeat events dedupe, drops the scanner, burst and retry shapes a human never makes, refuses event records that carry any field beyond the minimize-data allowlist, carries the transparent activity notice through all three contracts' serve checks, and rehearses that a raw visit never notifies and no event ever confirms identity offline), and the frozen notifications fixture (see the [engagement notifications and follow-up contract](docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md), which replays the frozen event stream into qualifying-only notifications with deterministic one-per-event ids, dedupes repeated triggers end to end, absorbs machine-paced repeats inside the per-lead cooldown while human-paced and claim types always notify, paces workspace handoffs at ten per rolling hour without ever dropping one, orders the follow-up queue by the frozen priority tiers without gating anything, refuses a follow-up draft on any suppression row before engagement is even judged, and proves the n8n handoff payload structurally cannot address a prospect offline), and the frozen outreach fixture (see the [outreach drafts and compliance contract](docs/contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md), which rehearses the preserved V1 one-draft-per-execution guard, the draft-only Gmail node and the duplicate-draft guard against the shipped workflow file itself, refuses every first-outreach and follow-up preparation on the frozen opt-out row before any other judgment and proves the verdict order load-bearing, re-reads suppression again at G4 while reproducing the seed's own approval record, holds the manually approved draft immutable so the words a human approved are the words that exist, and carries the accurate-sender, accurate-subject, postal-address and opt-out lines in every draft body with no send path in the rules module's surface at all offline), and the frozen claim-cta fixture (see the [claim CTA and tier offers contract](docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md), which rehearses the three-tier offer set at ADR 0003's own configured prices with the $0 free claim named and the introductory $299 disclosed against the ADR text itself, refuses every paywall, required-call and invented-gate step on the free route wherever they sit, keeps the assistance request a separate explicit act from the claim in both directions, and refuses any paid-tier preselection offline), and the frozen orders fixture (see the [service orders and paid tracking contract](docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md), which rehearses guided/done-for-you requests as intent-only records, consultation tracking on a closed status table, the three manual order/payment/fulfilment tracks with one recorded act per update, the mandatory acceptance gate that births the initial unpaid snapshot only against the workspace's own attributed price history, the append-only price history with per-order price-and-version attribution re-verified on the money path (a typed-in price is never born, never paid, never projected), the named-operator payment transaction as the only thing that can mark an order paid, its actual paid moment kept distinct from the operator's entry (the transition freezing the transaction's id and paid moment onto the snapshot, the projection reading those frozen facts only), the purchase projected from the paid moment only — reproducing the lifecycle events fixture's own canonical purchase root through that contract's own emission gate — and no checkout-shaped field, reference or export anywhere, offline), not actual n8n import, live credentials, live D1, a live Launch & Own exchange, or a live ingestion endpoint. Check n8n version compatibility and run in a sandbox before activating. Update embedded Code copies in 00, 02, 03, 04 alongside src/lead-rules.js. Export updated workflow JSON from n8n, remove credentials references and pinned execution data, then commit. Do not commit secrets or real lead data.

## Docs

- https://docs.n8n.io/workflows/export-import/
- https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/
- https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.googlesheets/
- https://docs.n8n.io/integrations/builtin/credentials/google/oauth-single-service/
- https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.gmail/
- https://docs.tavily.com/documentation/api-reference/endpoint/search
- https://developers.google.com/maps/documentation/places/web-service/text-search
- https://docs.ollama.com/api/chat
