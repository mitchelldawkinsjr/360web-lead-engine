# M5 revenue conversion and measured pilot surfaces

**Status:** Implemented wiring index. The contracts remain the source of
truth; this page names the runtime, config, migration or lazy-schema and test
surfaces the M5 streams add or reuse so every shared-index link resolves to
the code that runs it.

M5 is the revenue-conversion and measured-pilot milestone: guided/done-for-you
intent and consultation tracking, manual order/payment/fulfilment tracks, the
funnel views over the live SQLite store, and the estimate-vs-observed cost and
revenue report. `apps/api` is the authenticated control plane;
`apps/dashboard` renders the read-only operator views over HTTP. No M5 surface
adds a checkout, card or payment-provider field, and intent never counts as
revenue.

## Wiring matrix

| M5 stream | Contract | Router and registration | App config | Migration or lazy schema | Tests and checks | Does not apply |
|---|---|---|---|---|---|---|
| A — guided/done-for-you requests and consultation tracking | [service orders and paid tracking](../contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md) §1–§2 | read routes [`apps/api/src/implement-guided/guided.mjs`](../../apps/api/src/implement-guided/guided.mjs) (`GET /v1/orders/requests`, `GET /v1/orders/consultations`); intent writes owned by [`apps/api/src/implement-manual/routes.mjs`](../../apps/api/src/implement-manual/routes.mjs) (`POST /v1/orders/requests`, `POST /v1/orders/consultations`); both registered in [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs) | existing `DATABASE_PATH`, `WORKSPACE_ID`/`WORKSPACE_SLUG`, `API_TOKENS` (admin scope); no new knob | [`migrations/0003_guided_service_intent.sql`](../../migrations/0003_guided_service_intent.sql) — `service_request`, `service_consultation`, append-only and frozen-transition triggers; the manual slice's `IF NOT EXISTS` DDL reuses the same tables | [`apps/api/test/implement-guided/`](../../apps/api/test/implement-guided/), [`apps/api/test/m5/ac-001.orders.test.mjs`](../../apps/api/test/m5/ac-001.orders.test.mjs), `node tests/orders-check.mjs` | no dashboard page, no n8n workflow, no price/payment/checkout/contact column, no new config knob |
| B — manual order, payment and fulfilment tracks | [service orders and paid tracking](../contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md) §3–§6 | [`apps/api/src/implement-manual/routes.mjs`](../../apps/api/src/implement-manual/routes.mjs) (`POST /v1/pricing/history`, `POST /v1/orders`, `POST /v1/orders/payments`, `POST /v1/orders/transitions`, `GET /v1/orders`, `GET /v1/revenue`), store [`apps/api/src/implement-manual/orders.mjs`](../../apps/api/src/implement-manual/orders.mjs), registered in [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs); claim references resolve through [`apps/api/src/implement-owner/owner-verification.mjs`](../../apps/api/src/implement-owner/owner-verification.mjs) (`listClaimRecords`) | existing store and bearer config; no new knob | [`apps/api/src/implement-manual/schema.mjs`](../../apps/api/src/implement-manual/schema.mjs) — idempotent `service_price_history`, `service_order`, `service_payment_transaction`; reuses migration 0003 intent tables and migration 0002 `claim_record`; no new migration file | [`apps/api/test/implement-manual/`](../../apps/api/test/implement-manual/), [`apps/api/test/m5/ac-001.orders.test.mjs`](../../apps/api/test/m5/ac-001.orders.test.mjs), `node tests/orders-check.mjs` | no dashboard order page, no checkout/card/provider field, no revenue export, no n8n workflow, no new migration |
| C — funnel views (API and dashboard) | [funnel metrics](../contracts/FUNNEL-METRICS.md) | API [`apps/api/src/funnel-views/funnel-views.mjs`](../../apps/api/src/funnel-views/funnel-views.mjs) (`GET /v1/funnel`) and dashboard [`apps/dashboard/src/funnel-views/funnel-views.mjs`](../../apps/dashboard/src/funnel-views/funnel-views.mjs) (`GET /funnel`), registered in their apps' [`server.mjs`](../../apps/api/src/server.mjs) and [`server.mjs`](../../apps/dashboard/src/server.mjs); pure rules [`src/funnel/funnel-rules.mjs`](../../src/funnel/funnel-rules.mjs) | API: existing `DATABASE_PATH` and admin `API_TOKENS`; dashboard: existing `API_ORIGIN`, `API_TOKEN`, `DASHBOARD_USER`, `DASHBOARD_PASSWORD`; no new knob | [`apps/api/src/funnel-views/funnel-views.mjs`](../../apps/api/src/funnel-views/funnel-views.mjs) `ensureFunnelSchema` — idempotent `funnel_stage_entry` and `funnel_cost_observation`; reads `lead`/`lead_lifecycle` from migration 0001; no new migration | [`apps/api/test/funnel-views/`](../../apps/api/test/funnel-views/), [`apps/api/test/m5/ac-002.funnel.test.mjs`](../../apps/api/test/m5/ac-002.funnel.test.mjs), [`apps/dashboard/test/funnel-views/`](../../apps/dashboard/test/funnel-views/), [`apps/dashboard/test/m5/ac-002.funnel-view.test.mjs`](../../apps/dashboard/test/m5/ac-002.funnel-view.test.mjs), `node tests/funnel-check.mjs` | no new migration, no preview or claim origin change, no n8n workflow, no assumed/rounded conversion rate, no write or checkout/contact control on the view |
| D — cost and revenue reporting (API and dashboard) | [unit economics](../contracts/UNIT-ECONOMICS.md) | API [`apps/api/src/implement-cost/routes.mjs`](../../apps/api/src/implement-cost/routes.mjs) (`POST /v1/reports/{generation-costs,outreach-costs,support-time,refunds,recurring-attachments,assumption-sets}`, `GET /v1/reports/economics`), store [`apps/api/src/implement-cost/store.mjs`](../../apps/api/src/implement-cost/store.mjs), report adapter [`apps/api/src/implement-cost/report.mjs`](../../apps/api/src/implement-cost/report.mjs); dashboard route mounted in [`apps/dashboard/src/server.mjs`](../../apps/dashboard/src/server.mjs) using [`apps/dashboard/src/implement-cost/report-view.mjs`](../../apps/dashboard/src/implement-cost/report-view.mjs) (`GET /reports/economics`); pure rules [`src/economics/unit-economics-rules.mjs`](../../src/economics/unit-economics-rules.mjs) | API: existing store and admin bearer config; dashboard: existing `API_ORIGIN`, `API_TOKEN`, `DASHBOARD_USER`, `DASHBOARD_PASSWORD`; assumption sets are posted records, not environment knobs; no new knob | [`apps/api/src/implement-cost/schema.sql`](../../apps/api/src/implement-cost/schema.sql) applied idempotently by `ensureReportingSchema` — six workspace-scoped reporting tables; reads paid `service_order` snapshots from stream B; no new migration | [`apps/api/test/implement-cost/`](../../apps/api/test/implement-cost/), [`apps/dashboard/test/implement-cost/`](../../apps/dashboard/test/implement-cost/), `node tests/economics-check.mjs` | no revenue write route (settlements are projected from paid orders only), no new migration, no checkout/provider export, no n8n workflow, no new config knob |

## Mount proof

The wiring stream adds the registration calls once, in the shipped entry
points. The exact seams are:

- [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs):
  `registerManualOrderRoutes({ add, scoped, withJson, db, claims: (workspaceId)
  => listClaimRecords(db, workspaceId) })`, `registerGuidedRoutes(router, {
  scoped, db })`, `registerFunnelViews({ router, db, config })` and
  `registerCostReportingRoutes(router, { db, config, now })` run inside
  `createApp`, after the SQLite store is open and the M4 claim schema exists.
  Every write is admin-scoped from the bearer token, with the workspace and
  actor taken from the token and never from a body.
- [`apps/dashboard/src/server.mjs`](../../apps/dashboard/src/server.mjs):
  `registerFunnelViews({ router, config })` and `router.add('GET',
  '/reports/economics', createEconomicsRoute(api))` run inside `createApp`
  over the existing API HTTP client, so the dashboard never imports API code
  or migration code.

Existing bindings and configuration values are unchanged: no M5 stream adds
an environment variable, port, credential or workflow binding. The only new
migration file is [`migrations/0003_guided_service_intent.sql`](../../migrations/0003_guided_service_intent.sql);
every other M5 table is provisioned idempotently on registration and reuses
the existing M4 claim log and M1 lead store.

## Tests and CI

- API acceptance: [`apps/api/test/m5/README.md`](../../apps/api/test/m5/README.md)
  runs inside `npm --prefix apps/api test`, together with the feature slices
  under [`apps/api/test/implement-guided/`](../../apps/api/test/implement-guided/),
  [`apps/api/test/implement-manual/`](../../apps/api/test/implement-manual/),
  [`apps/api/test/funnel-views/`](../../apps/api/test/funnel-views/) and
  [`apps/api/test/implement-cost/`](../../apps/api/test/implement-cost/).
- Dashboard acceptance: [`apps/dashboard/test/m5/README.md`](../../apps/dashboard/test/m5/README.md)
  runs inside `npm --prefix apps/dashboard test`, together with
  [`apps/dashboard/test/funnel-views/`](../../apps/dashboard/test/funnel-views/)
  and [`apps/dashboard/test/implement-cost/`](../../apps/dashboard/test/implement-cost/).
- Offline contract checks: `node tests/orders-check.mjs`,
  `node tests/funnel-check.mjs`, `node tests/economics-check.mjs`, and
  [`tests/m5-acceptance-check.mjs`](../../tests/m5-acceptance-check.mjs).
- CI entry point: [`.github/workflows/validate.yml`](../../.github/workflows/validate.yml)
  runs the offline checks including the M5 acceptance check, and
  [`.github/workflows/apps.yml`](../../.github/workflows/apps.yml) already
  runs the API and dashboard suites through `npm --prefix apps/api test` and
  `npm --prefix apps/dashboard test`; it needs no change.

## Acceptance mapping

- **AC-001 — a paid state is reachable only through a named-operator payment
  transaction, and intent never counts as revenue**:
  [`apps/api/test/m5/ac-001.orders.test.mjs`](../../apps/api/test/m5/ac-001.orders.test.mjs)
  and
  [`apps/api/test/m5/ac-001.orders.property.test.mjs`](../../apps/api/test/m5/ac-001.orders.property.test.mjs),
  backed by the orders/manual/guided slices and `node tests/orders-check.mjs`.
- **AC-002 — funnel counts and cohort denominators reproduce the frozen funnel
  fixture against the live SQLite store, with no assumed conversion rates**:
  [`apps/api/test/m5/ac-002.funnel.test.mjs`](../../apps/api/test/m5/ac-002.funnel.test.mjs),
  [`apps/api/test/m5/ac-002.funnel.property.test.mjs`](../../apps/api/test/m5/ac-002.funnel.property.test.mjs)
  and
  [`apps/dashboard/test/m5/ac-002.funnel-view.test.mjs`](../../apps/dashboard/test/m5/ac-002.funnel-view.test.mjs),
  backed by the funnel slice suites and `node tests/funnel-check.mjs`; the
  reporting contract's own offline check is `node tests/economics-check.mjs`.

## Shared fixtures and helpers

- [`tests/helpers/m5-fixture.mjs`](../../tests/helpers/m5-fixture.mjs) — loads
  the frozen orders, funnel and fixture-exposed builders, seeds the claim log
  and funnel store for live-store suites, and provides the recording stub API
  for dashboard views.
- [`tests/fixtures/orders/orders.json`](../../tests/fixtures/orders/orders.json),
  [`tests/fixtures/funnel/funnel-metrics.json`](../../tests/fixtures/funnel/funnel-metrics.json)
  and
  [`tests/fixtures/economics/unit-economics.json`](../../tests/fixtures/economics/unit-economics.json)
  — the owning contracts' frozen fixtures.

## Surfaces that do not apply

- **`workflows/`** — no n8n workflow is added or changed for M5. Orders are
  recorded over the authenticated API, the funnel is a read-only projection,
  and reporting reads stored records.
- **`migrations/`** — only stream A adds a migration file (`0003`). Streams
  B, C and D provision their own append-only, workspace-scoped tables
  idempotently on registration; stream B reuses migration 0002's
  `claim_record` and migration 0001's lead store backs the funnel's
  discovered/qualified roots.
- **Checkout, payment provider, card or export surfaces** — not applicable and
  forbidden: there is no checkout-shaped field, route or export anywhere in
  M5; paid checkout integration waits for owner approval.
- **`apps/preview` and `apps/claim`** — M5 adds no route, page or credential
  to either origin.
- **Dashboard order-entry or cost-write forms** — not applicable: the
  dashboard only renders the read-only funnel and economics report over the
  API; writes stay on the authenticated API edge.
- **Environment configuration** — no M5 knob is added; existing API and
  dashboard bindings are kept as they were.
