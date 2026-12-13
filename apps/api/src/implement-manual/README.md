# Manual order, payment and fulfilment tracks (M5)

The runtime half of
[docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md](../../../../docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md):
guided/done-for-you requests (§1), consultation tracking (§2), the three
manual order tracks (§3), the append-only price history (§4) and the
operator-recorded payment transaction (§5), over the live SQLite store
(ADR 0006).

The verdicts are not re-implemented here. `src/orders/orders-rules.mjs` owns
them — the birth gate's attribution, one-act-per-update, the named operator,
the frozen paid moment, the purchase projection — and this module stores the
verdicts and reads them back. `tests/orders-check.mjs` keeps the rules and
their fixture in step.

## Files

| File | Contents |
|---|---|
| `schema.mjs` | Workspace-scoped, append-only tables and their triggers, provisioned idempotently on registration |
| `orders.mjs` | `createManualOrderStore(db, { claims })` — the store-backed operations the contract leaves to the runtime |
| `routes.mjs` | `registerManualOrderRoutes({ add, scoped, withJson, db, claims })` — the one wiring seam |

## Wiring (owned by the wiring stream)

`src/server.mjs` is the scaffold entry point and is not edited by this slice.
The wiring stream adds one import and one call inside `createApp`, after the
store is opened and the existing areas are registered:

```js
import { registerManualOrderRoutes } from './implement-manual/routes.mjs';

// inside createApp, after provisionWorkspace(...)
registerManualOrderRoutes({
  add: (method, path, handler) => router.add(method, path, handler),
  scoped,
  withJson,
  db,
  // The M4 claim store's reader: (workspaceId) => claim records
  // ({ claim_id, workspace_id, lead_ref, ... }). Omitted, a `claim` table
  // is read when it exists; every claim reference stays unresolved
  // otherwise, and the gate refuses `order_reference_unresolved`.
  claims: (workspaceId) => /* the claim stream's own lookup */ [],
});
```

Every route is `scoped('admin', ...)`: the workspace and actor come from the
bearer token, never the body. The surface is `/v1/pricing/history`,
`/v1/orders/requests`, `/v1/orders/consultations`, `POST /v1/orders`,
`/v1/orders/payments`, `/v1/orders/transitions`,
`GET /v1/orders?order_id=` and `GET /v1/revenue`.

## Invariants

- **Every read and write is workspace-scoped.** A record naming another
  workspace is refused before storage; reads never cross a tenant.
- **Birth only through acceptance.** An order exists only as an attributed,
  reference-resolved unpaid snapshot. A typed-in price is never born, and the
  same attribution is re-verified on the money path.
- **Only a recorded transaction pays.** The transition resolves the
  transaction from this module's own log by id. An unrecorded id refuses
  `order_not_paid`; a copy differing by any field refuses
  `payment_transaction_mismatch`. A body is never evidence.
- **The paid moment is frozen.** The paid act freezes `paid_transaction_ref`
  and the transaction's actual `paid_at` onto the snapshot. `recorded_at` (the
  operator's entry) is kept apart from `paid_at` (when money moved), and
  neither is ever the act's clock.
- **One act, one track.** Each update advances exactly one track along its
  frozen table; snapshots are append-only and the triggers abort UPDATE and
  DELETE.
- **Instants, not spellings.** Keys use epoch-millisecond columns
  (`effective_from_ms`, `status_changed_at_ms`, `status_at_ms`), so one instant
  spelled `Z`, `+00:00` or `-05:00` is one key. The latest snapshot is the last
  one appended (`rowid`); nothing is ordered by raw client-spelled text. A new
  price row is validated against the whole stored history before insert, so it
  can never make the history ambiguous.
- **The actor is recorded.** Every `service_*` row has a NOT NULL `actor`
  column from the bearer token (`ctx.actor`), outside the contract's JSON
  record. `recorded_by` remains the operator's declaration; `actor` is who
  made the call. A write with no actor refuses `actor_required` (403).
- **Intent is never revenue.** `GET /v1/revenue` counts paid orders whose
  frozen transaction still projects a purchase; requests and consultations
  are reported separately and never added to money.
- **No checkout exists.** No route, record or response carries a checkout,
  card, provider or session field — the contracts' allowlists are the whole
  record. No export of money data exists here.
