# Consented lifecycle events contract (Lead Engine ↔ Launch & Own)

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner, who also owns Launch & Own and signs for that side. The
contract is accepted as written: §5 records how each open point is decided.
Module code may implement this contract. The milestone's posture still
governs: **mock initially; confirm actual L&O support**. The mock stays the
implementation until Launch & Own ships its counter, keys and emission points.

This contract freezes the sixth M4 bullet: **Proposed minimal
consented lifecycle events: claim.completed, site.imported,
onboarding.started, assistance.requested, launch.approved,
site.published, service.purchased. Signed/authenticated, versioned,
idempotent delivery with retry/replay protection; minimal data,
referral IDs, no provider credentials. Mock initially; confirm actual
L&O support.** The milestone's words map to the sections: the seven
names, their emission sides and their roots (§1); signed, versioned,
minimal data (§2); authenticated, idempotent delivery with retry and
replay protection (§3).

It is the workstream the frozen contracts already named, each with its
own deferral line. The [claim CTA](CLAIM-CTA-AND-TIER-OFFERS.md): "the
records this contract freezes are the claim-side roots those events
project; the vocabulary is theirs." The [owner
verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md): "the records
frozen here are the roots that event projects." The [claim
exchange](VERSIONED-CLAIM-EXCHANGE.md): "a consumed exchange is one
root that event projects." The [direct
download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md): "the delivery this
contract authorizes is a root those events project." The [L&O
import](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md): "the M4 events
workstream's proposed `site.imported`, `onboarding.started`,
`launch.approved` and `site.published` take this journey's moments as
their roots … confirming the mapping is this contract's open point 5."
This contract is that workstream, and it confirms the mapping by
freezing it.

Two freezes it must not disturb are already landed. The
[handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) froze its own §5 launch
outcome event — `launch_outcome`, status `launched` | `abandoned`,
versioned, workspace-scoped, append-only. This contract's
`site.published` is a proposed **refinement** of that event's launched
branch, never its replacement: the M2 freeze stays exactly as it is,
and the mapping between the two is open point 2. And the [preview
activity events](PREVIEW-ACTIVITY-EVENTS.md) froze the internal
serve-time family — `raw_visit`, the claim started/completed pair, the
operator-recorded `assistance_request` and the rest — a family that
never crosses this boundary. Its line is imported whole: a link visit
is never confirmed identity, and no event here confirms anything
either. The two families are deliberately distinguishable by name:
this contract's types are dotted, the internal family's are
snake_case, so no consumer can confuse the boundary events with the
serve-time observations.

The boundaries already frozen elsewhere are **not restated** here:

- **the emission roots** — the verification record, the claim record,
  the delivery evidence, the assistance record, the staged import, the
  publication approval, the authorized launch and the consumed
  exchange are the owning contracts' own freezes
  ([owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md),
  [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md), [claim
  CTA](CLAIM-CTA-AND-TIER-OFFERS.md), [L&O
  import](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md), [claim
  exchange](VERSIONED-CLAIM-EXCHANGE.md)); this contract projects
  them, imports their validators where they export them, and adds no
  second shape for any of them.
- **the paid order record** — the orders module owns it (platform
  workstream); this contract freezes only the projection's input
  shape, never the order, the price or any payment mechanics.
- **the receivers' ledgers, key stores and counters** — the platform
  workstream's; the rules module decides what may be accepted, the
  runtime delivers and persists.
- **the delivery credential provisioning** — one key per workspace per
  direction, provisioned and rotated by operators; the token
  authenticates a workflow, not a human, the
  [ingestion](N8N-INGESTION-AND-CUTOVER.md) contract's own discipline,
  imported here as the counter's.
- **the internal activity family** —
  [preview activity events](PREVIEW-ACTIVITY-EVENTS.md) owns it; no
  type of this family may ride it and no type of it may ride this
  family.
- **deployment authorization** — an event is a notice, never a grant:
  the [claim exchange](VERSIONED-CLAIM-EXCHANGE.md) §8 line ("the
  exchange authorizes a delivery only, never a deployment") is this
  contract's line too — no lifecycle event authorizes anything; the
  gates the events *report* are the owning contracts' own.

The frozen fixture
[`tests/fixtures/events/lifecycle-events.json`](../../tests/fixtures/events/lifecycle-events.json)
is rehearsed offline by
`node tests/lifecycle-events-check.mjs` against the rules in
[`src/events/lifecycle-events-rules.mjs`](../../src/events/lifecycle-events-rules.mjs).
The fixture's story is the claim family's own: the canonical
verification, claim, assistance record, consumed exchange, staged
import, approval and launch are the owning fixtures' own records,
field for field; the funnel is one story on one clock — verified
before the claim, delivered, onboarded, imported, approved, published,
asked and purchased, in that order. The rehearsal keys are fictional
64-hex constants, never provisioned; the signatures in the fixture are
real HMAC-SHA256 values under them, so the rehearsal is honest
arithmetic on fictional material. Replaying the tables must reproduce
every expected verdict exactly, twice identically. A green rehearsal
says nothing about L&O's live counter, a provisioned key, a live ledger
or a delivered webhook — it contacts nobody, provisions nothing and
publishes nothing; per-deploy evidence is G7's job.

## 1. The vocabulary, its two sides and its roots

The vocabulary is the milestone's own seven names, in the milestone's
own order, and it is closed:

| Type | Emitter | Root (the owning contract's own record) | Context carried |
|---|---|---|---|
| `claim.completed` | Lead Engine | the verification, the claim and the delivery evidence ([owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md), [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) / [claim exchange](VERSIONED-CLAIM-EXCHANGE.md)) | `claim_ref`, `tier` |
| `site.imported` | L&O | the staged import and the consumed exchange ([L&O import](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md) §1, [claim exchange](VERSIONED-CLAIM-EXCHANGE.md) §5) | `claim_ref`, `bundle_sha256` |
| `onboarding.started` | L&O | the consumed exchange ([claim exchange](VERSIONED-CLAIM-EXCHANGE.md) §5) | `claim_ref`, `bundle_sha256` |
| `assistance.requested` | Lead Engine | the assistance record ([claim CTA](CLAIM-CTA-AND-TIER-OFFERS.md) §3) | `assistance_ref`, `claim_ref` |
| `launch.approved` | L&O | the G6 approval and the consumed exchange ([L&O import](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md) §5, [claim exchange](VERSIONED-CLAIM-EXCHANGE.md) §5) | `claim_ref`, `bundle_sha256` |
| `site.published` | L&O | the authorized launch and the consumed exchange ([L&O import](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md) §5, [claim exchange](VERSIONED-CLAIM-EXCHANGE.md) §5) | `claim_ref`, `bundle_sha256` |
| `service.purchased` | Lead Engine | the paid order record (orders module, platform workstream) | `claim_ref`, `service` |

The emission sides are frozen with the vocabulary: Lead Engine owns
the claim-side moments (`claim.completed`, `assistance.requested`,
`service.purchased`); L&O owns the journey's moments (`site.imported`,
`onboarding.started`, `launch.approved`, `site.published`). Each type
rides **its own side's delivery credential only** — the direction
binding at the counter (§3) is the delivery mirror of the claim
exchange's audience binding, and no re-signing moves an event to the
other side.

The emission gate's teeth:

1. **The vocabulary is closed.** A type outside the seven refuses
   `event_type_unknown` before any root is read — no consumer can
   invent a `hot_lead` kind the contract never froze, the activity
   contract's own named sin refused here too.
2. **Only an owner's explicit act emits.** The guards run in order and
   the first refusal wins. A claim completes only from a verified
   owner's own act: the verification record must bind this claimant and
   this workspace and precede the moment (`claim_unverified`), the
   tier must be the claim record's own frozen choice
   (`claim_tier_unchosen`), the delivery evidence must bind this claim
   and this workspace through one of the two frozen doors — the direct
   download gate or a consumed exchange (`claim_undelivered`) — and
   the delivered bytes must be the claim's own binding
   (`event_content_mismatch`). An unverified, unchosen or undelivered
   claim completes nothing.
3. **The assistance ask projects from its own record's own gate.**
   The assistance record answers to the claim CTA contract's own
   validator, imported — a tier, a price or any invented field riding
   it refused that contract's gate and refuses this projection as a
   root that gate would never have recorded. Its `claim_ref` is
   nullable by that record's own design: an owner may ask for help
   before, during or after claiming.
4. **The free claim is not a purchase.** A free-riding order refuses
   `service_not_paid` — the free claim is the product
   ([ADR 0003](../adr/0003-website-first-free-claim.md)), not a price;
   a service kind outside the CTA contract's own paid tiers refuses by
   shape, because a fourth kind is an invented offer.
5. **The journey's moments are the L&O import contract's own.** The
   staged import must have entered through the exchange door — the
   manual door has no consumed exchange, no workspace it can name, and
   its moment refuses `event_unbound` and crosses nothing, exactly as
   declining the offer is not an event ([direct
   download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)'s own line): the
   fallback door's journey is L&O's own. The approval must be marked
   `approved: true` — an unmarked or false record is a shape failure,
   not the G6 moment. And one content identity holds across the whole
   journey: the staged, approved and published content must be the
   consumed exchange's own delivered content, each link cross-checked
   (`event_content_mismatch`) — the L&O import contract's preservation
   line, asserted again at every projection that names it.

A moment that cannot name its workspace, a root the owning gate would
have refused, a declining, an unverified claim, a free-riding order —
none of them is an event. The projection emits only from the frozen
root's own values, never echoing unverified input.

## 2. The record, its id and its minimal data

One record shape serves both sides. The envelope is exactly six
fields — `schema_version`, `kind` (`lifecycle-event-record`),
`event_id`, `type`, `workspace_id`, `occurred_at` — plus the type's own
frozen context slots, and nothing else is carried, ever:

| Type | Context allowlist |
|---|---|
| `claim.completed` | `claim_ref`, `tier` |
| `site.imported` | `claim_ref`, `bundle_sha256` |
| `onboarding.started` | `claim_ref`, `bundle_sha256` |
| `assistance.requested` | `assistance_ref`, `claim_ref` |
| `launch.approved` | `claim_ref`, `bundle_sha256` |
| `site.published` | `claim_ref`, `bundle_sha256` |
| `service.purchased` | `claim_ref`, `service` |

The milestone's "minimal data, referral IDs, no provider credentials"
is the field sets themselves, and the teeth are allowlists, not
denylists that could forget a field: provider credentials, account or
repository ids, contact channels, message bodies, prices, urls,
session ids and lead identity are all refused **by absence** — an
invented field riding a record refuses `event_record_overprivileged`
before it can imply anything, and the check verifies structurally
that no frozen allowlist carries a url-, channel-, account-,
credential- or price-shaped field at all. What the records carry is
referrals only: the claim, the assistance ask, the content identity,
the tier and the paid kind.

The id is the SHA-256 of the record's own natural key — the
workspace, the type, the instant, and the type's context values in the
frozen order, U+0000-joined (the [preview
activity](PREVIEW-ACTIVITY-EVENTS.md) contract's own derivation, this
dotted family's own). The consequence is structural: an identical
replay produces a byte-identical record and the receiver's ledger
dedupes by construction; a tampered id or a tampered field no longer
recomputes from the record's own fields and refuses
`event_record_malformed` — determinism is the tamper check.

One validator — `checkEventRecord` — is what both emission and
delivery answer to, so a record this contract would not have built can
never enter a delivery the counter accepts: shape before values, the
version and kind literals checked, the id recomputed from the natural
key. **Versioned** means one shape: a second shape for the record or
the delivery is a `schema_version` bump, never a silent widening.

## 3. The delivery: authenticated, signed, idempotent, replay-protected

Each product hosts one counter at its own authenticated origin, and
the route is one POST-only literal — `/v1/lifecycle-events/deliver` —
never a query string: nothing identity-shaped ever rides a URL at this
boundary, the sealed-shape discipline the [claim
exchange](VERSIONED-CLAIM-EXCHANGE.md) froze for its two bridge
routes. A GET or a query string refuses `delivery_route_forbidden`
before a byte of the body is read.

**Authenticated.** The credential is the receiver's own key-store read
resolved from the presented bearer token — exactly three fields:
`direction`, `workspace_id`, `key`. One delivery credential per
workspace per direction, provisioned and rotated by operators; the
workspace comes from the credential, **never from the body** — the
[ingestion](N8N-INGESTION-AND-CUTOVER.md) contract's own line, made
executable here. A token that resolves to nothing, or a malformed
read, refuses `delivery_unauthenticated`, and the envelope never
becomes its own authority.

**Signed.** The delivery envelope is exactly `schema_version`, `kind`
(`lifecycle-event-delivery`), `event`, `delivered_at`, `signature` —
an invented field riding it (a callback url is the fixture's own case)
refuses `delivery_overprivileged`. The signature is HMAC-SHA256 over
the canonical bytes: a positional array — the schema version, the
delivery kind, the event's own binding fields and the context values
in the frozen order, plus the delivery instant — so the emitter's
runtime and the receiver's counter compute the identical bytes without
sharing code, the bundle digest formula's own discipline. The counter
recomputes it under the credential's own key; a signature that
disagrees refuses `delivery_unauthenticated`, whatever else the
delivery claims. The check verifies every signature in the fixture is
the real HMAC under a named rehearsal key — except the one
deliberately tampered digit.

**Versioned.** `schema_version: 1` rides both the record and the
envelope, and the kinds are literals; any second shape is a version
bump, not a widening.

**Replay-protected.** A signature is fresh for 600 seconds, strict
`[delivered_at, delivered_at + 600)`, no skew allowance: a replay past
its window refuses `delivery_stale` whatever the ledger says, and a
future-dated delivery refuses the same — the captured delivery is dead
after the window. The emitter that has not seen an acknowledgement
re-signs with a fresh `delivered_at` and the same event, the webhook
mirror of the exchange token's own 60-second single-use life, scaled
to retry-paced delivery.

**Idempotent.** The receiver's own ledger is keyed by the event's own
deterministic id within the workspace. A first delivery appends one
row and answers with the counter's own clock; a retry inside the
window answers with the same event and the **original acceptance's
own instant**, never a second row — duplicates are refused by
construction, exactly as the ingestion log and the exchange log refuse
them. The ledger read is required: a counter without its ledger
refuses `delivery_malformed` rather than make an already-accepted
event look first. The window decides freshness; the ledger decides
first-ness.

The counter's decision table, in this order; the first refusal wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `delivery_route_forbidden` | not POST, not the literal route, or any query string |
| 2 | refuse `delivery_unauthenticated` | no credential resolved for the bearer token, or a malformed read |
| 3 | refuse `delivery_overprivileged` / `delivery_malformed` | envelope shape: an invented field is overreach, a missing or bad one is malformed |
| 4 | refuse the record gate's own code | the event record fails `checkEventRecord` (§2) — unknown type, overprivileged, malformed, tampered id |
| 5 | refuse `delivery_unauthenticated` | the credential's workspace is not the event's workspace |
| 6 | refuse `delivery_direction_mismatch` | the type's frozen direction is not the credential's direction — each side's events ride that side's credential only |
| 7 | refuse `delivery_unauthenticated` | the signature does not recompute over the canonical bytes under the credential's key |
| 8 | refuse `delivery_stale` | the delivery is outside the freshness window, in either direction |
| 9 | refuse `delivery_malformed` | no ledger read |
| 10 | **accept** | first: append one row, answer the counter's own clock; retry: the same event, the original instant, `first: false` |

The module decides all ten rows over plain records; the runtime
delivers. No export of the frozen module surface can fetch, send,
post, publish or notify anything — the check refuses any
transport-shaped name on the surface.

## 4. What this contract does not define

| Topic | Owned by |
|---|---|
| The emission roots: verification, claim, delivery evidence, assistance record, staged import, approval, launch | [owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md), [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md), [claim CTA](CLAIM-CTA-AND-TIER-OFFERS.md), [claim exchange](VERSIONED-CLAIM-EXCHANGE.md), [L&O import](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md) |
| The paid order record, prices, payment mechanics | orders module (platform workstream) |
| The receivers' ledgers, key stores, counters and the serve-time flows that call these gates | platform workstream |
| Delivery credential provisioning, rotation, revocation | operators (platform workstream) |
| The `launch_outcome` event and its `launched` \| `abandoned` vocabulary | [handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — this contract's `site.published` refines the launched branch, never deletes the freeze |
| The internal serve-time activity family (`raw_visit`, claim started/completed, the operator-recorded `assistance_request`) | [preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — never crosses this boundary |
| Deployment, repository or account authorization | [claim exchange §8](VERSIONED-CLAIM-EXCHANGE.md) — an event is a notice, never a grant |
| The tier vocabulary, the paid kinds, the assistance id pattern | [claim CTA](CLAIM-CTA-AND-TIER-OFFERS.md), imported, never re-frozen |

## 5. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **Confirm actual L&O support** — the milestone's own closing words.
   The offline rehearsal proves the shapes and the guards, nothing
   about L&O's shipped surface: L&O's sign-off must confirm the
   `lo-to-lead-engine` counter at the frozen route, the per-workspace
   per-direction key provisioning, the receiver's ledger, and the
   emission points at the journey's own moments. Until then this
   contract is mock, and per-deploy evidence after cutover is G7's
   job.
2. **The `launch_outcome` refinement** — [handoff
   §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) froze `launch_outcome`
   (`launched` | `abandoned`); this contract's `site.published`
   refines the launched branch. Whether L&O emits both, maps one to
   the other, or reports the abandoned branch another way is L&O's
   confirmation — never a silent deletion of the M2 freeze, and the
   mapping lands here as an amendment, not a re-freeze.
3. **Delivery key provisioning and rotation** — who provisions the
   per-workspace per-direction keys, on what cadence, and how a
   revoked key's deliveries refuse, are the platform workstream's;
   confirm the bearer-token store mirrors the ingestion contract's
   workflow-token discipline.
4. **The 600-second window and the retry cadence** — the default is
   retry-paced delivery with re-signed retries inside the window;
   confirm both products' delivery infrastructure tolerates it, and
   widen the window only by a `schema_version` bump.
5. **The manual door's journey** — this contract crosses nothing for
   the fallback door by design ([L&O import
   §7](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md)); if L&O expects
   manual-upload moments in this vocabulary, that is a new type
   through a `schema_version` bump, never a widening of
   `site.imported`.

## 6. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/lifecycle-events-check.mjs`. A fixture change fails the check
  until the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The canonical roots are the owning
  fixtures' own records, field for field — the verification and claim
  from the owner-verification and direct-download fixtures, the
  assistance record from the claim-cta fixture's own canonical case,
  the consumed exchange binding from the claim-exchange fixture's own
  canonical exchange, the staged import, the approval and the launch
  from the lo-import fixture's own. The mutated cases' digests, the
  invented fields and services, and every refusal case are invented
  rehearsal data. Every case is marked `seed_story` (values
  cross-read from a frozen fixture) or `hypothetical` (invented
  scenario data), and the check requires the marking.
- The check requires the whole frozen vocabulary to be rehearsed —
  every refusal code (all 16), all seven types on the accepted side of
  the emission table, both delivery directions on the accepted side of
  the delivery table, both claim-completion doors (the direct
  download and the consumed exchange) and both paid kinds — no dead
  vocabulary can accrete — and it replays every table twice, requiring
  byte-identical output. It cross-reads the five owning fixtures, the
  handoff fixture's ticket and the frozen manifest; it requires the
  seven dotted names to still be the five owning contracts' own
  deferral lines, the handoff fixture to still carry its
  `launch_outcome` freeze, and the activity contract to still carry
  its never-identity line and its own internal vocabulary.
- The module surface is verified pure and offline: the imports are
  exactly the five sibling contracts' own vocabularies and validators
  plus `node:crypto`'s deterministic primitives — `createHash` for the
  natural-key event ids, `createHmac` for the signature recomputation —
  no clock, no randomness, no state, no filesystem, no network; and no
  transport-shaped export may exist — the module decides, the runtime
  delivers.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the
  assistance record and the tier/paid vocabularies this contract
  imports; the deferral that named the claim-side roots
- [Owner verification and claim binding](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
  — the verification record behind `claim.completed`
- [Direct ZIP download, rights and ownership portability](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)
  — the delivery evidence root; the declining-is-not-an-event line
- [Versioned claim exchange](VERSIONED-CLAIM-EXCHANGE.md) — the
  consumed exchange that binds the journey's moments to a workspace;
  the audience-binding and sealed-shape disciplines the counter
  mirrors; the no-deployment line
- [L&O import path, private preview and publication gates](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md)
  — the staged import, the G6 approval and the authorized launch
  roots; the preservation line every projection re-asserts
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
  — §5's `launch_outcome` freeze this contract refines, never
  replaces
- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — the
  internal serve-time family and the never-identity line this boundary
  keeps; the id derivation this family mirrors
- [n8n ingestion and cutover](N8N-INGESTION-AND-CUTOVER.md) — the
  workflow-token and workspace-from-the-credential disciplines the
  delivery counter imports
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; G6 is the approval `launch.approved`
  reports; G7 evidences the deployment
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) —
  "the free claim is never gated," the line `service_not_paid` keeps
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the
  website-first free claim with optional L&O import this vocabulary
  reports
- [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md) —
  versioned contracts, workspace-scoped from day one
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only; never publish, deploy or change an external account
