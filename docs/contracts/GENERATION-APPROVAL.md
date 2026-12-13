# Generation approval contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §7 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the human gate the M2 bullet requires: **a generated
preview becomes eligible for outreach only after a human approves it**, and
a human who rejects a version may regenerate it — with attempts capped and
budgeted. It owns the **G3 site approval** decision table
(approve / reject / regenerate / revoke), the outreach-eligibility
derivation, and the retry cap and generation budget. It is the workstream
the storage contract named when it deferred "the approve/reject state
machine and retry caps/budget" and the QA contract named when it deferred
the "approve/reject/regenerate workflow" ([ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md):
agents prepare evidence; humans decide).

The boundaries are already frozen elsewhere and are **not restated** here:

- the **stored approval states and every stored field** —
  `approval_state` (`draft` | `qa_failed` | `rejected` | `approved` |
  `revoked`), `approval_at`, per-attempt `cost_micro_usd` — are owned by
  [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) §3.3.
  This contract owns only the transitions and the decision record; any
  disagreement about a stored field loses to that contract.
- the **QA result** a decision consumes is owned by
  [site QA and ZIP safety](SITE-QA-AND-ZIP-SAFETY.md): the lifecycle's
  `validated` is a `draft` whose QA result is `pass`, and only a validated
  version may be presented for approval.
- the **gate itself** — who may approve, and that an agent may not — is
  [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md);
- the **lead lifecycle** is untouched: approving a version changes no lead
  state; the lead store's own gates still govern outreach preparation
  ([lead store and lifecycle](LEAD-STORE-AND-LIFECYCLE.md)).

The frozen fixture
[`tests/fixtures/approval/generation-approval.json`](../../tests/fixtures/approval/generation-approval.json)
is rehearsed offline by `node tests/approval-check.mjs` against the rules in
[`src/approval/approval-rules.mjs`](../../src/approval/approval-rules.mjs).
The check replays the frozen decision log over the storage contract's own
frozen versions ([`tests/fixtures/artifacts/`](../../tests/fixtures/artifacts/))
and requires the replay to reproduce each version's stored `approval_state`
and `approval_at` — so this contract and the storage contract cannot drift
apart silently. A green rehearsal says nothing about a live preview origin,
R2, D1, a real reviewer, or any sent outreach.

## 1. What a decision decides

A decision targets one **frozen version** of one lead's site, identified by
`workspace_id` + `lead_ref` + `artifact_id`. Versions are immutable: a
decision never edits bytes or records — regeneration produces a new
`artifact_id` and `lineage_ordinal` ([storage §1](ARTIFACT-VERSIONS-AND-STORAGE.md)),
and the decided version stays addressable for audit.

States divide into **open** (a decision is pending) and **closed** (the human
gate already spoke):

| State | Meaning | Open? |
|---|---|---|
| `draft` | generated; QA recorded or running | yes |
| `qa_failed` | QA failed; a human has not yet decided | yes |
| `rejected` | a human rejected this version | no |
| `approved` | a human approved this version for outreach | no — but remains revocable and regenerable-from |
| `revoked` | the approval's link-kill; terminal | no |

An approved version stays approved while a regeneration is in flight: a
newer approved version supersedes it only when it, too, is approved
([lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) §2); until then
the old version remains the one outreach may resolve to.

## 2. The decision record

Every decision is a durable, append-only record (ADR 0004: who, when, what
artifact). Records are never edited; a correction is a new decision.

| Field | Rule |
|---|---|
| `schema_version` | `1` |
| `kind` | `generation-approval-decision` |
| `workspace_id` / `lead_ref` / `artifact_id` | the version decided on; the record never crosses workspaces |
| `decision` | `approve` \| `reject` \| `regenerate` \| `revoke` — anything else is refused (`unknown_decision`) |
| `reviewer` | a non-empty human identity. Values naming automation (`agent`, `automation`, `auto`, `bot`, `pipeline`, `system`, `workflow`, `ai`, case-insensitive) are refused (`decision_requires_human`). This is a fail-closed guard against self-approval, not identity proof — accountability lives in the gate UI's account, outside offline scope |
| `decided_at` | a valid instant; a record without one is refused (`decided_at_required`) |
| `reason` | required for `reject`, `regenerate` and `revoke` (refused with `reason_required` otherwise); optional on `approve` |
| `bundle_zip_sha256` | required on `approve` and must equal the version's stored hash — approval pins the exact bytes (ADR 0004: "the approved site could differ from the sent site" is the rejected alternative) |
| `authorizes_attempt` | `regenerate` only: the one new lineage ordinal this decision authorizes (§5) |

- **No contact or eligibility fields.** A decision record carries no
  preview URL, outreach flag or contactability marker; eligibility is
  derived (§4), mirroring the storage contract's no-contact-fields rule.
- **Where records persist is an open point (§7)** — the D1 mirror or an
  R2 lineage prefix would amend the storage contract's layout, which this
  workstream does not own.

## 3. Transition table (executable form)

Guards apply in this order; the first refusal wins, and the refusal codes
are the frozen vocabulary (`src/approval/approval-rules.mjs`):

1. decision outside the four kinds → `unknown_decision`
2. reviewer missing, empty, or an automation marker → `decision_requires_human`
3. `reject`/`regenerate`/`revoke` without a reason → `reason_required`
4. `decided_at` missing or not a valid instant → `decided_at_required`
5. version's `approval_state` outside the stored set → `unknown_state`
6. state gate per decision:
   - `approve`/`reject` on a closed state → `already_decided`
   - `revoke` on anything but `approved` → `revoke_requires_approved`
   - `regenerate` on `revoked` → `revoked_is_terminal`
7. `approve` with a QA result other than `pass` → `approve_requires_qa_pass`
8. `approve` whose hash pin does not equal the stored version's → `hash_mismatch`
9. `regenerate` without a lineage ledger, past the cap, or past the budget
   → `invalid_lineage` / `cap_exhausted` / `budget_exhausted` (§5)

Outcomes, by state:

| Current state | `approve` | `reject` | `regenerate` | `revoke` |
|---|---|---|---|---|
| `draft` (QA pass) | → `approved` | → `rejected` | → `rejected` + one attempt | refused |
| `draft` / `qa_failed` (QA fail) | refused (7) | → `rejected` | → `rejected` + one attempt | refused |
| `rejected` | refused | refused | unchanged + one attempt | refused |
| `approved` | refused | refused | unchanged (stays approved) + one attempt | → `revoked` |
| `revoked` | refused | refused | refused | refused |

The QA gate is a hard precondition of approval: a `fail` version can never
be approved — regeneration is the only path forward, as a new `artifact_id`
([storage §3.3](ARTIFACT-VERSIONS-AND-STORAGE.md) invariant, restated here
only as the gate's precondition). The gate reads the recorded QA result, not
the state spelling.

## 4. Outreach eligibility — derived, never stored

A version is outreach-eligible **iff** its stored state is `approved` and
its recorded QA result is `pass`. Everything else fails closed:

- `draft` and `qa_failed` have no human decision to resolve to;
- `rejected` versions have no state a preview or outreach flow may resolve
  to — **rejected output cannot be contacted by construction** (the M2
  acceptance line; the storage contract derives the same thing at serve
  time, this contract freezes the derivation rule);
- `revoked` kills the eligibility of a previously approved version;
- an "approved" record whose QA result is not a pass is a stored-state
  invariant violation and is not eligible either — fail closed.

Approval of a version is necessary, not sufficient for sending: the lead's
own gates, suppression and **G4 outreach approval** still apply
([lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) §3). Approval
never changes a lead's state or eligibility.

## 5. Retries capped and budgeted

A `regenerate` decision records its rejection (§3) and authorizes exactly
one new attempt. Both limits are checked **before** the attempt, fail
closed, from the lineage's stored generation records — one attempt per
lineage ordinal, stored or rejected, every attempt's recorded cost counted
([storage §3.3](ARTIFACT-VERSIONS-AND-STORAGE.md)):

| Limit | Frozen value | Rule |
|---|---|---|
| Attempt cap | `5` per lead lineage | the first attempt is not a retry: a cap of 5 means at most 4 regenerations. At `attempts ≥ 5` a regeneration is refused `cap_exhausted` |
| Generation budget | `5,000,000` micro-USD ($5.00) per lead lineage | cumulative recorded cost across all attempts — approved, rejected and QA-failed alike. At `spent ≥ budget` a regeneration is refused `budget_exhausted` |

- The cap binds before the budget (a lineage that hits both refuses with
  `cap_exhausted`).
- An authorized attempt may overshoot the budget by its own cost — the
  gate is spent-then-stop, and the overshoot's recorded cost still counts
  against the next decision.
- Exhaustion is a stop, not a bypass: the lead returns to the human review
  queue with the evidence and the spend visible. Raising either limit is an
  owner decision taken as a `schema_version` bump of this contract, not a
  per-lead adjustment by the pipeline.

## 6. What this contract does not define

- Stored fields, R2 layout, immutability mechanics, the D1 mirror
  ([storage contract](ARTIFACT-VERSIONS-AND-STORAGE.md)).
- The QA checks and result envelope ([QA contract](SITE-QA-AND-ZIP-SAFETY.md)).
- Preview link format, expiry and serve-time byte re-verification (M3
  preview contract).
- Outreach copy, recipients, suppression and G4 ([lead
  store](LEAD-STORE-AND-LIFECYCLE.md),
  [public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)).
- The redesign segment after an owner claims a site
  ([ADR 0005](../adr/0005-explicit-redesign-segment.md)) — regenerating an
  approved version *before* a claim is in this contract; redesign after is
  that segment's own review.
- The gate UI, reviewer accounts and their permissions (platform
  workstream).

## 7. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. The cap (5) and budget ($5.00 per lead): right defaults for the three
   initial template industries, and should they become per-workspace
   configuration at the platform layer?
2. Where the append-only decision log persists: the D1 mirror alongside
   the generation record, or an R2 lineage prefix (amending the storage
   contract's layout) — the storage/platform workstreams own the location.
3. Should `approve` also pin the manifest `bundle_sha256` alongside
   `bundle_zip_sha256`, or is the single-bytes guarantee (storage §5)
   enough?
4. Who may revoke beyond the G3 reviewer (owner? operator?), and whether
   revocation can be recorded per lead rather than per version.
5. Should an undecided `draft` expire (auto-`qa_failed` on stale QA), or
   does every state change stay strictly human?

## 8. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/approval-check.mjs`. A fixture change fails the check until the
  pin is updated deliberately (AGENTS.md freeze policy; never re-freeze to
  make an unexplained failure green — include the full fixture diff in the
  pull request).
- The fixture is fictional. The lead, workspace, versions, bundle hashes,
  approval states and per-attempt costs are the storage contract's frozen
  fixture's own (`mi:green ridge landscaping:cedar park`), so replaying the
  decision log reproduces that contract's stored outcomes exactly; the
  reviewer is a fictional human.
- Refusal cases carry only the shape needed to fire one rule each; the
  check requires every frozen refusal code to be rehearsed, so no dead
  vocabulary can accrete.
- Wiring the check into the CI job list is a separate change to
  `.github/workflows/validate.yml` (AGENTS.md commands list), not part of
  this contract.

## References

- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) — the
  stored approval states this contract transitions; its open point 5 is
  answered here
- [Site QA and ZIP safety](SITE-QA-AND-ZIP-SAFETY.md) — the QA pass that
  precedes approval
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G3 site approval; G4 still gates the send
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) — why
  a human decides and why approval pins an artifact hash
- [ADR 0005](../adr/0005-explicit-redesign-segment.md) — redesign after a
  claim is a separately reviewed segment
- [Lead store and lifecycle](LEAD-STORE-AND-LIFECYCLE.md) — approval
  changes no lead state
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — no contract in
  code before it is documented
- [AGENTS.md](../../AGENTS.md) — non-negotiables: never weaken eligibility,
  never contact from a fixture, fictional fixtures only
