# M5 acceptance tests (AC-001, AC-002) — API surface

This directory is the M5 acceptance suite for the API app: the tests that
prove the milestone's two acceptance lines, written by workstream F and
enabled by the wiring stream G once the slices mounted in the shipped app.
Every test is named with its AC id, and every fixture is fictional
(`AGENTS.md`: no real lead, contact, token or credential ever appears; hosts
use the reserved `.invalid` TLD, RFC 2606).

The acceptance lines (milestone M5):

> a paid state is reachable only through a named-operator payment transaction,
> and intent never counts as revenue

> funnel counts and cohort denominators reproduce the frozen funnel fixture
> against the live SQLite store, with no assumed conversion rates

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow and the
milestone gate run exactly that, so this suite must stay green. All runtime
and foundation property tests are enabled: the wiring stream removed every
`skip` option once the shipped API mounted the orders, funnel and claim
surfaces.

## The map: clause → file → status

| AC clause | File | Status |
|---|---|---|
| AC-001 — a paid state only through a named-operator payment transaction; intent is never revenue | `ac-001.orders.test.mjs` | enabled against the shipped orders/payment/revenue routes |
| AC-001 foundation — intent/money separation, named operator, frozen paid moment, attribution, one-act tracks, acceptance gate | `ac-001.orders.property.test.mjs` | live |
| AC-002 — funnel counts and cohort denominators reproduce the frozen fixture against the live SQLite store | `ac-002.funnel.test.mjs` | enabled against the shipped `GET /v1/funnel` and SQLite stage/cost tables |
| AC-002 foundation — fixture-exact projection, dedupe, distinct-order paid counts, integer-floored denominators and cost divisions | `ac-002.funnel.property.test.mjs` | live |

The runtime files exercise the shipped `createApp` wiring over the live
file-backed SQLite store; the property files stand on the already-frozen pure
rules in `src/orders/orders-rules.mjs` and `src/funnel/funnel-rules.mjs`. All
of them run through `npm --prefix apps/api test` and are required green by
`tests/m5-acceptance-check.mjs`.

The operator-facing half — the dashboard funnel view — lives in
`apps/dashboard/test/m5/` with its own README.

## Enablement status

The wiring stream removed every `skip` option from this suite and enabled the
dashboard half once the shipped servers mounted the M5 slices. The landed
surface differs from the original draft in one place: M4 owns claim binding
through `POST /v1/claims/authorize`, so there is no bare `POST /v1/claims`
write route. The acceptance test seeds the frozen fixture's claim row into
M4's `claim_record` table through `seedClaimStore` — fixture setup, not a new
claim path — and the order gate still resolves `claim_ref` from the
workspace's own claim log. Contracted behavior remains asserted as written:
the intent/money allowlists, the named-operator requirement, the
transaction’s actual `paid_at` kept distinct from its `recorded_at`, the
frozen `paid_transaction_ref`/`paid_at` pair, the acceptance gate’s
attribution and reference resolution, one track per recorded act, the frozen
funnel stage vocabulary, floored integer denominators and the observed-only
cost division.

## Declared expectations (shipped M5 surface)

The suites drive the shipped app through the existing `withApi` helper
(`createApp(testConfig(overrides))` in `apps/api/test/helpers.mjs`) on an
ephemeral port, over a **real file-backed SQLite database** (`databasePath`),
so the tests exercise the same store the VPS runs (ADR 0006). The workspace
and actor come from the bearer token, never the body. The routes below are the
surface this suite expects; the contracts named in each row are the frozen
behavior.

### Orders, payment and revenue (AC-001)

The contracts are
[`SERVICE-ORDERS-AND-PAID-TRACKING.md`](../../../../docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md)
§1–§6. Every request body carries the contract’s own record under its name
(`{ request }`, `{ consultation }`, `{ order }`, `{ transaction }`, `{ row }`,
`{ claim }`); the server scopes it to the token’s workspace.

| Route | Body | Behavior |
|---|---|---|
The claim fixture is seeded into M4's `claim_record` table by `seedClaimStore` (see below); M5 adds no claim write route. The order module resolves `claim_ref` and `request_ref` against the workspace's own logs; a well-formed id that names nothing refuses `order_reference_unresolved`.

| `POST /v1/pricing/history` | `{ row }` | Appends the pricing config’s own `price-history-record`; append-only, one workspace, one row per service/effective instant. A conflict refuses `price_history_conflict`. |
| `POST /v1/orders/requests` | `{ request }` | Records the intent-only `service-request-record` (`guided` \| `done_for_you`). A price, payment, checkout URL or contact field refuses `service_request_overprivileged`. |
| `POST /v1/orders/consultations` | `{ consultation }` | Records a consultation snapshot; the closed status table and immutable link fields are re-asserted. |
| `POST /v1/orders` | `{ order }` | The acceptance gate, the only birth path: `open`/`unpaid`/`not_started`, no payment binding, the frozen offer attributed to the workspace’s own price history, and both references resolved. A mid-life snapshot refuses `service_order_malformed`; a typed-in price refuses `price_not_in_history`. |
| `POST /v1/orders/payments` | `{ transaction }` | Records the `payment-transaction-record` by its **named operator** (`recorded_by`), with the actual `paid_at` and the operator’s `recorded_at` kept distinct. A blank operator refuses `payment_transaction_malformed`; a URL-shaped reference refuses `payment_reference_is_url`; provider/card/checkout fields refuse `payment_transaction_overprivileged`. |
| `POST /v1/orders/transitions` | `{ order, transaction? }` | One recorded act moves one of the three tracks. `unpaid → paid` requires the passing transaction bound to this order and attributed offer; without it refuses `order_not_paid`. The paid transition freezes the transaction id and its actual `paid_at` on the order snapshot; the server resolves the transaction from its own payment log by id, never from the request body: an unrecorded transaction refuses `order_not_paid`, and a copy differing from the recorded one (reference, operator, shifted moment) or a substituted id refuses `payment_transaction_mismatch`, money before acceptance refuses `payment_before_acceptance`, an entry after the act refuses `payment_after_transition`. |
| `GET /v1/orders?order_id=` | — | The newest snapshot plus its append-only history. A workspace B token gets `404`. |
| `GET /v1/revenue` | — | Revenue counts only **paid orders** and the accepted price of their recorded transactions; `intent_requests` (requests/consultations) is reported separately and never added to revenue. |

Adversarial cases in `ac-001.orders.test.mjs`: an intent alone can never mark
an order paid; a blank/unnamed operator; unauthenticated and ingest-scoped
callers; cross-tenant payment and transition attempts; a doctored transaction
under the frozen id with the moment shifted by one second; a later price row
that cannot unpay an accepted order; a typed-in `$1` order with a matching `$1`
transaction; duplicate and concurrent retries; partial/mismatched payments
that leave no paid state and no revenue; and checkout/provider/card-shaped
fields refused on every record.

### Funnel (AC-002)

The contract is
[`FUNNEL-METRICS.md`](../../../../docs/contracts/FUNNEL-METRICS.md) §1–§5.

| Route | Behavior |
|---|---|
| `GET /v1/funnel?cohort_from=&cohort_to=` | Projects the workspace’s cohort over the live SQLite store: the ten milestone names (`discovered → qualified → generated → approved → contacted → engaged → claimed → imported → published`, with `paid_assistance` as a parallel branch), the in-window discovered denominator, each stage’s `lead_count`/`entry_count`/first instants/median, `of_denominator_ppm` and `of_previous_ppm` as floored integer parts-per-million, the paid branch’s distinct `order_count`, `free_publications`, `paid_without_publication`, per-source attribution and observed-only cost divisions. |

The live-store suite seeds the frozen fixture’s own stage entries and
cost observations through the declared helper `seedFunnelStore(db, input)` in
`tests/helpers/m5-fixture.mjs`. The helper owns the two declared persistence
tables (`funnel_stage_entry`, `funnel_cost_observation`) because the funnel
contract leaves storage to the platform stream; adjust the helper and this
README together if the landed schema differs. The test observes only the
public `GET /v1/funnel` response and compares it field for field with
`tests/fixtures/funnel/funnel-metrics.json`’s `canonical.expected`.

Adversarial cases in `ac-002.funnel.test.mjs`: a restart of the same SQLite
file still reproduces the fixture; two cohorts in one workspace each
return 200 with only their own in-window discovered leads, rows and discovery
spend (the route selects the cohort before projecting; `entry_window_mismatch`
is the pure projection's refusal, covered by `funnel-check.mjs`, never the
outcome of a narrower window); another workspace’s
token sees nothing; an estimated observation refuses `cost_basis_estimated`;
a cohort lead’s trailing outreach spend past `cohort_to` counts while
discovery spend outside the window refuses; and every ratio is the floored
integer part-per-million of observed rows, never a rounded percentage or a
target.

## Shared fixtures and helpers (reusable by the feature streams)

- `tests/helpers/m5-fixture.mjs` — the frozen orders and funnel fixtures
  loaded from `tests/fixtures/` (never re-typed), the fictional workspace and
  operator constants, `ROUTES` (the declared public surface), builders
  (`buildClaim`, `buildServiceRequest`, `buildConsultation`, `buildOrder`,
  `buildPaidOrder`, `buildTransaction`, `buildPriceHistory`,
  `buildRepricedHistory`, `buildAcceptanceRecords`, `canonicalPurchaseRoot`,
  `buildFunnelInput`, `expectedFunnel`, `buildFunnelEntry`,
  `buildCostObservation`), `seedClaimStore` for the claim fixture setup and `seedFunnelStore` for the live-store rehearsal,
  `startRecordingApi` for dashboard tests, and `checkoutShapedKeys` — the
  independent check that no checkout/card/provider-shaped field rides a
  response.
- `tests/helpers/property.mjs` — the repo’s zero-dependency seeded property
  harness (the fast-check equivalent), with a reproducible failing case in
  every failure message.
- `apps/api/test/helpers.mjs` — the existing frozen-clock HTTP harness
  (`withApi`, `TOKENS`, `FIXTURE`).
- `tests/fixtures/orders/orders.json`, `tests/fixtures/funnel/funnel-metrics.json`
  — the owning contracts’ frozen fixtures and expected values; their
  SHA-256s are already pinned by `tests/orders-check.mjs` and
  `tests/funnel-check.mjs`, so a change is deliberate and reviewed.

A green run says nothing about a live payment, a real operator, a real
consultation, a live ledger or a rendered production dashboard; those remain
human-gated.
