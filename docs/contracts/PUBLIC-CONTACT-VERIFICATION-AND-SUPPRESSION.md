# Public contact verification and suppression contract

**Status:** Signed off at **G1**
([lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md))
on 2026-12-12, revision 1 (`schema_version: 1`). The owner accepted every
proposed default in §8; the points are now decisions. Module code may
implement this contract.

This contract preserves V1's public-business-contact verification and
opt-out checks exactly as shipped
([V1 baseline inventory](V1-BASELINE-INVENTORY.md),
[AGENTS.md](../../AGENTS.md) non-negotiables) and adds the ingestion
boundary V2 needs once contact evidence can arrive through an API: the Lead
Engine ingests only publicly advertised business contact channels, and never
ingests personal or registered-agent addresses or private contacts. A filing
is not proof of operation, and a filing is never a contact source.

The frozen fixture
[`tests/fixtures/public-contact-suppression.json`](../../tests/fixtures/public-contact-suppression.json)
is rehearsed offline by `node tests/public-contact-check.mjs` in CI. The
check also replays the preserved V1 semantics through the real
[`src/lead-rules.js`](../../src/lead-rules.js) under the fixture's frozen
clock. A green rehearsal says nothing about live ingestion endpoints, n8n
adaptation, Sheets, or production; it freezes the contract's decisions only.

## 1. Shape

- **Scope:** every path that turns an observed business into contact
  evidence — today's manual `Intake` entry, V2's authenticated idempotent
  ingestion endpoints (a separate contract; the n8n adaptation is workstream
  G), and the Sheets → store migration.
- **The store cannot recognize a private address; only the ingestion path
  can.** This boundary is enforced here, at ingestion — never in DDL, and
  never by hoping a downstream consumer filters well.
- **Channel fields stay V1's:** `public_email` and `contact_url`, with
  `contact_verified` as the recorded human judgment. `website_url` is a
  public business fact, not a contact channel. A new channel kind (for
  example a public business phone) requires `schema_version: 2` with source
  rules of its own — never a silent addition.
- **Workspace-scoped:** every decision and every suppression lookup is per
  `workspace_id`; suppression never leaks across workspaces.

## 2. Allowed sources and channels

Contact evidence is classified by where it was observed, not by what it
looks like — an address-shaped string cannot be trusted to announce itself.

| `source_kind` | May supply | Never supplies |
|---|---|---|
| `business_website` | `public_email`, `contact_url` observed on the business's own public site | personal channels that merely appear on that site |
| `public_directory` | `public_email`, `contact_url` from a public business listing | scraped personal profiles or cross-referenced personal data |
| `operator_verification` | `public_email`, `contact_url` after an operator checked and can cite a public source | anything the operator cannot cite publicly |
| `state_filing` | registration facts only (`business_name`, `city`, `registered_date`, `industry`) | any contact channel; registered-agent names or addresses; anything about the person behind the filing |
| `unknown` | nothing | any contact channel — channels from an unrecognized source are not ingested in any form |

## 3. Prohibited kinds — fail closed

The frozen set (the fixture carries kinds, never values):

`registered_agent_name`, `registered_agent_address`, `personal_email`,
`personal_phone`, `personal_address`.

- A payload carrying any prohibited kind is **rejected in full**. The
  refusal reports field names and source; it never echoes, logs, or stores
  the values — not in fixtures, not in audit rows, not in error text.
- The same refusal applies to any contact channel offered by a
  `state_filing` source and to any channel kind outside this contract:
  filings carry registered-agent data, and an uncontracted kind has no
  provenance rules yet. Fail closed first, extend by version bump later.
- Rejection takes precedence over every other decision, including
  suppression: a suppressed key never justifies reading the payload's
  contact values.

## 4. Verification — preserved from V1

- `contact_verified` is a recorded human judgment, never inferred from a
  search result; a discovered source row is a candidate for verification,
  never a fact about the business.
- Unverified observations may be recorded as append-only evidence, but
  never as usable channel fields: `normalize` keeps `public_email` only when
  `contact_verified` and syntactically valid, and `contact_url` only when
  verified ([`src/lead-rules.js`](../../src/lead-rules.js)).
- Draft eligibility keeps requiring `contact_verified` yes plus a
  syntactically valid `public_email`, and keeps refusing `example.*`
  domains, so demo and fixture rows can never be drafted (`03-gmail-draft`).
- Requalify recomputes offers only; it never touches verification fields
  (`04-requalify`).

## 5. Suppression and opt-out — preserved from V1

- Opt-out records are never deleted or edited (V1: Intake `do_not_contact`
  rows are never deleted). A correction is a new recorded decision.
- Ingestion checks suppression by the provisional `name + city` key before
  any write: a suppressed key is an idempotent no-op — no lead write, no
  contact evidence write. Same semantics as `02-research` skipping
  Intake-blocked rows, so suppression survives spelling and punctuation
  differences.
- Outreach preparation and requalify re-check suppression (`03-gmail-draft`,
  `04-requalify`); suppression is checked by key, not by lead state.
- Suppression reasons (aligned with the lead store contract landing
  separately in M1, referenced by name): `intake_do_not_contact`,
  `reply_opt_out`, `complaint`, `owner_objection`, `other` — `other` requires
  a note at the API layer.
- `opted_out` and `suppressed` are terminal lifecycle states.

## 6. Ingestion decision table

Applied to any payload carrying at least one contact observation, in order:

1. a prohibited kind, or a channel kind outside this contract, is present →
   `reject_payload` (fail closed, whole payload refused)
2. any contact channel from a `state_filing` source → `reject_payload`
3. source not in the allowed set → `ignore_unknown_source` (nothing
   contact-shaped is written)
4. provisional key suppressed → `skip_suppressed` (idempotent no-op)
5. otherwise `contact_verified` yes → `ingest_verified_contact`, else
   `ingest_unverified_evidence` (evidence only; usable channel fields stay
   empty)

Registration-only payloads (no contact observation) are governed by the
intake and lead store contracts, not by this table.

## 7. What this contract does not define

- Ingestion endpoints, authentication, idempotency mechanics, and the n8n
  adaptation (workstream G).
- The store DDL, lifecycle, and the suppression table shape (the lead store
  contract, landing separately in M1).
- Operator search, filtering, and review queues (workstream H); outreach
  records and draft templates; engagement events and claims.
- Retention periods and deletion workflows beyond "never ingest" — changing
  those is a separate, owner-reviewed change.

## 8. G1 decisions (signed off 2026-12-12)

Each point below was an open point for sign-off. Each decision is the
proposed default, accepted 2026-12-12.

1. A rejected payload leaves a redacted audit event: field names and source
   only, values never stored, so operators can see refusals. Its shape
   belongs with the ingestion endpoints contract.
2. A public business phone is not an allowed contact channel in
   `schema_version: 1`. Adding it is a `schema_version: 2` change with its own
   source rules and draft template changes.
3. Channels from an `unknown` source are ignored entirely
   (`ignore_unknown_source`, §6). They are not recorded, not even as
   unverified evidence.

## 9. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/public-contact-check.mjs`. A fixture change fails the check until
  the pin is updated deliberately (AGENTS.md freeze policy; never re-freeze
  to make an unexplained failure green — include the full fixture diff in
  the pull request).
- The fixture is fictional. Suppressed and prohibited cases reuse the
  repository's shared fictional leads; rejected cases carry kinds, never
  values, so no personal or registered-agent address value is ever committed.

## References

- [V1 baseline inventory](V1-BASELINE-INVENTORY.md) — the preserved checks
  this contract must not weaken
- [`src/lead-rules.js`](../../src/lead-rules.js) — `normalize`, `qualify`,
  and the provisional key, replayed by the check under the frozen clock
- [AGENTS.md](../../AGENTS.md) — non-negotiables on verification, opt-outs,
  and prohibited data
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1, the gate this contract passed on 2026-12-12
