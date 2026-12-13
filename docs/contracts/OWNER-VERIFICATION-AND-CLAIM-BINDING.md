# Owner verification and idempotent claim binding contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §6 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the second M4 bullet: **verifying control of an
authorized business contact channel — an email challenge to the
business's verified public email, with manual review for the ambiguous
cases — no link alone grants ownership, and the claim is idempotent,
bound to the workspace, the claimant and the immutable artifact
version.** The milestone's words map to the sections: email
verification plus manual review for ambiguous cases (§1–§2), no link
alone grants ownership (§3), the idempotent binding (§4).

It is the workstream the frozen contracts already named. The claim CTA
contract's deferral table names "owner verification mechanics,
idempotent claim binding — M4 verification workstream," and its free
route's required first step `owner_verification` presupposes exactly
the record frozen here. The claim records contract's `owner_ref` field
is "an opaque reference to the owner-verification record — a provider
never resolves it to PII"; this contract defines that record. The
handoff contract's exchange opens "after owner verification is
recorded and the tier chosen" (its §4 step 1). [ADR
0004](../adr/0004-human-review-gates-and-manual-outreach.md)'s G5 line
— "owner verification and artifact hash are checked before the ZIP or
L&O handoff is released" — and the [lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
claim gate row ("Owner verification recorded") are the gate this
record is the evidence for. And the [ownership
boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) table already
assigns the row: "Claim verification and tier choice — Lead Engine
**owns** the record."

The boundaries already frozen elsewhere are **not restated** here:

- **the claim record and its `owner_ref` field** — [artifact and claim
  records](ARTIFACT-AND-CLAIM-RECORDS.md) §3: the Claims module owns
  one record per claim; this contract's §4 returns an authorization
  the Claims module records under that contract, and adds no second
  claim shape. The claimant is the verification record's own
  `owner_ref` — the durable, opaque reference to the completed
  verification; the claim never carries a name or an address.
- **the sealed ticket, the exchange, single-use consumption** —
  [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
  §4: the claim authorized here terminates at that contract's mint.
- **the claim origin, the chrome anchor, the sessions** —
  [origin separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) §1, §5,
  §6: verification runs on the authenticated claim origin that
  contract froze, inside chrome it owns.
- **the channel fields and their verification** — [public contact
  verification and
  suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) §4:
  `public_email` is a usable channel field only when
  `contact_verified`, a recorded human judgment. The email challenge
  targets that already-verified channel; this contract never collects
  a new one, and a business with no verified public email has no
  authorized channel to verify control of — so no claim. Fail closed
  is the intended behavior, not a gap.
- **the never-identity invariant** — [preview activity
  events](PREVIEW-ACTIVITY-EVENTS.md) §6: the identity-confirming
  event list is empty by that contract, and the check below derives
  disjointness from that module's own exported vocabulary — no
  engagement type may ever join the verification methods.
- **the manual-send discipline** — [ADR
  0004](../adr/0004-human-review-gates-and-manual-outreach.md): the
  system prepares at most one draft per manual execution and never
  sends. The email challenge inherits the discipline: it is prepared
  by the system and sent by an operator's manual act in the MVP; the
  rules module has no send path at all, and the check refuses a
  send-shaped export.
- **claim states and their owners** — the records contract's "State
  is Lead Engine's" and the handoff §5 table: withdrawal of a
  verification after mint moves a claim to that contract's `revoked`
  state; the trigger is open point 2 below.
- **the lifecycle events** — the M4 events workstream's proposed
  `claim.completed`: the records frozen here are the roots that event
  projects; the vocabulary is that workstream's.

The frozen fixture
[`tests/fixtures/claim/owner-verification.json`](../../tests/fixtures/claim/owner-verification.json)
is rehearsed offline by `node tests/owner-verification-check.mjs`
against the rules in
[`src/claim/owner-verification-rules.mjs`](../../src/claim/owner-verification-rules.mjs).
The fixture's story is the handoff fixture's own: the canonical
verification record is the record behind that fixture's own frozen
ticket `owner_ref` (`ovr_2d7e9a4c1b6f8d3e5a0c`), completed before
that ticket's mint; the canonical claim is the ticket's own claims set
(`claim_4f9c1e2b7a6d5f0e3c8b`), asserted field by field; the
canonical attempt's identity fields are the frozen manifest's own. The
check also asserts ADR 0004 still carries its G5 and manual-send
lines, and that the activity contract's identity-confirming list is
still empty. Replaying the tables must reproduce every expected
verdict exactly, twice identically, and every frozen refusal code,
method, channel kind and idempotent outcome must be rehearsed. A
green rehearsal says nothing about a live claim origin, a real
claimer, a sent challenge email, or a live verification store;
per-deploy evidence is G7's job — and it sends nothing, charges
nothing, and calls nobody.

## 1. The owner verification record

Durable, append-only, workspace-scoped: a correction is a new record,
never an edit. This is the record G5 checks and the claim ticket's
`owner_ref` references.

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `owner-verification-record` | `verification_record_malformed` |
| `owner_ref` | `ovr_<20 lowercase hex>` — the claim ticket's own pattern and field (records §3, handoff §4); the durable, opaque reference to this completed verification | `verification_record_malformed` |
| `workspace_id` / `lead_ref` | scoped; the lead whose owner is verified | `verification_record_malformed` |
| `method` | one of the frozen two (§2) | `verification_method_unknown` |
| `channel_kind` | `public_email` — the only channel whose control v1 verifies | `verification_channel_unknown` |
| `completed_at` | a valid instant; the completion, not the request | `verification_record_malformed` |
| `reviewed_by` | the human reviewer's identity — required iff `method` is `manual_review`; present on an `email_challenge` record refuses by shape | `manual_review_without_reviewer` / `verification_record_malformed` |

**Never carried, refused `verification_record_overprivileged` by
absence from the allowlist:** the channel value (the address), message
bodies, challenge codes, preview link tokens, ip addresses, session or
cookie ids. The teeth are the allowlist, not a denylist that could
forget a field: the record carries the channel *kind*, never the
channel *value* — the address stays in the lead store under the public
contact contract's rules, and a provider reading only the claim
ticket's `owner_ref` learns nothing it could resolve.

## 2. The two methods — email verification, and manual review for the ambiguous cases

The method list is closed. Adding one is a contract change and a
fixture re-freeze, never a silent widening.

| Method | Establishes | Shape |
|---|---|---|
| `email_challenge` | control of the lead's verified `public_email`: a single-use challenge prepared by the system and sent to that address by an operator's manual act (ADR 0004's discipline — the module has no send path), completed by the claimant's response | `channel_kind: public_email`; no `reviewed_by` |
| `manual_review` | a human operator's recorded judgment that the responder controls the business's authorized channel — for the ambiguous cases: the challenge timed out or bounced, the response was inconclusive, the channel evidence conflicts | `channel_kind: public_email`; `reviewed_by` naming the human |

Rules:

- **Ambiguity routes to review, never around verification.** A manual
  review is still verification of control — it is not a waiver, and a
  claim never proceeds on "we could not verify, but they seemed
  genuine." A reviewer who cannot cite the basis has no record to
  make; the judgment's evidence stays in the operator's own trails,
  out of this record by the §1 allowlist (the AGENTS.md
  non-negotiable: verification stays a human judgment recorded in the
  data).
- **The strict pairing is load-bearing.** An `email_challenge` record
  carrying a reviewer refuses by shape: if an operator had to judge
  it, it was ambiguous, and ambiguous cases are manual reviews. A
  `manual_review` without a reviewer refuses `manual_review_without_reviewer`
  — an anonymous judgment is not a recorded human judgment.
- **The channel list mirrors the public contact contract's own.**
  `public_email` is v1's single verifiable channel kind;
  `contact_url` is a real channel but not one whose control this
  contract verifies, and a public business phone is that contract's
  own open point, not a silent addition here (open point 5).

## 3. No link alone grants ownership

The freeze is structural, in three teeth:

1. **The methods are exactly two (§2), and possession or knowledge of
   a preview link is not among them.** A record claiming
   `link_visit` — or any engagement type — as its method refuses
   `verification_method_unknown`. The check derives the guard from the
   activity contract's own exported vocabulary: the verification
   methods must stay disjoint from the event types, so "they clicked
   like a human" can never become "they verified like an owner."
2. **The never-identity invariant is imported, not restated** —
   [preview activity events](PREVIEW-ACTIVITY-EVENTS.md) §6 froze the
   identity-confirming list empty, and the check refuses if it ever
   grows: no activity event, whatever its shape, confirms identity.
3. **`authorizeClaim` (§4) refuses `owner_unverified` without a
   passing record in the workspace's own log** — whatever link,
   session or portal the claimer arrived through. The claim entry link
   opens the claim origin's session; it never carries ownership, and
   the free route's first step presupposes this record (the claim CTA
   contract's own §2). G5 requires the record, not the visit.

## 4. Idempotent claim binding

`authorizeClaim` decides one claim attempt against the workspace's
own verification log and claim log — the Claims module's records
(records §3's exchange-facing fields: `claim_id`, `workspace_id`,
`lead_ref`, `owner_ref`, `artifact_id`, `bundle_sha256`), read here
and never redefined.

**The attempt allowlist is binding, never evidence:** exactly
`workspace_id`, `lead_ref`, `artifact_id`, `bundle_sha256`,
`owner_ref`. A preview link token riding the attempt refuses by shape
— evidence of control lives in the verification record, and nothing
riding the attempt may imply it.

Decision table, in this order; the first refusal wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `claim_attempt_malformed` | shape: not exactly the five frozen fields, the `ovr_` pattern or the 64-hex digest pattern wrong, or an invented field riding the attempt |
| 2 | refuse `owner_unverified` | no passing owner-verification record in this workspace's log carries the attempt's `owner_ref` — the no-link refusal (§3); a refusing entry (a `link_visit` record, an overprivileged one) verifies nobody, and a record from another workspace verifies nothing here |
| 3 | refuse `claim_binding_mismatch` | the claimant's record binds a different `lead_ref` than the attempt — a claimant verified for another lead's channel authorizes nothing for this one |
| 4 | refuse `claim_binding_mismatch` | an existing claim carries the same `artifact_id` with a different `bundle_sha256` — the artifact version is immutable ([records §2](ARTIFACT-AND-CLAIM-RECORDS.md)); a changed digest under the same id is tampering, not a version |
| 5 | **idempotent replay** | an existing claim binds the same workspace, claimant (`owner_ref`) and immutable artifact version (`artifact_id` + `bundle_sha256`) → the same `claim_id` returns, never a second claim |
| 6 | **authorized** | no existing claim for that binding triple → fresh; the Claims module records it under its own contract |

Binding rules:

- **The binding key is the milestone's own triple:** `workspace_id` +
  claimant (`owner_ref`) + immutable artifact version (`artifact_id` +
  `bundle_sha256`), with `lead_ref` held equal across the attempt, the
  verification record and the artifact. The claimant is the
  verification record's `owner_ref` — durable and opaque; the claim
  never carries a name or an address, and a provider never resolves
  it (records §3).
- **Idempotent means replay-safe by construction:** a re-attempt
  returns the existing claim's id; it never re-mints, never
  duplicates, and never depends on arrival order or retry timing —
  the same discipline the ingestion and handoff contracts froze
  elsewhere.
- **A different immutable artifact version is a different claim.**
  Supersession is the artifact lifecycle's (lifecycle §2); the older
  claim stays addressable for audit, and the binding never silently
  re-points.
- **Workspace scoping from day one:** lookups never cross workspaces;
  an `owner_ref` verified in one workspace verifies nothing in
  another.

## 5. What this contract does not define

| Topic | Owned by |
|---|---|
| The claim record, its states, the ticket exchange | [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md), [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) |
| The claim origin, sessions, chrome | [origin separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) |
| The channel fields and their verification | [public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) (verified-only `public_email`) |
| The engagement vocabulary and the never-identity invariant | [preview activity events](PREVIEW-ACTIVITY-EVENTS.md) §6, imported here |
| Challenge code shape, lifetime, attempt cap, delivery transport | platform workstream; open point 1 |
| Verification withdrawal after mint | claim lifecycle (handoff §5 `revoked` exists; the trigger is open point 2) |
| Two verified claimants for one lead | open point 3 |
| `claim.completed` and the events vocabulary | M4 events workstream (the records here are the roots) |
| Where verification records persist | platform workstream; open point 4 |

## 6. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **Challenge mechanics** — single-use code entropy, lifetime,
   attempt cap; and when ADR 0004's incremental path may relax the
   manual-send discipline to a transactional send for the challenge
   specifically (outreach never).
2. **Withdrawal** — how a withdrawn or disputed verification moves a
   minted claim to the handoff contract's existing `revoked` state,
   and who records it.
3. **Two verified claimants for one lead** — does the second claimant's
   attempt refuse, or is a conflicting-claimants case itself an
   ambiguous case that routes to manual review?
4. **Where verification records persist** — the D1 mirror (platform
   workstream) or an R2 prefix, mirroring the activity and preview
   contracts' own open points.
5. **A second verifiable channel kind** — `contact_url` control via a
   token placed on the business's own site, or a public business phone
   if the public contact contract admits one in its `schema_version:
   2`; each needs source rules of its own, never a silent addition.

## 7. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/owner-verification-check.mjs`. A fixture change fails the
  check until the pin is updated deliberately (AGENTS.md freeze
  policy; never re-freeze to make an unexplained failure green —
  include the full fixture diff in the pull request).
- The fixture is fictional. The canonical record is the record behind
  the claim-bundle fixture's own frozen ticket `owner_ref`, completed
  before that ticket's `iat`; the canonical claim is that ticket's
  own claims set, asserted field by field; the canonical attempt is
  that fixture's own frozen manifest; the ambiguous-case reviewer and
  the second workspace are fictional. Every case is marked
  `seed_story` (values cross-read from a frozen fixture or the ADR)
  or `hypothetical` (invented scenario data), and the check requires
  the marking.
- The check requires every frozen refusal code, method, channel kind
  and idempotent outcome to be rehearsed — no dead vocabulary can
  accrete — and it replays every table twice, requiring byte-identical
  output. It cross-reads the handoff fixture's manifest and ticket,
  asserts ADR 0004 still carries its G5 and manual-send lines, and
  imports the activity module's own vocabulary to require the
  identity-confirming list still empty and the methods disjoint from
  the event types.
- The module surface is verified pure: no imports at all, and no
  send-, mail-, charge- or booking-shaped export — the module
  structurally cannot send the challenge, only freeze what its
  completion records.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the
  claim record whose `owner_ref` field this contract's record backs;
  the binding this contract's decision protects
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
  — the mint that follows the recorded verification; the ticket and
  manifest the fixture cross-reads
- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the
  first M4 bullet whose free route presupposes this record and whose
  deferral table names this workstream
- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — the
  never-identity invariant §3 imports; the engagement vocabulary the
  check keeps disjoint from the verification methods
- [Preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) — the link
  whose possession grants nothing here
- [Origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  — the authenticated claim origin verification runs on
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the verified-only channel fields the email challenge targets
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) —
  "Claim verification and tier choice: Lead Engine owns the record"
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; its §4 G5 row is the gate this record
  evidences; G7 evidences the deployment
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the free
  claim the verified owner completes without payment or call
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md)
  — the G5 line and the manual-send discipline the email challenge
  inherits
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — the Claims
  module row this contract freezes verification for
- [AGENTS.md](../../AGENTS.md) — non-negotiables: verification stays a
  human judgment recorded in the data; fictional fixtures only
