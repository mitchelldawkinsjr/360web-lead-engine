# Versioned claim exchange contract (Lead Engine ↔ Launch & Own, server-to-server)

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner, who also owns Launch & Own and signs for that side. The
contract is accepted as written: §10 records how each open point is decided.
Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the fourth M4 bullet: **the versioned claim exchange —
a short-lived single-use opaque token, redeemed server-to-server, bound to
one audience and one tenant, that retrieves the private artifact with
checksum and manifest verification, consumes retry-safely, and can be
revoked. No arbitrary URL fetch or SSRF, no secrets or PII in query strings,
no trusting client-supplied artifact IDs. The token exchange does not
authorize deployment.** The milestone's words map to the sections: the token
(§2), the mint and redemption (§3–§4), private artifact retrieval with
checksum/manifest verification (§5), retry-safe consumption and revocation
(§6), the transport teeth (§7), the no-deployment rule (§8).

It is the workstream the frozen contracts already named. The handoff
contract's own exchange step says L&O, after opening the owner-facing
ticket, "fetches the bundle server-to-server" (its §4 step 3) — the fetch
this contract is — and its mint step already wrote this exchange's lifetime
rule: "A server-to-server re-mint, if ever needed, uses L&O's 60-second
bridge-ticket lifetime — not the 24-hour owner-facing ticket" (its §4 step
1). The [claim record](ARTIFACT-AND-CLAIM-RECORDS.md) froze the same line in
its own `iat`/`exp` row: "a server-to-server re-mint uses the 60-second
bridge lifetime." The [direct
download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) contract's available offer mode
is this exchange's front door — "the handoff contract's §4 presentation is
offered" — and its unavailable mode is the manual fallback when this
exchange is down, which is why the exchange can fail without injuring the
claim: the owner's ZIP is already in hand. The [claim
CTA](CLAIM-CTA-AND-TIER-OFFERS.md) route's optional, last `lo_handoff` step
opens the presentation that leads here, and the [ownership
boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) hard line the exchange
keeps is their own: "**No ownership loss.**"

The boundaries already frozen elsewhere are **not restated** here:

- **the claim record and the verification behind it** — [artifact and claim
  records](ARTIFACT-AND-CLAIM-RECORDS.md) §3 and [owner
  verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) §4: the exchange
  reads the Claims module's own log and adds no second record shape; the
  claimant is the record's `owner_ref`, opaque to every provider.
- **the owner-facing ticket, its presentation, its 24-hour lifetime, its
  single-use consumption at L&O** — [site bundle and claim
  handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) §4: this exchange begins where
  that contract's step 3 begins (the ticket is opened) and ends where its
  step 3 ends (the bundle is fetched and verified); its step 4 — L&O
  consuming `claim_id` — is untouched by anything here.
- **the claim states** — [handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): the
  exchangeable set is the [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)
  contract's own partition, imported — every live, outcome or
  security-recorded state still exchanges; the ownership-ending two alone
  refuse. A new state there fails here until this contract is re-frozen.
- **the bytes** — [artifact versions and
  storage](ARTIFACT-VERSIONS-AND-STORAGE.md) §2/§4/§5: the stored
  deterministic `bundle.zip` under the version prefix, write-once, with the
  single-bytes guarantee; this exchange serves those bytes and never
  re-packages anything.
- **the ZIP shape, limits, importer rules** — [handoff
  §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): the retrieved archive is that
  contract's producer shape, unchanged.
- **the authenticated origins** — [origin
  separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) §1: the exchange routes
  live on the authenticated server side, never the untrusted preview origin
  and never the claimer's browser.
- **the sealing mechanism** — the shipped sealed-ticket pattern the handoff
  contract grounded (AES-256-GCM, base64url, per-environment 64-hex key,
  per-purpose AAD, plaintext ≤ 2048 characters): this contract adds two AAD
  purposes and changes nothing about the mechanism itself.
- **the lifecycle events** — the M4 events workstream's proposed
  `site.imported`: a consumed exchange is one root that event projects; the
  vocabulary is that workstream's.

The frozen fixture
[`tests/fixtures/claim/claim-exchange.json`](../../tests/fixtures/claim/claim-exchange.json)
is rehearsed offline by `node tests/claim-exchange-check.mjs` against the
rules in
[`src/claim/claim-exchange-rules.mjs`](../../src/claim/claim-exchange-rules.mjs).
The fixture's story is the claim family's own: the canonical bridge request
carries the claim-bundle fixture's own frozen ticket claims set
(`claim_4f9c1e2b7a6d5f0e3c8b`, the harbor light repair claim) in the
`presented` state that ticket has by the handoff contract's own lifecycle
after the claimer's redirect and before the exchange; the canonical exchange
token binds the same record's own values; the canonical delivery's manifest
is that fixture's own frozen `manifest.json`; the canonical artifact record
carries the store read's own recomputed digests — the frozen manifest's own
files, its own `bundle_sha256`, and the recorded archive digest as the
computed one. Replaying the tables must
reproduce every expected verdict exactly, twice identically, and every
frozen refusal code, exchangeable claim state and audience must be
rehearsed. A green rehearsal says nothing about a live bridge, a real
shared key, R2, or L&O's importer; per-deploy evidence is G7's job — and it
fetches nothing, provisions nobody, and deploys nothing.

## 1. What crosses the bridge

Three messages, all server-to-server, all POST bodies, none ever a query
string, a redirect, or a browser:

| # | Message | Direction | Contents | Never contains |
|---|---|---|---|---|
| 1 | Bridge request | L&O → LE | The opened ticket's binding, sealed under the request AAD | A URL, an account hint, a session id, channel values, lead identity |
| 2 | Claim-exchange token | LE → L&O | The mint instruction's sealed form: audience, tenant, one immutable version, one `exchange_id`, a ≤ 60 s window | `lead_ref`, `owner_ref`, `tier`, prices, PII of any kind |
| 3 | Delivery | LE → L&O | The manifest, the archive digest, and the stored `bundle.zip` bytes | A URL, an account or repository grant, a deploy or publish authorization |

Nothing else crosses. The exchange never carries provider credentials,
suppression data, or another lead's record
([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)).

## 2. The claim-exchange token

Short-lived, single-use, opaque: the sealed form of exactly these fields —

| Field | Rule | Refusal |
|---|---|---|
| `v` / `kind` | `1` / `claim-exchange-token` | `exchange_token_invalid` / `exchange_token_malformed` |
| `aud` | `launch-and-own` — the one audience this token is ever issued to; another provider's bridge is another token's audience | `exchange_audience_mismatch` |
| `exchange_id` | `xch_<20 lowercase hex>` — the single-use idempotency key, fresh per mint | `exchange_token_invalid` |
| `claim_id` / `workspace_id` | the tenant binding; must equal the claim record's own | `exchange_token_invalid` |
| `artifact_id` / `bundle_sha256` | the immutable version the claim binds; projected from the record, never echoed from a client | `exchange_token_invalid` |
| `iat` / `exp` | integer epoch seconds; `exp − iat ≤ 60`, the bridge lifetime the handoff contract already named; the live window is `[iat, exp)` | `exchange_token_invalid` |
| AAD | `lead-engine-claim-exchange-token:v1` — a token sealed for one purpose can never be replayed as another | `exchange_token_invalid` |

**The token is an artifact-delivery credential, not a copy of the claim.**
The owner-facing ticket already carried the tier and the lead to L&O
([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)); the exchange token carries
binding only — no `lead_ref`, no `owner_ref`, no tier, no price. The teeth
are the allowlist: an invented field refuses by shape, so a channel value or
an account grant cannot ride the token even by mistake.

**Opaque means opaque:** the token crosses as a base64url AES-256-GCM blob
under the per-environment shared 64-hex key — the shipped sealing pattern,
unchanged. It never rides a URL, a redirect, a cookie, or a browser; it
exists only on the server-to-server bridge, and it is dead 60 seconds after
its mint.

## 3. The mint

The bridge request is how L&O's backend, holding an **opened** owner-facing
ticket, asks for the artifact. It seals the opened ticket's binding under
its own AAD and POSTs it to Lead Engine's one frozen mint route:

| Route | Method | Query string |
|---|---|---|
| `/v1/claim-exchange/mint` | POST, only ever POST | never — the sealed blob rides the body |

The bridge request's allowlist is exactly `aad`, `v`, `kind`, `aud`,
`claim_id`, `workspace_id`, `owner_ref`, `artifact_id`, `bundle_sha256`,
`iat`, `exp` — with `aud: lead-engine` (the request is for Lead Engine's
bridge alone), `kind: claim-exchange-request`, its own ≤ 60 s window, and
the request AAD `lead-engine-claim-exchange-request:v1`.

Decision table, in this order; the first refusal wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `exchange_route_forbidden` | not POST `/v1/claim-exchange/mint` as-is — a GET, a query string, any other route |
| 2 | refuse `exchange_request_malformed` | shape: not exactly the eleven frozen fields — an invented field (a URL, an account hint, a session id) or a missing one |
| 3 | refuse `exchange_request_invalid` | the seal or the purpose: wrong AAD — the owner-facing ticket's seal or an exchange token's seal can never open here — or `v`/`kind` wrong, a pattern wrong, or the window not `[iat, exp)` with `exp − iat ≤ 60` at `now` |
| 4 | refuse `exchange_audience_mismatch` | `aud` is not `lead-engine` |
| 5 | refuse `claim_unauthorized` | no record in this workspace's own claim log carries the request's `claim_id` — a record from another workspace is not a match at all |
| 6 | refuse `artifact_version_mismatch` | the record binds a different `owner_ref`, `artifact_id` or `bundle_sha256` than the request names — the client-supplied ids are claims to verify, never addresses to resolve |
| 7 | refuse `claim_revoked` | the record is `revoked` — verification withdrawn or owner opted out after mint ([handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) meaning, unchanged) |
| 8 | refuse `claim_expired` | the record is `expired` — the state itself says the claim's own owner-facing lifetime passed |
| 9 | refuse `claim_unauthorized` | an out-of-vocabulary state fails closed; the vocabulary is the handoff contract's to widen, never this gate's to guess |
| 10 | refuse `claim_expired` | the record is in a pre-exchange live state (`minted` or `presented`) and its `exp` is not an integer greater than `now` — the claim's own owner-facing lifetime passed **before any exchange happened** ([handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): expiry is `exp` passing before the exchange). The state row has not moved yet; the clock has, and the clock wins. The later states — `exchanged`, `delivered`, `launched`, `abandoned`, `replay_denied` — already crossed before their lifetime could pass, and stay re-mintable |
| 11 | **mint** | the token template: `v`/`kind` frozen, `aud: launch-and-own`, the binding **projected from the record's own values**, a fresh `exchange_id`, and an `iat`/`exp` window ≤ 60 s |

Two mint rules are load-bearing:

- **The projection is from the record, never the request.** The request's
  `artifact_id` and `bundle_sha256` were cross-checked at row 6; what the
  token carries is the claim record's own binding. A client-supplied
  artifact id can therefore never become a storage address, whatever it
  says.
- **The mint is repeatable, by design.** A lost mint response retries the
  bridge and yields a fresh token bound to the same record; single use is
  enforced at redemption, never at the mint. Nothing about a second token
  grants anything the first did not: both resolve the same immutable
  version from the same record. This is the "server-to-server re-mint, if
  ever needed" the handoff contract already named — revalidated end to end,
  never a shortcut around a refusal.

## 4. The redemption

L&O presents the sealed token at Lead Engine's one frozen redemption route:

| Route | Method | Query string |
|---|---|---|
| `/v1/claim-exchange/redeem` | POST, only ever POST | never — the sealed blob rides the body |

**The outer body allowlist is exactly `{ token }`** — the opaque blob and
nothing else. An artifact id, a URL, an account hint riding the body refuses
by shape (`exchange_redeem_malformed`): there is nothing to fetch and
nowhere to point, and the body cannot even try.

Decision table, in this order; the first refusal wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `exchange_route_forbidden` | not POST `/v1/claim-exchange/redeem` as-is |
| 2 | refuse `exchange_redeem_malformed` | the body is not exactly `{ token }` with a non-empty string blob |
| 3 | refuse `exchange_token_invalid` | the unseal failed — wrong key, or a blob sealed under another purpose's AAD (the owner-facing ticket, a bridge request) |
| 4 | refuse `exchange_token_malformed` | the opened token is not exactly the eleven frozen fields |
| 5 | refuse `exchange_token_invalid` | `v`/`kind` wrong, a pattern wrong, or a window over 60 s — a token claiming a longer life was never minted by this contract |
| 6 | refuse `exchange_audience_mismatch` | `aud` is not `launch-and-own` — a token minted for another bridge never redeems here |
| 7 | refuse `claim_unauthorized` | no record in this workspace's own claim log carries the token's `claim_id` — **the record is re-read at the counter**, never cached from the mint |
| 8 | refuse `artifact_version_mismatch` | the record binds a different `artifact_id` or `bundle_sha256` than the token names |
| 9 | refuse `claim_revoked` | the record is `revoked` — even to an in-window retry: revocation is immediate at the counter, so a claim revoked between mint and redemption never delivers |
| 10 | refuse `claim_expired` | the record is `expired` — the state itself |
| 11 | refuse `claim_unauthorized` | an out-of-vocabulary state fails closed |
| 12 | refuse `claim_expired` | the record is in a pre-exchange live state (`minted` or `presented`) and its `exp` is not an integer greater than `now` — the same clock rule as the mint's row 10, re-read at the counter: the owner-facing lifetime passed before any exchange, whatever the state row still says. The later states stay re-mintable |
| 13 | refuse `bundle_unavailable` / `bundle_mismatch` | the store cannot answer, or the store read does not verify: no stored version answers this binding, the read does not supply the digests computed from the stored bytes, the manifest is not the frozen manifest's own shape, or any supplied digest disagrees — per-file SHA-256, the file set, the recomputed `bundle_sha256`, the computed archive digest against the recorded one (§5) — **fail closed, and nothing is consumed when nothing can be delivered** |
| 14 | refuse `exchange_token_invalid` | the clock is before the token's own `iat` — the live window is `[iat, exp)` (§2), and a token presented before its own window opened is not yet live at this counter, whatever its seal says |
| 15 | **consumption (§6)** | an exchange record for this `exchange_id` exists → the window decides: within it, the identical delivery again; at or past `exp`, `exchange_replay_denied`. No record → within the window, consume once and deliver; at or past `exp`, `exchange_token_expired` |

The re-read at rows 7–12 is the TOCTOU tooth: the mint's approval is worth
nothing at the counter, and a claim that died in the seconds between mint
and redemption refuses at the counter, not after the bytes are gone. The
opened-token checks at rows 3–6 are §2's own shape gate — one frozen
validator runs at both the seal and the counter, so the mint-time and
counter-time token checks cannot drift apart.

## 5. The delivery — private artifact retrieval, verified both ways

What a consumed token buys is the frozen artifact version, served from
Lead Engine's own storage, resolved only from the claim record's binding:

- **The envelope allowlist is the whole of it:**

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `claim-exchange-delivery` | `exchange_delivery_malformed` |
| `exchange_id` | the consuming token's own | `exchange_delivery_malformed` |
| `manifest` | the [out-of-band manifest](ARTIFACT-AND-CLAIM-RECORDS.md) §2, unchanged — `files` with per-file SHA-256, `bundle_sha256` by the shared digest formula; allowlisted field for field like the envelope itself | `bundle_mismatch` if it does not verify against the claim's binding; `exchange_delivery_overprivileged` for an invented field, `exchange_delivery_malformed` for a missing one |
| `bundle_zip_sha256` | the stored deterministic archive's own digest ([storage §3.3](ARTIFACT-VERSIONS-AND-STORAGE.md)) — the checksum the received archive bytes must reproduce | `bundle_mismatch` |

  **An invented field riding the envelope refuses
  `exchange_delivery_overprivileged`** — a URL, an account or repository
  grant, a deploy or publish authorization. The teeth are the allowlist: the
  delivery hands over the artifact, it never points anywhere, and it never
  grants anything.

- **The manifest inside is allowlisted by its own frozen field set.** The
  delivered manifest is the [out-of-band manifest](ARTIFACT-AND-CLAIM-RECORDS.md)
  §2, unchanged — and it is checked field for field against that contract's
  frozen shape, exactly like the envelope around it: an invented field (a
  URL, an account or repository grant, a deploy or publish authorization)
  riding the manifest, or one of its file entries, refuses
  `exchange_delivery_overprivileged`; a missing frozen field refuses
  `exchange_delivery_malformed`. The manifest carries the owning manifest's
  own `lead_ref`, by design — §7's no-lead-identity claim is about the two
  sealed shapes, and the delivered manifest is the frozen manifest,
  unchanged, allowlisted so nothing else can ride it.

- **The bytes ride the response.** The archive is the stored
  deterministic `bundle.zip` ([storage §4](ARTIFACT-VERSIONS-AND-STORAGE.md)),
  served as stored — the same single file set the preview serves and the
  direct download delivers ([records §2](ARTIFACT-AND-CLAIM-RECORDS.md):
  "one file set, three consumers"). Lead Engine does not hand L&O a link to
  fetch; it hands L&O the bytes. There is no URL field anywhere in the
  exchange to abuse, and no fetch-by-URL code path to harden.

- **Checksum and manifest verification, both sides.** Lead Engine
  re-verifies the store before serving — and the store read must carry its
  own proof: the digests computed from the stored bytes at read time (each
  file's `path`/`bytes`/SHA-256, the recomputed `bundle_sha256` by the
  [handoff §3](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) formula, the computed
  `bundle_zip_sha256`) alongside the recorded archive digest
  ([storage §3.3](ARTIFACT-VERSIONS-AND-STORAGE.md)). The gate cross-checks
  every value: per-file SHA-256 equality with the manifest, exact file-set
  equality (an empty file set, a tampered file, a missing or an extra file —
  any difference refuses), the recomputed `bundle_sha256` equal to the
  manifest's own, the computed archive digest equal to the recorded one —
  any mismatch fails closed (`bundle_mismatch`) and nothing is delivered or
  consumed. A read that cannot supply the recomputed digests cannot answer
  at all (`bundle_unavailable`). L&O re-verifies on receipt, exactly as
  the handoff contract already froze (its §4 step 3): recompute
  `bundle_sha256` from the received file set, reject on mismatch, import
  nothing. Neither side trusts the other's arithmetic; both run it.

## 6. Retry-safe consumption and revocation

**Consumption is recorded exactly once; delivery is idempotent for the
token's whole life.** In one transaction, before any byte moves: an exchange
record for this `exchange_id` is written under a unique constraint. A
re-presentation of the same token **within its live window** is a retry, not
a replay — it returns the identical delivery again, marked `first: false`,
because a network timeout between consumption and receipt must never brick
the handoff, and a retry must never double-import. **At or past `exp` the
same presentation is a replay** and refuses `exchange_replay_denied` — the
single-use window is closed, and the milestone's acceptance holds: a
replayed token accesses no artifact. A token that was never consumed and
has passed its window refuses `exchange_token_expired`. The fresh path
after a dead token is a new bridge request (§3's re-mint), itself
revalidated end to end — never a resurrection of the dead one.

**The exchange never consumes the claim.** Single use is the owner-facing
ticket's rule at L&O's boundary ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
step 4), not the exchange's; the claim stays live across the whole provider
journey, the direct download stays open
([direct download §1](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)), and a re-mint
after a lost import stays available. A consumed or replay-denied ticket
never consumed the site.

**Revocation is checked at both counters and outranks everything but the
seal.** A `revoked` claim refuses the mint (§3 row 7) and refuses redemption
even to an in-window retry (§4 row 9) — the record is re-read at the
counter, so a revocation between mint and redemption still lands. An
already-consumed exchange stays consumed for audit; nothing here claws back
delivered bytes or unpublishes anything — the owner owns what they received
([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md): no
ownership loss), and anything downstream is L&O's own gate to decide
([handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) outcome event, unchanged).
The trigger for moving a claim to `revoked` is the [owner
verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) contract's own open
point 2; this contract consumes the state, it never redefines it.

## 7. The transport teeth

The milestone's three named sins are refused structurally, not by policy:

1. **No arbitrary URL fetch, no SSRF.** There is no URL field anywhere in
   the exchange — not on the bridge request, not on the token, not on the
   delivery envelope, not in the redemption body — and each allowlist
   refuses an invented field by shape, so a pointer cannot even enter the
   protocol. Lead Engine resolves the artifact from its own storage by the
   record's binding; the delivery carries bytes in hand. The routes are two
   frozen literals; no route accepts a client-supplied path, host, or
   destination, and nothing in this contract ever fetches on anyone's
   behalf.
2. **No secrets or PII in query strings.** Both routes are POST-only and
   the sealed blobs ride request bodies; the frozen route literals carry no
   query component, and the check refuses a query string on either route.
   Nothing identity-shaped ever rides a URL at this boundary — and the
   two sealed shapes, the bridge request and the token, carry no channel
   values and no lead identity at all: `lead_ref` is absent from both
   sealed field sets by design, so neither sealed shape can leak what it
   never carried. The delivered manifest is the frozen manifest's own and
   carries its `lead_ref` as the owning contract's own field does —
   allowlisted field for field in the envelope check (§5), so nothing
   else can ride it either.
3. **Never trusting client-supplied artifact IDs.** Every artifact id
   arrives inside a seal, is cross-checked against the workspace's own
   claim record, and the resolution is always from the record — the
   client's value can only fail the cross-check
   (`artifact_version_mismatch`), never address the store. The redemption
   body cannot carry an artifact id at all. A changed digest under the
   same id is tampering, not a version ([records §2](ARTIFACT-AND-CLAIM-RECORDS.md)).

## 8. The exchange does not authorize deployment

The milestone's own sentence, made executable in three teeth:

1. **The envelope is delivery-only.** A deploy, publish, account,
   repository or hosting field riding the delivery refuses
   `exchange_delivery_overprivileged` — the exchange cannot even *claim*
   authority it must never have.
2. **The bytes are inert.** The archive is the handoff contract's producer
   shape with hosting configuration rejected, not imported ([handoff
   §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)) — the ZIP carries no runtime, no
   credentials, no deploy hooks.
3. **The gates are untouched.** The exchange creates no account, no
   repository, no deployment and no publication, and grants no right to
   act. L&O's owner authorizes their own provider accounts and publication
   happens only at L&O's own gate **G6** ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
   step 5; [lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) G6
   row, unchanged). A consumed exchange is a delivery of bytes — the
   import, the private preview and the publication decision are L&O's, and
   the M4 L&O-own-workstream bullet governs them, not this contract.

## 9. What this contract does not define

| Topic | Owned by |
|---|---|
| The claim record, its binding, its authorization | [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md), [owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) |
| The owner-facing ticket, its presentation, 24 h lifetime, single-use consumption at L&O | [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) §4 |
| Claim states and their owners | [handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md); the partition is [direct download §1](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)'s own |
| The stored bytes, deterministic ZIP, single-bytes guarantee, digests | [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) |
| ZIP shape, limits, importer rules, the import itself | [handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md); L&O workstreams |
| The offers, the free route, the `lo_handoff` step | [claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) |
| The authenticated origins, chrome, sessions | [origin separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) |
| Key management, rotation, bridge transport hardening | platform workstream; open point 1 |
| Where exchange records persist | platform workstream; open point 2 |
| `site.imported` and the events vocabulary | M4 events workstream (a consumed exchange is a root) |
| The revocation trigger and its recording | [owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) open point 2; handoff §5's state |

## 10. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **Bridge transport hardening beyond the shared key** — mTLS or signed
   requests between the two backends, rate limits, and IP allowlists at the
   platform layer; the sealed pattern is the contract's, the transport
   beneath it is the platform's. Named risk for that layer: today the
   mint's only caller authentication is the shared-key seal, so a captured
   bridge request can be re-presented within its own 60-second window to
   mint another token — the mint is repeatable by design (§3) and the
   window is the only replay bound. A request nonce, or caller
   authentication beyond the seal, is the platform layer's call; the
   offline gate here stays pure and adds no vocabulary for it.
2. **Where exchange records persist** — the D1 mirror (platform
   workstream) or an R2 prefix, mirroring the activity and preview
   contracts' own open points; append-only, workspace-scoped.
3. **`exchange_id` allocation and entropy** — who mints it, from what
   randomness, and how single-use uniqueness is enforced under concurrency;
   the offline half is the decision table here, the durable half is the
   platform's.
4. **Mint pacing and abuse limits** — per-claim re-mint caps for the
   serve-time flow (the pure gate here has no clock and no counter),
   mirroring the direct download contract's own open point.
5. **The exchange's event mapping** — the M4 events workstream's proposed
   `site.imported` takes a consumed exchange as its root; confirm the
   mapping when that set is frozen.
6. **Clock skew on the 60-second window** — today the window is strict
   `[iat, exp)` with no allowance; whether the bridge allows a few seconds
   of skew is an L&O sign-off decision, and an allowance, if any, is a
   `schema_version` bump.

## 11. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/claim-exchange-check.mjs`. A fixture change fails the check until
  the pin is updated deliberately (AGENTS.md freeze policy; never re-freeze
  to make an unexplained failure green — include the full fixture diff in
  the pull request).
- The fixture is fictional. The canonical bridge request carries the
  claim-bundle fixture's own frozen ticket claims set in the `presented`
  state that ticket has by the handoff contract's own lifecycle after the
  claimer's redirect; the canonical claim is that ticket's own claims; the
  canonical token's binding is the record's own; the canonical delivery's
  manifest is the frozen manifest's own, field for field. The `exchange_id`,
  the 60-second windows, the frozen clock, the archive digest and every
  mutated case are invented rehearsal data. Every case is marked
  `seed_story` (values cross-read from a frozen fixture) or `hypothetical`
  (invented scenario data), and the check requires the marking.
- The check requires every frozen refusal code, exchangeable claim state
  and audience to be rehearsed — no dead vocabulary can accrete — and it
  replays every table twice, requiring byte-identical output. It
  cross-reads the handoff fixture's ticket and manifest, asserts the
  handoff contract still carries its server-to-server fetch, re-mint and
  publication-gate lines and its §5 expiry meaning (`exp` passed before
  exchange — the clock rule both counters read), parses the handoff §5
  state table to require the partition still covers its nine exactly,
  requires the direct download module's own exported partition to still
  match this one, requires the module's manifest and file-entry
  allowlists to still equal the frozen manifest's own field sets in the
  fixture's own order, and requires the two exchange AADs to differ from
  the owner-facing ticket's own AAD — the per-purpose teeth, checked
  rather than assumed.
- The module surface is verified pure: no imports at all, and no fetch-,
  send-, provisioning- or deployment-shaped export — the one
  delivery-shaped name is the envelope's own frozen noun, and the function
  only checks its shape; the module structurally cannot move a byte, only
  decide who may receive one.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list, landed
  with this contract.

## 12. References

- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — the
  owner-facing ticket exchange this sits inside; the fetch this contract
  is; the re-mint lifetime it named; the §5 states the partition imports
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the claim
  record whose binding every cross-check resolves; "one file set, three
  consumers," of which this exchange is one
- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) — the
  stored deterministic `bundle.zip` and its digests the delivery carries
- [Owner verification and claim binding](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
  — the authorization that minted the claim the counters re-read
- [Direct ZIP download, rights and ownership portability](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)
  — the offer whose available mode opens this exchange and whose
  unavailable mode is the manual fallback; the partition imported here
- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the optional,
  last `lo_handoff` step that leads here
- [Origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  — the authenticated origins the bridge routes live on
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) — "no
  ownership loss," the line the retry and revocation rules keep
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; G5 already passed before any exchange; G6
  publication stays L&O's; G7 evidences the deployment
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the "optional L&O
  import or independent deployment" line this exchange is the automated
  half of
- [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md) —
  versioned contracts, workspace-scoped from day one
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures only;
  never publish, deploy or change an external account
