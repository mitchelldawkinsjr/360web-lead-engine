# API app — M1 lead platform, M2 generation pipeline, M3 engagement, M4 claim/L&O and M5 orders/funnel/reporting surfaces

The authenticated API of the V2 lead platform: the workspace-scoped SQLite
lead store, the n8n ingestion endpoint, and the operator routes the dashboard
uses. It implements the three M1 contracts signed off at G1 on 2026-12-12:

- [Lead store and lifecycle](../../docs/contracts/LEAD-STORE-AND-LIFECYCLE.md) —
  [`migrations/0001_lead_store.sql`](../../migrations/0001_lead_store.sql) is
  the frozen fixture DDL without its fictional seed; the workspace and its rule
  seed are provisioned idempotently at startup.
- [n8n ingestion and cutover](../../docs/contracts/N8N-INGESTION-AND-CUTOVER.md) —
  `POST /v1/ingest/leads`; the frozen fixture replays through it byte for byte.
- [Public contact verification and suppression](../../docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) —
  the fail-closed contact guard runs first on every ingested item.

Runtime per [ADR 0006](../../docs/adr/0006-vps-node-sqlite-stack.md): a plain
Node process on the owner's VPS with `node:sqlite` (Node >= 22.13), zero npm
dependencies. Nothing here sends email, calls an external service, or deploys.

## Routes

| Route | Token scope | Contract |
|---|---|---|
| `GET /healthz` | none | liveness only |
| `POST /v1/ingest/leads` | `ingest` | ingestion §2–§5: batch ≤ 10, decision table, idempotent replay, `dry_run` |
| `GET /v1/leads?state=&page=&page_size=` | `admin` | workspace-scoped list; `state=follow_up` is the M3 priority queue (tier order, suppression excluded), other states sort by `opportunity_score DESC, updated_at DESC, lead_id ASC` |
| `GET /v1/lead?lead_id=` | `admin` | lead row with the M3 `engagement_score`/`follow_up_tier` when activity exists, evidence, timeline, suppression rows, allowed next transitions |
| `POST /v1/lead/transitions` `{lead_id,to_state,reason}` | `admin` | lead store §4: rule re-asserted first, state + audit row in one transaction |
| `POST /v1/suppression` `{lead_id,reason,note}` | `admin` | lead store §5: insert-once, keyed by the provisional key, `other` needs a note |

The workspace and the recorded actor come from the bearer token, never from
the request body. Search filters, review-queue presentation rules and batch
actions are not here yet: they belong to the
[lead query contract](../../docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md),
signed off 2026-12-12 and built in M3.

## M3 preview, engagement and outreach routes

Registered beside the M1 routes in `src/server.mjs`; the full stream-by-stream
index is [M3 preview, engagement and outreach surfaces](../../docs/architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md).
Every write is workspace-scoped from the bearer token and the recorded actor;
preview batches carry no workspace or lead in the body.

| Route | Token scope | Contract | Slice |
|---|---|---|---|
| `POST /v1/preview-links` `{lead_id,artifact_id,supersedes?}` | `admin` | preview links §1/§3 | [`implement-preview`](src/implement-preview/README.md) |
| `POST /v1/events/preview-activity` | `ingest` | preview activity §3 | `implement-preview` |
| `GET /v1/events?lead_id=` | `admin` | preview activity §6 | `implement-preview` |
| `POST /v1/events` `{lead_id,event_type,channel_kind}` | `admin` | preview activity §2 | `implement-preview` |
| `GET /v1/notifications?lead_id=` | `admin` | notifications §2 | [`implement-notifications`](src/implement-notifications/README.md) |
| `POST /v1/notifications/handoffs` | `admin` | notifications §3/§6 | `implement-notifications` |
| `POST /v1/notifications/handoffs/ack?notification_id=` | `admin` | notifications §3/§6 | `implement-notifications` |
| `POST /v1/outreach/drafts` | `admin` | outreach §2/§5 | [`implement-outreach`](src/implement-outreach/README.md) |
| `GET /v1/outreach/drafts?lead_id=` | `admin` | outreach §2 | `implement-outreach` |
| `POST /v1/outreach/drafts/{draft_id}/approve` | `admin` | outreach §4 (G4) | `implement-outreach` |
| `POST /v1/outreach/drafts/{draft_id}/supersede` | `admin` | outreach §4 | `implement-outreach` |

The preview-link/activity tables, the notification ledger and the outreach
snapshots are provisioned idempotently on registration; M3 adds no migration
file and reuses `migrations/0001_lead_store.sql` for leads and suppression.
Nothing here sends, calls Gmail, activates a workflow, or addresses a prospect
from a notification handoff.
## M2 website generation and artifact routes
These are registered beside the M1 routes in `src/server.mjs`; the full
stream-by-stream index (router, config, migration or lazy schema, tests and
non-applicable surfaces) is
[M2 website generation and artifact surfaces](../../docs/architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md).
| `POST /v1/generation/drafts` | `admin` | site templates §4–§7; storage §2–§4; QA §7 | [`implement-renderer`](src/implement-renderer/README.md) |
| `POST /v1/business/briefs` | `admin` | business facts §1–§6 | [`implement-verified`](src/implement-verified/README.md) |
| `GET /v1/business/briefs?lead_id=&limit=` | `admin` | business facts §1, §4 | `implement-verified` |
| `GET /v1/business/brief?brief_id=` | `admin` | business facts §1, §4 | `implement-verified` |
| `GET /v1/business/brief/latest?lead_id=` | `admin` | business facts §1, §4 | `implement-verified` |
| `POST /v1/portable-exports` | `admin` | portable export §1–§4 | [`implement-portable`](src/implement-portable/README.md) |
| `GET /v1/portable-exports?export_id=` | `admin` | portable export §1–§4 | `implement-portable` |
| `GET /v1/artifacts` | `admin` | generation approval §4 | [`g3-approve`](src/g3-approve/README.md) |
| `GET /v1/artifacts/{artifact_id}` | `admin` | storage §3.3; approval §4 | `g3-approve` |
| `GET/POST /v1/artifacts/{artifact_id}/decisions` | `admin` | approval §2–§3 | `g3-approve` |
| `GET /v1/artifacts/{artifact_id}/files/{path}` | `admin` | storage §3.2; origin separation §1.2 | `g3-approve` |
| `GET /v1/artifacts/{artifact_id}/bundle.zip` | `admin` | storage §4; approval §4 | `g3-approve` |
Verified facts and assets use
[`migrations/0004_business_facts_and_assets.sql`](../../migrations/0004_business_facts_and_assets.sql).
Immutable artifact versions use
[`migrations/0005_artifact_versions.sql`](../../migrations/0005_artifact_versions.sql);
both apply automatically in name order on start. The QA job is not an HTTP
route: `createApp` builds the renderer's default `config.qaWorker` from
`implement-qa` (`createQaService` + `createSandboxBrowserPort`); an injected
function overrides it and `null` runs with no worker. With no worker or no
Chromium (`QA_CHROMIUM_PATH`), every render is stored `qa_failed`, which G3
can never approve and outreach can never resolve.

## M4 claim and L&O routes

These are registered beside the M1 routes in `src/server.mjs`; the full
stream-by-stream index (router, config, migration or lazy schema, tests and
non-applicable surfaces) is
[M4 claim and L&O surfaces](../../docs/architecture/M4-CLAIM-AND-LO-SURFACES.md).

| Route | Token scope | Contract | Slice |
|---|---|---|---|
| `GET /v1/claim-cta?lead_ref=&artifact_id=` | `admin` | claim CTA §1–§3 | [`serve-claim`](src/serve-claim/README.md) |
| `POST /v1/claim-cta/tier-choice` `{choice}` | `admin` | claim CTA §3 | `serve-claim` |
| `POST /v1/claim-cta/assistance` `{assistance}` | `admin` | claim CTA §3 | `serve-claim` |
| `POST /v1/claims/challenges` `{challenge}` | `admin` | owner verification §1–§3 | [`implement-owner`](src/implement-owner/README.md) |
| `POST /v1/claims/challenges/complete` `{completion}` | `admin` | owner verification §1–§3 | `implement-owner` |
| `POST /v1/claims/verifications` `{verification}` | `admin` | owner verification §1 | `implement-owner` |
| `POST /v1/claims/authorize` `{attempt}` | `admin` | owner verification §4 | `implement-owner` |
| `GET /v1/claims/{claim_id}/download` | `admin` | direct download §3–§5 | [`implement-direct`](src/implement-direct/README.md) |
| `GET /v1/claims/{claim_id}/zip` | `admin` or `claim` | direct download §1–§2 | `implement-direct` |
| `POST /v1/claims/invites` `{invite}` | `admin` | owner verification §1–§3; prepares the invite email, never sends it | [`claim-origin`](src/claim-origin/README.md) |
| `POST /v1/claim-origin/entries/resolve` `{entry_token}` | `claim` | owner verification §3 | `claim-origin` |
| `POST /v1/claim-origin/entries/complete` `{entry_token, code}` | `claim` | owner verification §1–§4 | `claim-origin` |
| `GET /v1/claim-origin/cta?claim_id=&owner_ref=` | `claim` | claim CTA §1–§3 for a held claim | `claim-origin` |
| `POST /v1/claim-origin/tier-choice` `{claim_id, owner_ref, choice}` | `claim` | claim CTA §3 | `claim-origin` |
| `POST /v1/claim-origin/assistance` `{claim_id, owner_ref, assistance}` | `claim` | claim CTA §3 | `claim-origin` |
| `POST /v1/claim-exchange/mint` `{request}` | sealed request | claim exchange §3 | [`implement-versioned`](src/implement-versioned/README.md) |
| `POST /v1/claim-exchange/redeem` `{token}` | sealed token | claim exchange §4 | `implement-versioned` |
| `POST /v1/launch-and-own/imports` `{attempt}` | `admin` | L&O import §1–§3 | [`implement-l`](src/implement-l/README.md) |
| `POST /v1/launch-and-own/publications` `{attempt}` | `admin` | L&O publication §5–§6 | `implement-l` |
| `GET /v1/launch-and-own/adapter` | `admin` | adapter status (read only) | `implement-l` |
| `GET /v1/lifecycle-events?claim_id=` | `admin` | lifecycle events | [`implement-consented`](src/implement-consented/README.md) |
| `POST /v1/lifecycle-events/deliver` | delivery credential | lifecycle events §3 | `implement-consented` |

The owner claim store uses
[`migrations/0002_owner_verification_claim_binding.sql`](../../migrations/0002_owner_verification_claim_binding.sql).
The CTA, exchange and lifecycle slices provision their own append-only,
workspace-scoped tables idempotently when their area registers; they add no
migration file. The guided-intent tables in
[`migrations/0003_guided_service_intent.sql`](../../migrations/0003_guided_service_intent.sql)
belong to the M5 order slice, not M4. Nothing here sends email, fetches a URL,
publishes a site or authorizes a deployment.

## M5 revenue conversion and measured pilot routes

These are registered beside the M1 routes in `src/server.mjs`; the full
stream-by-stream index (router, config, migration or lazy schema, tests and
non-applicable surfaces) is
[M5 revenue conversion and measured pilot surfaces](../../docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md).

| Route | Token scope | Contract | Slice |
|---|---|---|---|
| `GET /v1/orders/requests` | `admin` | service orders §1 | [`implement-guided`](src/implement-guided/guided.mjs) |
| `GET /v1/orders/consultations` | `admin` | service orders §2 | `implement-guided` |
| `POST /v1/pricing/history` `{row}` | `admin` | service orders §4 | [`implement-manual`](src/implement-manual/README.md) |
| `POST /v1/orders/requests` `{request}` | `admin` | service orders §1 | `implement-manual` |
| `POST /v1/orders/consultations` `{consultation}` | `admin` | service orders §2 | `implement-manual` |
| `POST /v1/orders` `{order}` | `admin` | service orders §3 | `implement-manual` |
| `POST /v1/orders/payments` `{transaction}` | `admin` | service orders §5 | `implement-manual` |
| `POST /v1/orders/transitions` `{order, transaction?}` | `admin` | service orders §3 | `implement-manual` |
| `GET /v1/orders?order_id=` | `admin` | service orders §3 | `implement-manual` |
| `GET /v1/revenue` | `admin` | service orders §5: paid orders only, intent reported apart | `implement-manual` |
| `GET /v1/funnel?cohort_from=&cohort_to=` | `admin` | funnel metrics §1–§5 | [`funnel-views`](src/funnel-views/README.md) |
| `POST /v1/reports/generation-costs` `{generation}` | `admin` | unit economics §2 | [`implement-cost`](src/implement-cost/README.md) |
| `POST /v1/reports/outreach-costs` `{outreach}` | `admin` | unit economics §2 | `implement-cost` |
| `POST /v1/reports/support-time` `{support}` | `admin` | unit economics §2 | `implement-cost` |
| `POST /v1/reports/refunds` `{refund}` | `admin` | unit economics §2 | `implement-cost` |
| `POST /v1/reports/recurring-attachments` `{attachment}` | `admin` | unit economics §2 | `implement-cost` |
| `POST /v1/reports/assumption-sets` `{assumption_set}` | `admin` | unit economics §3 | `implement-cost` |
| `GET /v1/reports/economics?period_from=&period_to=&assumptions_version=` | `admin` | unit economics §4 | `implement-cost` |

The guided-intent tables use
[`migrations/0003_guided_service_intent.sql`](../../migrations/0003_guided_service_intent.sql).
The manual-order, funnel and reporting slices provision their own workspace-scoped
append-only tables idempotently on registration; the order acceptance gate reads
claim references through M4's `listClaimRecords` over `claim_record`, and the
reporting rollup reads paid `service_order` snapshots rather than a second
revenue write path. No M5 slice adds an environment knob, checkout field or
export; existing token, store and artifact bindings are unchanged.

## Commands

```bash
npm --prefix apps/api start    # node --env-file=.env works too (Node 22)
curl http://127.0.0.1:8781/healthz
npm --prefix apps/api test     # tests/app-test-runner.mjs, Node >=22.13 (node:sqlite)
```

## Configuration (`src/config.mjs`, template in [`.env.example`](../../.env.example))

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. Keep it private; a reverse proxy fronts the admin host. |
| `PORT` | `8781` | Listen port. |
| `DATABASE_PATH` | `data/lead-engine.sqlite` | SQLite file (git-ignored). Migrations apply on start, forward-only. |
| `WORKSPACE_ID`, `WORKSPACE_SLUG` | unset | The workspace provisioned at startup. |
| `API_TOKENS` | `[]` | JSON array of `{sha256, scope, actor, workspace_id}`; `scope` is `ingest`, `admin` or `claim` (the claim origin's service token, which reaches only the claim-origin routes and the bound ZIP). Only token hashes are configured; with none, every business route answers 401. |
| `ARTIFACTS_DIR` (or `ARTIFACT_ROOT`) | unset | Private artifact root: `<root>/<workspace_id>/<artifact_id>/{files/, manifest.json, asset-licenses.json, generation.json, bundle.zip}`. Unset makes generation and every claim/CTA/import/artifact route fail closed. The portable export stage uses `<root>/portable-exports/` unless `portableExportsDir` is set in-process. |
| `RENDER_COPY_ADAPTER` | `ollama` | `ollama` (private VPS model) or `template-default` (deterministic pack copy, no model). |
| `RENDER_OLLAMA_URL` | `http://ollama:11434` | Private Docker-network Ollama base URL; never a public host. |
| `RENDER_OLLAMA_MODEL` | `llama3.1:8b` | Model tag. The recorded label is tag-safe and matches `copy_source`. |
| `RENDER_OLLAMA_TIMEOUT_MS` | `60000` | Per-call model timeout. |
| `RENDER_MAX_ADAPTER_COST_USD` | `5` | Per-render adapter proposal budget. |
| `CLAIM_EXCHANGE_KEY_HEX` | unset | 64-hex AES-256-GCM key for the versioned exchange; unset makes mint/redeem fail closed. |
| `CLAIM_CTA_PRICING_CONFIG` / `CLAIM_CTA_PRICING_FILE` | unset | The workspace's versioned pricing record (inline JSON or file). No hardcoded price fallback. |
| `LAUNCH_ADAPTER_MODE` | `mock` | `mock` (rehearsal adapter) or `unavailable` (manual upload fallback; the same ZIP security path). |
| `LAUNCH_HANDOFF_KEY_HEX` | unset | Optional 64-hex handoff key for a real adapter integration. |
| `LIFECYCLE_CREDENTIALS` | `[]` | JSON array of per-workspace, per-direction delivery credentials; each `key` and optional `token_sha256` is 64 lowercase hex. |
| `OWNER_VERIFICATION_TTL_SECONDS`, `OWNER_VERIFICATION_MAX_ATTEMPTS` | `900`, `5` | Email-challenge lifetime and wrong-code cap. The challenge is prepared for manual sending, never sent here. |
| `CLAIM_ORIGIN` | unset | The claim host's origin (`https://...`, or `http://localhost` for local runs), used to build invite links. Unset makes `POST /v1/claims/invites` answer 503 `claim_origin_unconfigured`. |
| `CLAIM_INVITE_TTL_SECONDS` | `604800` | How long an invite link and its code stay open (7 days). |
| `RIGHTS_NOTICE_STATEMENT` | frozen default | Optional owner wording for the download rights notice; every frozen marker is still required. |

Invalid input fails closed at startup.

## Not in M1

The one-time V1 Sheets → store migration (its source → destination map is
lead store §3, but the copy, reconciliation and rollback procedure is not
yet written down), operator-recorded evidence, the full lead query surface,
and the `02-research` cutover itself, which is a human action after a
reviewed dry-run report (ingestion §5).
