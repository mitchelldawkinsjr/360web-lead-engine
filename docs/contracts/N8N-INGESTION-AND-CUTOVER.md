# n8n ingestion and cutover contract

**Status:** Signed off at **G1**
([lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md))
on 2026-12-12, revision 1 (`schema_version: 1`). The owner accepted every
proposed default in §8; the points are now decisions. Module code may
implement this contract. Per
[ADR 0006](../adr/0006-vps-node-sqlite-stack.md) the endpoint runs in the
Node API on the owner's VPS and writes the SQLite store: read "D1" below as
"the live SQLite store".

This contract defines the authenticated, idempotent ingestion surface that
the V1 n8n research chain posts to instead of the `Leads` sheet, the
dry-run comparison that must pass before that write path flips, and the
per-workflow adaptation plan. Google Sheets remains the V1 intake and
reporting bridge until a reviewed cutover — never by drift
([V1 baseline inventory](V1-BASELINE-INVENTORY.md)).

Companion contracts land on sibling M1 branches and are referenced by
filename until they merge; this contract composes with them, it does not
redefine them: the lead store and lifecycle contract
`docs/contracts/LEAD-STORE-AND-LIFECYCLE.md` (workstream E — the store this
endpoint writes), the public contact verification and suppression contract
`docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md` (workstream
F — the contact-source rules this endpoint enforces first), and the lead
query and operator views contract
`docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md` (workstream H — what
operators see in the review queue this endpoint feeds).

The frozen fixture
[`tests/fixtures/n8n-ingestion.json`](../../tests/fixtures/n8n-ingestion.json)
is rehearsed offline by `node tests/ingestion-check.mjs` in CI. The check
replays [`src/lead-rules.js`](../../src/lead-rules.js) under the fixture's
frozen clock and asserts the decision table below over the fixture's
fictional batch. A green rehearsal says nothing about live D1, n8n, HTTP,
tokens, or production; it freezes the contract's decisions only.

## 1. Shape

- **Path-versioned HTTP** ([V2 architecture](../architecture/V2-ARCHITECTURE.md)):
  `POST /v1/ingest/leads`. Breaking changes require a new path version;
  additive fields are allowed in place.
- **Batch, V1 parity:** at most 10 items per request — V1's `Prepare
  Research` processes at most 10 rows per run. A larger request is refused
  whole (`422 batch_too_large`), never truncated.
- **Authenticated per workspace:** `Authorization: Bearer <token>`, one
  token per workspace, provisioned by an operator and stored in n8n as a
  Header Auth credential — the same pattern the Tavily nodes already use.
  Tokens never appear in workflow JSON, fixtures, docs, or audit rows. The
  workspace comes from the token, never from the body; a token cannot
  write another workspace.
- **The token authenticates a workflow, not a human.** Every write records
  the token's provisioned actor label (for example `n8n:02-research`); the
  body cannot override it, and no result ever echoes the token.
- **The server re-asserts every rule before writing** (defense in depth,
  lead store contract §1): `normalize` and `qualify` are re-derived
  server-side from the same frozen rules; a client-computed V1 result is
  compared, never trusted.
- **Ingestion writes the store only.** It never sends email, submits
  forms, publishes, or changes an external account
  ([AGENTS.md](../../AGENTS.md) non-negotiables).
- **Fail-closed contact rules run first:** the public contact verification
  contract's prohibited-source refusals take precedence over every other
  decision, including suppression (workstream F §3, §6).

## 2. Request and response

Request (the item shape is the V1 `Intake` row verbatim — the endpoint
normalizes, so a client cannot bypass the city allowlist, the date window,
or channel coercion):

```json
{
  "schema_version": 1,
  "dry_run": false,
  "items": [
    {
      "intake": {
        "business_name": "Demo Lawn Care", "city": "Caledonia",
        "registered_date": "2026-11-20", "industry": "lawn care",
        "source_url": "https://example.invalid/sources/demo-lawn",
        "operating_verified": "yes", "website_status": "not_found_after_review",
        "website_url": "", "public_email": "hello@example.invalid",
        "contact_url": "", "contact_verified": "yes", "do_not_contact": "no"
      },
      "contact_source_kind": "operator_verification",
      "qualification": { "score": 100, "offer": "$299", "status": "review" },
      "research": {
        "status": "search_complete_manual_verification_required",
        "links": [
          { "url": "https://example.invalid/research/demo-lawn-1",
            "title": "Demo Lawn Care opens in Caledonia", "snippet": "…" }
        ],
        "note": "Fictional data; never contact."
      }
    }
  ]
}
```

- `contact_source_kind` (workstream F §2) is required whenever the raw
  intake offers any channel (`public_email` or `contact_url` non-empty)
  and must be one of `business_website`, `public_directory`,
  `operator_verification`. V1 Intake rows are manual entry after operator
  verification, so the adapted workflow sends `operator_verification`.
- `qualification` is the client's V1 result — exactly what the embedded
  rules produced in the run. Optional, but the adapted `02-research` sends
  it, because comparing it is the point (§5).
- `research` carries the run's evidence: up to 5 links (V1 `Attach
  research evidence` cap) plus the advisory `note` (`ai_note`, ≤ 500
  chars, advisory only — it never changes verification fields or the
  score).
- Request-level failures return `422` with `{ "error": "batch_too_large"
  | "unsupported_schema_version", "limit?": 10 }` and process nothing.
  Auth failures (`401` missing/invalid, `403` revoked) and rate limits
  (`429`) are transport concerns; they are not rehearsed offline.

A processed request returns `200` with one result per item — items are
independent, one bad item never blocks another (V1: each row is prepared
on its own):

```json
{
  "schema_version": 1,
  "dry_run": false,
  "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
  "summary": { "created": 1, "unchanged": 0, "suppressed": 0,
              "rejected": 0, "v1_match": 1, "v1_mismatch": 0 },
  "results": [
    {
      "index": 0,
      "lead_id": "mi:demo lawn care:caledonia",
      "outcome": "created",
      "lead": { "state": "needs_review", "opportunity_score": 100,
                "offer": "$299",
                "research_status": "search_complete_manual_verification_required" },
      "v1_comparison": {
        "client": { "score": 100, "offer": "$299", "status": "review" },
        "server": { "score": 100, "offer": "$299", "status": "review" },
        "match": true
      }
    }
  ]
}
```

## 3. Decision table (per item, in order)

1. **Contact-source guard (workstream F, fail closed first).** Any offered
   channel requires an allowed `contact_source_kind`; a missing kind
   (`contact_source_missing`), a kind outside the contract
   (`contact_source_not_allowed`), or a `state_filing` kind carrying
   channels (`state_filing_channel`) rejects the item in full — values
   never echoed, reported by field name and kind only. A registration-only
   item (no offered channel) skips the guard.
2. **`normalize(intake)`** (the frozen rules, re-run server-side) → `null`
   → `rejected`, reason `normalize_null`. The endpoint never invents
   eligibility; a bad row is visible, not silently dropped as in V1.
3. **Suppression, keyed by the provisional `lead_id` before any write.**
   `do_not_contact` yes → ensure the suppression row
   `(workspace, lead_id, 'intake_do_not_contact')` (insert-once, never
   edited or deleted) → outcome `suppressed`, action `recorded`; a key
   already suppressed → outcome `suppressed`, action `already_present`,
   with the existing row's reason. No lead row, no evidence, no lifecycle
   — the same semantics as V1's `02-research` skipping Intake-blocked
   rows, so suppression survives spelling and punctuation differences and
   applies before a lead row exists (lead store contract §2).
4. **Qualification comparison.** The server derives
   `qualify(normalized)` — `opportunity_score`, `offer`, and the V1
   status — and compares the client's `qualification` field by field
   (`score`, `offer`, `status`). Any difference → `rejected`, reason
   `qualification_mismatch`, with the differing field names (never
   values) and the comparison block carrying both sides. A missing
   `qualification` is not a mismatch: the server's derivation is the only
   one.
5. **Existing lead on `(workspace, lead_id)`.** The endpoint never
   mutates an existing lead (V1: research never overwrites an existing
   Lead). Identical intake-derived facts → outcome `unchanged`, a
   replay-safe no-op. Differing facts → `rejected`, reason
   `existing_lead_differs`, with the differing field names — a
   reconciliation is a recorded human decision through the admin API,
   never a silent UPDATE.
6. **Create** (live mode only): the lead row lands at state
   `needs_review` with the derived `opportunity_score`, `offer`,
   `research_status`, and `ai_note`; the V1 bridge columns
   (`draft_subject`, `draft_body`) are stored as derived. Evidence rows
   are appended at creation only: `registration_check`,
   `website_check`, `contact_channel` (verified channels only in M1),
   and one `research_link` per submitted link — each with a deterministic
   id derived from its content, so any replay is insert-once. The
   lifecycle audit gets one creation row (from_state `NULL` →
   `needs_review`) whose reason records the V1 result, for example
   `v1 qualification: score 100, offer $299, status review`.
7. **Landing state is `needs_review`, always.** Ingestion never
   auto-promotes into `review`: the seeded `needs_review → review`
   transition stays operator-only (the `04-requalify` adaptation or the
   admin API), exactly as the lead store contract's migration rule
   refuses to invent a gate pass for migrated `approved`/`drafted` rows.
   V1's `review` verdict is preserved — in the comparison block and the
   audit reason — not auto-promoted.

## 4. Idempotency and replay guarantees

- The same request posted twice: the second run yields `unchanged` for
  every previously created item and `suppressed` / `already_present` for
  every suppression item — never a second lead row, never a second
  evidence or audit row. n8n may retry a failed execution blindly.
- The `(workspace_id, lead_id)` pair is the dedupe boundary (lead store
  contract §2): the same business key in two workspaces is two leads; the
  same key twice in one workspace is one row, never two.
- Items are processed independently and in order; a replayed batch
  reproduces the same summary minus the creates.
- Nothing in this contract merges leads. Renames and reconciliations are
  recorded human decisions, not ingestion behavior.

## 5. Dry-run and V1 comparison before cutover

- `dry_run: true` runs the identical decision table and returns the
  identical outcomes and comparisons — and persists nothing.
- The comparison block is the cutover evidence: the client's V1 result
  (from the byte-identical embedded rules) against the server's
  re-derivation from the same frozen `src/lead-rules.js`. A mismatch is
  a bug to fix before cutover, not data to store.
- **Cutover rule:** the `02-research` write path flips from the Sheets
  `Upsert Leads` node to this endpoint only after a reviewed dry-run
  report on the operator's real next-run batch shows every item at its
  expected outcome (`created` / `unchanged` / `suppressed` /
  expected-rejected) with `match: true` for every client-qualified item,
  and the offline checks are green in CI. The flip itself is a human
  action: import the adapted workflow export, validate in the sandbox,
  activate — nothing activates automatically.
- **Rollback:** the V1 workflow JSON in `workflows/` stays committed and
  runnable; rollback is reactivating the Sheets-path workflow. The store
  keeps whatever it ingested — append-only, no deletion.

## 6. n8n adaptation plan (per workflow)

| Workflow | M1 change | Why |
|---|---|---|
| `00-demo` | none | offline demo, no Sheets write, no endpoint |
| `01-discovery` | none — keeps the `Sources` sheet upsert | sources are candidates for manual verification, not store records; no store consumer exists, so no endpoint is invented. Revisit when a sources model lands. The discovery *source* changed from Tavily to Google Places on 2026-12-12 ([Places discovery](PLACES-DISCOVERY.md)); the `Sources` upsert by `source_id` and its existing columns are unchanged, with additive columns only. |
| `02-research` | final node flips: `Upsert Leads` (Sheets `appendOrUpdate`) → `POST /v1/ingest/leads` (HTTP Request, Header Auth credential) | the endpoint re-asserts normalization, suppression, and qualification server-side; the chain's client-side skip-existing logic may stay but is no longer trusted |
| `03-gmail-draft` | none in M1 | reads/writes move to the authenticated admin API (workstream E's next contract) with the same human gates; until then the Sheets bridge carries it |
| `04-requalify` | none in M1 | same: the operator's `needs_review → review` transition lands with the admin API, not with ingestion |

This landing changes no workflow JSON. The adapted `02-research` export
is the follow-up step after G1 sign-off, committed alongside its
`tests/check.mjs` coverage — the five embedded rule copies stay
byte-identical either way (`tests/fixtures-check.mjs` enforces it), and
the endpoint compares their output rather than trusting it.

## 7. What this contract does not define

- The store DDL, lifecycle rules, and suppression table shape (lead store
  contract, workstream E). This contract fixes the write behavior on top
  of that shape.
- The authenticated admin API surface (workstream E's next contract):
  what operators read, qualify, reconcile, and approve through — including
  the `needs_review → review` operator path.
- The contact verification and prohibited-kind rules themselves
  (workstream F): composed here, not redefined. A persisted, redacted
  refusal audit (F open point 1) needs a store home that contract would
  own; until then refusals live in the response only.
- Search, filters, queues, and detail views (workstream H); sources
  ingestion; re-research of existing leads; merges; engagement, outreach,
  claim, and pricing records; anything owned by Launch & Own
  ([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)).
- Live infrastructure: hosts, D1 provisioning, token issuance mechanics,
  rate-limit values, n8n deployment. Offline fixtures cannot validate
  them.

## 8. G1 decisions (signed off 2026-12-12)

Each point below was an open point for sign-off. Each decision is the
proposed default, accepted 2026-12-12.

1. **Landing state:** always `needs_review`, with the operator path to
   `review`. V1-`review` rows do not land directly at `review`; ingestion
   never invents a gate pass.
2. **Creation audit trail:** one creation row (`NULL → needs_review`). No
   two-row `researched` trail.
3. **Ingestion never mutates:** existing key + differing facts →
   `existing_lead_differs`. No merging upsert: research never overwrites,
   and reconciliation is a human decision.
4. **Batch cap 10:** V1 parity. No larger M1 cap.
5. **Missing contact source with offered channels:** reject
   (`contact_source_missing`, fail closed). The lenient
   `ignore_unknown_source` reading is not used here.
6. **Client `qualification` presence:** required for the adapted
   `02-research`, because comparison is the point; optional for other
   clients.

## 9. Fixture and freeze policy

- `tests/fixtures/n8n-ingestion.json` is the contract fixture: fictional
  leads only (the same shared fictional workspace and business keys the
  claim-bundle, lead-store, and public-contact fixtures use), frozen at
  `2026-12-02T12:00:00.000Z`. Its SHA-256 is pinned inside
  `tests/ingestion-check.mjs`; a fixture change fails the pinned digest
  until the check is re-frozen deliberately
  (`node tests/ingestion-check.mjs --update`, full diff in the pull
  request — never re-freeze to make an unexplained failure green).
- The check recomputes every frozen `v1_comparison.server` value from
  `src/lead-rules.js` under the frozen clock, so an accidental rule
  change fails here as well as in `tests/fixtures-check.mjs`. The
  decision-table expectations regenerate only from this contract's
  reference table, which the check itself embodies.
- The check is an offline decision-table rehearsal. It proves nothing
  about live D1 behavior, the HTTP endpoint, tokens, n8n import, or the
  Sheets migration; G2 remains CI, and the cutover remains a human gate.

## References

- [V1 baseline inventory](V1-BASELINE-INVENTORY.md) — the preserved
  workflows, sheets, and rules this contract adapts, never replaces
- [`src/lead-rules.js`](../../src/lead-rules.js) — `normalize`, `qualify`,
  and the provisional key, replayed by the check under the frozen clock
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1, the gate this contract passed on 2026-12-12
- [ADR 0004: human review gates](../adr/0004-human-review-gates-and-manual-outreach.md)
  — why ingestion cannot promote into `review` and nothing activates
  automatically
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — path-versioned
  APIs and the n8n-alongside-V2 migration rule
