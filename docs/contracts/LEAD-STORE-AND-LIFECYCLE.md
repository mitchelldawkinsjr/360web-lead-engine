# Lead store and lifecycle contract

**Status:** Signed off at **G1** on 2026-12-12, revision 2
(`schema_version: 1`). The owner accepted every proposed default in §7; the
points are now decisions. Module code may implement this contract.
Per [ADR 0006](../adr/0006-vps-node-sqlite-stack.md) the live store is
SQLite on the owner's VPS, not Cloudflare D1: read "D1" below as "the live
SQLite store". The dialect, DDL and fixture are unchanged.
Revision 2 is the pre-signoff review fixup: named CHECK constraints, the
discovered entry state, the existing-site segment split, and frozen
lifecycle rule rows. It is additive rejection only, so it stays within
`schema_version: 1`; no environment exists yet to migrate.

This contract defines the canonical, workspace-scoped lead store that the
authenticated admin dashboard/API reads and writes
([V2 architecture](../architecture/V2-ARCHITECTURE.md)): one lead per
provisional key per workspace, its public-contact evidence, its suppression
rows, and its append-only lifecycle audit. Google Sheets remains the V1
intake/reporting bridge; this store becomes the system of record only at the
reviewed cutover, never by drift
([V1 baseline inventory](V1-BASELINE-INVENTORY.md)).

The frozen DDL fixture is
[`tests/fixtures/lead-store/schema.sql`](../../tests/fixtures/lead-store/schema.sql),
rehearsed offline against SQLite (D1's dialect) by
`node tests/lead-store-check.mjs` in CI. A green rehearsal says nothing about
live D1, wrangler, or production; it freezes the contract shape only.

## 1. Shape

- **Dialect:** SQLite (Cloudflare D1 compatible). Forward-only migrations: a
  breaking change requires `schema_version: 2` plus a migration note, then a
  deliberate fixture re-freeze (§8).
- **Workspace-scoped from day one**
  ([ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md)): every
  table carries `workspace_id`, every primary key starts with it, and there is
  no global table and no implicit single-tenant shortcut. The MVP provisions
  exactly one internal workspace; agency tenancy is a later, separately
  reviewed extension.
- **Store-level enforcement is triggers; triggers are defense in depth.** The
  ingestion and admin APIs re-assert every rule before writing
  ([lifecycle §6](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)); the store
  rejects what an API bug would let through.
- **No contact data beyond publicly advertised business channels.** Personal
  or registered-agent addresses and private contacts are never ingested; this
  is enforced at ingestion (workstream F), not by DDL, because the store
  cannot recognize a private address — only the ingestion path can.

## 2. Tables

| Table | Purpose | Key |
|---|---|---|
| `workspace` | Tenancy root; one row per workspace | `workspace_id` |
| `lead` | One row per provisional key per workspace | `(workspace_id, lead_id)` |
| `suppression` | Do-not-contact rows, keyed by the provisional key | `(workspace_id, lead_id, reason)` |
| `lead_evidence` | Append-only public observations | `(workspace_id, evidence_id)` |
| `lead_lifecycle` | Append-only state-transition audit | `(workspace_id, transition_id)` |
| `lead_lifecycle_rule` | Allowed transitions, seeded per workspace | `(workspace_id, from_state, to_state)` |

Invariants:

- **`lead.lead_id` is the V1 provisional dedupe key** `'mi:' + normalized(name)
  + ':' + normalized(city)` — frozen in `src/lead-rules.js` and the
  [V1 baseline inventory](V1-BASELINE-INVENTORY.md). It stays provisional:
  leads are never merged automatically; a merge is a recorded human decision
  that lands as lifecycle audit rows, not a silent UPDATE.
- **Re-ingestion is an idempotent upsert on `(workspace_id, lead_id)`.** The
  pair is the dedupe boundary: the same business key in two workspaces is two
  leads, and the same key twice in one workspace is one row, never two.
- **Every lead enters the store as `discovered`.** A BEFORE INSERT trigger
  aborts any other entry state, so the site-approval and outreach gates
  cannot be bypassed by inserting `approved` or `sent` directly; every other
  state is reached only through a rule-gated UPDATE. The one-time V1
  migration (§3) is the sole documented exception: its reviewed, forward-only
  migration SQL loads the mapped rows and re-creates the entry trigger, and
  the cutover checklist verifies the trigger is in place before the store
  accepts new writes.
- **An existing site never carries the `no_site` segment**
  (`lead_existing_site_not_no_site` CHECK): V1 `existing` keeps `hold`, and
  redesign is a separately gated segment
  ([lifecycle §1](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)), so an
  existing site can never claim no-site eligibility.
- **`suppression` has no foreign key to `lead`, deliberately.** An opt-out
  must survive re-ingestion and must apply even before a lead row exists — the
  same semantics as V1's Intake `do_not_contact` rows, which block by
  `name + city` key match.
- **`lead_evidence` records what was observed and when** (research link,
  public contact channel, website check, registration check); a score is
  derived from evidence, never stored as a fact about a business.
- **Append-only tables never UPDATE or DELETE** (`lead_evidence`,
  `lead_lifecycle`); triggers abort both. A correction is a new row.
- **`suppression` rows are never edited or deleted**; triggers abort both. A
  correction (for example, an opt-out recorded in error) is a new row with a
  different `reason` plus a note — plus operator review, since suppression
  errs on the side of not contacting.

## 3. V1 column and state map

Migration column map for the V1 `Leads` sheet
([V1 baseline inventory](V1-BASELINE-INVENTORY.md)):

| V1 column | Lead store destination |
|---|---|
| `lead_id`, `business_name`, `city`, `registered_date`, `industry`, `source_url`, `operating_verified`, `website_status`, `website_url`, `public_email`, `contact_url`, `contact_verified`, `research_status`, `ai_note`, `created_at` | `lead` columns of the same name |
| `score` | `lead.opportunity_score` — renamed: M1 adds a separate engagement score, and the two must never collapse into one number |
| `status` | `lead.state` — renamed and widened; value map below |
| `do_not_contact` | one `suppression` row (`reason='intake_do_not_contact'`) per yes value; never a lead column again |
| `research_links`, `research_results` | `lead_evidence` rows (`kind='research_link'`); the comma-joined sheet strings are not carried over |
| `offer`, `draft_subject`, `draft_body`, `draft_id` | V1 bridge columns on `lead`, unchanged names. They move to the pricing-config and outreach-record contracts when those land; they are not part of this contract's identity |

V1 `status` value map (state, not status — V2 adds states alongside, never
renames meaning):

| V1 | V2 state | Note |
|---|---|---|
| `needs_review` | `needs_review` | unchanged |
| `review` | `review` | unchanged |
| `hold` | `hold` | unchanged |
| `approved` | `outreach_ready` | V1 "approved" meant cleared for drafting; V2 requires the site gate first, so the migrated row enters the outreach arm at "draft prepared and suppression-checked" only after a human confirms it — an empty auto-promotion is forbidden |
| `drafted` | `outreach_ready` | same arm: a draft exists; V2's `approved` (a human approved this draft and recipient) is the new explicit gate V1 folded into the Gmail send |
| `contacted` | `sent` | V1 tracked the manual send after the fact; same meaning |
| `converted` | `converted` | unchanged |
| `opted_out` | `opted_out` | unchanged, plus a `suppression` row (`reason='reply_opt_out'`) |

A migrated `approved` or `drafted` row that cannot show site approval lands as
`hold` with a note instead — the migration never invents a gate pass
([ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md)). The
migration itself (idempotent Sheets → D1 copy, reconciliation, rollback) is
defined in the M0 baseline; this contract only fixes the destination shape.

## 4. Lifecycle enforcement

- `lead.state` is one of: `discovered`, `intake`, `researched`,
  `needs_review`, `review`, `hold`, `site_approved`, `outreach_ready`,
  `approved`, `sent`, `engaged`, `claim`, `launched`, `converted`,
  `declined`, `service`, `closed`, `opted_out`, `suppressed`.
- `lead_lifecycle_rule` holds the allowed transitions per workspace, seeded
  idempotently (`INSERT OR IGNORE`) at provisioning. The frozen seed is the
  [lifecycle table](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) exactly,
  plus the completion of its hold rule: **`hold` exits only into a re-review
  gate** (`needs_review` or `review`) — a record leaves hold when the missing
  evidence is recorded and a human re-reviews it, so those are the only two
  seeded exits. Rule rows are contract data, frozen after seed: triggers
  abort any `UPDATE` or `DELETE` on the table, so the vocabulary changes only
  through a reviewed schema change plus re-freeze (§8), never a runtime
  write.
- `opted_out` and `suppressed` are terminal: no seeded outgoing rows, and no
  rule may ever be added from them (a "we contacted them again anyway"
  transition is not representable in this store). A BEFORE INSERT trigger
  enforces it: any rule whose `from_state` is a terminal state aborts.
- Two triggers gate writes to `lead`: a lead may be INSERTed only as
  `discovered` (the one-time V1 migration, §2, is the sole exception), and
  an UPDATE aborts any `lead.state` change without a matching rule row. The
  admin API re-asserts both checks first so operators see the rule error,
  not a raw trigger failure; the state-domain CHECK sits behind the two
  triggers as defense in depth.
- Every transition and the creation (from_state `NULL`) land in
  `lead_lifecycle` with an `actor` and a `reason`. `actor` is the operator or
  system identity, never a secret or a token. The admin API writes the
  state UPDATE and its audit row in one D1 batch (a single implicit
  transaction): the store cannot enforce the pairing — the actor and reason
  exist only in the API call, not on the lead row — so audit completeness is
  an API invariant, not a trigger.

## 5. Suppression checking

Suppression is checked at outreach preparation **and** at send time
([lifecycle rules](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)); both
checks query `suppression` by the lead's key, not by lead state, so a row
inserted at any moment blocks immediately regardless of where the lead sits.
`reason` is one of `intake_do_not_contact`, `reply_opt_out`, `complaint`,
`owner_objection`, `other` — `other` requires a note at the API layer.

## 6. What this contract does not define

- The authenticated admin API surface (endpoints, auth, authorization
  policy): separate contract, workstream E's next step. This contract only
  fixes what that API reads and writes.
- Ingestion endpoints and the n8n adaptation (workstream G), contact-channel
  verification rules (workstream F), search/filter/queue behavior (workstream
  H), pricing config, outreach records, engagement events, claims, artifacts,
  and anything owned by Launch & Own
  ([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)).
- Indexes beyond the primary keys: additive, landed with the API step, never a
  contract change.

## 7. G1 decisions (signed off 2026-12-12)

Each point below was an open point for sign-off. Each decision is the
proposed default, accepted 2026-12-12.

1. The provisional V1 key is the permanent `lead_id`. Renames and
   relocations are audit rows, not new identities. A store-only surrogate id
   is not used.
2. The hold rule is completed with exactly `hold → needs_review` and
   `hold → review` as the seeded exits, nothing else.
3. `suppression` is the single do-not-contact representation. V1
   `do_not_contact` maps into it at migration and is never carried as a lead
   column.
4. The V1 bridge columns (`offer`, `draft_subject`, `draft_body`, `draft_id`)
   stay on `lead` under unchanged names until the pricing-config and
   outreach-record contracts supersede them.
5. The opportunity score is renamed (`score` → `opportunity_score`) so the
   coming engagement score can never be conflated with it.

## 8. Fixture and freeze policy

- [`tests/fixtures/lead-store/schema.sql`](../../tests/fixtures/lead-store/schema.sql)
  is the contract fixture, including the fictional seed workspace
  (`5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41`, the same fictional workspace the
  [claim-bundle fixtures](../../tests/fixtures/claim-bundle/manifest.json)
  use) and its frozen rule seed. Real environments provision their own
  workspace and never use the seed block.
- `node tests/lead-store-check.mjs` freezes it: the check pins the fixture's
  SHA-256, applies it to a throwaway SQLite database with foreign keys on,
  and asserts the store-level rules behave (workspace scoping, dedupe
  boundary, the discovered entry state, suppression before a lead row
  exists, append-only tables, frozen rule rows, terminal states, the
  existing-site segment split, transition gating). A fixture change fails
  the pinned digest until the check is re-frozen deliberately.
- Revision 2 tightened store enforcement before sign-off: every CHECK is
  named so an abort identifies the exact constraint, a lead enters only as
  `discovered`, `website_status='existing'` never carries `segment='no_site'`,
  and lifecycle rule rows are frozen (no rule from a terminal state, no
  UPDATE, no DELETE). The tightening is additive rejection only, so it stays
  within `schema_version: 1`; no environment exists yet to migrate.
- Change policy: G1 review first; a breaking DDL change bumps
  `schema_version` and needs a migration note; then re-freeze with the full
  fixture diff in the pull request. Rule-seed changes are data, but they are
  contract data: same review, same re-freeze. Never re-freeze to make an
  unexplained failure green.
- The check is an offline SQLite rehearsal. It proves nothing about live D1
  behavior, wrangler migrations, the admin API, or the Sheets migration; G2
  remains CI, and the migration cutover remains a human gate.

## References

- [V1 baseline inventory](V1-BASELINE-INVENTORY.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [ADR 0001: modular monolith, versioned contracts](../adr/0001-modular-monolith-versioned-contracts.md)
- [ADR 0004: human review gates](../adr/0004-human-review-gates-and-manual-outreach.md)
