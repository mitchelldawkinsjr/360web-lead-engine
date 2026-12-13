# implement-cost — cost and revenue reporting (M5 workstream D)

The reporting bullet's measures, over the reporting workstream's own
append-only ledger: generation and outreach costs, support time, revenue,
refunds, recurring attachment and contribution margin — every amount
labelled **observed** or **estimate**.

## Why this ledger

The funnel contract (docs/contracts/FUNNEL-METRICS.md §4) assigns the cost
ledger to the cost-reporting workstream and refuses an estimate at the
division. The orders contract
(docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §5) keeps actual money on
the payment-transaction record alone: intent is never revenue. This module
implements those two frozen facts and leaves the seven-measure rollup's
disputed arithmetic to the reporting contract (#70 / PR #89), which is not in
this checkout. Where the two frozen contracts already decide a measure, the
code follows them:

- costs carry `basis: observed | estimated`; the report keeps the two blocks
  apart and computes contribution margin from observed facts only;
- revenue is an observed fact that must name the paying `transaction_ref`
  (`txn_<20 hex>`) and the named operator; a service request or consultation
  is refused with `revenue_requires_paid_transaction`;
- refunds reduce an existing revenue fact, never exceed it and never cross a
  workspace;
- recurring attachment is observed monthly revenue on a paid order.

The ledger never mutates an order, a payment status, a claim or a site, and
nothing here charges money, sends email or publishes anything.

## Surface

| Method | Path | Record |
|---|---|---|
| `POST` | `/v1/reports/cost-observations` | `{ observation }` |
| `POST` | `/v1/reports/revenue` | `{ revenue }` |
| `POST` | `/v1/reports/refunds` | `{ refund }` |
| `POST` | `/v1/reports/recurring-attachments` | `{ attachment }` |
| `GET` | `/v1/reports/economics?period_from=&period_to=` | the labelled report |

Authentication is the API edge's own bearer token, admin scope only; the
workspace and actor come from the token, never the body.

## Wiring

The shared entry point is owned by the wiring stream. One call mounts this
area:

```js
registerCostReportingRoutes(app.router, { db: app.db, config });
```

`server.mjs` beside this README is a runnable composition of the shared app
plus this area, for exercising the report end to end without editing the
shared entry point.

## Storage

`schema.sql` is applied idempotently by `ensureReportingSchema()`. It lives
beside the module because the shared `migrations/` directory belongs to the
platform stream; the four tables are append-only and workspace-scoped.

## Open gap

The reporting contract (#70 / PR #89) has not merged, so this slice does not
claim its full rollup. Refund capture on the order snapshot is a
`schema_version` bump owned by the orders contract and is not performed here;
this ledger records the observed refund fact for reporting only. Per-lead cost
divisions remain the funnel contract's projection, not this module's.
