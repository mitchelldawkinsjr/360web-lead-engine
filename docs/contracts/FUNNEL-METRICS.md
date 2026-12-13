# Funnel metrics contract (dashboard projection)

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §7 records how each
open point is decided. Module code may implement this contract.

This contract freezes the second M5 bullet: **Dashboard funnel:
discovered → qualified → generated → approved → contacted → engaged →
claimed → imported → published → paid assistance (parallel branch, not
required for publication). Cohort denominators, event timestamps,
attribution, deduplication and cost per generated/qualified/paid
lead.** The milestone's words map to the sections: the ten names and
their roots (§1); the cohort, its denominators and its timestamps
(§2); deduplication and attribution (§3); the costs and the three
per-lead divisions (§4).

It is a projection, not a product. The funnel is the owning contracts'
own records read back in one shape: the lead store's own lifecycle
audit rows and `source_url` column, the generation record's own
per-attempt cost, the preview activity family's own qualifying set,
the owner-verification record's own binding, the consented lifecycle
events' own moments and the claim CTA's own paid tiers. This contract
adds a stage vocabulary over them, a cohort window, a deduplication
key, an attribution row and three divisions — and nothing else. The
two milestone lines that govern everything below are its own: **do not
assume conversion rates or fabricate revenue targets** — every rate
this shape produces is a floored integer part-per-million of observed
rows, never a forecast, never a percentage dressed as a probability —
and the reporting bullet's **distinguish estimates from observed
measurements**, made executable at the division (§4): an estimated
amount refuses, it never divides.

The boundaries already frozen elsewhere are **not restated** here:

- **the stage roots** — the lifecycle transition, the generation
  record, the G3 approval, the manual send, the qualifying activity,
  the verified claim, the import and publication moments and the paid
  order are the owning contracts' own freezes ([lead store and
  lifecycle](LEAD-STORE-AND-LIFECYCLE.md), [generation
  approval](GENERATION-APPROVAL.md), [outreach drafts and
  compliance](OUTREACH-DRAFTS-AND-COMPLIANCE.md), [preview activity
  events](PREVIEW-ACTIVITY-EVENTS.md) /
  [notifications](NOTIFICATIONS-AND-FOLLOW-UP.md), [owner
  verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md), [consented
  lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md), [claim CTA and
  tier offers](CLAIM-CTA-AND-TIER-OFFERS.md)); this contract projects
  them and adds no second shape for any of them.
- **the dashboard's rendering** — the operator's dashboard is the
  [lead query](LEAD-QUERY-AND-OPERATOR-VIEWS.md) contract's own
  exposure boundary; this contract freezes the *meaning* of the
  funnel numbers, never how any surface renders them. The module
  decides; the dashboard renders.
- **the cost ledger** — the observations §4 divides are produced by
  the cost-reporting workstream's own ledger; this contract freezes
  only the observation's input shape and the division.
- **revenue, refunds, support time, recurring attachment and
  contribution margin** — the milestone's reporting bullet's own
  measures; the paid order's price never rides this projection, so no
  revenue number can accrete here.
- **the paid order record, prices and payment mechanics** — the
  orders module's (platform workstream); `paid_assistance` projects
  the order's identity, its paid kind and its instant, never its
  amount.
- **conversion targets** — the pilot bullet's own line: targets are
  proposed and measured as counts, never encoded as rates here; no
  stage carries a "expected conversion" field because the milestone
  refuses to assume one.

The frozen fixture
[`tests/fixtures/funnel/funnel-metrics.json`](../../tests/fixtures/funnel/funnel-metrics.json)
is rehearsed offline by `node tests/funnel-check.mjs` against the
rules in [`src/funnel/funnel-rules.mjs`](../../src/funnel/funnel-rules.mjs).
The fixture's story is the store family's own: nine leads discovered
inside one window on the lead-query seed's own rows, the roofing chain
read from the seed's own qualification, G3 and manual-send audit rows,
the full-chain lead's claim, verification, import, publication and paid
order read field for field from the claim family's own frozen records,
one free publication that purchased nothing and one assistance order
mid-journey with no publication yet — both parallel-branch rows the
milestone's own words require. The window closes before the story
does — three of the four outreach observations and every later stage
sit past `cohort_to`, all of it counting, because the window bounds
discovery only — and the gutter lead's order is read back under a
second root and counted once: one order, never two. Every
continuation past a frozen seed is marked in the fixture's own
provenance rows, `seed_story` or `hypothetical`, and the check
requires the marking. Replaying the
tables must reproduce every expected verdict exactly, twice
identically. A green rehearsal says nothing about a live ledger, a
provisioned cost source or a rendered dashboard; it contacts nobody
and publishes nothing; per-deploy evidence is G7's job.

## 1. The stage vocabulary, its roots and its bindings

The vocabulary is the milestone's own ten names, and it is closed: a
tenth sequential stage is a `schema_version` bump, never a widening.
Nine are sequential in the milestone's own order; the tenth is the
parallel branch:

| Stage | Frozen predecessor | Root (the owning contract's own record) | Binding carried |
|---|---|---|---|
| `discovered` | — (entry state) | the store's own creation audit row ([lead store §2](LEAD-STORE-AND-LIFECYCLE.md)) | `source_url` |
| `qualified` | `discovered` | the store's own review admission ([lead store §3](LEAD-STORE-AND-LIFECYCLE.md)) | — |
| `generated` | `qualified` | the artifact generation record ([generation approval](GENERATION-APPROVAL.md)) | `artifact_id`, `cost_micro_usd` |
| `approved` | `generated` | the G3 approval record ([generation approval](GENERATION-APPROVAL.md), [gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)) | `artifact_id` |
| `contacted` | `approved` | the manual-send audit row ([outreach](OUTREACH-DRAFTS-AND-COMPLIANCE.md), ADR 0004) | — |
| `engaged` | `contacted` | the qualifying activity event ([preview activity](PREVIEW-ACTIVITY-EVENTS.md), [notifications §1](NOTIFICATIONS-AND-FOLLOW-UP.md)) | `activity_type` |
| `claimed` | `engaged` | the verified claim ([owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)) | `claim_ref`, `verification_ref` |
| `imported` | `claimed` | the `site.imported` moment ([consented lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md)) | `claim_ref` |
| `published` | `imported` | the `site.published` moment ([consented lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md)) | `claim_ref` |
| `paid_assistance` | `claimed` (parallel) | the paid order record (orders module) | `order_id`, `claim_ref`, `service` |

The parallel branch is deliberately not a stage. Its frozen
predecessor is `claimed` only, because the paid order binds a claim:
paid assistance never gates publication and publication never gates
it, and the projection's own teeth count both directions —
`free_publications` (published, purchased nothing) and
`paid_without_publication` (purchased, not yet published) are rows,
never errors, exactly as the milestone's parenthetical requires. The
branch counts distinct `order_id`s, never roots: an order read back
under a second root — the same purchase projected from a second
record of the owning family — is one order, never two, for the
branch's `order_count`, for its service counts and for the lead's own
paid block. The entry's natural key stays the root; the commercial
fact is the order.

Two vocabularies are imported, never restated: the qualifying set is
the notifications contract's own (itself derived from the activity
contract's own family), so a `raw_visit` — a scanner-like GET, never
confirmed identity — cannot engage a lead here any more than it can
notify an operator there; and the paid kinds are the claim CTA
contract's own paid tiers, so a free-riding order refuses here exactly
as it refuses at the lifecycle events emission gate: the free claim is
the product, never a purchase.

The entry envelope is an allowlist, not a denylist: an invented field
is malformed by absence of permission. No binding ever carries a
contact channel, a credential, a token or a price — attribution rides
the public `source_url` only, the store's own column, and the observed
spend of §4 rides its own observation record, never an entry.

## 2. The cohort, its denominators and its timestamps

The cohort is a workspace and a half-open discovery window
`[cohort_from, cohort_to)`. The denominator is the count of leads with
at least one **in-window** `discovered` root — a discovered entry
outside the window refuses the whole projection (`entry_window_mismatch`),
because a cohort that admitted its own out-of-window discoveries would
double-count every earlier cohort's leads. A later stage's entry for a
lead the window never admitted refuses (`entry_not_in_cohort`) rather
than silently widening the denominator.

Event timestamps are the roots' own, never recomputed: a lead's stage
instant is its **earliest** surviving root's `occurred_at`, exact
ISO-8601 UTC with milliseconds, ties broken by `root_ref`. Per stage
the projection reports `lead_count`, `entry_count` (a regeneration is
a second root and shows without ever counting a lead twice),
`first_at_earliest` and `first_at_latest` across the cohort, and the
lower-middle floored median `step_ms_median` of first-to-first
durations from the stage's frozen predecessor — deterministic, no
averaging, the honest median an even-count cohort reproduces byte for
byte.

Denominators are reported, never assumed: each stage's
`of_denominator_ppm` is `floor(lead_count × 1,000,000 / denominator)`
and its `of_previous_ppm` the same against the predecessor stage's
count — floored integer parts-per-million of observed rows, null
where the divisor is zero. The milestone's "do not assume conversion
rates" is this floor: no rounded percentage, no invented precision, no
target ever encoded.

## 3. Deduplication and attribution

The entry's id is the SHA-256 of its own natural key — the workspace,
the lead, the stage and the root record, U+0000-joined — the
deterministic-id discipline the activity and lifecycle event families
already froze. The consequence is structural: an identical replay
produces a byte-identical id and the projection dedupes by
construction, first occurrence in input order wins, and a replayed
root changes nothing. A lead enters a stage once, however many
qualifying roots it has; regeneration costs still sum, one root at a
time.

Attribution is by source, read strictly: a lead's source is its
earliest discovered root's own `source_url`. One row per source —
every cohort lead's own source and every source with observed
discovery spend, so spend without a lead stays visible, a row never a
silent drop. The row carries its own denominator, its own stage lead
counts, its own paid lead count and its own scoped costs with the
three per-lead divisions of §4 recomputed over the source's own rows
only. The projection never attributes a lead to two sources and never
invents a source a discovered root did not name.

## 4. Costs: observed only, three divisions

Generation spend never rides an observation: it is the generation
record's own `cost_micro_usd`, summed over every deduped generated
root — the generation contract's own line that every attempt's
recorded cost counts, regeneration included. The observation record
is for the two scopes a generation record cannot carry:

- `discovery` — observed spend on a source, bound to its `source_url`;
- `outreach` — observed spend on a lead, bound to its `lead_id`.

Every observation is **observed** spend only (`basis: 'observed'`): an
estimated amount refuses `cost_basis_estimated` at the gate — the
milestone's "distinguish estimates from observed measurements", made
executable at the division. An estimate is the cost-reporting
contract's concern; it never divides over a cohort here. The
observation's scope binding is conditional, the outreach draft
record's own discipline: a discovery observation carries its source
and refuses a lead binding; an outreach observation carries its lead
and refuses a source binding. Observations are workspace-scoped, and
the two scopes carry the cohort's own two boundaries: the window is
discovery's only. A discovery observation is window-scoped like a
discovered entry — spend outside `[cohort_from, cohort_to)` is
another cohort's ledger and refuses (`cost_window_mismatch`). An
outreach observation is bound by its cohort `lead_id`, never the
window: the window bounds discovery only (§7, open point 4), so a
cohort lead's trailing outreach spend — observed after `cohort_to` —
counts with its lead exactly as its later stages do, and outreach
spend for a lead the window never admitted refuses
(`cost_not_in_cohort`) rather than silently dividing over a cohort it
cannot be attributed to.

The three divisions are the milestone's own three, each an integer
floor plus its carried remainder — never a rounded float:

| Division | Numerator | Denominator |
|---|---|---|
| `per_qualified_lead` | observed discovery spend | `qualified` lead count |
| `per_generated_lead` | discovery + generation spend | `generated` lead count |
| `per_paid_lead` | discovery + generation + outreach spend | `paid_assistance` lead count |

A zero denominator reports `null`, never a division by zero, and a
numerator of zero with a live denominator reports an honest zero. The
same three divisions ride every attribution row over that row's own
spend and counts. Nothing here computes revenue: the order's price
never rides the projection, so no multiplication of paid leads by
prices can accrete — the reporting bullet's revenue, refunds and
contribution margin stay in their own workstream.

## 5. The refusal vocabulary

Three closed lists; adding a code is a contract change and needs a
fixture re-freeze. The projection's guards run in a documented order
and the first refusal wins — the shape gate and its five semantic
guards per entry, then the workspace and the discovery window, then
cohort membership and the predecessor table against the complete
grouped view, then the cost gate and its scope, basis and the two
scopes' own cohort bindings — the discovery window for discovery
spend, the cohort lead for outreach spend:

| # | Refusal | Rule |
|---|---|---|
| 1 | `cohort_malformed` | the workspace, the window or the arrays are not the frozen shapes |
| 2 | `entry_malformed` | envelope or binding shape: an invented field, a bad instant, a bad key |
| 3 | `entry_stage_unknown` | a stage outside the closed vocabulary |
| 4 | `entry_not_qualifying` | engaged: the activity type is not the imported qualifying set |
| 5 | `entry_unpaid_service` | paid: the kind is not an imported paid tier — the free claim is not a purchase |
| 6 | `entry_unverified_claim` | claimed: no verification record binds — no link alone grants ownership |
| 7 | `entry_workspace_mismatch` | the entry is another workspace's |
| 8 | `entry_window_mismatch` | discovered outside the cohort window |
| 9 | `entry_not_in_cohort` | a stage of a lead the window never admitted |
| 10 | `entry_out_of_order` | the predecessor table: no predecessor entries, or the predecessor's first instant is later |
| 11 | `cost_malformed` | observation envelope or binding shape |
| 12 | `cost_scope_unknown` | a scope outside discovery and outreach — generation spend rides the entries |
| 13 | `cost_basis_estimated` | an estimate never divides |
| 14 | `cost_workspace_mismatch` | the observation is another workspace's |
| 15 | `cost_window_mismatch` | a discovery observation outside the cohort window — the window bounds discovery only, and outreach spend rides its cohort lead instead |
| 16 | `cost_not_in_cohort` | outreach spend for a lead the window never admitted |

## 6. What this contract does not define

| Topic | Owned by |
|---|---|
| The dashboard's rendering, sorting, queues and exposure boundary | [lead query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md) |
| The ledger that produces the cost observations | cost-reporting workstream (M5) |
| Revenue, refunds, support time, recurring attachment, contribution margin | the milestone's reporting bullet — its own workstream |
| The paid order record, prices, payment mechanics | orders module (platform workstream) |
| The stage roots' own shapes and gates | the owning contracts in §1, imported, never re-frozen |
| Conversion targets, pilot quotas, scale-up gates | the pilot bullet — proposed counts, owner review, never encoded rates |
| Per-deploy evidence that the numbers a live ledger produces match | G7 |

## 7. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **The `qualified` root** — this revision projects the store's own
   `needs_review → review` admission as the qualification moment (the
   human review that completes qualification). If the owner reads
   qualification as a different transition — or a future store
   revision adds a dedicated one — the mapping lands here as an
   amendment, never a silent re-reading of the seed's own rows.
2. **The cost observation ledger's producer and shape** — the
   cost-reporting workstream owns the ledger; this contract froze the
   observation's input shape on the assumption its rows carry source
   or lead bindings exactly as scoped. Confirm the ledger's actual
   grain (per-search? per-send? per-batch?) before wiring, and widen
   only by a `schema_version` bump.
3. **The `engaged` set's adequacy for the funnel** — the qualifying
   set is imported whole from the notifications contract; if the
   owner wants the funnel's engaged to mean a narrower or broader set
   than what notifies an operator, that is a new derived constant in
   the owning contract, never a local edit here.
4. **The window semantics and the late-discovery asymmetry** — the
   window bounds discovery only; a lead discovered on the window's
   last day may be contacted, claimed and published after `cohort_to`,
   and its later stages and its trailing outreach spend still count.
   Confirm the owner wants the trailing tail inside the cohort (this
   revision does: the denominator is the discovery window, never a
   censorship of what happened next — the frozen fixture's own window
   closes before three of its four outreach observations, and every
   one of them divides).
5. **The pilot's counts against this shape** — the pilot bullet's
   100 verified businesses, 25 reviewed previews and the free-claim,
   import and live-site measures are counts this projection reports
   per cohort; confirm the owner's dashboard reads them from here
   rather than a second, drifting arithmetic.
6. **A missing predecessor refuses the whole projection** — the
   order table is strict: one lead whose `claimed` root has no
   recorded `engaged` root behind it — plausible, since the
   qualifying activity family filters its own events at the source —
   refuses the entire cohort projection (`entry_out_of_order`), not
   just that lead's row. This revision keeps the strict refusal: a
   projection that silently downgraded one lead's gap would hide
   exactly the record loss the pilot must surface. Confirm at
   sign-off that whole-projection refusal is the owner's intent; a
   narrower rule would land here as an amendment with its own
   fixture re-freeze.

## 8. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/funnel-check.mjs`. A fixture change fails the check until
  the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The discovered rows and their sources are
  the lead-query seed's own; the roofing chain's qualification, G3
  root and manual send are the seed's own audit rows; the full-chain
  lead's claim, verification, import, publication and paid order are
  the claim family's own frozen records, field for field; every
  continuation past a frozen seed is invented rehearsal data. Every
  entry and observation is marked `seed_story` (values cross-read
  from a frozen fixture) or `hypothetical` (invented scenario data),
  and the check requires the marking.
- The check requires the whole frozen vocabulary to be rehearsed —
  every refusal code (all 16), all nine stages plus the parallel
  branch on the accepted side, both paid kinds, both parallel-branch
  directions (a free publication and assistance mid-journey), and
  spend without a lead staying visible — no dead vocabulary can
  accrete — and it replays every table twice, requiring byte-identical
  output, including a full replay of every canonical entry and
  observation to prove deduplication by construction.
- The module surface is verified pure and offline: the imports are
  exactly the two sibling contracts' own frozen vocabularies plus
  `node:crypto`'s deterministic primitives for the natural-key entry
  ids — no clock, no randomness, no state, no filesystem, no network;
  and no transport-shaped export may exist — the module decides, the
  dashboard renders.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list;
  both are shared index files owned by the milestone's wiring stream,
  which lands them with this contract's merge.

## References

- [Lead store and lifecycle](LEAD-STORE-AND-LIFECYCLE.md) — the
  discovered entry state, the append-only audit rows and the
  `source_url` column this projection reads
- [Generation approval](GENERATION-APPROVAL.md) — the generation
  record's own per-attempt `cost_micro_usd` and the G3 gate
- [Outreach drafts and compliance](OUTREACH-DRAFTS-AND-COMPLIANCE.md)
  — the manual send this contract's `contacted` projects
- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — the
  qualifying family's own never-identity line
- [Notifications and follow-up](NOTIFICATIONS-AND-FOLLOW-UP.md) —
  the qualifying set, imported whole
- [Owner verification and claim binding](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
  — no link alone grants ownership; the verification record `claimed`
  binds
- [Consented lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md) — the
  `site.imported`, `site.published` and `service.purchased` moments
  the late stages project
- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the
  paid kinds, imported; the free claim is the product, never a
  purchase
- [Lead query and operator views](LEAD-QUERY-AND-OPERATOR-VIEWS.md)
  — the dashboard's own exposure boundary; this contract freezes
  meaning, never rendering
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; G3 is the approval `approved` projects;
  G6 the publication `published` reports
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) —
  the manual send outside the system `contacted` projects
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the
  website-first free claim whose parallel-branch teeth §1 counts
- [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md) —
  versioned contracts, workspace-scoped from day one
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only; never publish, deploy or change an external account
