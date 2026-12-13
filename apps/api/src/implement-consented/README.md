# Consented lifecycle events API slice (M4)

Implements the runtime half of
[`docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md`](../../../../docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md)
on top of the frozen, offline rules in
[`src/events/lifecycle-events-rules.mjs`](../../../../src/events/lifecycle-events-rules.mjs)
(pinned by `node tests/lifecycle-events-check.mjs`).

The seven event names are the milestone's own: `claim.completed`,
`site.imported`, `onboarding.started`, `assistance.requested`,
`launch.approved`, `site.published`, `service.purchased`. Delivery is signed
(HMAC-SHA256 over the contract's canonical bytes), versioned (`schema_version:
1` on the record and the envelope), idempotent (the workspace's ledger answers
a retry with the original acceptance and `first: false`), replay-protected (a
600-second strict window) and minimal (the frozen allowlists carry referral
ids only — no provider credential, account, URL, contact channel or price).

## Files

| File | Contents |
|---|---|
| `schema.mjs` | Workspace-scoped, append-only event, delivery-attempt and first-acceptance ledger tables, provisioned idempotently on registration |
| `credentials.mjs` | Credential validation, the receiver's bearer-token read, the emitter's direction read and the envelope signer |
| `events.mjs` | `createLifecycleEventService(db, { now, credentials, adapter })` — emit, receive, deliver-pending, the claim timeline read and the attempt audit |
| `mock-adapter.mjs` | The in-process Launch & Own counter — mock initially, actual L&O support is the contract's open point 1 |
| `routes.mjs` | `registerConsentedLifecycleRoutes(...)` — the one wiring seam |

## HTTP surface

| Method | Path | Caller | Purpose |
|---|---|---|---|
| `GET` | `/v1/lifecycle-events?claim_id=` | admin bearer | one claim's lifecycle timeline (the frozen record allowlist) |
| `POST` | `/v1/lifecycle-events/deliver` | delivery credential | the frozen counter: accept a signed event, or refuse it |
| `GET` | `/v1/lifecycle-events/deliver` | — | refused `delivery_route_forbidden`; the counter is POST-only |

A query string on the delivery route refuses `delivery_route_forbidden` before
the body is read. The delivery body is the envelope itself:

```json
{
  "schema_version": 1,
  "kind": "lifecycle-event-delivery",
  "event": { "...": "the frozen lifecycle-event-record" },
  "delivered_at": "2026-12-02T12:20:30.000Z",
  "signature": "<64 lowercase hex>"
}
```

The admin read returns `{ events: [...] }`, oldest first, from the bearer
token's workspace only.

## Wiring (owned by the wiring stream)

`src/server.mjs` is the scaffold entry point and is not edited by this slice.
The wiring stream adds one import and one call inside `createApp`, after the
store is opened and the existing areas are registered:

```js
import { registerConsentedLifecycleRoutes } from './implement-consented/routes.mjs';

const lifecycleEvents = registerConsentedLifecycleRoutes({
  add: (method, path, handler) => router.add(method, path, handler),
  scoped,
  db,
  config,
});
```

The same `lifecycleEvents` instance is what the root-owning slices call when
their own gates accept an act:

```js
lifecycleEvents.emit({
  type: 'claim.completed',
  claim,                 // the claim contract's own record
  verification,          // the owner-verification contract's own record
  delivery: { ... },     // the download's or consumed exchange's evidence
});
```

`emit` runs `projectEvent`; a refusal (unverified claim, unchosen tier, a
failed content check, a manual-door import, a free-riding order, an invented
type) stores nothing. The root-owning slice must never bypass this seam.

## Config

`config.lifecycleCredentials` (or the `credentials` option) is an array of
operator-provisioned entries:

```js
{
  direction: 'lead-engine-to-lo' | 'lo-to-lead-engine',
  workspace_id: '<lowercase UUID>',
  key: '<64 lowercase hex>',       // the direction's HMAC key
  token_sha256: '<64 lowercase hex>' // optional; the receiver's bearer-token hash
}
```

One credential per workspace per direction. The key is never returned by a
route and never rides an event. `token_sha256` is the receiver's own key-store
read; the token itself lives in the calling product's credential store. An
unresolved token authenticates nothing.

`config.launchAdapterMode` is `'mock'` until L&O confirms its counter. This
slice's default adapter is the in-process mock; a real adapter is passed as
`adapter` and must answer to the same `authorizeDelivery` rules.

## Invariants

- **Workspace comes from the credential.** A cross-tenant credential, a
  cross-direction credential and an envelope claiming another workspace all
  refuse; the ledger read is the credential workspace's own.
- **Nothing unsafe is stored.** A root the owning gate would refuse never
  projects, and a record the contract would not build is refused before it
  enters the ledger or the timeline.
- **Idempotent by construction.** The deterministic `event_id` is the event
  table's primary key; the ledger's `(workspace_id, event_id)` is the
  first-acceptance record. A retry answers `first: false` with the original
  `accepted_at`.
- **Replay is dead after 600 seconds.** The window is strict
  `[delivered_at, delivered_at + 600)`; the ledger cannot resurrect a stale
  delivery.
- **A failed attempt spends nothing.** A tampered store, a malformed envelope
  or a bad signature appends no ledger row; the same token can deliver first
  after the cause is fixed.
- **A free claim is not a purchase.** `service.purchased` refuses
  `service_not_paid` for the free tier; a paid order carries only the paid
  kind and the claim reference, never a price.
- **An event is a notice, never a grant.** No route authorizes a deployment,
  repository, provider account or publication.
