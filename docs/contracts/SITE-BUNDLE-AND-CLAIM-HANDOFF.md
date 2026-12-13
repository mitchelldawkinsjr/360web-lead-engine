# Site bundle and claim handoff contract (Lead Engine ↔ Launch & Own)

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner, who also owns Launch & Own and signs for that side. The
contract is accepted as written: §7 records how each open point is decided.
Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract defines the three things that cross the Lead Engine → Launch &
Own (L&O) boundary: the **site bundle** (ZIP + out-of-band manifest), the
**claim ticket**, and the **launch outcome event**. It is grounded in L&O's
shipped importer, not in a design guess: `onboarding/website-zip.mjs`
(`extractWebsiteZip`, `isSitePath`, limits), `onboarding/zip-artifacts.mjs`
(`manifestDigest`, staged artifact shape), and `integration/draft-handoff.mjs`
(sealed-ticket pattern), all in the `launch-and-own` repository. If that code
and this contract disagree, **the code wins and this contract is wrong** until
amended. Freeze policy follows the
[V1 baseline inventory](V1-BASELINE-INVENTORY.md).

## 1. What crosses the boundary

| # | Artifact | Direction | Contents | Never contains |
|---|---|---|---|---|
| 1 | Site bundle | LE → L&O (and LE → claimer) | Static site ZIP + out-of-band `manifest.json` | OAuth tokens, private keys, internal notes, other leads' data |
| 2 | Claim ticket | LE → L&O | Sealed claims set (§4) | Payment data, suppression lists, prices |
| 3 | Launch outcome event | L&O → LE | Claim + artifact binding, `launched`/`abandoned`, timestamp | Customer credentials, repository contents |

Nothing else crosses. L&O gets the minimum claim context needed to verify the
owner ([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)).

## 2. Supported ZIP shape

The ZIP is produced by the Artifacts module at freeze time and must pass
L&O's importer unchanged. Producer rules:

| Rule | Value | Why |
|---|---|---|
| Entry point | `index.html` at the **ZIP root**, non-empty | L&O accepts a single build folder as a fallback, but Lead Engine commits to the root shape so fallback logic is never exercised |
| Files | ≤ 128 | `MAX_SITE_FILES` |
| Per file | ≤ 2 MiB | `MAX_FILE_BYTES` |
| Expanded site | ≤ 8 MiB total | `MAX_SITE_BYTES` |
| Compressed upload | ≤ 6 MiB | `MAX_ZIP_BYTES` |
| Compression | stored (0) or deflate (8); UTF-8 flag only; no ZIP64 (version-needed < 45) | L&O rejects encrypted ZIPs, ZIP64, and other general-purpose flags |
| Entries | regular files and directories only | symlinks, devices, and odd unix modes are rejected |
| Encoding | file names UTF-8; every HTML file decodes as UTF-8 | importer validates both |
| Apple metadata | `__MACOSX/`, `.DS_Store`, `._*` may appear; L&O ignores them | tolerated, never relied on |
| Duplicates | none, compared case-insensitively; no case-variant conflicts (`A/` vs `a`) | hard reject in the importer |

File names and paths must satisfy L&O's `isSitePath`: path ≤ 240 chars; each
segment matches `^[a-z0-9_][a-z0-9 _.,+@()[\]~-]{0,119}$/i` with no trailing
dot or space; no DOS device names (`con`, `prn`, `aux`, `nul`, `com1-9`,
`lpt1-9`). These rules also exclude path traversal (`..`), absolute paths, and
backslashes.

**Allowed content types (by extension):** `html htm css js mjs json map
webmanifest txt rsc md csv xml rss atom svg png jpg jpeg gif webp avif ico bmp
woff woff2 ttf otf pdf wasm mp3 m4a ogg wav mp4 webm vtt`. Anything else is
rejected — the ZIP is a built static site, not a project.

**Hosting configuration is rejected, not imported:** `functions/`,
`_worker.js`, `_headers`, `_redirects`, `_routes.json`, `wrangler.json`,
`wrangler.jsonc`, `wrangler.toml`. The bundle must never contain them; Lead
Engine does not provision or configure the customer's hosting
([ADR 0003](../adr/0003-website-first-free-claim.md)).

## 3. Bundle manifest (out-of-band)

`manifest.json` travels **next to** the ZIP, never inside it. L&O imports
every allowed file into the customer's `public/`; a manifest riding inside the
ZIP would publish `workspace_id` and lead references on the customer's live
site. Out-of-band, it is private handoff metadata.

```jsonc
{
  "schema_version": 1,            // breaking change ⇒ new schema_version + migration note
  "kind": "site-bundle-manifest",
  "generator": "360web-lead-engine",
  "workspace_id": "<lowercase uuid>",       // generating workspace (ADR 0001)
  "artifact_id": "<lowercase uuid>",        // the frozen artifact this manifest describes
  "lead_ref": "mi:<name>:<city>",          // the V1 provisional dedupe key shape
  "entry_point": "index.html",
  "generated_at": "<ISO-8601>",
  "files": [ { "path": "index.html", "bytes": 727, "sha256": "<64 hex>" } ],
  "bundle_sha256": "<64 hex>"
}
```

`files` lists every ZIP file, sorted ascending by path, with `bytes` =
uncompressed size and `sha256` = SHA-256 of the file bytes (lowercase hex).

**`bundle_sha256` is L&O's own artifact identity formula**, so both products
compute the identical value without sharing code: build entries in exactly
this key order — `{ "path", "offset", "size", "hash" }` — walking the sorted
file list with `offset` as the cumulative byte sum (`size` = `bytes`,
`hash` = `sha256`), then

```text
bundle_sha256 = sha256( UTF-8 bytes of JSON.stringify([ 1, <entries> ]) )
```

This is byte-identical to `manifestDigest` in L&O's `onboarding/zip-artifacts.mjs`
(`sha256(JSON.stringify([1, files]))`); key order matters because the input is
plain `JSON.stringify`, not canonicalization. Lead Engine records
`bundle_sha256` at freeze; L&O recomputes it from the imported file set and
rejects the bundle on mismatch. `manifest.json` never lists itself.

Frozen example: [`tests/fixtures/claim-bundle/manifest.json`](../../tests/fixtures/claim-bundle/manifest.json)
over [`tests/fixtures/claim-bundle/site/`](../../tests/fixtures/claim-bundle/site/).

## 4. Claim ticket exchange

The claim ticket authorizes the **optional** seamless L&O handoff. It follows
L&O's shipped sealed-ticket pattern (`integration/draft-handoff.mjs`):
AES-256-GCM under a per-environment shared 64-hex key, base64url ciphertext,
per-purpose AAD, plaintext bound to 2048 characters.

| Field | Rule |
|---|---|
| `v` | `1` |
| `claim_id` | `claim_<20 lowercase hex>` — single-use idempotency key |
| `workspace_id` | lowercase uuid; must equal the manifest's |
| `lead_ref` | V1 `mi:<name>:<city>` key; must equal the manifest's |
| `owner_ref` | `ovr_<20 lowercase hex>` — opaque reference to the owner-verification record; L&O never resolves it to PII |
| `tier` | `free` \| `guided` \| `done_for_you` — the choice only; **prices live in pricing config, never in the ticket** |
| `artifact_id` | lowercase uuid; must equal the manifest's |
| `bundle_sha256` | 64 hex; must equal the manifest's |
| `iat` / `exp` | integer epoch seconds; `exp − iat ≤ 86400` (24 h owner-facing lifetime) |
| AAD | `lead-engine-claim-ticket:v1` — a ticket sealed for one purpose can never be replayed as another |

Exchange steps:

1. **Mint (G5).** After owner verification is recorded and the tier chosen, Lead
   Engine mints one ticket bound to the approved `artifact_id` +
   `bundle_sha256`. A server-to-server re-mint, if ever needed, uses L&O's
   60-second bridge-ticket lifetime — not the 24-hour owner-facing ticket.
2. **Present.** The claimer's browser is redirected to L&O with the ticket.
   The ZIP itself is downloadable from Lead Engine without this step; the free
   claim never requires the handoff ([ADR 0003](../adr/0003-website-first-free-claim.md)).
3. **Open.** L&O unseals with the shared key + AAD, checks `v`, `exp`, and
   field patterns, then fetches the bundle server-to-server and recomputes
   `bundle_sha256`. Mismatch ⇒ `bundle_mismatch`; nothing is imported.
4. **Consume.** In one transaction, L&O records `claim_id` under a unique
   constraint before any account authorization. A replay returns
   `claim_consumed` and Lead Engine logs it as an engagement security event,
   not as a second claim.
5. **Import and publish.** L&O validates the ZIP (§2), the owner authorizes
   their accounts, and publication happens only at L&O's own gate (**G6**).
   Lead Engine never sees or holds L&O credentials.
6. **Report.** L&O emits the launch outcome event (§5).

## 5. Lifecycle

```text
minted → presented → exchanged → delivered → launched
                                      └── abandoned
terminal: expired · revoked · replay_denied
```

| State | Meaning | Owner |
|---|---|---|
| `minted` | Ticket sealed at G5, not yet presented | Lead Engine |
| `presented` | Claimer redirected to L&O with the ticket | Claimer |
| `exchanged` | L&O opened the ticket, bound the artifact, consumed `claim_id` | L&O |
| `delivered` | Bundle imported into the customer's L&O account | L&O |
| `launched` | Published at G6 | Customer + L&O |
| `abandoned` | Presented, not launched; outcome still reported | L&O |
| `expired` | `exp` passed before exchange | either |
| `revoked` | Owner opted out or verification withdrawn after mint | Lead Engine |
| `replay_denied` | Second presentation of a consumed `claim_id` | L&O detects, Lead Engine records |

The launch outcome event is versioned, workspace-scoped, and append-only
([V2 architecture](../architecture/V2-ARCHITECTURE.md) event rules):

```jsonc
{
  "event_id": "evt_<20 lowercase hex>",
  "schema_version": 1,
  "type": "launch_outcome",
  "workspace_id": "<uuid>",
  "claim_id": "claim_<20 hex>",
  "artifact_id": "<uuid>",
  "bundle_sha256": "<64 hex>",
  "status": "launched" | "abandoned",
  "occurred_at": "<ISO-8601>"
}
```

Failure vocabulary (stable codes, mapped to plain language by each side):

| Code | Stage |
|---|---|
| `ticket_invalid` | unseal failed, wrong AAD/version, or bad field patterns |
| `ticket_expired` | past `exp` |
| `claim_consumed` | `claim_id` already exchanged (single use) |
| `bundle_mismatch` | recomputed digest ≠ `bundle_sha256` |
| `bundle_unavailable` | artifact gone or not yet approved/frozen |
| `revoked_claim` | Lead Engine revoked before exchange |

## 6. Fixture and freeze policy

- [`tests/fixtures/claim-bundle/`](../../tests/fixtures/claim-bundle/) is the
  frozen example: `site/` (the ZIP root), out-of-band `manifest.json`, and
  `claim-handoff.json` (ticket claims + outcome event). All fictional; domains
  use `example.invalid`; never contact.
- `node tests/handoff-check.mjs` recomputes hashes and the bundle digest,
  enforces §2 rules on the file set, and validates §3–§5 field patterns. It
  runs in CI with the other checks.
- A contract change requires L&O review (G1), a `schema_version` bump for
  breaking changes, then a deliberate fixture re-freeze with the full diff in
  the pull request — the same policy as the V1 scoring fixture.

## 7. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. Root-level `index.html` (no build folder) as Lead Engine's committed shape.
2. `manifest.json` out-of-band rather than inside the ZIP (§3 rationale).
3. AAD string `lead-engine-claim-ticket:v1` and the 24 h owner-facing /
   60 s server-to-server lifetimes (§4).
4. Tier strings `free` \| `guided` \| `done_for_you` in the ticket.
5. Reuse of L&O's `manifestDigest` formula as the cross-product
   `bundle_sha256`, including the `{path, offset, size, hash}` key order.

## References

- [Artifact and claim records, and the adapter port](ARTIFACT-AND-CLAIM-RECORDS.md)
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [ADR 0003: website-first, free claim](../adr/0003-website-first-free-claim.md)
- [ADR 0001: modular monolith, versioned contracts](../adr/0001-modular-monolith-versioned-contracts.md)
