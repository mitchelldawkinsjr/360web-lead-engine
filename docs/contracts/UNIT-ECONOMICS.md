# Unit economics contract (costs, revenue, refunds and the estimate/observed separation)

**Status:** Proposed, revision 1 (`schema_version: 1`). Awaiting owner
sign-off at **G1**
([lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md))
— an agent may prepare this evidence but not approve it. Until it is signed
off, no module code may claim to implement it beyond the frozen rules module
and offline check below. The rollup this contract freezes is the owner's own
reading material at the **scale-up gate (G8)** — "what changed in
conversion, cost, or quality" starts with a rollup whose every line says
what it is made of.

This contract freezes the third M5 bullet: **Report generation
costs, outreach costs, support time, revenue, refunds, recurring
attachment and contribution margin; distinguish estimates from
observed measurements.** The milestone's words map to the sections: the
seven quantities and the record families they root in (§2); the
declared assumption set that prices minutes and messages, and the
outcome-shaped belief it refuses (§3); the period rollup and the
margin, whose every line carries the basis it was computed from (§4).
The separation is the contract's spine (§1): every quantity the rollup
reports is either an **observed** measurement rooted in a record family
this contract can name, or an **estimate** declared in a versioned
assumption set — and the two never share a total.

Review sharpened five more exactness lines, all frozen below. Money is
integer micro-USD end to end, so the pilot's actual US$99.50 payment
and US$0.50 partial refund report exactly instead of refusing for
wearing cents. Every id and reference is a primitive string before any
pattern is read, so a JSON value that merely stringifies to a valid id
refuses instead of matching by coercion or throwing. Every instant
carries an explicit timezone and normalizes to the epoch millisecond
before any hashing or period math, so one send spelled Z and the same
send spelled +00:00 are one fact, never two, and no period membership
ever depends on the host's clock. Every measure is a safe integer
checked through every sum and product, so an unsafe input refuses at
its own gate and an arithmetic overflow refuses by its own name rather
than report a figure that serializes to null. And a period's settlement
window may close with the period while its paid orders stay matchable:
a later refund or recurring agreement names them through
workspace-scoped **prior settlement context**, prior refunds carry the
cumulative cap forward, and none of that history ever counts as this
period's gross revenue (§2).

Two further review fixups sharpened the clock, the match and the
correction, all frozen below. The clock's local calendar and clock
components are validated before the offset is read, so an impossible
date (November 31, February 29 of a century the 400-year rule does
not rescue) or an offset past the grammar's own ±23:59 limit refuses
as a malformed instant instead of sliding a paid settlement across
a reporting boundary, and the epoch is computed without any
two-digit-year remapping, so years `0026` and `1926` stay two
distinct facts with two distinct entry ids. The match is temporal as
well as by name: a refund or a recurring attachment dated before the
settlement it names — current or prior — refuses by the match's own
name (`refund_unmatched`, `attachment_unpaid`) instead of moving
money backwards across the window or counting attachment before the
order was paid. And a correction is carried honestly: the
operator-recorded families' entry id is the send's or the session's
own stable identity, so an appended correction supersedes by
identity, is counted in its family's `corrections` line, and only
the effective measurement aggregates — one corrected send is one
send, never two (§2).

A third review fixup sharpened identity itself, frozen below. The
natural key no longer contains the recorded instant: every send and
support session carries its own stable `occurrence_id` (`ocr_` +
20 lowercase hex, assigned once by the recording operator), the
entry id hashes kind, workspace, lead, channel or activity and that
occurrence, and the validated instant's one job is period
membership — so two independent events that share an instant (two
sends, two operators' sessions, two equal-minute sessions) keep two
identities and both count, never one identity whose second spelling
overwrites the first or refuses, and a re-dated correction
recomputes the identity it corrects instead of minting a second
fact. And a correction is a revision with its own stable identity —
the content it asserts — whose target is the current effective
revision: an original, its correction and a replay of the original
refuse the replay as a duplicate, so a stale spelling can never
restore the cost or minutes a correction superseded (§2).

A fourth review fixup sharpened both edges the third left open,
frozen below. A revision's own stable identity is no longer the
content it asserts: every appended record carries its own
operator-assigned `revision_id` (`rev_` + 20 lowercase hex) and a
`supersedes` binding — `null` on the original, the superseded
revision's own id on a correction, which must be the occurrence's
current effective revision at append time. A replay is a revision
id the log already carries, and a broken binding — a revision
never logged, a revision already superseded, a second original —
refuses `revision_unmatched` instead of forking an append-only
history; so a correction may honestly restore a value the log once
carried — US$0.30 corrected to US$0.45 and corrected back to
US$0.30 is three append acts under three revision ids, never a
refused replay of the first. And the operator-recorded families'
append-only log is resolved before the reporting period is
applied, the window reading each occurrence's effective instant
after resolution: a send recorded December 31 and corrected to
January 1 is January's send alone — the December rollup handed the
full log resolves it and reports nothing for it, the January
rollup counts it exactly once with its correction counted, and no
adjacent pair of months can either both count the same send or
refuse the full log that would prove where it landed (§2, §4).

Two more of the milestone's own lines are load-bearing here, imported
as teeth rather than quoted as aspiration. **"Track actual paid
transactions separately from expressions of intent"** — only a
settled, positive-amount, paid-tier order is revenue; a pending order,
the free claim and a zero amount refuse by name (§2). **"Do not
assume conversion rates or fabricate revenue targets"** — an
assumption may be a rate of cost or time and may never be an assumed
outcome: the forbidden-name guard refuses a conversion rate, a
revenue target or a forecast whatever shape it wears, before any
allowlist can absorb it (§3), so no rollup this contract produces can
fabricate the pilot's results.

The boundaries already frozen elsewhere are **not restated** here:

- **the generation cost facts** — per-attempt `cost_micro_usd`,
  `approval_state` and every stored field are the [artifact versions and
  storage](ARTIFACT-VERSIONS-AND-STORAGE.md) §3.3 record's own; this
  contract projects exactly the seven fields its rollup consumes and
  adds no second shape. Every attempt counts — approved, rejected,
  QA-failed, draft and revoked alike — because every attempt's cost
  was spent: the [generation approval](GENERATION-APPROVAL.md)
  contract's own budget line ("cumulative recorded cost across all
  attempts — approved, rejected and QA-failed alike") is this rollup's
  counting rule, and the storage contract's own line ("cost figures
  never leave this record") holds: the costs stay internal to Lead
  Engine and never cross the L&O port.
- **the send itself** — outreach is prepared by the system, approved
  by a human, and **sent manually**
  ([ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md)):
  the system never sends, so the out-of-pocket channel cost is
  operator-recorded here, and the operator's own minutes belong to the
  support time family, never to the channel record.
- **the order, refund and recurring agreement records** — the orders
  module owns them (platform workstream); this contract freezes only
  the rollup's input projections, exactly the discipline the
  [lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md) contract froze for
  `service.purchased` ("never the order, the price or any payment
  mechanics"). The order id pattern is that contract's own; the claim
  id pattern is the [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)
  contract's own.
- **the tier vocabulary and the paid kinds** — the [claim
  CTA](CLAIM-CTA-AND-TIER-OFFERS.md) contract's own, imported, never
  re-frozen; the guided price is [ADR
  0003](../adr/0003-website-first-free-claim.md)'s own ($0 / $99 /
  $299), and "the free claim is not a price, it is the product" is that
  contract's own line, refused here as a settlement of its own name.
- **recurring commercial terms** — a paid human service or a recurring
  agreement belongs to 360Web Solutions even when the Lead Engine
  records the order ([ownership
  boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) item 3): Lead
  Engine measures *attachment* — an agreement naming a paid order —
  never the price, the interval or the terms.
- **the funnel's cohort denominators, per-stage cost attribution and
  cost per generated/qualified/paid lead** — the M5 dashboard funnel
  workstream's own; this contract reports period totals, and per-lead
  division is that workstream's to derive from its own event
  timestamps.
- **the pilot's targets and the scale-up decision** — the owner's. No
  target rides this contract's records; the gate (G8) consumes real
  results, and paid checkout integration stays behind the milestone's
  own line: only after owner approval.

The frozen fixture
[`tests/fixtures/economics/unit-economics.json`](../../tests/fixtures/economics/unit-economics.json)
is rehearsed offline by `node tests/economics-check.mjs` against the
rules in
[`src/economics/unit-economics-rules.mjs`](../../src/economics/unit-economics-rules.mjs).
The fixture's canonical story is the claim family's own, on one clock:
the approved attempt and its rejected first try for the manifest's own
lead; the roofing lead's outreach sitting between the outreach
fixture's own frozen G4 approval and its frozen reply opt-out,
recorded by the same frozen operator; operator minutes preparing,
following up, helping the claim and delivering the paid launch; the
lifecycle events fixture's own canonical guided order at ADR 0003's
own $99, one partial refund, one recurring agreement attached to it.
The storage family's generation costs are the artifact fixtures' own
frozen records, field for field. The canonical pilot month reports
more support time than revenue — a small honest **red** month is the
rehearsal's own point: a rollup that could not report a red month
would hide exactly what the scale-up gate exists to see. Everything is
fictional; the rehearsal contacts nobody, charges nothing and
publishes nothing.

## 1. The two bases, and only the two

`BASIS_KINDS` is exactly `observed` and `estimate`, and the difference
is structural, not cosmetic:

- **Observed** lines are rooted in record families this contract
  names (§2). A record never carries a `basis` field — records *are*
  the observations; a record that had to announce its own basis would
  already be suspect. The rollup labels its observed lines `observed`
  because they are sums over admitted records and nothing else.
- **Estimate** lines are rooted in one declared assumption set (§3).
  Only an assumption entry carries a `basis` field, and it must be
  `estimate` — a declared belief presenting itself as a measurement
  refuses `assumption_basis_misclaimed`, the exact confusion this
  contract exists to refuse.

An estimate may be a **rate of cost or time** — what a minute of
operator support costs, what a message costs to send. An estimate may
**never be an assumed outcome**: no conversion rate, no revenue
target, no forecast may ride an assumption into a rollup that would
then fabricate the pilot's results. The margin is therefore permanently
`mixed` in v1: support minutes are observed, and minutes become money
only through a declared rate — an estimate the margin names in
`estimated_components` (`support_cost_micro_usd`) rather than hides.
A margin line may never claim an all-observed basis; the estimated
component is disclosed, not buried.

## 2. The record families — the seven quantities' roots

Six families root the seven quantities. All are workspace-scoped, all
sealed to an exact field set (an invented field refuses
`record_overprivileged` before it can imply anything), and all are
append-only facts: a correction is a new record, never an edit —
and, in the operator-recorded families, it is carried honestly: it
recomputes the identity it corrects — the occurrence's own — and
supersedes the current effective revision explicitly, as a revision
whose own stable identity is its operator-assigned `revision_id`
and whose `supersedes` binding names the revision it replaces. It
is counted in the family's `corrections` line (tooth 3 below), so
the last appended revision of an identity is the effective
measurement and only the effective measurement aggregates; a
replayed revision — a revision id the workspace's log already
carries, whatever spelling the second copy wears — refuses
`record_duplicate`, and a correction whose binding names anything
but the current effective revision refuses `revision_unmatched`
instead of forking the history.

| Family | Kind | Roots | Teeth |
|---|---|---|---|
| Generation costs | `generation-cost-record` | the [storage](ARTIFACT-VERSIONS-AND-STORAGE.md) §3.3 record, projected onto exactly `kind`, `workspace_id`, `artifact_id`, `lead_ref`, `generated_at`, `cost_micro_usd`, `approval_state` | every attempt counts; `approval_state` must be the [approval](GENERATION-APPROVAL.md) contract's own five; cost is a non-negative integer in micro-USD |
| Outreach costs | `outreach-cost-record` | the operator's own record of what the channel charged for the manual send | channel is closed (`email`; a second channel is a `schema_version` bump, never a widening); each send carries its own stable `occurrence_id` (`ocr_` + 20 lowercase hex), each appended record its own stable `revision_id` (`rev_` + 20 lowercase hex) with a `supersedes` binding — `null` on the original; `messages ≥ 1`; `cost_micro_usd ≥ 0`; the operator's minutes never ride here |
| Support time | `support-time-record` | the operator's own recorded minutes | minutes only — no cost field may ride the record (`record_overprivileged`), because minutes price only through the declared rate; activity is closed to `outreach_prep`, `follow_up`, `claim_help`, `paid_service_delivery`; each session carries its own stable `occurrence_id` (`ocr_` + 20 lowercase hex) and each appended record its own `revision_id` with a `supersedes` binding, exactly as the sends do |
| Paid order settlements | `paid-order-settlement-record` | the orders module's own order record, projected onto the revenue fields | settled, paid-tier, positive-amount only; `amount_micro_usd` is an integer in micro-USD, so a US$99.50 payment is exact; `pending`, `free` and `0` refuse `settlement_not_paid` — the milestone's paid-versus-intent separation |
| Refunds | `order-refund-record` | the orders module's own refund record | must name an order settled in this rollup or carried as its prior settlement context, settled no later than the refund's own instant — a refund dated before the money it names has no settlement to match at its own instant (`refund_unmatched`); cumulative refunds across periods — prior refunds carried into the cap — may never exceed the order's own amount (`refund_exceeds_revenue`); `amount_micro_usd` is an integer in micro-USD, so a US$0.50 partial refund is exact — a refund is money back, never a site taken back |
| Recurring attachments | `recurring-attachment-record` | the orders module's own agreement record | must name a paid order settled in this rollup or carried as its prior settlement context, settled no later than the agreement's own `attached_at` — attachment is measured per order already paid, so an agreement attached before the money arrived is unpaid (`attachment_unpaid`); carries no price and no interval — Lead Engine measures attachment, not terms; the cohort and its rate are §4's own explicit definition |

Five teeth cut across the families:

1. **Shape before values.** The presented record must carry exactly the
   frozen field set — an invented field (`rate_micro_usd` on a send,
   `cost_micro_usd` on a support session, `assumed_value` on a
   settlement) refuses `record_overprivileged` before any value is
   read, because each of those is an estimate or a belief trying to
   ride an observation.
2. **A human's name on every fact.** `recorded_by` and `declared_by`
   are human operators; a value naming automation (`automation`,
   `pipeline`, `bot`, …) refuses — the [generation
   approval](GENERATION-APPROVAL.md) contract's own fail-closed marker
   list, imported. No pipeline records its own costs or declares its
   own estimates.
3. **Determinism is the tamper check, on a canonical clock.** An
   instant is an RFC 3339 date-time with an **explicit timezone** — a
   zone-less timestamp's meaning moves with the host clock, so it
   refuses `record_malformed` before any period math reads it — and
   the local calendar and clock are validated before the offset is
   read: an impossible date (November 31, February 29 of a century
   the 400-year rule does not rescue) or an offset past the
   grammar's own ±23:59 limit refuses `record_malformed` instead of
   being normalized across a reporting boundary, and the epoch
   millisecond is computed without any two-digit-year remapping, so
   years `0026` and `1926` stay two distinct validated instants. The
   operator-recorded families' `entry_id` is the SHA-256 of
   the record's own natural key — the kind, workspace, lead, channel
   or activity and the **occurrence id** (`ocr_` + 20 lowercase hex,
   the send's or the session's own stable identity, assigned once by
   the recording operator), U+0000-joined — the [preview
   activity](PREVIEW-ACTIVITY-EVENTS.md) contract's own derivation,
   this family's own. Neither the measured values, nor the recorded
   instant, nor the revision's own identity enter the key: a
   corrected cost, an adjusted minute count, a re-dated spelling
   and even a restoring correction under a brand-new revision id
   all recompute the identity they correct, while the validated
   instant keeps one job — period membership — so two independent
   operators logging the same activity for the same lead at the
   same instant are two occurrences, two entry ids, and both
   count, never one identity whose second spelling overwrites the
   first or refuses. Every appended record of an identity is a
   **revision** whose own stable identity is its operator-assigned
   **revision id** (`rev_` + 20 lowercase hex) — never the content
   it asserts: the last appended revision is the effective
   measurement, the only one any total aggregates, and a
   correction binds through its `supersedes` field to the current
   effective revision — `null` on the original, an occurrence's
   log carrying exactly one root — and is counted in the family's
   `corrections` line rather than silently dropped. A replayed
   revision refuses `record_duplicate` by construction — any
   revision id the workspace's log already carries: the effective
   one handed again, a stale superseded spelling, a revision act
   replayed onto another occurrence, and the same fact replayed
   under an equivalent offset, because Z and +00:00 normalize to
   one instant and one revision id. A correction whose binding
   names anything but the current effective revision — a revision
   the log never carried, a revision a later correction already
   superseded, a second original for a logged occurrence — refuses
   `revision_unmatched` instead of forking the history. Because
   identity lives in the id and not in the measurement, a
   correction may honestly restore a value the log once carried —
   a US$0.30 send corrected to US$0.45 and corrected back to
   US$0.30 is three append acts under three revision ids, never a
   refused replay of the first. A tampered id no longer recomputes
   from the record's own fields and refuses `record_malformed`.
4. **Ids are primitive strings.** Every id and reference field is a
   `string` before any pattern is read: a JSON array holding a valid
   order, refund or agreement id, or an object whose `toString` is
   `null`, refuses `record_malformed` — it never matches by coercion,
   never reaches the identity-keyed deduplication maps, and never
   throws.
5. **Safe integers, checked arithmetic.** Every measure — `messages`,
   `minutes`, every micro-USD amount, every declared rate — passes
   `Number.isSafeInteger` at its own gate (an integral double outside
   the safe range is not an exact measure), and every sum and product
   on the way to a rollup line is checked: an intermediate or output
   that leaves the safe range refuses `arithmetic_overflow` rather than
   report an Infinity that JSON would serialize to `null`.

### The prior settlement context — history the period can still name

A period closes; its refunds and its recurring agreements do not. A
January refund of a December order is January's own fact, and it must
be reportable in January without December's revenue counting twice.
The rollup therefore takes two workspace-scoped context slots, both
required, both carrying append-only records the orders module owns:

- **`prior_settlements`** — settlement records settled strictly before
  the period opens, validated by the same field gate as in-period
  settlements. They are context only: never counted in `paid_orders`,
  never in gross, and an order settled inside the period belongs in
  `settlements` — supplying it here refuses `record_out_of_period`,
  and the same order id in both slots refuses `record_duplicate`.
- **`prior_refunds`** — refund records issued strictly before the
  period opens, each naming a prior settlement settled no later than
  the refund's own instant (`refund_unmatched` otherwise). They were
  reported in their own period and are never
  re-reported here — re-reporting would double-count money back — but
  they are carried into the per-order cumulative cap, so this period's
  refunds may only cross what the order had left
  (`refund_exceeds_revenue`).

A refund counts in the period it was issued, whatever period its
order settled in: an in-period refund may name an in-scope settlement
or a prior one, and whatever it names must already have settled when
the refund was issued — the settlement's own canonical instant
travels with its amount, so a November refund never reaches a
December payment backwards (`refund_unmatched`), and a period that
only returned money reports an honestly negative `net_micro_usd`
rather than hide it.

## 3. The assumption set — the estimates' one home

Estimates live in exactly one place: a **cost assumption set**, versioned
like pricing configuration (`assumptions_version`, a named human
`declared_by`, a `declared_at` instant) and closed to exactly two rate
assumptions — `support_rate_micro_usd_per_minute` and
`outreach_rate_micro_usd_per_message`. Nothing else is estimable in
v1: generation costs are observed per attempt, and outreach's
out-of-pocket cost is observed per send.

The gate's guards, in order; the first refusal wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `assumption_malformed` | not the frozen shape, not the kind, a bad version, no named human declarer, no instant, a bad entry shape, a missing note or a duplicated rate name |
| 2 | refuse `assumption_basis_misclaimed` | an entry's `basis` is not `estimate` — a declared belief may never present itself as a measurement |
| 3 | refuse `assumption_forbidden` | the name is outcome-shaped — it matches `conversion`, `churn`, `retention`, `expected`, `projected`, `forecast`, `target`, `roi`, `arr`, `mrr`, `revenue` or `signup` |
| 4 | refuse `assumption_overprivileged` | the name is a rate the contract never froze |
| 5 | refuse `rate_invalid` | the value is not a safe-integer micro-USD rate — a fractional rate, a support rate below 1 (a zero rate would erase the burden the scale-up gate must see), a negative outreach rate, or an integral double outside the safe range, which is not an exact rate and would price the observed minutes into Infinity |
| 6 | refuse `assumption_missing` | either frozen rate is absent — incomplete config refuses rather than guess |
| 7 | **accept** | both rates present, both marked `estimate`, both with a note a human can read |

Guard 3 is the pilot bullet's own line made executable, and it fires
**before** guard 4's allowlist can absorb the sin: an
`expected_conversion_rate` or a `revenue_target_usd` refuses as an
assumed outcome whatever rate-shaped costume it wears.

## 4. The rollup and the margin

`rollupEconomics` takes one workspace, one half-open period
`[from, to)` (both bounds RFC 3339 instants with an explicit timezone —
a zone-less bound's meaning would move with the host clock, so it
refuses `rollup_malformed`), the record families, the workspace-scoped
prior settlement context (§2), and the assumption set, and answers
either a stable refusal code or a rollup whose every line carries the
basis it was computed from. The guards run in order and the first
refusal wins: the input's own shape (`rollup_malformed`, an inverted
period included), the assumption set's own gate (§3) and its
workspace, then each record family in a fixed order — generation,
outreach, support, settlements, prior settlements, prior refunds,
refunds, recurring attachments. The point-in-time families are
checked for shape, workspace, their own window and duplicates. The
two operator-recorded families are append-only logs and are
resolved whole first — shape, workspace, revision replay and
revision binding — and only then does the window select, reading
each occurrence's effective instant, because a correction may carry
an occurrence across a reporting boundary: an occurrence whose
effective revision sits outside the window is not refused and not
dropped, it is the window that contains that instant's own fact —
while a malformed, foreign, replayed or dishonestly bound record
refuses wherever in the log it sits. Then the refunds' and
attachments' bindings to in-scope or prior settlements, and last
the arithmetic itself, which refuses `arithmetic_overflow` rather
than compute a figure it cannot hold exactly. **No record is
silently dropped**: a record outside the workspace refuses, and a
point-in-time record outside its own window refuses rather than
quietly narrows the truth; a record handed twice refuses rather
than double-counts money — a replayed revision is a duplicate by
its revision id, current or stale, while a correction (§2, tooth 3)
is a new append act of the same identity under a new revision id:
it supersedes the revision its binding names, is counted in its
family's `corrections` line, and only the effective measurement
aggregates — and a resolved occurrence is counted by exactly one
window, the one its effective instant falls in, entries and
corrections travelling together with it.

The output's sections, each stamped with its basis:

- **`generation`** — attempts and total cost, `observed`: every
  stored attempt's recorded cost, the approval contract's budget line.
- **`outreach`** — entries, corrections, messages and out-of-pocket
  cost, `observed`: what the channel actually charged, the
  effective revision per occurrence — one corrected send is one
  send, the correction counted, never the original cost and the
  correction both; a replayed revision — any revision id the log
  already carries, the effective one verbatim or the stale
  original after its correction — refuses rather than restores it,
  while a restoring correction under a new revision id honestly
  reports the value the operator re-asserted; and an occurrence
  whose correction carried it outside the window is this line's
  zero, counted once by the window it landed in.
- **`support`** — entries, corrections and minutes, `observed`:
  time, and only time — the effective revision per occurrence, an
  adjusted minute count superseding the spelling it corrects, a
  replayed revision refusing rather than restoring superseded
  minutes into the burden the scale-up gate exists to see, a
  restoring correction under a new revision id reporting the
  re-asserted minutes honestly, and an occurrence carried outside
  the window by its correction counted by the window it landed
  in, never here.
- **`revenue`** — paid orders, gross, refund count, refunds, net, all
  integer micro-USD, `observed`: settled paid orders only. A refund
  counts in the period it was issued, so a period that returned more
  money than it took in reports an honestly negative `net_micro_usd`.
- **`recurring_attachment`** — the attachment cohort, defined
  explicitly: agreements with `attached_at` inside the period naming a
  paid order settled in this period or carried as prior settlement
  context, settled no later than the agreement's own `attached_at`
  (`attachment_unpaid` otherwise). Four measures plus the
  rate, `observed`: `attached` — the agreement count, kept separate
  because two agreements on one order are two agreements, never a
  200% attachment rate; `attached_orders` — the distinct in-period
  paid orders an agreement was attached to, the rate's numerator;
  `attached_prior_orders` — the distinct prior-context orders an
  agreement was attached to, reported so a later attachment is never
  silent, and never folded into a rate whose denominator is this
  period's own paid orders; `paid_orders` — that denominator; and
  `attachment_rate_permyriad` (per 10,000, so 1-in-1 is `10000`,
  never a float), `null` when there are no paid orders — a month
  with no revenue reports zeros and a null rate, never silence.
- **`estimates`** — the declared set's version and instant, the
  support cost (rate × observed minutes) and the outreach cost (rate
  × observed messages), each `estimate` with its rate and the
  quantity it priced.
- **`contribution_margin`** — net revenue minus generation, outreach
  and support costs, all integer micro-USD; `margin_share_pct` is the
  floored whole-percent share of the margin in net revenue, `null`
  when net is zero or negative; `basis: mixed`,
  `estimated_components: [support_cost_micro_usd]`. The margin may be
  negative, and the rehearsal's own canonical month is — that is the
  point of the gate it feeds.

All arithmetic is exact safe-integer arithmetic, checked at every
step: micro-USD in, micro-USD out, and a sum or product that leaves
the safe range refuses `arithmetic_overflow` rather than report a
figure that serializes to `null`; no clock, no randomness, no state.
The module decides every verdict over plain records; the platform
workstream persists and serves.

## 5. What this contract does not define

| Topic | Owned by |
|---|---|
| The stored generation records, their fields and their per-attempt costs | [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) §3.3 |
| The approve/reject states, the retry cap and the generation budget | [generation approval](GENERATION-APPROVAL.md) |
| The order, refund and recurring agreement records, prices, payment mechanics, checkout | orders module (platform workstream); paid checkout integration only after owner approval |
| The tier vocabulary, the paid kinds, the assistance id and claim id patterns | [claim CTA](CLAIM-CTA-AND-TIER-OFFERS.md), [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md), imported, never re-frozen |
| The manual send, its compliance rules and its G4 approval | [outreach drafts and compliance](OUTREACH-DRAFTS-AND-COMPLIANCE.md), [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) |
| Recurring service terms, prices and intervals | 360Web Solutions ([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) item 3) |
| The funnel's cohort denominators, event timestamps, attribution, deduplication and cost per lead | the M5 dashboard funnel workstream |
| The pilot's targets, the scale-up decision (G8) and what evidence it demands | the owner |
| Persistence, serving and the dashboard that renders these lines | platform workstream |

## 6. Open points for sign-off (G1)

1. **The orders module's own records.** This contract froze the
   rollup's input projections before the platform workstream landed
   the order, refund and agreement records themselves. When they
   land, confirm the projections' fields match, and let a
   disagreement lose to the orders module — the same confirmation
   the lifecycle events contract's order projection still owes. The
   projection's `amount_micro_usd` is this contract's own exactness
   discipline (the pilot's actual fractional-dollar transactions must
   be reportable); it expects the orders module's own records to
   carry money at cent resolution or finer, and the whole-dollar
   shape is the disagreement to resolve then, not a reason to refuse
   the actual transaction now.
2. **Who declares the rates, and when.** A named human declares each
   assumption set, but the cadence (per pilot month? per deploy?) and
   where declared sets persist are the platform workstream's; confirm
   the declared set is append-only like every other record family.
3. **The support-time recording surface.** Minutes are
   operator-recorded facts; confirm whether timers, manual entry or
   both are acceptable evidence, and that the recording surface keeps
   the four-activity vocabulary closed.
4. **A second outreach channel.** v1 is email drafts only. A second
   channel (postcards, SMS) is a `schema_version` bump with its own
   fixture re-freeze, never a widening of `OUTREACH_CHANNELS`.
5. **Attachment semantics beyond the count.** If 360Web Solutions
   wants agreement value, term length or churn measured, that is
   their own system's fact; this contract reports attachment per paid
   order and imports nothing else without a version bump.

## 7. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/economics-check.mjs`. A fixture change fails the check until
  the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The canonical story cross-reads the
  owning fixtures: the workspace, lead, artifact and generated
  instant from the claim-bundle manifest, the settlement from the
  lifecycle events fixture's own canonical order at ADR 0003's own
  guided price, the roofing send between the outreach fixture's own
  frozen G4 approval and frozen reply opt-out recorded by the same
  frozen operator, and the storage family's generation costs from
  the artifact fixtures' own frozen records, field for field. Every
  other value is invented rehearsal data, every case is marked
  `seed_story` (values cross-read from a frozen fixture or the ADR)
  or `hypothetical` (invented scenario data), and the check requires
  the marking.
- The check requires the whole frozen vocabulary to be rehearsed —
  all 18 refusal codes, both bases, both assumption rates on the ok
  side, the outreach channel, all four support activities, all five
  approval states, both order statuses and the mixed margin — no
  dead vocabulary can accrete — and it replays every table twice,
  requiring byte-identical output. Every canonical entry id
  recomputes from its own natural key, occurrence id included,
  measured values and recorded instant never. The review fixups'
  own rehearsals are fixture cases too: fractional-dollar money on
  the ok side; ids that are not primitive strings (an array holding
  a valid id, an object that cannot stringify) refusing for
  settlements, refunds and agreements; the same send under
  equivalent offsets refusing as a duplicate; a zone-less instant
  and a zone-less period bound refusing; an unsafe rate and an
  unsafe measure refusing at their own gates; a multiplication that
  leaves the safe range refusing `arithmetic_overflow`; a refund and
  an attachment after the settlement period closed, named through
  prior settlement context with the prior period's refund already
  carried into the cap; the chronology and identity fixups' own
  rehearsals — an impossible calendar date on a settlement and on
  a period bound, an offset past the grammar's own limit (one at
  the period's own boundary, where it used to slide a paid
  settlement into the previous period's revenue), a refund and a
  recurring attachment predating their matched settlement inside
  the same window, a carried prior refund predating its prior
  settlement, a settlement on a real leap day reporting exactly as
  recorded; a corrected send and a corrected session each reporting
  one entry with the correction counted and only the effective cost
  and effective minutes in the totals; a corrected send replayed
  verbatim refusing as a duplicate; genuinely distinct sends both
  counting; and the years 0026 and 1926 — the pair the epoch
  conversion's two-digit remapping used to collapse into one
  instant — staying two distinct validated instants, with each
  century session's own occurrence id keeping two identities so
  both count; the occurrence-identity and revision fixup's own
  rehearsals — an original, its correction and a stale replay of
  the original refusing in both operator families, never restoring
  the superseded cost or minutes; two separate sends at one
  recorded instant, two operators' sessions at one instant and two
  equal-minute sessions at one instant all counting on their own
  occurrence ids; and an occurrence id outside the frozen shape
  and one that is not a primitive string both refusing as
  malformed records; the revision-identity and adjacent-period
  fixup's own rehearsals — a corrected send and a corrected
  session, each re-dated from December 31 to January 1, resolving
  in both adjacent windows so the original period reports nothing
  for the moved occurrence and the corrected period counts it
  exactly once with its correction, the same full log answering
  both months; a correction restoring a superseded value under a
  new revision id reporting the restored cost and minutes in both
  operator families — three append acts, never a refused replay;
  a stale replay of an old revision id refusing in both families;
  a revision id replayed onto another occurrence refusing as a
  duplicate; a correction binding to a superseded revision, a
  correction binding to a revision the log never carried and a
  second original for a logged occurrence all refusing
  `revision_unmatched`; and a revision id outside the frozen shape
  and a supersedes field that is neither null nor a frozen
  revision id both refusing as malformed records.
- The module surface is verified pure and offline: the imports are
  exactly the sibling contracts' own frozen vocabularies — the
  approval states and non-human marker list, the paid kinds, the
  claim id and order id patterns — plus `node:crypto`'s
  `createHash` for the natural-key entry ids; no clock, no
  randomness, no state, no filesystem, no network; and no
  transport-shaped export may exist — the module decides, the
  platform workstream persists and serves.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed by the wiring workstream, not by this contract's own
  commit.

## References

- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) —
  §3.3's generation records are the cost facts this rollup projects;
  the "cost figures never leave this record" line this rollup keeps
  internal
- [Generation approval](GENERATION-APPROVAL.md) — the budget line that
  makes every attempt's cost count, and the fail-closed automation
  markers every human-name guard here imports
- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the
  paid kinds a settlement may carry; "the free claim is not a price"
- [Consented lifecycle events](CONSENTED-LIFECYCLE-EVENTS.md) — the
  canonical order this contract's settlement projects; the
  orders-module boundary discipline this contract mirrors
- [Direct ZIP download, rights and ownership
  portability](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) — the claim id
  pattern a settlement's claim reference wears
- [Outreach drafts and compliance](OUTREACH-DRAFTS-AND-COMPLIANCE.md)
  — the manual send this contract prices; the G4 story the canonical
  roofing send sits inside
- [Preview activity events](PREVIEW-ACTIVITY-EVENTS.md) — the
  natural-key id derivation this family's entry ids mirror
- [ADR 0003: website-first, free claim](../adr/0003-website-first-free-claim.md)
  — the $0 / $99 / $299 offers; the guided price the canonical
  settlement carries
- [ADR 0004: human review gates and manual
  outreach](../adr/0004-human-review-gates-and-manual-outreach.md) —
  the system never sends; the operator records what the channel
  charged
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) —
  item 3: recurring agreements are 360Web Solutions' own, even when
  Lead Engine records the order
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 sign-off for this contract; G8, the scale-up gate this
  rollup feeds
