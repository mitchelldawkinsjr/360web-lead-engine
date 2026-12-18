# Documentation

V1 behavior is documented in the root [`README.md`](../README.md). Everything here
describes the V2 migration and is additive until a workflow or service is
explicitly switched over.

## Start here

| Document | Answers |
|---|---|
| [V2 architecture](architecture/V2-ARCHITECTURE.md) | What the system is, its modules, data, contracts, and deployment shape |
| [Ownership boundaries](architecture/OWNERSHIP-BOUNDARIES.md) | Who owns which step across Lead Engine, Launch & Own, and 360Web Solutions |
| [Lifecycle and review gates](architecture/LIFECYCLE-AND-REVIEW-GATES.md) | How a lead, website, outreach, and claim move; who approves each gate |
| [Contracts](contracts/README.md) | The frozen V1 baseline — workflows, sheets, scoring, tests — the fixture freeze policy — the proposed L&O site-bundle and claim handoff contract — the provider-independent artifact and claim records with the launch-provider adapter port and mock L&O adapter — and the workspace-scoped lead store and lifecycle contract with its frozen D1 fixture — and the public contact verification and suppression boundary with its preserved V1 verification and opt-out checks — and the n8n ingestion and cutover contract with its idempotent decision table and dry-run V1 comparison — and the lead query and operator views contract with its frozen data fixture — and the generation approval contract with its frozen decision log and retry cap/budget — and the preview links and safety contract with its frozen link log, fail-closed resolution table and serve-time unofficial chrome — and the origin separation and serve sandbox contract with its frozen origin-policy, asset-path, cookie/session, projection and chrome-separation tables — and the claim CTA and tier offers contract with its three-tier offer set, ungated free route and separate assistance control — and the owner verification and claim binding contract with its two-method channel-control verification (email challenge, named manual review), no-link refusal and idempotent workspace/claimant/artifact-version binding — and the direct ZIP download, rights and ownership portability contract with its claim-gated exact-version delivery, documented rights and asset license, no forced account or provider, and optional Launch & Own offer with its manual upload fallback — and the versioned claim exchange contract with its short-lived single-use server-to-server token, audience/tenant binding, retry-safe consumption, revocation at both counters and its no-URL-fetch, no-query-string-secrets, no-client-artifact-ids and no-deployment-authorization teeth — and the L&O import path, private preview and publication gates contract with its one existing ZIP security path behind two doors, one content identity delivered, staged, previewed and approved, separate provider OAuth, explicit G6 publication approval, no automatic repo creation, deployment or account access, and the manual upload fallback through the same door — and the service orders and paid tracking contract with its intent-only guided/done-for-you requests, closed-table consultation tracking, three manual order/payment/fulfilment tracks, the mandatory acceptance gate birthing the initial unpaid snapshot only against the workspace's own attributed price history, append-only price history with per-order attribution re-verified on the money path, named-operator payment transactions as the only path to a paid order with their actual paid moments kept distinct from the operator's entries and the paid transition's frozen transaction id and paid moment read back by the projection alone, purchase projections from the paid moment only and no checkout-shaped field or export anywhere — and the M2 generation pipeline contracts (site templates and renderer, business facts and assets, portable site export, site QA and ZIP safety, artifact versions and storage, generation approval) |
| [ADRs](adr/) | Why the boundaries and gates are what they are |

## M3 preview, engagement and outreach surfaces

The preview origin, activity events, notifications and outreach drafts are
wired in `apps/preview`, `apps/api`, `apps/dashboard` and the n8n workflows.
The [M3 surface index](architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md)
names each stream's router, config knob, lazy schema or migration and test
suite; it also records the surfaces that do not apply (no new migration, no
searchable preview directory, no claim or payment control on the preview
origin, and no automated send or activation).

| Surface | Code | Contract |
|---|---|---|
| Preview links and safety | [`apps/preview/src/apps-preview/README.md`](../apps/preview/src/apps-preview/README.md), issuance [`apps/api/src/implement-preview/link-routes.mjs`](../apps/api/src/implement-preview/link-routes.mjs) | [preview links](contracts/PREVIEW-LINKS-AND-SAFETY.md) |
| Origin separation and sandbox | [`apps/preview/src/implement-origin/README.md`](../apps/preview/src/implement-origin/README.md) (reference flow; shipped serve path is `apps-preview`) | [origin separation](contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) |
| Preview activity events | [`apps/preview/src/implement-preview/README.md`](../apps/preview/src/implement-preview/README.md), [`apps/api/src/implement-preview/README.md`](../apps/api/src/implement-preview/README.md) | [preview activity](contracts/PREVIEW-ACTIVITY-EVENTS.md) |
| Notifications and follow-up queue | [`apps/api/src/implement-notifications/README.md`](../apps/api/src/implement-notifications/README.md), [`apps/dashboard/src/implement-notifications/README.md`](../apps/dashboard/src/implement-notifications/README.md), [`workflows/05-notify-operator.json`](../workflows/05-notify-operator.json) | [notifications](contracts/NOTIFICATIONS-AND-FOLLOW-UP.md) |
| Outreach and follow-up drafts | [`apps/api/src/implement-outreach/README.md`](../apps/api/src/implement-outreach/README.md), [`workflows/03-gmail-draft.json`](../workflows/03-gmail-draft.json) | [outreach](contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md) |
## M2 website generation surfaces
The renderer, verified facts, portable export, QA job, immutable versions and
the G3 operator gate are wired in `apps/api` and `apps/dashboard`. The
[M2 surface index](architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md) names
each stream's router, config knob, migration or lazy schema and test suite; it
also records the surfaces that do not apply (no n8n workflow, no preview-origin
change, no dashboard surface outside G3, and no migration for A, C, D or F).
| Renderer runtime | [`apps/api/src/implement-renderer/README.md`](../apps/api/src/implement-renderer/README.md), [`src/render/`](../src/render/), [`templates/sites/`](../templates/sites/) | [site templates and renderer](contracts/SITE-TEMPLATES-AND-RENDERER.md) |
| Verified facts and licensed assets | [`apps/api/src/implement-verified/README.md`](../apps/api/src/implement-verified/README.md), [`migrations/0004_business_facts_and_assets.sql`](../migrations/0004_business_facts_and_assets.sql) | [business facts and assets](contracts/BUSINESS-FACTS-AND-ASSETS.md) |
| Portable static export | [`apps/api/src/implement-portable/README.md`](../apps/api/src/implement-portable/README.md), [`src/export/`](../src/export/) | [portable site export](contracts/PORTABLE-SITE-EXPORT.md) |
| QA and ZIP safety | [`apps/api/src/implement-qa/README.md`](../apps/api/src/implement-qa/README.md), [`src/qa/`](../src/qa/) | [site QA and ZIP safety](contracts/SITE-QA-AND-ZIP-SAFETY.md) |
| Immutable artifact versions | [`apps/api/src/implement-immutable/README.md`](../apps/api/src/implement-immutable/README.md), [`migrations/0005_artifact_versions.sql`](../migrations/0005_artifact_versions.sql) | [artifact versions and storage](contracts/ARTIFACT-VERSIONS-AND-STORAGE.md) |
| G3 approve / reject / regenerate | [`apps/api/src/g3-approve/README.md`](../apps/api/src/g3-approve/README.md), operator view [`apps/dashboard/src/g3-approve/README.md`](../apps/dashboard/src/g3-approve/README.md) | [generation approval](contracts/GENERATION-APPROVAL.md) |

## M4 claim and L&O surfaces

The free claim and optional Launch & Own handoff are wired in `apps/api` and
the preview origin. The [M4 surface index](architecture/M4-CLAIM-AND-LO-SURFACES.md)
names each stream's router, config knob, migration or lazy schema and test
suite; it also records the surfaces that do not apply (no dashboard page, no
n8n workflow, no new migration beyond `0002`, no claim control on the preview
origin).

| Surface | Code | Contract |
|---|---|---|
| Claim CTA and offers | [`apps/api/src/serve-claim/README.md`](../apps/api/src/serve-claim/README.md), claim origin [`apps/claim/README.md`](../apps/claim/README.md), [claim origin](architecture/CLAIM-ORIGIN.md) | [claim CTA](contracts/CLAIM-CTA-AND-TIER-OFFERS.md) |
| Owner verification and binding | [`apps/api/src/implement-owner/README.md`](../apps/api/src/implement-owner/README.md), [`migrations/0002_owner_verification_claim_binding.sql`](../migrations/0002_owner_verification_claim_binding.sql) | [owner verification](contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md) |
| Direct ZIP download and rights | [`apps/api/src/implement-direct/README.md`](../apps/api/src/implement-direct/README.md) | [direct download](contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) |
| Versioned claim exchange | [`apps/api/src/implement-versioned/README.md`](../apps/api/src/implement-versioned/README.md) | [claim exchange](contracts/VERSIONED-CLAIM-EXCHANGE.md) |
| L&O adapter and manual fallback | [`apps/api/src/implement-l/README.md`](../apps/api/src/implement-l/README.md) | [L&O import gates](contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md) |
| Consented lifecycle events | [`apps/api/src/implement-consented/README.md`](../apps/api/src/implement-consented/README.md) | [lifecycle events](contracts/CONSENTED-LIFECYCLE-EVENTS.md) |
| Preview bytes the claim matches | [`apps/preview/src/apps-preview/README.md`](../apps/preview/src/apps-preview/README.md) | [preview links](contracts/PREVIEW-LINKS-AND-SAFETY.md), [origin separation](contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) |

## M5 revenue conversion and measured pilot surfaces

The guided intent log, manual order/payment/fulfilment tracks, funnel views
and cost/revenue reporting are wired in `apps/api` and `apps/dashboard`. The
[M5 surface index](architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md)
names each stream's router, config knob, migration or lazy schema and test
suite; it also records the surfaces that do not apply (no n8n workflow change,
no new migration beyond `0003`, no checkout/card/provider surface or export, and
no new environment configuration).

| Surface | Code | Contract |
|---|---|---|
| Guided requests and consultations | [`apps/api/src/implement-guided/guided.mjs`](../apps/api/src/implement-guided/guided.mjs) | [service orders §1–§2](contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md) |
| Manual orders, payments, fulfilment and price history | [`apps/api/src/implement-manual/README.md`](../apps/api/src/implement-manual/README.md), [`migrations/0003_guided_service_intent.sql`](../migrations/0003_guided_service_intent.sql) | [service orders §3–§6](contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md) |
| Funnel views | [`apps/api/src/funnel-views/README.md`](../apps/api/src/funnel-views/README.md), [`apps/dashboard/src/funnel-views/README.md`](../apps/dashboard/src/funnel-views/README.md) | [funnel metrics](contracts/FUNNEL-METRICS.md) |
| Cost and revenue reporting | [`apps/api/src/implement-cost/README.md`](../apps/api/src/implement-cost/README.md), [`apps/dashboard/src/implement-cost/README.md`](../apps/dashboard/src/implement-cost/README.md) | [unit economics](contracts/UNIT-ECONOMICS.md) |

## Decision records

| ADR | Decision |
|---|---|
| [0001](adr/0001-modular-monolith-versioned-contracts.md) | Modular monolith, independently deployable, versioned contracts, workspace-scoped models |
| [0002](adr/0002-ownership-boundaries.md) | Three-party ownership: Lead Engine, Launch & Own, 360Web Solutions |
| [0003](adr/0003-website-first-free-claim.md) | Build and give away the website; charge for optional assistance |
| [0004](adr/0004-human-review-gates-and-manual-outreach.md) | Human approval for site use and outreach; manual sending in the MVP |
| [0005](adr/0005-explicit-redesign-segment.md) | Existing-site redesign is a separate reviewed segment; V1 eligibility is unchanged |
| [0006](adr/0006-vps-node-sqlite-stack.md) | API and dashboard as Node processes on the owner's VPS with SQLite; previews on their own subdomain; Cloudflare as proxy only; dashboard React choice still open |

## Conventions

- One decision per ADR. To change a decision, add a new ADR that supersedes the old
  one; do not rewrite the record.
- Link decisions to the code or contract they constrain, and name the gate that
  enforces them.
- Prefer concrete examples and fixtures over prose that guesses at implementation.
- No secrets, real prospects, or private contact data in docs or fixtures.
