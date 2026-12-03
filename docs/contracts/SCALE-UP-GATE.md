# Scale-up gate contract

**Status:** Proposed, revision 1 (`schema_version: 1`). Awaiting owner sign-off
([lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md))
— and the sign-off this contract shapes is itself an owner act in the G7/G8
family: an agent may assemble the evidence below and may never approve it.
The module that enforces this contract answers `hold` on incomplete
evidence, and its `proceed` means only that the evidence is complete — it
is never an approval, and the scale-up decision on top of it stays the
owner's. Until it is signed off, no module code
may claim to implement it beyond the frozen rules module and offline check
below. The milestone's own closing words govern the whole contract: **No
public claim that unfinished L&O features are production-ready** — the
public-claims screen in §7 is not a guideline; it is a frozen refusal
vocabulary.

This contract freezes the last M5 bullet: **Gate scale-up on owner review
of real results, cost per acquisition, support burden, privacy/compliance
and independent L&O acceptance. No public claim that unfinished L&O
features are production-ready.** The milestone's words map to the sections:
the gate itself and its five reviews (§1), owner review of real results
(§2), cost per acquisition (§3), support burden (§4), privacy/compliance
(§5), independent L&O acceptance (§6), the public claims rule (§7). It is
also the door the next milestone names: M6 is "design only until pilot
approval", and this gate is the shape of that approval.

The boundaries already frozen elsewhere are **not restated** here:

- **the funnel machinery** — cohort denominators, event timestamps,
  attribution and deduplication are the M5 dashboard funnel workstream's
  own; the results review below reads that contract's frozen ten-stage
  summary (the epic's own stage words), never rebuilds it.
- **the cost and revenue reporting** — generation costs, outreach costs,
  support time, revenue, refunds, recurring attachment and contribution
  margin, with estimates distinguished from observed measurements, are the
  M5 reporting workstream's own; the spend figure below is their observed
  total, read here and never re-derived.
- **the pilot discipline** — the proposed 100/25 targets, the recording of
  failures and interviews, and the refusal to assume conversion rates or
  fabricate revenue targets are the M5 pilot workstream's own; the gate
  requires those counts carried (§2), never how they were gathered.
- **the paid transaction family** — the [service
  orders](SERVICE-ORDERS-AND-PAID-TRACKING.md) contract's own; a paid
  assistance count may ride the results summary as the funnel's parallel
  branch, and nothing here re-derives or re-decides an order.
- **the free claim is never gated** — [ADR
  0003](../adr/0003-website-first-free-claim.md) and the [ownership
  boundaries](../architecture/OWNERSHIP-BOUNDARIES.md): this gate gates
  scale-up only. No record below can touch a claim, a ZIP, a preview or a
  publication; approving scale-up changes nothing about any free route.
- **the four privacy invariants** — the [contact
  boundary](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md), the
  [outreach compliance](OUTREACH-DRAFTS-AND-COMPLIANCE.md) opt-out and
  suppression rules, the [activity
  notice](PREVIEW-ACTIVITY-EVENTS.md) minimization, and the [claim
  exchange](VERSIONED-CLAIM-EXCHANGE.md) sealed-shape discipline are those
  contracts' own; §5 lists them as check kinds, it does not redefine them.
- **the L&O surfaces themselves** — the [import, preview and publication
  gates](LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md) and the [consented
  lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md) contracts froze the
  Lead Engine side; §6 records acceptance of the L&O side and invents
  nothing about how L&O builds it.
- **who counts as independent** — §6 freezes the structural rule (the
  acceptor is neither the evidence preparer nor a feature implementer);
  whether the independent acceptor is the L&O owner or an independent
  customer is the owner's call at sign-off (open point 1).

Per the workstream's own independence rule the rules module imports
**nothing at all** — not even the sibling contracts' modules. The gate
consumes their frozen outputs as plain evidence records; a disagreement
with a sibling contract is a fixture re-freeze and a review, never a
code-level coupling.

The frozen fixture
[`tests/fixtures/scale-gate/scale-gate.json`](../../tests/fixtures/scale-gate/scale-gate.json)
is rehearsed offline by `node tests/scale-gate-check.mjs` against the rules
in [`src/scale-gate/scale-gate-rules.mjs`](../../src/scale-gate/scale-gate-rules.mjs).
The fixture's story is deliberately fictional, on one clock: an agent
prepared the gate evidence at 10:00, an independent reviewer had accepted
four L&O integration features at 09:15 (a fifth — the epic's own named
pending `imported-editing-assistant` — stays honestly `not_accepted` in the
pending twin), and the owner reviewed real results, cost per acquisition,
support burden and privacy/compliance between 11:00 and 11:15. Every
number in it is invented rehearsal data marked hypothetical, and the
fixture says so itself: **no projection may pose as results**, and this
fixture projects nothing. The canonical CPA story is plain arithmetic
($87.50 of observed spend over 25 generated previews is $3.50 per generated
lead, measured against the results record's own generated count); the
refusal cases rehearse the estimate that poses as results, the typed-in
CPA, the CPA that disagrees with the results record's own count, the
backdated review, the self-approved evidence — spelled plainly and
re-spelled in upper case with a trailing space, because names compare
through one normalizer — the review recorded in another workspace and
the CPA measured on another pilot, the failed privacy check an owner
tried to accept around, the named unresolved blocker, the pending
L&O feature, both non-independent acceptors, the readiness claim that
leans on the one acceptance the gate itself would refuse, the blanket
production-ready claim, the claim that asserts readiness about a
feature no acceptance record carries at all, and the readiness phrase
dodged with a double space, a line wrap and a non-breaking hyphen —
normalization collapses all three back onto the frozen phrase.
Replaying the tables must reproduce every verdict
exactly, twice identically, and every frozen refusal code, funnel stage,
CPA basis, privacy check kind, owner decision and readiness phrase must be
rehearsed so no dead vocabulary can accrete. A green rehearsal says
nothing about a live pilot, a real owner review, a live L&O acceptance or
any public claim: the module answers `hold` on incomplete evidence, and
its `proceed` is only ever the observation that the evidence is
complete — opening the gate, deciding to scale, is the owner's act and
never the module's.

## 1. The gate

Scale-up means any expansion beyond the measured pilot's envelope: more
discovery volume or spend, new outreach cohorts or channels, automation
beyond the manual MVP approvals, paid acquisition, or the M6 standalone
SaaS work. None of it proceeds until the evidence envelope below answers
`proceed`, and the envelope is fail-closed by construction.

The envelope is one workspace, one measured pilot, one named preparer, and
five review records:

| Field | Meaning |
|---|---|
| `workspace_id` / `pilot_id` | The workspace scaling up and the pilot the evidence is drawn from |
| `prepared_by` / `prepared_at` | Who assembled the evidence and when — typically an agent |
| `results_review` | §2, the owner review of real results |
| `cpa_review` | §3, the measured cost per acquisition |
| `support_review` | §4, the measured support burden |
| `privacy_review` | §5, the privacy and compliance posture |
| `lo_acceptance_review` | §6, the independent L&O acceptance |

Five rules cut across all five reviews:

- **Fail-closed and aggregate.** The decision vocabulary is closed
  (`hold` / `proceed`) and `hold` is the default. Every failed rule
  contributes its refusal code to one list, in review order, so no
  blocker hides behind the first refusal; only an empty list answers
  `proceed`, and `proceed` means the evidence is complete — the
  scale-up decision on top of it stays the owner's.
- **One workspace, one pilot.** Every review record carries the
  envelope's own `workspace_id`, the four owner reviews carry its own
  `pilot_id`, and any disagreement answers `review_scope_mismatch`:
  owner approvals and an L&O acceptance recorded against one workspace
  and one pilot cannot be replayed against another — every model is
  scoped by `workspace_id` from day one
  ([AGENTS.md](../../AGENTS.md)), and a review from anywhere else is
  not this envelope's review, whatever its numbers say. The L&O
  acceptance carries the workspace tie but no `pilot_id`: it accepts
  features, not one pilot's run of them.
- **No self-approval.** The four owner reviews carry `reviewed_by`, and
  that name may never be the envelope's own `prepared_by`
  (`self_approval`): an agent may prepare evidence and may not approve
  it. Names compare through one normalizer (NFKC, then trim, then
  lower case) — the rule is about who someone is, never about how a
  record spelled them, so a re-spelled name is the same person. There
  is no `approved_by_owner` field anywhere, and an attempt to
  smuggle one answers `scale_gate_overprivileged`.
- **No backdated approvals.** An owner review postdates the evidence it
  reviews (`review_before_evidence`): a `reviewed_at` before
  `prepared_at` is a fabricated approval. Every instant the contract
  records is ISO 8601 carrying its own timezone — `Z` or an explicit
  numeric offset; a timezone-less value answers the record's own
  `*_malformed`, so no chronology check ever depends on a host reading
  an instant in local time. The L&O acceptance is exempt from the
  chronology rule — an independent record made before the envelope was
  assembled is exactly what independence looks like.
- **Observed only.** The results, CPA and support reviews carry a
  `measurement_kind`, and only `observed` passes — an estimate refuses
  with its own code in each review, because the milestone's distinction
  between estimates and observed measurements is the whole point of
  gating on **real** results.

## 2. Owner review of real results

The results review is the pilot's own observed summary over the epic's
ten funnel stages — `discovered`, `qualified`, `generated`, `approved`,
`contacted`, `engaged`, `claimed`, `imported`, `published` and
`paid_assistance`, the last a parallel branch not required for
publication. All ten counts must be carried as non-negative integers: a
missing stage cannot be silently assumed, and a fractional or negative
cohort is not a measurement. The pilot bullet's own two counters ride
the record as non-negative integers too — `failures_recorded` and
`interviews_recorded` — because "record failures and interviews" is a
requirement, not a suggestion.

The allowlist is the whole of it: no projection, assumed-conversion or
revenue-target field can ride the record, and an `estimate`
`measurement_kind` answers `results_are_estimates` — an estimate is not
real results and can never satisfy this review. The review closes with
the owner's decision (`accept` / `reject`, a closed vocabulary) under
the owner's own name. A reject is an honest, well-formed record: the
gate holds on it; the record is not malformed. The gate does not judge
the numbers — whether 100 discovered businesses and 3 published sites
are good enough is the owner's judgment, recorded in the owner's
decision, never scored here.

## 3. Cost per acquisition

The CPA review is measured, never asserted. The basis is one of the
epic's own three words — cost per **generated**, **qualified** or
**paid** lead (`CPA_BASES`); a fourth basis is an invented metric and
answers `cpa_basis_unknown`. The record carries the observed spend in
integer cents and the acquisitions, and the `cpa_usd_cents` field must
agree with the arithmetic (`spend_usd_cents / acquisitions`, rounded) or
the record answers `cpa_mismatch`: a typed-in CPA is exactly the
fabrication the milestone forbids.

Two ties hold the measurement to the results:

- **The basis tie.** The acquisitions figure must be exactly the results
  record's own count for the chosen stage (`cpa_basis_mismatch`
  otherwise): the CPA is measured against the same numbers the owner
  reviewed, never a second opinion.
- **Undefined, never zero.** A pilot that acquired nothing on its chosen
  basis carries a null CPA — a well-formed, honest record — and the
  gate answers `cpa_undefined` on it: the gate holds on an undefined
  cost per acquisition rather than letting an invented zero stand in.

An `estimate` kind answers `cpa_are_estimates`, and the review closes
with the owner's own accept or reject on the measured number.

## 4. Support burden

The support review carries three observed totals: `support_minutes_total`,
`support_requests_total`, and the open unresolved tail
(`open_unresolved`). Derived views — minutes per published site, requests
per claim, burden per cohort — belong to the reporting workstream's
contract, never here. An `estimate` kind answers `support_are_estimates`,
and the review closes with the owner's own accept or reject taken with
those numbers in view. The gate does not decide how many support hours
are too many; it refuses to let scale-up proceed on a support burden
nobody measured and nobody accepted.

## 5. Privacy and compliance

The privacy review carries four check rows and a blockers list. The four
kinds are frozen, and each maps to an invariant a landed contract already
owns:

| Kind | The invariant, owned by |
|---|---|
| `contact_boundary` | Publicly advertised business channels only; personal or registered-agent data refused fail-closed ([public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)) |
| `opt_out_suppression` | Opt-out honored and suppression re-checked at every preparation and gate; suppression rows never deleted ([public contact](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md), [outreach compliance](OUTREACH-DRAFTS-AND-COMPLIANCE.md)) |
| `activity_notice_minimization` | Transparent serve-time activity notice, minimized records, no fingerprinting or hidden pixels ([preview activity events](PREVIEW-ACTIVITY-EVENTS.md)) |
| `artifact_minimization` | No PII or secrets in the sealed exchange and delivery shapes ([versioned claim exchange](VERSIONED-CLAIM-EXCHANGE.md)) |

Three rules give the review its teeth:

- **A failed check is not owner-waivable.** `privacy_check_failed` fires
  whatever `owner_decision` says: the owner accepts a posture with a
  failed check in it only in a record the gate refuses. A failed check
  is also honest data, not a malformed record — the record validator
  passes it so the gate can hold on it by name.
- **An incomplete posture holds.** All four kinds must be present
  (`privacy_check_missing`): a posture with three checks is not a
  reviewed posture, however well the three went.
- **Blockers are named in plain words.** An unresolved blocker is a
  description (`privacy_blocker_unresolved` while the list is
  non-empty), and a wordless blocker answers
  `privacy_review_malformed`. Nothing in this contract can carry a
  waiver: what is unresolved is named and the gate stays closed until a
  new evidence envelope says otherwise.

An unknown check kind answers `privacy_check_unknown`, the outcome
vocabulary is closed (`pass` / `fail`, never `warn`), and the same kind
twice is an ambiguous posture the record refuses.

## 6. Independent L&O acceptance

The L&O acceptance record is the independent half of the gate: its
workspace's own `workspace_id` (§1's scope tie; no `pilot_id` — an
acceptance is about features, not one pilot's run of them), a named
`acceptor`, an `accepted_at`, and one row per L&O feature with that
feature's own `implementer` and `status`. Three rules:

- **Independence is structural.** The acceptor may be neither the
  envelope's own `prepared_by` nor the implementer of any feature row
  the record carries (`lo_acceptance_not_independent`): the evidence
  preparer and the feature builder are the two parties whose acceptance
  is worth least. Names compare through the one normalizer §1 freezes
  (NFKC, then trim, then lower case) — a re-spelled name is the same
  person — and the acceptor-versus-implementer half of this rule is the
  half §7's claim screen shares. Who the independent acceptor is — the
  L&O owner, an independent customer, a named third party — is the
  owner's call at sign-off (open point 1); the structural rule holds
  whoever it is.
- **Every feature accepted.** The scale-up depends on each feature the
  record lists, so a single `not_accepted` row answers
  `lo_feature_unaccepted` — the epic's own pending
  `imported-editing-assistant` is exactly this case: an honest record
  that holds the gate. The status vocabulary is closed (`accepted` /
  `not_accepted`, never `beta`), the same feature twice is an ambiguity
  the record refuses, and an acceptance of nothing is malformed — a
  record whose kind says acceptance happened accepts at least one
  thing.
- **The acceptance may predate the envelope.** An independent record is
  not assembled here; `accepted_at` before `prepared_at` is the normal
  shape, and the §1 chronology rule deliberately does not reach it.

## 7. Public claims about L&O features

The milestone's closing words, frozen as a screen: **no public claim that
unfinished L&O features are production-ready.** A public claim is recorded
as a claim record — an id, the copy (`text`), and the features the author
declares the claim speaks about (`features`). Internal engineering notes
are not claim records and never pass through this screen: anything
recorded here is copy being prepared for public use.

The screen's rules:

- **No assertion, no refusal.** A claim that carries none of the frozen
  readiness phrases — `production ready`, `production-ready`,
  `generally available`, `generally-available`, `fully operational` — is
  always in contract. The phrases match normalized copy, never raw
  bytes: NFKC, then runs of whitespace and Unicode dashes collapse to
  one space, so a double space, a wrapped line or a non-breaking hyphen
  asserts exactly what the plainly-spelled phrase asserts — no
  typographical dodge can un-assert readiness. Beta, preview and
  roadmap framings are always allowed; under-claiming is never a
  violation. Adding a phrase is a contract change and a fixture
  re-freeze, never a silent edit.
- **Readiness needs an accepted feature.** A claim that asserts
  readiness names its scope: every declared feature, and every feature
  whose exact identifier the text carries, must be a feature the
  acceptance record has accepted (`claim_overstates_feature` for an
  unaccepted one). The text-mention rule means paraphrasing a feature
  by its identifier cannot dodge the declaration.
- **Unknown means refused.** Readiness asserted about a feature no
  acceptance record carries at all answers `claim_feature_unknown` —
  the strongest form of the rule: production readiness requires an
  acceptance record to exist.
- **Independence propagates.** The screen shares §6's
  acceptor-versus-implementer rule (`lo_acceptance_not_independent`):
  the one acceptance the gate itself would refuse can never back a
  public claim. The acceptor-versus-preparer half needs an envelope;
  the screen sees none, so a preparer's own acceptance record is
  refused by the gate and invisible to the screen.
- **Blanket claims cover everything.** A readiness assertion that
  names no feature at all is a blanket claim, and it answers
  `claim_unscoped_readiness` while any feature in the acceptance
  record is still unaccepted. A precise, scoped claim about an accepted
  feature stays in contract even while a sibling feature is pending —
  precision is exactly what the screen rewards.

The screen never screens against a shapeless acceptance: the acceptance
record answers to its own §6 validator first, and its refusal propagates.

The screen's limit, recorded plainly: it judges the named scope, never
the rhetoric. A claim whose declared and text-mentioned features are all
accepted passes even when its wording sounds broader — "everything is
production-ready", said about one accepted feature, is to this screen a
scoped claim about that feature. The frozen rule is the milestone's own
(no unfinished L&O feature called production-ready); copy broader than
its facts is an owner review question, never a frozen refusal.

## 8. What a green rehearsal is not

`node tests/scale-gate-check.mjs` is an offline rehearsal over invented
numbers. A green run charges nothing, contacts nobody, publishes nothing,
and approves nothing: it proves the refusal vocabulary fires and the
proceed path is reachable, never that a pilot ran, an owner reviewed, an
acceptor accepted or a claim shipped. Per-deploy scale-up evidence is the
owner's own act, and an agent reporting this contract's status reports
`hold`/`proceed` over recorded evidence only — never a live system, never
an external account, never an approval. The gate's `proceed` is the
evidence being complete; the decision to scale is the owner's, and M6's
"design only until pilot approval" door stays shut until the owner opens
it.

## 9. Open points at sign-off

1. **Who the independent L&O acceptor is.** The epic's coordination notes
   name "independent customer acceptance" as the dependency; §6's
   structural rule holds for any independent named party, and the owner
   decides which parties qualify.
2. **Whether one observed CPA basis is enough.** The gate accepts any one
   of the epic's three bases, measured; the owner may require a specific
   basis (or several) at sign-off without a contract change, by rejecting
   evidence that does not carry it.
3. **Whether the four privacy check kinds are the complete posture.**
   Privacy counsel may require further kinds; a new kind is a contract
   change with a fixture re-freeze, never a silent addition, and it must
   map to an invariant a contract owns.
4. **Where evidence envelopes live.** The control-plane storage and the
   operator flow that assembles them are owned elsewhere; this contract
   freezes the record shapes and the decision, not the store.
5. **Whether scale-up slivers can be approved separately.** Generation
   volume, outreach volume and paid acquisition are one envelope here;
   if the owner wants separately gatable slivers, that is a revision 2
   with its own re-freeze.
