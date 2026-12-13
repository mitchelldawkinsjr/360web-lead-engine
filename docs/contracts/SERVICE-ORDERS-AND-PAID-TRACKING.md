# Service orders and paid tracking contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner, who also owns 360Web Solutions and signs for that side. The
contract is accepted as written: §8 records how each open point is decided.
Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged. The milestone's closing
words still govern: **Paid checkout integration only after owner approval**.
No checkout exists in v1; payments are recorded manually, and a checkout is a
future contract of its own (§6).

This contract freezes the first M5 bullet: **Guided/done-for-you
requests, consultation tracking, manual order/payment/fulfilment status,
configurable price history and optional service offers. Track actual
paid transactions separately from expressions of intent. Paid checkout
integration only after owner approval.** The milestone's words map to
the sections: guided/done-for-you requests (§1), consultation tracking
(§2), manual order/payment/fulfilment status (§3), configurable price
history and optional service offers (§4), actual paid transactions
separate from expressions of intent (§5), checkout only after owner
approval (§6).

It is the workstream the frozen contracts already named, each with its
own deferral line. The [claim CTA](CLAIM-CTA-AND-TIER-OFFERS.md) §4:
"Paid order mechanics, fulfilment, service revenue | Pipeline/orders
module; 360Web Solutions" — and its §3 is plainer still: "an owner who
wants the $99 or $299 offer **chooses that tier** (§1's tier choice,
which the orders module takes from there)". The [lifecycle
events](CONSENTED-LIFECYCLE-EVENTS.md) contract froze its
`service.purchased` root as "the paid order record (orders module,
platform workstream)" and left "the paid order record, prices, payment
mechanics" to this module. The [V2
architecture](../architecture/V2-ARCHITECTURE.md) named it in one line:
"Pipeline / orders | Track claim, optional service, and payment state
(no free-claim gate)". This contract is that module's freeze, and the
"no free-claim gate" half is imported, not restated: nothing in it is
ever required for the ZIP.

The boundaries already frozen elsewhere are **not restated** here:

- **the tier vocabulary and the paid kinds** — the [claim
  CTA](CLAIM-CTA-AND-TIER-OFFERS.md)'s own (`guided` \| `done_for_you`,
  its `PAID_TIERS`), imported so a disagreement cannot arise: the
  service kinds here are the CTA's own paid tiers, never a fourth
  offer.
- **the assistance request record** — the [claim
  CTA](CLAIM-CTA-AND-TIER-OFFERS.md) §3's own minimize-data record; a
  consultation below may *link* one by its id, and the id pattern is
  imported, but this contract adds nothing to what the ask may carry.
- **the free route — no paywall, no required call** — the [claim
  CTA](CLAIM-CTA-AND-TIER-OFFERS.md) §2's own freeze: no record in this
  contract is ever a step on any route, and declining every offer here
  is always in contract ([ownership
  boundaries](../architecture/OWNERSHIP-BOUNDARIES.md): "**The free
  claim is never gated.**").
- **owner verification, claim binding, delivery** — the M4 verification
  and download contracts' own; an order below presupposes a claim and
  verifies nothing. Claim ids are the [direct
  download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) contract's own pattern,
  imported.
- **the `service.purchased` projection input** — the [lifecycle
  events](CONSENTED-LIFECYCLE-EVENTS.md) contract's own root shape; this
  contract's projection builds that shape and nothing else, and the
  check below feeds the result to that contract's own emission gate so
  it can never drift.
- **the serve-time activity family** — [preview activity
  events](PREVIEW-ACTIVITY-EVENTS.md) owns the operator-recorded
  `consultation_request` event; the consultation record below is this
  module's own tracking record that sits beside that family, never
  inside it, and no type of either rides the other.
- **the pricing config store** — the pricing config module's
  ([V2 architecture](../architecture/V2-ARCHITECTURE.md)); this contract
  freezes the price-history row shape and the attribution invariant
  every order relies on (§4), not the store.
- **the funnel, attribution and cost/revenue reporting** — the M5
  dashboard and reporting workstreams'; the "paid assistance" branch
  reads the transaction family below only, never the intents, and
  refunds are named in their bullet, not silently added here.
- **the claim, the artifact, the ZIP** — no record below carries a field
  that can touch them; cancelling an order changes website ownership
  exactly nothing ([ADR
  0003](../adr/0003-website-first-free-claim.md) decision 6, imported
  line, no order status named after it).

The frozen fixture
[`tests/fixtures/orders/orders.json`](../../tests/fixtures/orders/orders.json)
is rehearsed offline by `node tests/orders-check.mjs` against the rules
in [`src/orders/orders-rules.mjs`](../../src/orders/orders-rules.mjs).
The fixture's story is the harbor light repair claim family's own: the
canonical consultation links the lifecycle-events fixture's own frozen
assistance ask (`asr_3f8c1a5d9e2b4f7a8c3d`), the canonical order is
born through the acceptance gate at the CTA fixture's own configured
price, and the canonical guided order **is** that fixture's own
canonical purchase root (`ord_5e7a2c9b4d1f8a3e6b0c`, `purchased_at
2026-12-02T18:20:00.000Z`), field for field — the check cross-reads it
and requires this module's projection to reproduce it exactly and to
pass the events contract's own emission gate. The canonical prices are
the claim CTA fixture's own ($99 guided, $299 introductory / $399
standard, under `pricing-2026-12-v1`), themselves ADR 0003's decision
values. The canonical money moved at 18:20 and its operator entered
the record at 18:22 — the two instants §5 keeps distinct — and the
fixture additionally rehearses a delayed entry (a transfer received the
day before it was entered), a typed-in price no configuration ever
carried, and a doctored copy of the canonical transaction under its
own id with the paid moment shifted one second earlier. Replaying
the tables must reproduce every expected verdict exactly, twice
identically, and every frozen refusal code, status and transition must
be rehearsed. A green rehearsal says nothing about a live payment, a
real consultation, a live pricing store or a checkout of any kind — it
charges nothing, calls nobody, and books nothing.

## 1. The service request — guided/done-for-you intent, its own record

The service request is the pipeline's intake: an owner's explicit ask
for a paid launch. It is the downstream record of the CTA contract's own
tier choice ("which the orders module takes from there"), durable,
workspace-scoped, append-only like every record here.

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `service-request-record` | `service_request_malformed` |
| `request_id` | `srq_<20 lowercase hex>` — a fresh id per request | `service_request_malformed` |
| `workspace_id` / `lead_ref` | scoped; the requester is the claim session's own lead | `service_request_malformed` |
| `service` | one of the CTA contract's own paid tiers, imported — `guided` \| `done_for_you`. The free claim is the product, not a service request, and a fourth kind is an invented offer the CTA would never have displayed | `service_unknown` |
| `requested_at` | a valid instant | `service_request_malformed` |
| `claim_ref` | `null` or a claim id — **nullable by design**: an owner may ask from the claim portal or inbound, before, during or after claiming; the request links to a claim when one exists and never requires one | `service_request_malformed` |

- **The allowlist is the whole of it.** A record carrying anything else
  — a price, a payment, a checkout url, a contact channel, a message
  body — refuses `service_request_overprivileged`. A request is an
  **expression of intent, never a quote and never a payment**: no field
  exists here that money could ride, which is §5's separation stated at
  the intake.
- **Intent is tracked, never counted.** This record opens the intent
  side of the funnel; it may precede an order, outlive one, or never
  become one. Nothing in this contract treats a request as revenue, and
  the reporting workstreams must not either.

## 2. Consultation tracking — the talk, recorded and never a gate

A consultation is a conversation an operator tracks: the owner asked
to talk services or pricing, a call was scheduled, it happened, it
ended. The record is this module's own; the ask that produced it may be
the activity contract's operator-recorded `consultation_request` event
or the CTA's assistance ask, and the record links the latter by id when
it exists.

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `consultation-record` | `consultation_record_malformed` |
| `consultation_id` | `con_<20 lowercase hex>` — one id per tracked consultation | `consultation_record_malformed` |
| `workspace_id` / `lead_ref` | scoped | `consultation_record_malformed` |
| `claim_ref` / `assistance_ref` | `null` or the owning record's id — the CTA contract's own assistance pattern, imported; nullable by design: a talk may precede or skip both | `consultation_record_malformed` |
| `status` | `requested` \| `scheduled` \| `held` \| `cancelled` \| `declined` — closed | `consultation_status_unknown` |
| `scheduled_for` | a valid instant when `status` is `scheduled`, `null` otherwise — the appointment time lives on the scheduled snapshot and nowhere else | `consultation_record_malformed` |
| `status_at` | a valid instant | `consultation_record_malformed` |

- **The conversation stays outside.** A note, a transcript, an outcome
  text, a quoted price riding the record refuses
  `consultation_record_overprivileged` — the minimize-data discipline
  the activity contract froze for the ask, kept for the talk. What the
  funnel learns from a consultation is its status and its instants,
  nothing else.
- **Append-only snapshots.** A status change is a new record with the
  same `consultation_id` and a strictly later `status_at`; the frozen
  transition table is the only path, and the immutable fields
  (`workspace_id`, `lead_ref`, `claim_ref`, `assistance_ref`) never move:

```text
requested → scheduled → held → declined
    │           │
    └───────────┴────→ cancelled
```

  | # | Verdict | Rule |
  |---|---|---|
  | 1 | propagate | either record fails §2's own validator — a status the contract would never have recorded transitions nothing |
  | 2 | refuse `consultation_transition_malformed` | identity or immutable fields changed, or `status_at` did not advance |
  | 3 | refuse `consultation_transition_unknown` | a from → to pair outside the frozen table — a skipped step, a no-op, a transition out of a terminal status |

- **Never a gate, in either direction.** No consultation is ever
  required for the free ZIP (the CTA contract's route refuses it by step
  kind), and no consultation is required to request, accept or pay for
  a service here: the tables above do not couple to any other record,
  and a request, order or payment that never had a consultation is
  fully in contract.

## 3. The order — three manual status tracks, one frozen accepted price

The order is the paid service's spine: who asked for it
(`request_ref`), which claimed site it serves (`claim_ref` — an order
without a claim cannot exist, because the paid tiers launch a claimed
artifact and the events contract's purchase root requires one), what
was accepted (`service` at `accepted_price_usd`, under
`pricing_config_version`, at `accepted_at`), where it stands — **three
separate manual tracks** — and, once the payment track has moved,
which transaction's money moved it (`paid_transaction_ref`, the id the
paid transition froze) and when that money moved (`paid_at`, the
transaction's actual paid moment, frozen beside it):

**Every order is born through acceptance.** `acceptServiceOrder` is
the mandatory birth gate, and the acceptance is the initial unpaid
snapshot itself: `open`, `unpaid`, `not_started`, no payment binding,
its own `status_changed_at` at or after the `accepted_at` it records.
§4's attribution is a precondition of the birth, never an
after-the-fact audit — the row in force for the order's service at the
accepted instant must carry exactly the price and the config version
the order freezes, from the order's own workspace's history, or the
order refuses and is never born (`price_not_in_history`, through §4's
own gate; a malformed or conflicted history refuses through its own).
An order the module cannot attribute to its workspace's configuration
is a price someone typed in. **Its references resolve too:** the gate
takes the workspace's own claim and request logs, and `request_ref`
must name a valid request in the order's workspace for the same lead,
the same service and (when the request names one) the same claim,
while `claim_ref` must name a claim in the order's workspace for the
same lead — the direct download gate's own scope-by-workspace
discipline. A well-formed id that names no record, or another
workspace's record, refuses `order_reference_unresolved`: no order is
born attributed to a claim or request that does not exist. A snapshot that is not a birth (already
paid, already cancelled, mid-fulfilment, carrying a payment binding)
refuses `service_order_malformed`: the gate creates the initial unpaid
snapshot and nothing else.

| Track | Vocabulary | Frozen transitions |
|---|---|---|
| `order_status` | `open` \| `cancelled` | `open` → `cancelled` |
| `payment_status` | `unpaid` \| `paid` | `unpaid` → `paid` — **only with a recorded paid transaction (§5) whose offer §4 attributes to the workspace's own configuration** |
| `fulfilment_status` | `not_started` \| `in_progress` \| `delivered` \| `cancelled` | `not_started` → `in_progress` → `delivered`, with `cancelled` reachable from `not_started` and `in_progress` |

Every transition is an operator's recorded act — **manual** is the
milestone's own word, and the module has no automatic transition path
at all. An update is a new snapshot with the same `order_id`:

| # | Verdict | Rule |
|---|---|---|
| 1 | propagate | either snapshot fails the order validator — a shape, status or service the contract would never have recorded updates nothing |
| 2 | refuse `order_update_malformed` | identity changed (`order_id`, `workspace_id`), an immutable offer field changed (`lead_ref`, `claim_ref`, `request_ref`, `service`, `accepted_price_usd`, `pricing_config_version`, `accepted_at`), `status_changed_at` did not advance, or **more than one track moved at once** — one recorded act moves one track |
| 3 | refuse `order_transition_unknown` | a from → to pair outside the frozen table for the track that moved — a no-op, a skipped step, a transition out of a terminal status |
| 4 | refuse `order_not_paid` | the payment track moved `unpaid` → `paid` without a passing §5 transaction bound to this order — **an intent can never mark an order paid; this is the separation with its own name** |
| 5 | refuse `price_not_in_history` / `price_history_malformed` / `price_history_conflict` | the payment track moved for an offer the workspace's own configuration does not attribute — §4's gate re-verifies the accepted price and version against the workspace's validated history before any money is read: **the money path is closed to unattributed orders, however shape-valid their records are** |
| 6 | refuse `payment_order_mismatch` / `payment_transaction_mismatch` / `payment_amount_mismatch` / `payment_before_acceptance` / `payment_after_entry` / `payment_after_transition` | the transaction names another order, is not the one the paid snapshot freezes (`paid_transaction_ref`) or does not carry the moment it froze (`paid_at`), disagrees with the accepted price, its paid moment precedes the acceptance it pays for, its paid moment follows its own operator entry, or its entry follows the snapshot's own act — **the paid moment is frozen at the transition and cannot move after it, not even by a second** |
| 7 | refuse `order_update_malformed` | a transaction riding a non-payment update — a payment that pays no track is out of shape |
| 8 | **record the update** | the new snapshot, append-only; the previous one stays |

- **A paid order names its transaction and its moment.**
  `paid_transaction_ref` and `paid_at` are `null` until the payment
  track moves to `paid`; the transition freezes the recorded
  transaction's id **and actual paid moment** onto the snapshot, and
  both are immutable after that — an edit through any other track is
  tampering, `order_update_malformed`. A paid order missing either,
  and an unpaid order carrying either, are all malformed
  (`service_order_malformed`): the order's payment state and the money
  that moved it — id and moment together — are one binding, never a
  coincidence of matching fields. The chronology around the transition
  is total: the acceptance precedes the money (`paid_at` after
  `accepted_at`), the money precedes its own entry (`paid_at` at or
  before the transaction's `recorded_at`, `payment_after_entry`
  otherwise), and the entry precedes the act that marked the order
  paid (`recorded_at` at or before `status_changed_at`,
  `payment_after_transition` otherwise) — the operator records the
  money, then the order follows it.
- **The accepted price never changes.** It is part of the immutable
  offer, not a status: a price change is a new pricing-config row (§4)
  and a new order if one is ever accepted under it — never an edit to a
  live order, which is what "a price change re-renders the offer, never
  edits it" means once money is involved.
- **No status touches the website.** No field here can reach the claim,
  the artifact or the ZIP; `cancelled` — order or fulfilment — cancels
  the service only ([ADR
  0003](../adr/0003-website-first-free-claim.md) decision 6).

## 4. The price history — configurable, append-only, attributable

Prices are configuration
([ADR 0003](../adr/0003-website-first-free-claim.md) decision 5: "Keep
pricing configurable and versioned per workspace"), and configuration
with no history cannot be audited. This contract freezes the row the
pricing config module appends and the attribution every order must
survive:

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `price-history-record` | `price_history_malformed` |
| `workspace_id` | one workspace per history; a row from another workspace refuses | `price_history_malformed` |
| `service` | one of the CTA contract's own paid tiers, imported — the free claim has no price row; the free claim is the product | `price_history_malformed` |
| `price_usd` | a positive integer — a configured price, never $0 | `price_history_malformed` |
| `introductory` / `standard_price_usd` | the CTA offer's own pair: `introductory: true` requires a `standard_price_usd` above the price; anything else carries neither field | `price_history_malformed` |
| `pricing_config_version` | non-empty — the version the CTA displays and the order freezes | `price_history_malformed` |
| `effective_from` | a valid instant — the row is in force from this instant until a later row supersedes it | `price_history_malformed` |

- **Append-only.** A price change is a new row with a later
  `effective_from`; an existing row is never edited and never deleted.
  Two rows for the same service at the same `effective_from` refuse
  `price_history_conflict` — an ambiguous history cannot resolve.
- **Attribution is the tooth, and it is mandatory twice.**
  `checkServiceOfferPrice` resolves the row in force for the order's
  `service` at the order's `accepted_at` (the latest row whose
  `effective_from` is at or before it) and requires the order's
  `accepted_price_usd` **and** `pricing_config_version` to match it —
  else `price_not_in_history`. The history must be the order's own
  workspace's: `checkPriceHistory` holds one history to one workspace,
  and attribution requires that workspace to be the order's — a
  foreign history behind an otherwise perfectly matching row is the
  same refusal, because another workspace's configuration can never
  attribute this order's price. No row in force (an order accepted
  before the first row), a price no row ever carried, a version that
  was never configured: all the same refusal, because none of them can
  be attributed. An order the module cannot attribute to configuration
  is a price someone typed in, and the module refuses it — **at the
  birth gate (§3's `acceptServiceOrder`), before the initial unpaid
  snapshot exists, and again on the money path (§3's paid transition,
  §5's purchase projection), before any money can move or project.**
  Attribution is a precondition of both, never a separate optional
  audit: a shape-valid order at $1, paired with a shape-valid $1
  transaction, refuses `price_not_in_history` at acceptance, at the
  paid transition and at the projection alike. **After birth the offer
  is frozen:** the birth gate resolves the row in force at
  `accepted_at`, while the money path only requires that a row for the
  order's service carrying its frozen price and version, effective at
  or before `accepted_at`, still exists in the workspace's history.
  The history is append-only, so that row never disappears — a later
  price change, even one appended effective at the accepted instant
  itself, can never unpay or unproject an order already accepted.
- **Optional is structural.** No row, no order, no payment is ever
  required for the ZIP, and the free claim appears in no history: the
  offers are optional because the [ownership
  doc](../architecture/OWNERSHIP-BOUNDARIES.md) froze the free claim
  ungated and this contract's records cannot gate it — they are not
  steps on any route and the CTA contract's validator owns every
  route.

## 5. The paid transaction — actual money, separate from intent

The payment-transaction-record is the **only** record that says money
moved, and it says so the only way v1 honestly can: an operator
records it.

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `payment-transaction-record` | `payment_transaction_malformed` |
| `transaction_id` | `txn_<20 lowercase hex>` | `payment_transaction_malformed` |
| `workspace_id` / `order_id` | scoped; the order the transaction pays | `payment_transaction_malformed` |
| `amount_usd` | a positive integer that must equal the order's `accepted_price_usd` when applied | `payment_amount_mismatch` |
| `reference` | a non-empty string the operator uses to name the out-of-band evidence (an invoice or receipt number) — **a url shape refuses its own refusal**: no checkout link can ever ride this record | `payment_reference_is_url` |
| `recorded_by` | a named operator — **manual means a human recorded it**; a payment nobody recorded is not a payment | `payment_transaction_malformed` |
| `paid_at` | a valid instant — **the actual paid moment**: when the money moved, the moment the purchase projects and the paid transition freezes | `payment_transaction_malformed` |
| `recorded_at` | a valid instant — **the operator's entry**: when the record was made, the audit moment, kept distinct from `paid_at` by design; the money precedes its own entry (`paid_at` at or before `recorded_at`) | `payment_transaction_malformed` / `payment_after_entry` |

- **Two instants, two truths.** `paid_at` is when the money moved;
  `recorded_at` is when the operator entered the record. An operator
  entering a transfer received yesterday records `paid_at` as
  yesterday and `recorded_at` as today — the purchase projects from
  yesterday (the moment money actually moved) while the audit trail
  keeps today's entry, and neither instant is lost to the other. The
  chronology is total and validated end to end: the acceptance
  precedes the money (`paid_at` after the order's `accepted_at`,
  `payment_before_acceptance` otherwise), the money precedes its own
  entry (`paid_at` at or before `recorded_at`, `payment_after_entry`
  otherwise — a record claiming money moved after it was recorded is
  not a record of something that happened), and the entry precedes the
  act that marks the order paid (`recorded_at` at or before the
  snapshot's `status_changed_at`, `payment_after_transition`
  otherwise).
- **The allowlist is the whole of it.** A provider name, a card or bank
  field, a credential, a checkout url riding the record refuses
  `payment_transaction_overprivileged`. Payment details stay with
  whoever processed the payment, outside this contract entirely.
- **Two families, no crossing field.** The intent family (§1 requests,
  §2 consultations, the CTA's tier choices and assistance asks) carries
  no price, no payment and no transaction; the money family (§5
  transactions) binds an order and carries nothing else. A request can
  never become a payment by editing a field, because no field exists
  for it; the only bridge is §3's `order_not_paid`-guarded transition.
- **The purchase projects from the money, never the intent.**
  `projectServicePurchase` emits the lifecycle events contract's own
  root (`paid-service-order-record`) **only** from an order whose
  `payment_status` is `paid`, whose offer §4 attributes to the
  workspace's own configuration, and **only** from the facts the paid
  transition froze: the presented transaction's id must be the order's
  `paid_transaction_ref` and its paid moment must be the order's
  `paid_at` (`payment_transaction_mismatch` otherwise), its entry must
  be at or before the snapshot's own act (`payment_after_transition`
  otherwise), and its amount must be the accepted price
  (`payment_amount_mismatch` otherwise). Every fact the projection
  consumes is a frozen fact — the root's `purchased_at` is the paid
  moment the transition froze, the transaction's own `paid_at` verified
  against it on every replay — so substituting a transaction, or
  replaying a doctored copy under the frozen id with the moment
  shifted even one second, cannot move the reported paid instant:
  replay reproduces the same root byte for byte, and a conflict
  refuses. The purchase moment is the money's own — not the request's
  instant, not the order's acceptance, not the operator's entry, not
  the update's clock: the funnel's "paid assistance" counts the
  moments money actually moved. An unpaid order refuses `order_not_paid`
  and projects nothing, however long its intent side has existed.

## 6. No checkout before owner approval

v1 has **no paid checkout integration at all**: payment arrives
out-of-band — an invoice paid, a transfer received, whatever the
operator and customer arranged outside the system — and the operator
records it (§5). The teeth are structural, not aspirational:

1. **The transaction allowlist refuses every checkout-shaped thing by
   absence** — no url field, no provider field, no card field exists on
   any record in this contract, and the url shape on `reference` has
   its own refusal.
2. **The module surface structurally cannot charge**: the frozen export
   surface carries no charge-, checkout- or provider-shaped name, and
   the check refuses any that appear.
3. **The gate is the milestone's own sentence.** A paid checkout
   integration — any code path that collects payment — requires the
   owner's explicit approval, a contract of its own at G1, and a
   `schema_version` bump here (new record shapes for a new reality,
   never a silent widening of these). No agent may claim checkout
   support from a green rehearsal; a rehearsal that charges nothing is
   the point, and per-deploy payment evidence is G7's and the owner's
   ([lifecycle and review
   gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).

## 7. What this contract does not define

| Topic | Owned by |
|---|---|
| The tier vocabulary, the paid kinds, the assistance record | [claim CTA](CLAIM-CTA-AND-TIER-OFFERS.md), imported |
| The free route, no paywall, no required call | [claim CTA §2](CLAIM-CTA-AND-TIER-OFFERS.md) — nothing here is a route step |
| Owner verification, claim binding, idempotent claims | [owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) |
| ZIP delivery, rights, direct download | [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) (claim ids' owner, imported) |
| The `service.purchased` vocabulary, delivery, counters | [lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md) — this contract only builds its root |
| The serve-time activity family (`consultation_request` and its kin) | [preview activity events](PREVIEW-ACTIVITY-EVENTS.md) |
| The pricing config store, versions, commercial terms | pricing config module; 360Web Solutions sets terms ([ownership](../architecture/OWNERSHIP-BOUNDARIES.md)) |
| Refunds, partial payments, revenue/cost reporting | M5 reporting workstream — a `schema_version` bump here, never a widening |
| The funnel views, attribution, denominators, cost per paid lead | M5 dashboard workstream — reads §5's family only |
| Where order, consultation and transaction records persist | platform workstream (D1 mirror or R2 prefix) |
| A paid checkout integration | nobody yet — §6's owner approval precedes any owner |

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **A closed payment-evidence vocabulary** — v1 carries `reference`
   and `recorded_by` only; should the owner want evidence kinds
   (invoice, transfer, card-present) as a closed vocabulary, that is
   an amendment, and what each kind obliges the operator to verify is
   the owner's call.
2. **Refund records** — the reporting workstream's bullet names
   refunds; they are a `schema_version` bump here (a refund
   transaction kind and a payment transition out of `paid`), landed
   with that workstream, never a silent fifth status.
3. **Growth services beyond the two launch tiers** — [ADR
   0003](../adr/0003-website-first-free-claim.md) decision 4 names
   customization, maintenance, SEO, automation, content and growth
   services sold separately; adding service kinds is a version bump of
   the imported paid vocabulary, never a silent fourth offer on the
   CTA.
4. **Currency** — `price_usd` freezes USD in v1, mirroring the CTA's
   `price_usd`; multi-currency is a `schema_version` bump.
5. **Rescheduling a scheduled consultation** — v1 has no
   `scheduled` → `scheduled` transition (the no-op refuses); a
   reschedule today is cancel plus a new consultation. Confirm, or add
   a transition by amendment.
6. **Where these records persist** — the D1 mirror or an R2 prefix
   (platform workstream), mirroring the activity and CTA contracts'
   own open points.
7. **Order copy for operator views** — the query/console workstream's
   when it renders these records; the frozen vocabularies here are
   data, not wording.

## 9. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/orders-check.mjs`. A fixture change fails the check until the
  pin is updated deliberately (AGENTS.md freeze policy; never re-freeze
  to make an unexplained failure green — include the full fixture diff
  in the pull request).
- The fixture is fictional. The canonical story is the harbor light
  repair claim family's own, on one clock: the owner claimed free
  (the handoff fixture's own ticket), asked for help (the
  lifecycle-events fixture's own assistance ask), talked
  (requested → scheduled → held), requested the guided launch,
  accepted it through the birth gate at the CTA fixture's own
  configured price, paid out-of-band (the money moved at 18:20, its
  operator entered the record at 18:22, and the canonical paid
  snapshot freezes the canonical transaction's id and that paid
  moment), and the order was fulfilled — the canonical
  purchase projection reproducing the lifecycle-events fixture's own
  canonical `service.purchased` root field for field. The superseded $129 guided
  price row, the declined and cancelled consultation twins, the
  done-for-you twins, the typed-in $1 order with its matching $1
  transaction, the early paid pair, the delayed entry (a transfer
  received the day before it was entered), the shifted-moment copy of
  the canonical transaction and every refusal case are invented
  rehearsal data. Every case is marked `seed_story` (values
  cross-read from a frozen fixture or the ADR) or `hypothetical`
  (invented scenario data), and the check requires the marking.
- The check requires the whole frozen vocabulary to be rehearsed —
  every refusal code (all 27), every consultation status and allowed
  transition, every order, payment and fulfilment status and allowed
  transition, and both paid kinds on the accepted side of every table
  — no dead vocabulary can accrete — and it replays every table twice,
  requiring byte-identical output. It cross-reads the claim-bundle
  manifest, the claim CTA fixture's own prices and config version, the
  lifecycle-events fixture's own canonical order, and ADR 0003's own
  decision lines; it cross-verifies the birth gate (the canonical
  order must pass acceptance, and a typed-in price must refuse it),
  the frozen id-and-moment binding (a doctored copy of the canonical
  transaction under its own id, moment shifted, must refuse the
  projection) and the canonical chronology (`paid_at` at or before
  `recorded_at`, `recorded_at` at or before the paid act); it verifies
  the module's export surface (exactly the
  frozen names; imports exactly the sibling contracts' own
  vocabularies — the CTA's paid tiers and assistance pattern, the
  direct-download claim pattern, the events order pattern and root
  fields — and no charge-, checkout- or provider-shaped export may
  exist), and it feeds the canonical projection to the lifecycle
  events contract's own emission gate, which must accept it.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the paid
  tier vocabulary and assistance record this contract imports; the
  tier choice this module takes from there; the free route nothing
  here may gate
- [Consented lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md) — the
  `service.purchased` root this contract's projection must build and
  whose emission gate the check cross-validates; the deferral this
  contract answers
- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — the
  operator-recorded `consultation_request` family this tracking record
  sits beside, never inside; the minimize-data discipline §2 mirrors
- [Direct ZIP download, rights and ownership portability](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)
  — the claim id pattern imported here; the delivery an order
  presupposes and never re-verifies
- [Owner verification and claim binding](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
  — the verified owner behind every request, order and transaction
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) —
  "the free claim is never gated," the line every section here keeps
  by not gating it
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; the "Paid service — separate order; no
  effect on website ownership" row §3 enforces; G7 and the owner gate
  any future checkout
- [ADR 0003](../adr/0003-website-first-free-claim.md) — prices as
  configuration, the free claim as the product, and decision 6's line
  that cancelling a paid service never removes the website
- [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md) —
  versioned contracts, workspace-scoped from day one
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — the
  Pipeline/orders module this contract freezes; the pricing config
  module whose history rows §4 freezes
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only, never contact, never publish, never change an external account
