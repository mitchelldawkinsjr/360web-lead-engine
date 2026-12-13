# Artifact and claim records, and the launch-provider adapter port

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §7 records how each
open point is decided. Module code may implement this contract.

Lead Engine owns two records that outlive any launch provider: the **artifact
record** (a frozen site bundle) and the **claim record** (a verified owner's
tier choice). This contract defines both, plus the **launch-provider adapter
port** — the only place provider specifics may exist. Launch & Own (L&O) is the
first adapter ([site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md));
the **mock L&O adapter** (§5) is the offline test double that runs the same
port in CI.

The handoff contract governs the L&O boundary and is grounded in L&O's shipped
importer. This file governs what Lead Engine stores, freezes, and delivers
regardless of provider. Where the two name the same field and disagree, the
handoff contract wins at the boundary and this file is wrong until amended.

## 1. Why provider-independent

- The free claim delivers the ZIP from Lead Engine alone — no provider
  involved ([ADR 0003](../adr/0003-website-first-free-claim.md)). The free
  path must not degrade because a provider is unavailable or not yet
  integrated.
- The L&O handoff is optional
  ([ADR 0002](../adr/0002-ownership-boundaries.md)); a claimer may also deploy
  the ZIP independently. The same frozen record serves the direct download,
  the hosted preview, and any provider import.
- The Artifacts and Claims modules may not import provider types
  ([V2 architecture](../architecture/V2-ARCHITECTURE.md): modules communicate
  through contracts). All provider specifics live in one adapter behind this
  port.

## 2. Artifact record

The out-of-band `manifest.json` **is** the artifact record. Frozen example:
[`tests/fixtures/claim-bundle/manifest.json`](../../tests/fixtures/claim-bundle/manifest.json)
over [`tests/fixtures/claim-bundle/site/`](../../tests/fixtures/claim-bundle/site/).

| Field | Rule |
|---|---|
| `schema_version` | `1`; a breaking change requires a new version and a migration note |
| `kind` | `site-bundle-manifest` |
| `generator` | `360web-lead-engine` |
| `workspace_id` | lowercase uuid; every artifact and query is scoped by it ([ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md)) |
| `artifact_id` | lowercase uuid; the immutable id of this frozen version |
| `lead_ref` | the V1 `mi:<name>:<city>` provisional key |
| `entry_point` | `index.html` at the ZIP root |
| `generated_at` | ISO-8601 freeze time |
| `files` | every ZIP file as `{path, bytes, sha256}`, sorted ascending by path |
| `bundle_sha256` | the artifact identity; formula below |

Invariants:

- **Immutable after freeze.** A change produces a new `artifact_id`; the old
  version stays addressable for audit
  ([lifecycle §2](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).
- **One file set, three consumers.** The direct download ZIP, the hosted
  preview, and a provider import all serve these exact files. Divergence
  voids approval.
- **Out-of-band only.** The manifest never travels inside the ZIP: it carries
  `workspace_id` and `lead_ref` and would publish them on a customer's live
  site ([handoff §3](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)).
- **Artifact identity formula** — Lead Engine's own, byte-identical to L&O's
  `manifestDigest`, so the L&O adapter maps nothing: entries
  `{ "path", "offset", "size", "hash" }` in that key order, paths sorted
  ascending, `offset` the cumulative byte sum, `hash` the file's SHA-256, then
  `bundle_sha256 = sha256(UTF-8 bytes of JSON.stringify([ 1, entries ]))`.
  Every adapter recomputes it from the imported files and rejects a mismatch.
- **Never contains:** prices, suppression rows, other leads' data, or owner
  contact and verification detail beyond `lead_ref`.

## 3. Claim record

The Claims module owns one record per claim. Its exchange-facing fields:

| Field | Rule |
|---|---|
| `v` | `1` |
| `claim_id` | `claim_<20 lowercase hex>`; single-use idempotency key |
| `workspace_id` | lowercase uuid; equals the artifact record's |
| `lead_ref` | the V1 `mi:<name>:<city>` key; equals the artifact record's |
| `owner_ref` | `ovr_<20 lowercase hex>`; opaque reference to the owner-verification record — a provider never resolves it to PII |
| `tier` | `free` \| `guided` \| `done_for_you` — the choice only. **Prices live in pricing config, never in the record** |
| `artifact_id` | lowercase uuid; the approved, frozen version being claimed |
| `bundle_sha256` | 64 hex; equals the artifact record's |
| `iat` / `exp` | integer epoch seconds; owner-facing lifetime ≤ 24 h; a server-to-server re-mint uses the 60-second bridge lifetime |

Invariants:

- **Binding.** `workspace_id`, `lead_ref`, `artifact_id`, and `bundle_sha256`
  bind the claim to exactly one frozen artifact; the minter asserts it at G5
  and every receiver asserts it on open
  ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)).
- **Single use.** A `claim_id` is exchanged once; a replay returns
  `claim_consumed` and Lead Engine records it as an engagement security
  event, never a second claim.
- **State is Lead Engine's.** Claim states and their owners are
  [handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md); a provider outcome *event*
  updates the record, it never owns the record.
- **Never contains:** prices, payment data, contact details, suppression
  lists, or verification evidence. Internal-only columns (verification
  method, operator notes, approval trails) exist but are not part of this
  contract — they never cross a boundary.

The L&O ticket is a **projection** of this record: its sealed claims set is
exactly the fields above. Sealing is provider mechanics, not record content.

## 4. Launch-provider adapter port

Everything provider-specific lives in one adapter implementing:

| Port step | Adapter must | Failure codes |
|---|---|---|
| `validate_bundle` | Apply the provider's import rules to the file set, recompute `bundle_sha256`, reject on mismatch (L&O rules: [handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)) | `bundle_mismatch` |
| `seal_handoff` | Project the claim record into the provider ticket (L&O: AES-256-GCM, base64url, per-environment 64-hex key, AAD `lead-engine-claim-ticket:v1`, plaintext ≤ 2048 characters) | `ticket_invalid` |
| `consume_handoff` | Open, validate fields and lifetime, fetch the bundle, and consume `claim_id` once — all before any account authorization | `ticket_invalid`, `ticket_expired`, `revoked_claim`, `bundle_unavailable`, `bundle_mismatch`, `claim_consumed` |
| `report_outcome` | Emit the versioned `launch_outcome` event; Lead Engine maps it onto the claim record ([handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)) | — |

Rules:

- The free ZIP download and the hosted preview use the artifact record
  directly and involve **no adapter**.
- Prices, suppression lists, other leads' data, and provider credentials never
  cross the port ([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)).
- A new launch provider supplies import rules (or adopts §2's), a ticket
  mechanism, single-use consumption, and an outcome event — or a reviewed
  mapping for each. It never receives a copy of Lead Engine data beyond the
  artifact and claim records.
- Port steps carry the same `schema_version` as the records.

## 5. Mock L&O adapter

An offline test double for the provider side of §4, run by
`node tests/mock-adapter-check.mjs` in CI:

- **Deterministic inputs.** The fixture-only handoff key in
  [`tests/fixtures/claim-bundle/mock-adapter.json`](../../tests/fixtures/claim-bundle/mock-adapter.json)
  (never an environment key), the frozen bundle in
  [`tests/fixtures/claim-bundle/`](../../tests/fixtures/claim-bundle/), and a
  clock frozen at the artifact record's `generated_at`.
- **Exercises:** a seal → open round trip of the claim record;
  `ticket_invalid` on a wrong key or wrong AAD; the full §4 failure
  vocabulary (`ticket_expired`, `revoked_claim`, `bundle_unavailable`,
  `bundle_mismatch`, `claim_consumed` on replay); the digest recompute from
  the imported file set; and reproduction of the frozen `launch_outcome`
  event from the claim record.
- **Proves contract shape only.** No network call, account authorization,
  provisioning, import, or publication happens or is implied; G5 and G6 remain
  human gates
  ([lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)). A green mock
  run says nothing about a live L&O exchange.
- The ticket↔record binding at mint is frozen by
  `node tests/handoff-check.mjs`; the mock enforces the provider-side steps.

## 6. Shared fixtures and freeze policy

- [`tests/fixtures/claim-bundle/`](../../tests/fixtures/claim-bundle/) is the
  shared contract fixture: `tests/handoff-check.mjs` freezes the boundary
  rules, `tests/mock-adapter-check.mjs` runs the port, and L&O's own importer
  checks may consume the same bundle as the cross-product example.
- `mock-adapter.json` is additive and fictional; its key is fixture-only and
  must never become, or stand in for, an environment key. Fixture files may
  carry a fictional `note` field; it is not part of any schema.
- Change policy as in [handoff §6](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): G1
  review, a `schema_version` bump for breaking changes, then a deliberate
  fixture re-freeze with the full diff in the pull request. Never re-freeze to
  make an unexplained failure green.

## 7. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. The out-of-band manifest as the single artifact record, with the
   `bundle_sha256` formula adopted as Lead Engine's own (§2).
2. The claim record as the minter-owned state, projected — not copied — into
   provider tickets (§3).
3. The four port steps as the complete adapter surface (§4).
4. The mock L&O adapter as the CI stand-in for the provider side (§5).

## References

- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [ADR 0001: modular monolith, versioned contracts](../adr/0001-modular-monolith-versioned-contracts.md)
- [ADR 0002: ownership boundaries](../adr/0002-ownership-boundaries.md)
- [ADR 0003: website-first, free claim](../adr/0003-website-first-free-claim.md)
