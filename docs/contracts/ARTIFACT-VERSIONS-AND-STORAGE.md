# Artifact versions and storage contract

**Status:** Signed off at the **M2 contract gate** on 2026-12-12, revision 1
(`schema_version: 1`), by the owner. The contract is accepted as written: §8
records how each open point is decided. Module code may implement this
contract. Per [ADR 0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as
the live SQLite store and "R2" as the artifact directory on the same VPS, with
the same keys and layout; fixtures and pinned digests are unchanged.

This contract adds the **storage layer** on top of the frozen artifact record:
where immutable versions live in R2, the per-file asset license record, the
generation/QA/cost record, and the single-bytes guarantee that makes the
version-specific preview and the downloadable ZIP the same validated files.
The [artifact record](ARTIFACT-AND-CLAIM-RECORDS.md) — the out-of-band
`manifest.json` — stays exactly as defined there; this file never restates its
fields and loses any disagreement.

Not governed here: the L&O boundary and ZIP import rules
([site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) wins there),
preview link format/expiry/revocation (M3 preview contract), the human
approve/reject flow (its own M2 workstream — this file only freezes what that
flow stores), and any D1 mirror of the generation record (platform workstream).

## 1. What is a version

A **frozen version** is one immutable snapshot of a lead's generated site: the
file set, its manifest, the deterministic ZIP of those files, and the two
records below. Per the artifact record contract, a change produces a **new
`artifact_id`** — never a rewrite — and the old version stays addressable for
audit. A lead's versions form a lineage keyed by `lead_ref` and ordered by
`lineage_ordinal` (`1, 2, 3…`, one per generation attempt, stored or rejected).
`supersedes` names the previous frozen version's `artifact_id` (`null` for the
first).

## 2. R2 layout and immutability

Private bucket, one prefix per frozen version:

```text
artifacts/{workspace_id}/{artifact_id}/files/<path>        # the delivered site bytes
artifacts/{workspace_id}/{artifact_id}/manifest.json      # out-of-band artifact record (existing schema)
artifacts/{workspace_id}/{artifact_id}/asset-licenses.json
artifacts/{workspace_id}/{artifact_id}/generation.json
artifacts/{workspace_id}/{artifact_id}/bundle.zip         # deterministic ZIP of files/ (§4)
```

- **Write-once.** After any object under a version prefix exists it is never
  overwritten or edited in place. The publisher refuses a put to an existing
  prefix. Deletion happens only through the retention policy (owner decision
  pending, §8).
- **Scoped by `workspace_id`** in the key, as everywhere else
  ([ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md)).
- Public access only through the preview origin and claim-gated download; the
  bucket itself is never public.

## 3. Version records

### 3.1 `manifest.json`

The [artifact record](ARTIFACT-AND-CLAIM-RECORDS.md), unchanged: `files`
sorted ascending with `{path, bytes, sha256}`, `bundle_sha256` by the Launch &
Own `manifestDigest` formula, out-of-band only — it never travels inside
`bundle.zip`.

### 3.2 `asset-licenses.json`

Per-file rights for exactly the manifest file set — the machine-readable half
of "no unlicensed imagery or invented credentials". Internal to Lead Engine;
never crosses the L&O port and never rides inside the ZIP.

| Field | Rule |
|---|---|
| `schema_version` | `1` |
| `kind` | `artifact-asset-licenses` |
| `generator` | `360web-lead-engine` |
| `workspace_id` / `artifact_id` / `lead_ref` | must equal the manifest's |
| `assets` | one entry per manifest file, keyed by `path`, no extras, none missing |

Each entry:

| Field | Rule |
|---|---|
| `path` | a manifest path |
| `license_id` | an SPDX identifier for third-party assets, or `generated-original` for pipeline work product whose rights pass through to the claiming owner; never empty or `unknown` |
| `provenance.source` | `generated` \| `template` \| `third-party` — required for every non-text asset |
| `provenance.source_url` | required (`https`) when `source` is `third-party` |
| `provenance.note` | required attribution text when the license demands it |

The delivered site carries the human-readable half as a `LICENSES.txt` file
inside the file set. An asset with no license entry, or a third-party asset
without provenance, fails validation and can never reach `approved`.

### 3.3 `generation.json`

What the M2 bullet requires Lead Engine to store per version: generation
model, cost, template/version, and QA result. Internal to Lead Engine — it
never crosses the L&O port, and cost figures never leave this record.

| Field | Rule |
|---|---|
| `schema_version` | `1` |
| `kind` | `artifact-generation-record` |
| `workspace_id` / `artifact_id` / `lead_ref` | must equal the manifest's |
| `generated_at` | must equal the manifest's `generated_at` |
| `lineage_ordinal` | positive integer; unique within the lineage, `1` for the first version |
| `supersedes` | previous version's `artifact_id`, or `null` |
| `template_id` / `template_version` | the industry template used |
| `renderer_version` / `model` / `model_version` / `adapter_id` / `seed` | the deterministic generation inputs |
| `cost_micro_usd` | non-negative integer micro-USD for this attempt (`1000000` = $1.00); retries are separate attempts and separate versions |
| `qa.result` | `pass` \| `fail` |
| `qa.checks` | non-empty `[{id, result}]`; a failing check makes the overall result `fail` |
| `qa.qa_version` / `qa.finished_at` | the QA harness that produced the result |
| `approval_state` | `draft` \| `qa_failed` \| `rejected` \| `approved` \| `revoked` |
| `approval_at` | when the human gate decided (`qa_failed` may predate a decision) |
| `bundle_zip_sha256` | SHA-256 of the deterministic `bundle.zip` (§4) |

Invariants:

- **Approved requires QA pass.** `approval_state: approved` only with
  `qa.result: pass`; a `fail` version can never be approved — regeneration is
  the only path forward, as a new `artifact_id`.
- **No contact or eligibility fields.** No preview URL, outreach flag, or
  contactability marker is stored on a version. Eligibility is derived from
  `approval_state` at serve time — which is what makes rejected output
  un-contactable by construction: a rejected or QA-failed version simply has no
  state a preview or outreach flow may resolve to.
- **Transition owners.** The approve/reject workstream owns state changes;
  `revoked` is the link-kill applied to previously approved versions.
- **Never contains:** prices, suppression rows, other leads' data, owner
  contact or verification detail beyond `lead_ref`.

## 4. `bundle.zip` — deterministic profile

The ZIP must pass the handoff contract's producer rules unchanged
([handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): entry point, file/size limits,
stored or deflate compression, importable paths, no hosting configuration).
On top of those, Lead Engine's packer is **deterministic** so the stored ZIP is
reproducible from `files/`:

- entries = exactly the manifest file set, sorted ascending by path;
- fixed entry timestamp `1980-01-01T00:00:00Z`, no comments, no extra fields;
- compression method stored (`0`); UTF-8 name flag only.

Identical inputs yield byte-identical ZIP bytes, so `bundle_zip_sha256` in
`generation.json` pins the delivered archive. `manifest.json`,
`asset-licenses.json`, and `generation.json` never ride inside the ZIP
([handoff §3](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) rationale).

## 5. Single-bytes guarantee (preview ↔ ZIP)

- A preview link resolves to exactly one frozen version
  (`workspace_id` + `artifact_id` + `bundle_sha256`); link mechanics belong to
  the M3 preview contract.
- The preview origin serves `files/<path>` verbatim from the version prefix;
  the downloadable ZIP is the stored `bundle.zip` built from those same bytes.
  **Per-file SHA-256 equality across manifest, preview and ZIP is the M2
  acceptance line** ("exact preview-to-ZIP file hashes"); divergence voids
  approval ([artifact record §2](ARTIFACT-AND-CLAIM-RECORDS.md)).
- Preview chrome and any tracking (banner, claim CTA, analytics, beacons,
  outreach parameters) are injected at serve time by the preview origin and
  **must never be stored** under `files/` or inside `bundle.zip`, so the
  delivered site carries no outreach tracking. `tests/artifact-check.mjs`
  enforces a denylist (`googletagmanager`, `google-analytics`, `gtag(`, `fbq(`,
  `preview-chrome`, `utm_source=` / `utm_medium=` / `utm_campaign=`, …) over the
  delivered bytes.
- The preview origin re-verifies served bytes against the manifest; the
  storage half of the equality is proven offline by `tests/artifact-check.mjs`
  (deterministic ZIP rebuild + round-trip below).

## 6. Validation gates

`node tests/artifact-check.mjs` enforces, per frozen version directory under
`tests/fixtures/artifacts/` (and accepts explicit version directories):

1. Layout: `manifest.json`, `asset-licenses.json`, `generation.json`, `files/`;
   `artifact_id` matches the directory.
2. Handoff producer rules on the file set, mirrored from
   `tests/handoff-check.mjs` (keep in sync by contract review, not drift):
   importable paths, file/size limits, root `index.html`, strict UTF-8 HTML,
   fixture-only `example.invalid` email domains, sorted ascending, no
   case-variant duplicates.
3. Manifest equals the recomputed file set (paths, sizes, hashes) and
   `bundle_sha256` matches the `manifestDigest` formula — same test as the
   handoff fixture.
4. `asset-licenses.json` covers exactly the manifest set, with the §3.2 rules.
5. `generation.json` fields and invariants, including `generated_at` equality
   with the manifest, `cost_micro_usd` shape, and the no-contact-fields rule.
6. Portable site shape: internal `href`/`src` relative and resolving to
   manifest paths; no site-absolute or protocol-relative references.
7. Secret and chrome denylist over the delivered bytes.
8. Deterministic `bundle.zip`: two builds byte-identical; a round-trip parse
   returns exactly the manifest paths with identical per-file hashes and CRCs;
   `bundle_zip_sha256` matches the rebuild; a committed `bundle.zip`, if
   present, equals it.
9. Lineage integrity across versions of one lead: ordinals unique and
   contiguous from `1`, `supersedes` chains consistent.

## 7. Fixtures and freeze policy

[`tests/fixtures/artifacts/`](../../tests/fixtures/artifacts/) holds two frozen
versions of one fictional lead (`mi:green ridge landscaping:cedar park`):

- an **approved** version (lineage 1) — the storage-side example an M2
  generation/QA stream can build on for "three template types pass
  fixtures/QA";
- a **rejected** regeneration (lineage 2) after a QA check failed — proving the
  immutable next-version path and the stored QA/approval result.

All fictional; domains use `example.invalid`; never contact. Change policy as
in [handoff §6](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): contract review, a
`schema_version` bump for breaking changes, then a deliberate fixture
re-freeze with the full diff in the pull request. Never re-freeze to make an
unexplained failure green.

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. R2 bucket configuration: app-level write-once only, or Object Lock layered
   on; retention durations per `approval_state` (owner decision pending).
2. CI wiring of `tests/artifact-check.mjs` into the repo command list and
   validation workflow — those files are owned outside this workstream's
   scope, so the wiring lands with the owning stream.
3. The D1 mirror of `generation.json` for cost/QA querying (platform
   workstream).
4. Preview-link format, expiry, and revocation mechanics (M3 preview contract),
   including byte re-verification on serve.
5. The approve/reject state machine and retry caps/budget (its own M2 bullet);
   this contract freezes only the stored states above.

## References

- [Artifact and claim records, and the adapter port](ARTIFACT-AND-CLAIM-RECORDS.md)
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [ADR 0001: modular monolith, versioned contracts](../adr/0001-modular-monolith-versioned-contracts.md)
- [ADR 0003: website-first, free claim](../adr/0003-website-first-free-claim.md)
