# Contracts

This directory holds the V1 baseline inventory and, as V2 introduces them, the
versioned contracts and examples that modules and products exchange.

- [V1 baseline inventory](V1-BASELINE-INVENTORY.md) — every shipped workflow,
  sheet, scoring rule and test, plus the fixture freeze policy
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — the
  Lead Engine ↔ Launch & Own contract: supported ZIP shape, file/size/security
  limits, out-of-band manifest and shared bundle digest, claim ticket exchange
  and lifecycle (`schema_version: 1`, signed off 2026-12-12)
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the
  provider-independent records Lead Engine owns, the launch-provider adapter
  port, and the mock L&O adapter that runs the port offline against the
  shared fixture (`schema_version: 1`, signed off 2026-12-12)
- [Lead store and lifecycle](LEAD-STORE-AND-LIFECYCLE.md) — the
  workspace-scoped SQLite lead store ([ADR 0006](../adr/0006-vps-node-sqlite-stack.md)):
  tables, the V1 column/state map, the
  provisional-key dedupe boundary, suppression, append-only evidence and
  lifecycle audit, and the seeded transition rules, frozen by
  `node tests/lead-store-check.mjs` (`schema_version: 1`, signed off at G1
  2026-12-12)
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the ingestion boundary for contact evidence: publicly advertised business
  channels only, personal or registered-agent data refused fail-closed, a
  filing never a contact source, and the V1 verification and opt-out checks
  preserved (`schema_version: 1`, signed off at G1 2026-12-12)
- [n8n ingestion and cutover](N8N-INGESTION-AND-CUTOVER.md) — the
  authenticated, idempotent ingestion endpoint the V1 research chain posts
  to instead of the `Leads` sheet, the dry-run V1 comparison that must pass
  before that write path flips, and the per-workflow adaptation plan
  (`schema_version: 1`, signed off at G1 2026-12-12)
- [Lead query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md) — the
  operator-facing read model over the lead store: workspace-scoped
  search, filters, sorts and pages; the two-score payload with
  `engagement_score` reserved `null` until the M3 engagement contract;
  lead detail with evidence, timeline and allowed transitions; review
  queues; rule-first manual qualification; and per-lead batches, frozen by
  `node tests/lead-query-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Generation approval](GENERATION-APPROVAL.md) — the human G3 gate between
  a QA-passed preview and outreach eligibility: the approve/reject/
  regenerate/revoke decision table, the derived eligibility that makes
  rejected output un-contactable by construction, and regeneration bounded
  by a 5-attempt cap and a $5.00 per-lead budget, frozen by
  `node tests/approval-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) — the first M3
  bullet: opaque high-entropy per-prospect preview links with the token
  stored only as a SHA-256, expiry and append-only revocation with one
  live link per prospect, no searchable directory behind disallowed
  robots, noindex/noarchive and no-store serve-time chrome, the unofficial
  banner for unsolicited concepts, and no active business forms,
  payments, or impersonation — every resolution refusal answers with one
  indistinguishable safe failure, frozen by
  `node tests/preview-links-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  — the second M3 bullet: the untrusted preview origin split from the
  authenticated admin/API/claim origins, a byte-frozen serve-sandbox
  CSP (opaque-origin sandbox, no connect-src, no forms, no embedding)
  on every response, manifest-gated asset paths, restricted network
  capabilities over a one-way resolution projection, Host-only
  authenticated cookies with cross-refused session kinds and no secret
  serving two origins, and preview/claim chrome served separately so
  exported files carry no outreach tracking — frozen by
  `node tests/origin-separation-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — the third M3
  bullet: the closed event vocabulary (raw visit unverified, likely
  human interaction, return visit, pricing view, assistance request,
  consultation request, claim started/completed), the minimize-data
  record allowlist with deterministic replay-stable event ids, the
  scanner/bot and burst/retry filters, the transparent serve-time
  activity notice, and the structural never-identity invariant — a
  link visit never confirms identity and a raw visit never notifies —
  frozen by `node tests/preview-activity-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Engagement notifications and follow-up](NOTIFICATIONS-AND-FOLLOW-UP.md)
  — the fourth M3 bullet: notifications via n8n for meaningful
  engagement and explicit intent only (the qualifying set is the
  activity contract's Notifies column, imported so the two cannot
  drift), the minimize-data notification record with deterministic
  one-per-event ids, per-event trigger dedupe on top of the upstream
  determinism, a 60-minute per-lead cooldown that absorbs only
  machine-paced repetition while human-paced and claim types always
  notify, 10-per-hour workspace delivery pacing that waits and never
  drops, the follow-up priority tiers that order operator attention
  without gating anything, follow-up draft eligibility that refuses
  fail-closed on any suppression row, and the n8n handoff payload
  that structurally cannot address a prospect — frozen by
  `node tests/notifications-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Outreach drafts and compliance](OUTREACH-DRAFTS-AND-COMPLIANCE.md)
  — the fifth M3 bullet: the outreach draft record and its
  minimize-data allowlist, suppression re-read fail-closed at every
  preparation and follow-up and again at G4, the one-live-draft guard
  and the duplicate-draft guard preserved from V1, the manually
  approved Gmail draft preserved immutable — any change is a new
  draft through its own gates, never an edit in place — the accurate
  sender and subject rules, the valid business postal address and
  opt-out line every body must carry, and no automated bulk send in
  the MVP: one draft per manual execution, no send path in the
  module's frozen surface at all — frozen by
  `node tests/outreach-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the
  first M4 bullet: the claim CTA offers all three tiers at configured
  prices — the $0 free claim naming the ZIP with no payment and no
  call, the $99 guided launch, the $299 introductory professional
  launch with its $399 standard price disclosed — every tier includes
  the site so no paid tier can hold it hostage, the free route may
  demand only verification, choice and download (a payment step is a
  paywall and a call or consultation step is a required call,
  wherever they sit), and the assistance request is a separate
  explicit act: its own control, its own minimize-data record, never a
  route step, never bundled with the claim in either direction, and a
  paid tier is never preselected — frozen by
  `node tests/claim-cta-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Owner verification and claim binding](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
  — the second M4 bullet: control of an authorized business contact
  channel verified by an email challenge to the lead's verified public
  email, with a named human's manual review for the ambiguous cases
  — ambiguity routes to review, never around verification — no link
  alone grants ownership (the two-method vocabulary is closed, the
  never-identity invariant is imported, and the authorization
  refuses without a passing record in the workspace's own log), and
  the claim is idempotent, bound to workspace, claimant and immutable
  artifact version: the same binding replays to the same claim, a
  tampered digest under the same artifact id refuses, and a newer
  version is its own claim — frozen by
  `node tests/owner-verification-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Direct ZIP download, rights and ownership portability](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)
  — the third M4 bullet: the verified owner downloads the exact ZIP
  directly from Lead Engine, authorized by the workspace's own claim
  record alone — no link, session or portal substitutes for the
  record — the delivery serves the stored deterministic `bundle.zip`
  unchanged and is repeatable, never consumed; the download comes
  with documented rights and asset license (the serve-time rights
  notice with its frozen markers, and the rights pass-through the
  storage contract's own in-ZIP `LICENSES.txt` carries); forces no
  account and no provider; and the "Open in Launch & Own" offer is
  two modes, never required, with the manual upload fallback named
  whenever the automated handoff is unavailable — frozen by
  `node tests/direct-download-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Versioned claim exchange](VERSIONED-CLAIM-EXCHANGE.md) — the
  fourth M4 bullet: the server-to-server half of the optional L&O
  handoff — a short-lived (≤ 60 s) single-use opaque claim-exchange
  token redeemed at Lead Engine's two frozen POST-only bridge routes,
  bound to one audience and one workspace tenant, resolving the
  private artifact from the workspace's own claim record (a
  client-supplied artifact id is cross-checked, never an address),
  delivering the manifest and digests re-verified on both sides,
  consumed exactly once with retry-safe idempotent re-delivery
  inside the token's life and replay refusal after it, refusing
  revoked and expired claims at both counters — and no URL fetch, no
  query-string secrets, no PII in the sealed shapes, and the
  exchange authorizes a delivery only, never a deployment — frozen
  by `node tests/claim-exchange-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [L&O import path, private preview and publication gates](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md)
  — the fifth M4 bullet: the L&O side of the optional handoff — one
  existing ZIP security/import path with exactly two doors (the
  consumed exchange delivery and the owner's manual upload), never a
  trusted lane or a third door; content preservation, one content
  identity delivered, staged, previewed and approved — the imported
  bytes must be the delivered bytes; the private preview as a gate
  and a binding, never a public anything; separate provider OAuth,
  the owner's own accounts connected explicitly at L&O with no
  account field able to ride any shape; explicit publication
  approval at G6 binding the previewed content; and no automatic repo
  creation, deployment or account access, with the ZIP
  download/manual upload remaining the fallback through the same
  door — frozen by `node tests/lo-import-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Consented lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md) — the
  sixth M4 bullet: the proposed minimal consented lifecycle event
  vocabulary — `claim.completed`, `site.imported`,
  `onboarding.started`, `assistance.requested`, `launch.approved`,
  `site.published`, `service.purchased` — each type riding its own
  side's credential only, projected only from the owning contracts'
  own explicit-act records, carrying referrals only (no provider
  credentials, no channels, no prices, no urls, by absence from the
  frozen allowlists), with deterministic natural-key ids, a
  POST-only authenticated signed delivery over one canonical byte
  formula, a 600-second replay window, and an idempotent
  first-acceptance ledger — mock initially, actual L&O support is
  open point 1 at sign-off — frozen by
  `node tests/lifecycle-events-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Service orders and paid tracking](SERVICE-ORDERS-AND-PAID-TRACKING.md)
  — the first M5 bullet: guided/done-for-you requests as intent-only
  records, consultation tracking on a closed status table with
  append-only snapshots, the three manual
  order/payment/fulfilment status tracks with one recorded act per
  update, the mandatory acceptance gate that births the initial
  unpaid snapshot only against the workspace's own attributed price
  history, the append-only price history with per-order
  price-and-version attribution bound to the order's own workspace
  and re-verified on the money path (a typed-in price is never born,
  never paid, never projected), the named-operator payment
  transaction as the only thing that can mark an order paid, its
  actual paid moment kept distinct from the operator's entry (the
  transition freezing the transaction's id and paid moment onto the
  snapshot, and the projection reading those frozen facts only — a
  substituted transaction, or a doctored copy under the frozen id
  with a shifted moment, cannot move the reported paid instant), and
  the purchase projected from the paid moment only — the events
  contract's own root, cross-validated through its own emission gate
  — with no checkout-shaped field, reference or export anywhere: paid
  checkout integration only after owner approval — frozen by
  `node tests/orders-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Funnel metrics](FUNNEL-METRICS.md) — the third M5 bullet: the nine stage
  names (`discovered → qualified → generated → approved → contacted → engaged
  → claimed → imported → published`) with `paid_assistance` as a parallel
  branch, the cohort denominator and floored integer part-per-million ratios,
  dedupe and distinct-order paid counts, per-source attribution and observed
  cost divisions, with no assumed conversion rate — frozen by
  `node tests/funnel-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Unit economics](UNIT-ECONOMICS.md) — the fourth M5 bullet: observed versus
  estimate record families for generation and outreach costs, support time,
  revenue, refunds and recurring attachment, the versioned assumption set, and
  the mixed contribution margin with its estimated component named — frozen by
  `node tests/economics-check.mjs` (`schema_version: 1`, revision 1)
- [Google Places discovery](PLACES-DISCOVERY.md) — the replacement for
  V1's Tavily news-search discovery in `01-discovery`: Google Places API
  (New) Text Search by business type and town across the same West
  Michigan areas, place-id dedupe into the `Sources` sheet, the no-website
  discovery priority, and the 30-a-day / 900-a-month request cap with its
  Cloud Console quota backstop, checked by
  `node tests/discovery-check.mjs` (accepted 2026-12-12)
- **M3 runtime surfaces** — the routers, app config knobs, lazy schema and
  test suites for every M3 contract are indexed in
  [M3 preview, engagement and outreach surfaces](../architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md).
  No M3 stream adds a migration: the lead, suppression and lifecycle tables
  are the existing
  [`migrations/0001_lead_store.sql`](../../migrations/0001_lead_store.sql), and
  the preview-link/activity, notification and outreach tables are provisioned
  idempotently on registration.
- [Site templates and renderer](SITE-TEMPLATES-AND-RENDERER.md) — the first
  M2 bullet: one structured business brief, the landscaping, cleaning and
  auto-detailing packs, the deterministic renderer, the configurable
  copy/model adapter (Ollama on the VPS private network by default), and
  recorded copy provenance, frozen by `node tests/render-check.mjs`
  (`schema_version: 1`, signed off 2026-12-12)
- [Business facts and assets](BUSINESS-FACTS-AND-ASSETS.md) — the second M2
  bullet: verified facts with provenance, unknowns omitted rather than
  invented, and licensed, attributed assets only; prohibited review, rating,
  claim, award or credential kinds refuse the whole brief, frozen by
  `node tests/facts-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Portable site export](PORTABLE-SITE-EXPORT.md) — the third M2 bullet: a
  root `index.html`, relative references only, no proprietary runtime,
  unbuilt SPA or project markers, and no secret-bearing files, frozen by
  `node tests/export-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Site QA and ZIP safety](SITE-QA-AND-ZIP-SAFETY.md) — the fourth M2 bullet:
  the isolated, resource-limited QA job called by `apps/api`, the seven gate
  checks, the ZIP and Launch & Own compatibility limits, and the rule that no
  untrusted code runs in a privileged runtime, frozen by
  `node tests/qa-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) — the
  fifth M2 bullet: immutable versions in private VPS storage with the
  `migrations/0005_artifact_versions.sql` index, per-file SHA-256 and
  manifest, asset licenses, generation model/cost/template version and QA
  result, and one validated byte set behind both preview and ZIP, frozen by
  `node tests/artifact-check.mjs` (`schema_version: 1`, signed off 2026-12-12)
- **M2 runtime surfaces** — the routers, app config knobs, migration or lazy
  schema and test suites for every M2 contract are indexed in
  [M2 website generation and artifact surfaces](../architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md).
  The verified-facts stream's table is
  [`migrations/0004_business_facts_and_assets.sql`](../../migrations/0004_business_facts_and_assets.sql);
  the immutable artifact index is
  [`migrations/0005_artifact_versions.sql`](../../migrations/0005_artifact_versions.sql).
  The QA job has no HTTP route, and only the G3 stream adds a dashboard view.
- **M4 runtime surfaces** — the routers, app config knobs, migration or lazy
  schema and test suites for every M4 contract are indexed in
  [M4 claim and L&O surfaces](../architecture/M4-CLAIM-AND-LO-SURFACES.md).
  The owner verification and claim binding stream's table is
  [`migrations/0002_owner_verification_claim_binding.sql`](../../migrations/0002_owner_verification_claim_binding.sql);
  the CTA, exchange and lifecycle slices provision their own append-only
  tables idempotently on registration, so they add no migration file.
- **M5 runtime surfaces** — the routers, app config, migration or lazy schema
  and test suites for every M5 contract are indexed in
  [M5 revenue conversion and measured pilot surfaces](../architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md).
  The guided intent stream's table is
  [`migrations/0003_guided_service_intent.sql`](../../migrations/0003_guided_service_intent.sql);
  the manual order, funnel and reporting slices provision their own append-only,
  workspace-scoped tables idempotently on registration, reusing migration
  0002's `claim_record` and migration 0001's lead store, so they add no
  migration file.
- V2 contracts land here as separate versioned files. Do not invent a contract
  in code before it is documented here
  ([V2 architecture rule](../architecture/V2-ARCHITECTURE.md)).
