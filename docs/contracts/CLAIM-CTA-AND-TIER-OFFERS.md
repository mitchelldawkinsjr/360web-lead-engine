# Claim CTA and tier offers contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §5 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the first M4 bullet: **the claim CTA presents the
whole offer — $0 ZIP ownership, a $99 guided launch, and a $299
introductory professional launch — the free route to the ZIP carries no
paywall and no required call, and an explicit assistance request is a
separate act from the claim.** The milestone's words map to the
sections: clearly offers all three tiers with their prices (§1), no
paywall or required call on the free route (§2), explicit assistance
request separate from claim (§3).

It is the workstream the origin separation contract named when it froze
the claim chrome's anchor and separation but left its content to the
claims workstream: "the claim chrome's wording is the claims
workstream's (G5); only its anchor and its separation are frozen here"
(its §6) and "claim entry link format, owner verification, tier
records, claim wording — claims workstream (G5)" (its §7). The claim
origin serves "owner verification, tier choice, the free ZIP download,
the Launch & Own ticket presentation" (its §1); this contract freezes
what the tier choice is offered and what the free route may demand. It
also operationalizes two lines already frozen as boundaries: the
ownership doc's "**The free claim is never gated.** No payment,
subscription, mandatory call, or sales conversation may be required to
receive the ZIP. Optional services are separate and disclosed."
([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)) and
[ADR 0003](../adr/0003-website-first-free-claim.md)'s three-tier
decision with "prices live in pricing config, never in the ticket" and
"never let a price change alter eligibility or the free path."

The milestone says "Preview CTA"; this contract names it the **claim
CTA** because the preview origin cannot carry one and never may: the
unofficial banner is text-only
([preview §5](PREVIEW-LINKS-AND-SAFETY.md) `banner_not_text`), and a
claim control on the untrusted origin is refused
([origin §6](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
`claim_control_on_untrusted_origin`). The CTA lives on the
authenticated claim origin, inside the claim chrome whose anchor and
origin that contract already froze. The preview leads to it; it is the
preview's call to action the way the outreach link is the preview's
door.

The boundaries already frozen elsewhere are **not restated** here:

- **the claim origin, the chrome anchor, the session rules** —
  [origin separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) §1, §5,
  §6: this contract freezes the offer content inside chrome it does
  not own, served on an origin it does not choose.
- **the claim record and its `tier` field** — [artifact and claim
  records](ARTIFACT-AND-CLAIM-RECORDS.md) §3: `free` \| `guided` \|
  `done_for_you`, the choice only, **prices never in the record**. The
  tier vocabulary below is that contract's own, and the CTA is a
  projection of pricing config and the frozen artifact — not a record,
  and never a second claim shape.
- **the ticket exchange and the "Open in Launch & Own" presentation** —
  [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
  §4: the optional `lo_handoff` step below terminates at that
  contract's presentation, and the free claim never requires it.
- **owner verification** — the M4 verification workstream: the free
  route's first step *presupposes* a verified owner record; this
  contract adds nothing to what verification may ask, and a required
  call is refused here whatever verification asks.
- **the ZIP itself, its rights and asset license display** — the M4
  direct-download workstream: the `zip_download` step terminates at
  that contract's delivery; the CTA only names the deliverable.
- **pricing config storage and versioning** — the pricing config module
  ([V2 architecture](../architecture/V2-ARCHITECTURE.md)): this
  contract freezes the invariants any workspace's config must produce
  for the CTA (§1), not the config store.
- **paid fulfillment** — the Pipeline/orders module: choosing a paid
  tier records the choice and enters a separate order path
  ([lifecycle §4](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) "Paid
  service — separate order; no effect on website ownership"); no order
  mechanics are frozen here.
- **the lifecycle events** — the M4 events workstream's proposed
  minimal set (`claim.completed`, `assistance.requested`,
  `service.purchased`): the records this contract freezes are the
  claim-side roots those events project; the vocabulary is theirs. The
  [activity events contract](PREVIEW-ACTIVITY-EVENTS.md) already froze
  the operator-recorded `assistance_request`; this contract's record is
  the claim-portal control's own, and it adds no event vocabulary.

The frozen fixture
[`tests/fixtures/claim/claim-cta.json`](../../tests/fixtures/claim/claim-cta.json)
is rehearsed offline by `node tests/claim-cta-check.mjs` against the
rules in [`src/claim/claim-cta-rules.mjs`](../../src/claim/claim-cta-rules.mjs).
The fixture's story is the handoff fixture's own claim story — harbor
light repair's frozen manifest (workspace, lead, artifact, bundle
digest) and the frozen free-tier ticket
(`claim_4f9c1e2b7a6d5f0e3c8b`) — and the canonical prices are ADR
0003's own ($0 / $99 / $299 introductory / $399 standard), asserted
against the ADR text so this contract cannot drift from the decision
it offers. Replaying the tables must reproduce every expected verdict
exactly, twice identically, and every frozen refusal code, tier, step
kind, call kind, control and marker must be rehearsed. A green
rehearsal says nothing about a live claim origin, a real claimer, a
rendered page, or a live pricing store; per-deploy evidence is G7's job
— and it charges nothing, calls nobody, and books nothing.

## 1. The offer set — all three tiers, from configuration

The CTA presents exactly one offer set: a projection of the workspace's
versioned pricing config onto one frozen artifact. Prices are
configuration ([ADR 0003](../adr/0003-website-first-free-claim.md)
decision 5); the fixture freezes the ADR's own current values as the
example, and the *rules* freeze what any workspace's config must produce
— the CTA never invents a price and never hides a tier.

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `claim-offer-set` | `offer_set_malformed` |
| `workspace_id` / `lead_ref` | scoped; equals the artifact record's | `offer_set_malformed` |
| `pricing_config_version` | non-empty; the config version whose prices are displayed — a config change re-renders the CTA, never edits it | `offer_set_malformed` |
| `artifact_id` / `bundle_sha256` | the frozen version the owner receives — every tier delivers these exact bytes | `offer_set_malformed` |
| `offers` | exactly three, one per frozen tier, no duplicates, no extras | `offer_set_malformed`, `tier_missing`, `tier_unknown` |

Per-offer rules:

| Field | Rule | Refusal |
|---|---|---|
| `tier` | one of the frozen three, each offered exactly once — the CTA never hides a tier, paid ones included | `tier_missing`, `tier_unknown` |
| `price_usd` | `free`: `0` — the free claim is not a price, it is the product ([ADR 0003](../adr/0003-website-first-free-claim.md)); a config that prices it refuses. `guided` / `done_for_you`: a positive integer from config | `free_tier_priced`, `price_not_configured` |
| `statement` | the offer's displayed copy; every statement names the ZIP deliverable (`ZIP`) — the site files are included in **every** tier, so no paid tier can hold the site hostage ([ADR 0003](../adr/0003-website-first-free-claim.md) decision 6: declining or cancelling a paid service never removes the website) | `offer_without_free_deliverable` |
| | each paid offer's statement renders its configured price (`$99`, `$299`) | `offer_price_not_displayed` |
| | the free offer's statement carries the three frozen markers — `$0`, `no payment`, `no call` — the milestone's "$0 ZIP ownership" promise (the ZIP itself named by the deliverable row above) with the free-route guarantee said on the offer itself, mirroring the preview banner's "no payment or account is required" | `free_offer_unclear` |
| `introductory` | a paid offer may carry `introductory: true` with `standard_price_usd` (a positive integer above the configured price); an introductory offer **must say so and name the standard price** — `$299 introductory` with `$399` displayed, never a silent price rise. On the `free` tier the field refuses by shape: an "introductory" free claim would imply the free path ends | `intro_price_undisclosed`, `offer_set_malformed` |

The copy markers are presence-and-shape teeth in the outreach
contract's discipline: whether the wording is *good* wording is G5's
human judgment; what the rules guarantee is that no CTA can render
without a $0 free offer that names the ZIP and promises no payment and
no call, both paid tiers displayed at configured prices, and an
introductory price disclosed as introductory. The frozen marker strings
are placeholders for the owner's voice (open point 1), exactly as the
preview contract's banner wording is.

## 2. The free route — no paywall, no required call

The free route is the required step sequence from verified owner to
downloaded ZIP. It is a projection the CTA makes a promise about, so it
is frozen here and not left to the deployment: whatever presents the
CTA, the route behind it may demand only this.

```text
owner_verification → tier_choice → zip_download → lo_handoff (optional, last)
```

| Step kind | Rule |
|---|---|
| `owner_verification` | required, first — the verification workstream's own record; this contract adds nothing to it |
| `tier_choice` | required, second — the explicit single selection from §1's offers |
| `zip_download` | required, third — the direct authorized download; the route is incomplete without it |
| `lo_handoff` | optional, last — the [handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) presentation; a handoff before the download, or a handoff marked required, is a gate and refuses |

Guards, in this order — the first refusal wins, and the milestone's
two named sins fire by step kind **wherever they sit**:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `claim_route_malformed` | the route is not the frozen shape: a tier other than `free` (this validator owns the free route only), steps that are not a list of `{kind}` objects, or a step carrying fields beyond `kind` (and `optional` on `lo_handoff` alone) |
| 2 | refuse `paywall_on_free_route` | a step of kind `payment` — the milestone's own refusal: the ZIP is never behind a purchase |
| 3 | refuse `call_required_on_free_route` | a step of kind `call_scheduling` or `consultation` — the milestone's own refusal: the ZIP is never behind a required call or sales conversation |
| 4 | refuse `free_route_gated` | a step kind outside the four above — an `assistance_request` step, a `phone_capture` step, any invented gate. The catch-all is the teeth: the two named refusals cover the milestone's named sins, and this one covers every sin not yet named. A non-optional `lo_handoff` refuses here too |
| 5 | refuse `free_route_incomplete` | no `zip_download` step — a free route that ends anywhere short of the download is a teaser, not a route |
| 6 | refuse `claim_route_malformed` | an order violation: verification not leading, a choice after the download, a handoff not last, a duplicated or extra step |
| 7 | pass | the route above, verbatim |

The route is the structural half of "no paywall or required call"; the
free offer's statement (§1) is the said half. The optional handoff is
the only step that may follow the download, and it may never precede or
replace it ([ADR 0003](../adr/0003-website-first-free-claim.md): the
ZIP is downloadable from Lead Engine alone; [handoff
§4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): the free claim never requires
the handoff).

## 3. The assistance request — a separate explicit act

The CTA carries two controls, never one: the **tier choice** (§1's
offers → the claim's `tier` record) and the **assistance request** —
"ask for help" — its own act, its own record, its own control. The
separation is executable in both directions, and the fixture rehearses
each direction.

**The assistance request record** — durable, workspace-scoped,
append-only like every record here: a correction is a new record,
never an edit.

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `assistance-request-record` | `assistance_request_malformed` |
| `assistance_id` | `asr_<20 lowercase hex>` — a fresh id per request | `assistance_request_malformed` |
| `workspace_id` / `lead_ref` | scoped; the requester is the owner-claim session's own lead | `assistance_request_malformed` |
| `requested_at` | a valid instant | `assistance_request_malformed` |
| `claim_ref` | `null` or a claim id — **nullable by design**: an owner may ask for help before, during, or after claiming; the request links to a claim when one exists and never requires one | `assistance_request_malformed` |

- **The allowlist is the whole of it.** A record carrying anything
  else — a `tier`, a price, a contact channel (the owner's channel is
  already verified in the claim session; the request never re-collects
  it), a message body (open point 3) — refuses
  `assistance_request_overprivileged`. The minimize-data discipline is
  the [activity events contract's](PREVIEW-ACTIVITY-EVENTS.md) §2: the
  ask is recorded, the conversation stays outside.
- **No tier, no purchase, no call.** The assistance request is the
  *unscoped* ask — help with the concept, the claim, or the launch. An
  owner who wants the $99 or $299 offer **chooses that tier** (§1's
  tier choice, which the orders module takes from there); an owner who
  wants unspecified help files this request. Two intents, two paths;
  the claim-side roots of the M4 events workstream's separate
  `assistance.requested` and `service.purchased`.

**The tier choice request** — the CTA's first control. Its allowlist is
exactly `workspace_id`, `lead_ref`, `tier`, `chosen_at`:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `tier_choice_malformed` | shape: the request does not name a workspace, a lead, a frozen tier, and a valid instant |
| 2 | refuse `claim_bundles_assistance` | **any field beyond the four** — an `assistance_note`, a `book_call`, a `wants_help`, anything: the claim carries the choice only, and everything else rides its own explicit path. A bundle refused here can never become a surprise call |
| 3 | record the choice | `{ schema_version: 1, kind: 'tier-choice', workspace_id, lead_ref, tier, chosen_at }` — the projection the Claims module records into the claim record's own `tier` field ([records §3](ARTIFACT-AND-CLAIM-RECORDS.md)); this contract adds no second claim record |

**The composed CTA** — `composeClaimCta` projects the offer set, the
free route, the preselection state, and the controls into the one CTA
the claim origin renders, anchored `claim-portal-chrome` (imported from
the origin rules module, never restated, so the anchor cannot drift):

| # | Verdict | Rule |
|---|---|---|
| 1 | propagate | the offer set (§1) and the free route (§2) refuse with their own codes — a CTA cannot compose from parts that fail |
| 2 | refuse `claim_cta_malformed` | `preselected_tier` outside the frozen vocabulary — it must be `null` or a frozen tier |
| 3 | refuse `paid_tier_preselected` | a **paid** tier preselected — the dark pattern this bullet exists to kill: the claimer must actively choose to pay. `preselected_tier` is `null` or `free` — free is the honest highlighted default ([ADR 0003](../adr/0003-website-first-free-claim.md)) |
| 4 | refuse `claim_cta_malformed` | `controls` not an object, a control outside the frozen two, or the `tier_choice` control missing — the structural control, whose absence is malformed rather than a milestone finding |
| 5 | refuse `cta_control_missing` | the `assistance_request` control missing — an owner with a question must have an explicit channel that is not a phone call; a CTA without one has removed the milestone's second act |
| 6 | compose | the CTA: `claim-portal-chrome`, workspace, lead, `pricing_config_version`, `artifact_id` + `bundle_sha256`, the validated offers, the validated free route, the preselection, and both controls |

## 4. What this contract does not define

| Topic | Owned by |
|---|---|
| The claim origin, chrome anchor, sessions, cookies | [origin separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) |
| The claim record, the `tier` field, single-use binding | [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) |
| The sealed ticket, exchange, lifetimes, consumption | [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) |
| Owner verification mechanics, idempotent claim binding | M4 verification workstream |
| ZIP delivery, rights/asset license display, no lock-in | M4 direct-download workstream |
| Claim-origin robots (origin contract open point 5) | claims workstream, with the platform |
| The pricing config store, versions, commercial terms | pricing config module; 360Web Solutions sets terms ([ownership](../architecture/OWNERSHIP-BOUNDARIES.md)) |
| Paid order mechanics, fulfilment, service revenue | Pipeline/orders module; 360Web Solutions |
| `claim.completed`, `assistance.requested`, `service.purchased` events | M4 events workstream (the records here are the roots) |
| Where assistance records persist | platform workstream; open point 5 |

## 5. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **The CTA copy's final wording** — the frozen marker strings
   (`$0`, `no payment`, `no call`, `introductory`) are placeholders
   for the owner's voice, alongside the preview contract's banner
   open point 1.
2. **The free-highlighted default** — `preselected_tier: 'free'` is
   allowed today because free is the honest default; forbid all
   preselection and require a fully explicit act instead?
3. **A bounded note on the assistance request** — today the record
   carries no message body; should a length-bounded `note` ride it,
   and who reads it?
4. **Currency** — `price_usd` freezes USD in v1; multi-currency is a
   `schema_version` bump, never a silent widening.
5. **Where assistance records persist** — the D1 mirror (platform
   workstream) or an R2 prefix, mirroring the activity and preview
   contracts' open points.
6. **The assistance request's event mapping** — the M4 events
   workstream's proposed `assistance.requested` is this record's
   projection; confirm the mapping when that set is frozen.
7. **Claim-origin robots** — origin contract open point 5; claim URLs
   are owner-facing and unguessable, and the claim origin's robots
   policy should be frozen with the platform workstream.

## 6. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/claim-cta-check.mjs`. A fixture change fails the check until
  the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The workspace, lead, artifact and bundle
  digest are the claim-bundle fixture's own frozen manifest
  (`mi:harbor light repair:hastings`); the linked assistance case and
  the ok free tier choice are that fixture's own frozen ticket
  (`claim_4f9c1e2b7a6d5f0e3c8b`, tier `free`); the canonical prices
  are ADR 0003's own, asserted against the ADR text. Route shapes are
  rehearsal data — no other contract froze a route, so every route case
  is marked hypothetical. Every case is marked `seed_story` (values
  cross-read from a frozen fixture or the ADR) or `hypothetical`
  (invented scenario data), and the check requires the marking.
- The check requires every frozen refusal code, tier, step kind, call
  step kind, control, and offer marker to be rehearsed — no dead
  vocabulary can accrete — and it replays every table twice, requiring
  byte-identical output. It cross-reads the handoff fixture's manifest
  and ticket, asserts the ADR still carries the $0 / $99 / $299 / $399
  decision, and verifies the rules module's export surface with the
  one import it owns: `CLAIM_CHROME_ID` from the origin rules module,
  so the anchor cannot drift and nothing else rides in.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  — its §6/§7 deferral is answered here; the anchor and origin this
  contract composes inside and never restates
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the
  claim record whose `tier` vocabulary this contract shares and whose
  shape it never duplicates
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) —
  the optional presentation the free route's last step terminates at;
  the manifest and ticket the fixture cross-reads
- [Preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) — the
  text-only banner that is why the CTA lives on the claim origin; the
  "no payment or account is required" voice the free offer mirrors
- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — the
  operator-recorded `assistance_request` this contract's claim-portal
  record sits beside; the minimize-data discipline it mirrors
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) —
  "the free claim is never gated," which §2 makes executable
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; its §4 G5 row ("tier terms disclosed")
  is the disclosure §1 freezes; G7 evidences the deployment
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the three-tier
  decision, the $0/$99/$299/$399 prices as configuration, and the free
  path no price change may alter
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — the pricing
  config and Pipeline/orders modules this contract defers to
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only, never contact, never publish
