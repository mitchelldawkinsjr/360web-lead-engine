# Lead query and operator views contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §9 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

**Consumes:** [Lead store and lifecycle contract](LEAD-STORE-AND-LIFECYCLE.md)
(`schema_version: 1`, proposed) — its tables, state/segment domains, rule
seed, and append-only audit are taken as frozen inputs. Any change to that
contract must re-review this one
([V2 architecture: contract rules](../architecture/V2-ARCHITECTURE.md)).
**Consumed by:** the authenticated admin API contract (workstream E), which
carries these queries and actions over an authenticated, path-versioned HTTP
surface. This contract fixes the read model and the action semantics; it does
not fix endpoints, auth, or authorization policy.

This contract defines the operator-facing surface over the frozen lead store:
search and filters, the two-score read model, lead detail, the timeline,
manual qualification, batch selection, and the operator review queues
([lead store §6, workstream H](LEAD-STORE-AND-LIFECYCLE.md)). Its V1 seed is
the `04-requalify` loop — a human reads `needs_review` rows, requalifies from
recorded evidence, and writes the outcome back
([V1 baseline inventory](V1-BASELINE-INVENTORY.md)) — restated here as queues
and audited actions instead of sheet edits.

The frozen data fixture is
[`tests/fixtures/lead-query/seed.sql`](../../tests/fixtures/lead-query/seed.sql),
rehearsed offline against SQLite (D1's dialect) by
`node tests/lead-query-check.mjs` in CI, on top of the frozen lead-store
schema fixture. A green rehearsal says nothing about live D1, the admin API,
a dashboard, or production; it freezes the contract shape only.

## 1. The two-score read model

- `opportunity_score` is the stored, evidence-derived 0–100 value on `lead`
  ([lead store §3](LEAD-STORE-AND-LIFECYCLE.md)). It answers "how promising is
  this prospect for a website offer?" and is a derived value, never a fact
  about a business
  ([V2 architecture principle 5](../architecture/V2-ARCHITECTURE.md)).
- `engagement_score` is a separate measure — "how much qualifying human
  activity has this prospect shown?" — owned by the future engagement-events
  contract (M3), not by this one. Until it lands, **every list row and detail
  payload carries `engagement_score: null`**, reserving the slot so no later
  view collapses the two measures.
- Invariants, enforced by the frozen view shapes:
  - The two scores are always separate fields. No view, sort, filter, export,
    or column may merge them into one number, and no view may rename
    `opportunity_score` back to `score`.
  - No filter or sort on `engagement_score` exists in `schema_version: 1`;
    one may only arrive with the engagement contract, as an additive field.
  - Neither score moves a lead's state by itself. Queues and actions follow
    the frozen lifecycle rules; a score orders work, it never gates it
    ([lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).
- V1's offer thresholds (`$299` / `$99` / Free DIY) are V1 bridge data, not
  query semantics. Price bands belong to the pricing-config contract; this
  contract filters only by inclusive numeric ranges.

## 2. List: search, filters, sort, pagination

Every list query is workspace-scoped by `workspace_id`; there is no unscoped
list. Filters combine with AND. All values are validated against the frozen
domains before the query runs (the API layer rejects unknown values; the
store's CHECKs remain the backstop).

| Filter | Semantics |
|---|---|
| `q` | case-insensitive substring on `business_name` or `city` |
| `states` | comma-separated set of frozen `state` values |
| `segment` | one frozen `segment` value |
| `industry` | case-insensitive substring |
| `city` | case-insensitive exact |
| `website_status` | one frozen value |
| `operating_verified`, `contact_verified` | `yes` / `no` |
| `opportunity_score_min`, `opportunity_score_max` | inclusive 0–100 bounds |
| `suppression` | `true` = has ≥1 `suppression` row for the key; `false` = none |

Lists do not hide suppressed leads: `suppression` is a filter and a visible
flag (§3), never a default mask. Sorts allowed (nothing else):

- default: `opportunity_score DESC, updated_at DESC, lead_id ASC`
- `updated`: `updated_at DESC, lead_id ASC`

The `lead_id` tiebreak is mandatory so pagination is deterministic.
Pagination is bounded pages: 1-based `page`, `page_size` default 50, hard cap
200. A keyset cursor may replace offset paging inside the API as long as the
observable order is identical. The default list row shape (frozen by the
check) is:

```text
workspace_id, lead_id, business_name, city, industry, state, segment,
website_status, opportunity_score, engagement_score (null in v1),
operating_verified, contact_verified, suppression_reasons (array),
updated_at
```

## 3. Operator review queues

A queue is a named, ordered, workspace-scoped filter over the frozen states —
never a second store, table, or state vocabulary. Queues exist so operator
attention lands on the human-judgment states
([lifecycle §1](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)):

| Queue | Membership | Ordering |
|---|---|---|
| `needs_review` | `state = 'needs_review'` | default sort |
| `review` | `state = 'review'` | default sort |
| `hold` | `state = 'hold'` | default sort |
| `suppressed` (view) | every `suppression` row in the workspace, joined to its lead when one exists | `suppressed_at DESC` |

- **Queues exclude leads with any `suppression` row.** This is a
  presentation rule only: operator effort does not go to do-not-contact keys.
  It is not a new action gate — nothing here edits `suppression`, and direct
  actions still follow the frozen rule table alone. Nothing is hidden: the
  `suppressed` view lists every row (including keys with no lead yet), lists
  flag suppression, and lead detail always shows the rows.
- The `hold` queue surfaces each row's hold reason from its most recent
  lifecycle audit row — `hold` is not a soft yes, and the operator sees why
  ([lifecycle rules](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).
- Queue membership is derived at read time: an action that moves a lead moves
  it out of its queue on the next read. There is no queue-position column and
  no manual reordering.

## 4. Lead detail view

One lead by `(workspace_id, lead_id)`, workspace-scoped. The payload is the
`lead` row (all columns, V1 bridge columns included, as stored), plus:

- `engagement_score`: `null` in v1 (§1).
- `evidence`: the lead's `lead_evidence` rows, newest `observed_at` first —
  read-only; corrections are new rows
  ([lead store §2](LEAD-STORE-AND-LIFECYCLE.md)).
- `timeline`: §5.
- `suppression`: the lead's `suppression` rows, if any, so a do-not-contact
  key is impossible to miss.
- `allowed_next_transitions`: derived live from `lead_lifecycle_rule` for the
  lead's current state — the single source of truth for what an operator may
  do. Terminal states (`opted_out`, `suppressed`) return an empty array: the
  UI never offers an action the store would abort.

## 5. Timeline

The timeline is the `lead_lifecycle` audit read as an ordered story:
`occurred_at ASC, transition_id ASC`, one row per transition, creation marked
by `from_state: null`. It carries `from_state`, `to_state`, `reason`, `actor`,
`occurred_at`. It is never edited: append-only is store-enforced
([lead store §2](LEAD-STORE-AND-LIFECYCLE.md)); a correction is a new row. The
timeline shows what happened and who judged it — including the human who
recorded a judgment — never a token or secret.

## 6. Manual qualification actions

A qualification action is `(workspace_id, lead_id, to_state, actor, reason)`:

- The API re-asserts the frozen rule for the lead's current state first, so
  the operator sees the rule error, not a raw trigger failure (the store
  trigger remains the backstop).
- Every applied action writes one `lead_lifecycle` row with a non-empty
  `actor` and `reason`. The actor is the operator or system identity, never a
  token. The reason is the recorded judgment — for example, that a human
  reviewed the searches and recorded `not_found_after_review`.
- **A qualification action reads recorded evidence only and performs no
  external calls.** A filing is not proof of operation and a missing search
  result is not proof of no website; both judgments are the operator's,
  recorded as evidence and audit rows, never automated lookups
  ([lifecycle rules](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).
- Evidence first, judgment second: recording the missing evidence before the
  transition is the operator's workflow; the audit `reason` is where the
  judgment lives.
- Suppression does not gate qualification transitions; it gates contact at
  outreach preparation and send
  ([lead store §5](LEAD-STORE-AND-LIFECYCLE.md)). Nothing here may lead to a
  send.

## 7. Batch selection

A batch applies one qualification action to many selected leads in one
workspace: one `to_state`, one `actor`, one shared `reason` (the batch
reference), many `(workspace_id, lead_id)` pairs, bounded by the admin API's
payload cap (workstream E).

- **Per-lead gating, not all-or-nothing.** Each lead is checked against its
  own current state and the frozen rules; every applied lead gets its own
  audit row sharing the batch reason.
- **Outcomes are reported per lead** — `applied` or `rejected` with the
  current state — never silently skipped. A lead id that does not exist in the
  batch's workspace is `not_found`, and other workspaces' leads are never
  matched.
- **A retried batch cannot double-apply.** A lead already in the target state
  is `rejected` (a self-transition is not representable in the store), so
  replays are safe.
- A batch is a sequence of single actions (§6), not a new store operation:
  no queue is mutated, no row is merged, and no external call is made.

## 8. What this contract does not define

- The authenticated HTTP surface, auth, authorization policy, rate limits,
  and payload caps: workstream E's admin API contract, which consumes this.
- Engagement event capture, classification, and the derivation of
  `engagement_score`: the M3 engagement-events contract.
- Ingestion endpoints and the n8n adaptation (workstream G); contact-channel
  verification rules (workstream F).
- Pricing config and offer bands; outreach records; claims; artifacts;
  anything owned by Launch & Own
  ([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)).
- Indexes: additive, landed with workstream E's API step, never a contract
  change
  ([lead store §6](LEAD-STORE-AND-LIFECYCLE.md)).

## 9. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. Queues excluding leads with `suppression` rows as a presentation-only
   rule (actions on such leads still follow the frozen rule table alone).
2. The default ordering `opportunity_score DESC, updated_at DESC,
   lead_id ASC` for queues and lists.
3. Bounded offset pagination (`page` 1-based, `page_size` default 50, cap
   200), with an API-layer keyset optimization allowed if the order is
   identical.
4. `engagement_score` reserved as `null` in every v1 payload, rather than
   omitted until M3, so the two scores can never quietly collapse.
5. Batch semantics: per-lead gating with per-lead outcomes and per-lead
   audit rows sharing one batch reason — not all-or-nothing.

## 10. Fixture and freeze policy

- [`tests/fixtures/lead-query/seed.sql`](../../tests/fixtures/lead-query/seed.sql)
  is this contract's data fixture: a fictional second workspace plus ten
  fictional leads covering every queue, both terminal states, a suppressed
  key with no lead row, evidence, and full lifecycle chains. It applies on
  top of the frozen lead-store schema fixture and provisions nothing real.
- `node tests/lead-query-check.mjs` freezes it: the check pins the seed's
  SHA-256 — and the lead-store schema's, so a schema change that breaks this
  rehearsal forces the joint re-review — applies both fixtures to a
  throwaway SQLite database with foreign keys on, and rehearses queue
  membership, every documented filter, sort and
  pagination determinism, the two-score payload shapes, detail (evidence,
  timeline, suppression, allowed transitions), manual qualification, hold
  exits, terminal states, batch outcomes, and workspace scoping. A seed
  change fails the pinned digest until the check is re-frozen deliberately.
- Change policy: G1 review first; a breaking change bumps `schema_version`
  with a migration note, then a deliberate re-freeze with the full fixture
  diff in the pull request. A lead-store schema change that breaks this seed
  is a joint re-review with workstream E. Never re-freeze to make an
  unexplained failure green.
- The check is an offline SQLite rehearsal. It proves nothing about live D1,
  the admin API, a dashboard UI, or the Sheets migration; G2 remains CI, and
  operator workflow acceptance remains a human gate.

## References

- [Lead store and lifecycle contract](LEAD-STORE-AND-LIFECYCLE.md)
- [V1 baseline inventory](V1-BASELINE-INVENTORY.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [ADR 0004: human review gates](../adr/0004-human-review-gates-and-manual-outreach.md)
