# implement-cost — cost and revenue reporting (M5 workstream D)

The reporting bullet's measures over the unit-economics contract
([`docs/contracts/UNIT-ECONOMICS.md`](../../../../docs/contracts/UNIT-ECONOMICS.md)):
generation and outreach costs, support time, revenue, refunds, recurring
attachment and contribution margin — every amount labelled **observed** or
**estimate**.

## Why this shape

The reporting contract is now the governing contract. Its pure rules live in
[`src/economics/unit-economics-rules.mjs`](../../../../src/economics/unit-economics-rules.mjs)
and are rehearsed offline by `node tests/economics-check.mjs`. This module
does not restate that arithmetic:

- `generation`, `outreach`, `support`, `revenue` and `recurring_attachment`
  are **observed** lines summed from records;
- `estimates` holds exactly the declared support and outreach rates applied to
  observed minutes and messages;
- `contribution_margin` is **mixed** in v1 and names
  `support_cost_micro_usd` as its estimated component. A margin line never
  claims to be all-observed.

Intent is never revenue. There is no revenue write route: settlements are
projected from the orders module's own paid snapshots (`service_order`), and
an unpaid or pending order projects nothing. The orders module remains the
only place a named-operator payment transaction can mark an order paid.

## Surface

| Method | Path | Body | Record |
|---|---|---|---|
| `POST` | `/v1/reports/generation-costs` | `{ generation }` | `generation-cost-record` |
| `POST` | `/v1/reports/outreach-costs` | `{ outreach }` | `outreach-cost-record` |
| `POST` | `/v1/reports/support-time` | `{ support }` | `support-time-record` |
| `POST` | `/v1/reports/refunds` | `{ refund }` | `order-refund-record` |
| `POST` | `/v1/reports/recurring-attachments` | `{ attachment }` | `recurring-attachment-record` |
| `POST` | `/v1/reports/assumption-sets` | `{ assumption_set }` | `cost-assumption-set` |
| `GET` | `/v1/reports/economics?period_from=&period_to=&assumptions_version=` | — | the labelled rollup |

Authentication is the API edge's own bearer token, admin scope only; the
workspace and actor come from the token, never the body. Every write is
validated by the frozen rules before it is stored, so a malformed,
overprivileged, cross-workspace or replaying record is refused by the
contract's own name. `assumptions_version` is optional; omitted, the newest
assumption set declared at or before `period_to` is used.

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
platform stream; the six tables are append-only and workspace-scoped.
Settlements are not stored here: the report reads the orders module's own
`service_order` snapshots, so there is exactly one paid-order truth.

## Evidence

The report is served over a real file-backed SQLite store and the real HTTP
edge. `apps/api/test/implement-cost/reporting.test.mjs` posts the frozen
fixture's canonical records, projects the orders fixture's paid order through
`service_order`, and compares the whole rollup field for field with
`tests/fixtures/economics/unit-economics.json`'s `canonical.expected_rollup`.
It also exercises the refusals: intent never counts as revenue, an estimate
never enters an observed line, a refund cannot cross its order, and a
cross-workspace token sees nothing. This is a rehearsal; it charges nothing,
contacts nobody and publishes nothing.
