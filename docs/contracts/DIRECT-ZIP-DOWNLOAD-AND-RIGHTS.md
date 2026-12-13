# Direct ZIP download, rights and ownership-portability contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §7 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the third M4 bullet: **the verified owner
downloads the exact ZIP directly from Lead Engine — authorized by the
workspace's own claim record alone — the download comes with
documented rights and asset license, forces no account and no
provider, and offers the "Open in Launch & Own" handoff as an
option, never a requirement.** The milestone's words map to the
sections: direct authorized ZIP download (§1–§2), documented
rights/asset license (§3), no forced account/provider lock-in (§4),
optional "Open in Launch & Own" handoff (§5).

It is the workstream the frozen contracts already named. The claim CTA
contract's deferral table assigns it directly — "ZIP delivery,
rights/asset license display, no lock-in — M4 direct-download
workstream; the `zip_download` step terminates at that contract's
delivery" — and its free route makes the download the required third
step: `owner_verification → tier_choice → zip_download → lo_handoff
(optional, last)`. The artifact storage contract named the gate
without defining it: "Public access only through the preview origin
and **claim-gated download**" (its §2). The artifact records contract
made the download one of its three consumers of one file set: "The
direct download ZIP, the hosted preview, and a provider import all
serve these exact files" (its §2). [ADR
0003](../adr/0003-website-first-free-claim.md) wrote the promise in one
line — "the exact website ZIP, downloadable without payment or a sales
call, with optional L&O import or independent deployment" — and
rejected the mandatory hosting subscription for exactly this bullet's
second half. The [ownership
boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) hard lines this
gate enforces are its own: "The free claim is never gated" and "**No
ownership loss.** Declining or cancelling a paid service never
disables the customer's site or their ability to export it." And the
[lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) G5 review
question — "Can the owner receive the exact approved site? Manifest,
hash, verification record" — is the question this contract's §1–§2
make answerable by construction.

The boundaries already frozen elsewhere are **not restated** here:

- **the claim record and the authorization that minted it** —
  [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) §3 and
  [owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) §4:
  this gate reads the Claims module's own log and adds no second
  record shape; the claimant is the record's `owner_ref`, opaque to
  every provider.
- **the bytes served** — [artifact versions and
  storage](ARTIFACT-VERSIONS-AND-STORAGE.md) §2/§4/§5: the stored
  deterministic `bundle.zip`, write-once under the version prefix,
  with the single-bytes guarantee (per-file SHA-256 equality across
  manifest, preview and ZIP). This contract serves those bytes; it
  never re-packages, re-generates, or re-writes anything.
- **the in-ZIP asset license half** — storage §3.2: the human-readable
  `LICENSES.txt` inside the file set, backed by the internal
  `asset-licenses.json`. This contract freezes the *rights* half of
  that same file's story and adds no second in-ZIP document.
- **the ZIP shape, limits, importer rules** — [site bundle and claim
  handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) §2: the downloaded ZIP
  is that contract's producer shape, unchanged.
- **the claim origin, chrome, sessions** — [origin
  separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) §1/§5/§6: the
  download runs on the authenticated claim origin inside chrome that
  contract owns.
- **the free route's step order and its named guards** — [claim CTA
  and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) §2: this contract
  completes the route's third step; it adds no route step and
  re-freezes none.
- **the sealed ticket exchange** — [handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md):
  the offer in §5 terminates at that contract's presentation; nothing
  here seals, presents or consumes a ticket.
- **the asset license allowlist and provenance** — [business facts and
  assets](BUSINESS-FACTS-AND-ASSETS.md) §5: which licenses may ride a
  bundle at all is that contract's freeze; this contract displays
  and documents what rides, it never admits a new asset.
- **the lifecycle events** — the M4 events workstream: the delivery
  this contract authorizes is a root those events project; the
  vocabulary is theirs.

The frozen fixture
[`tests/fixtures/claim/direct-download.json`](../../tests/fixtures/claim/direct-download.json)
is rehearsed offline by `node tests/direct-download-check.mjs`
against the rules in
[`src/claim/direct-download-rules.mjs`](../../src/claim/direct-download-rules.mjs).
The fixture's story is the claim family's own: the canonical download
request and claim are the claim-bundle fixture's own frozen ticket
(`claim_4f9c1e2b7a6d5f0e3c8b`, the harbor light repair claim, state
`minted` — that ticket is a minted claim by its own definition), and
the canonical notice's identity fields are the frozen manifest's own.
Replaying the tables must reproduce every expected verdict exactly,
twice identically, and every frozen refusal code, claim state, marker
and offer mode must be rehearsed. A green rehearsal says nothing
about a live claim origin, a real claimer, a served byte, or R2;
per-deploy evidence is G7's job — and it serves nothing outside the
workspace's own claim log, charges nothing, and provisions nobody.

## 1. The download gate

The direct download is authorized by the workspace's own claim record
— nothing else. The claim entry link opened the session; the
verification record authorized the claim; the claim record binds the
claimant to one immutable artifact version. `authorizeDownload` reads
that binding and answers one question: may *this* claimant download
*this exact* version?

**The request allowlist is binding, never evidence:** exactly
`workspace_id`, `owner_ref`, `claim_id`, `artifact_id`,
`bundle_sha256`. A preview link token, a session id, an account hint
riding the request refuses by shape — the request carries the
binding, and nothing riding it may imply authorization (the
verification contract's own attempt discipline).

Decision table, in this order; the first refusal wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `download_request_malformed` | shape: not exactly the five frozen fields, the `claim_`/`ovr_` patterns or the 64-hex digest pattern wrong, or an invented field riding the request |
| 2 | refuse `claim_unauthorized` | no record in this workspace's own claim log carries the request's `claim_id` **and** `owner_ref` — whatever link, session or portal the requester arrived through. A record from another workspace or another claimant is not a match at all |
| 3 | refuse `artifact_version_mismatch` | the matched record binds a different `artifact_id` or `bundle_sha256` than the request names — a claim authorizes exactly one immutable version; a different id is another version's claim, and a changed digest under the same id is tampering, not a version |
| 4 | refuse `claim_revoked` | the matched record is `revoked` — verification withdrawn or owner opted out after mint (the handoff §5 meaning, unchanged) |
| 5 | refuse `claim_expired` | the matched record is `expired` — the claim's own owner-facing lifetime passed |
| 6 | **delivery** | the matched record's state is one of the downloadable seven → the exact version's delivery |

**The claim states are the handoff contract's own nine, partitioned by
what ends ownership — never redefined here:**

- **Downloadable (seven):** `minted`, `presented`, `exchanged`,
  `delivered`, `launched`, `abandoned`, `replay_denied`. The owner who
  presented, exchanged, consumed, abandoned or was replay-denied at
  the provider boundary still owns the site, and the direct download
  is their channel. This is "no ownership loss" made executable: a
  consumed ticket is not a consumed site, and a replay refusal at
  L&O is a security record there, never an ownership loss here.
  Single use is the *ticket's* rule; it is not the download's.
- **Refusing (two):** `revoked`, `expired` — the ownership-ending
  states alone. An out-of-vocabulary state fails closed as
  unauthorized; widening it is the handoff contract's change, never
  this gate's guess.

**The delivery is repeatable and never consumed.** A re-request
replays to the identical delivery: nothing is spent, minted or
invalidated by serving the owner's own files. The milestone's
"unauthorized/expired/replayed claims cannot access artifacts" is
about the *exchange channel* (a consumed or replayed ticket imports
nothing at L&O); the *download channel* refuses unauthorized and
expired claims by the table above and remains open to the legitimate
owner across their whole provider journey.

## 2. The delivery — exact bytes, verified and repeatable

What the gate authorizes is the artifact storage contract's own
stored `bundle.zip`, served as stored:

- **Exact bytes, by construction.** The served archive is the
  deterministic `bundle.zip` under the version prefix (storage §4),
  whose per-file bytes are the preview's own bytes (storage §5's
  single-bytes guarantee). The gate never re-packages, re-generates
  or rewrites; divergence between the served archive and the stored
  one is a storage-contract violation upstream of this gate, and the
  serve-time flow re-verifies the archive against the stored digests
  before serving — fail closed, nothing served on a mismatch. The
  offline half of that guarantee is `tests/artifact-check.mjs`'s
  deterministic rebuild; the per-deploy half is G7 evidence.
- **The digest is displayed at serve time.** The rights notice (§3)
  carries the claim's bound `bundle_sha256` — the content identity of
  the exact file set — so an owner can verify what they received
  against what was approved. Which additional digest the page
  displays for owner-side archive verification is open point 2.
- **No wrapper, no installer, no client.** The delivered artifact is
  the plain ZIP — never an executable installer, a proprietary
  container, or a download manager. The export contract already
  froze the self-contained half ([portable site
  export](PORTABLE-SITE-EXPORT.md) §4: no runtime dependencies, no
  external origins, no build step); the bundle contract froze the
  no-hosting-configuration half ([handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md));
  this contract adds the delivery-side rule: the download itself
  wraps nothing around the bytes.

## 3. Documented rights and asset license

The milestone's "documented rights/asset license" has two halves, and
both ride the delivery:

- **The in-ZIP half** (frozen by storage §3.2, imported here): the
  delivered file set carries `LICENSES.txt` — the human-readable
  license documentation, backed by the internal `asset-licenses.json`
  whose `license_id` records, per file, an SPDX identifier for
  third-party assets or `generated-original` for pipeline work
  product "whose rights pass through to the claiming owner." This
  contract freezes the rights story that file must tell: **the
  rights pass through to the claiming owner.** The claiming business
  owns the delivered site — the frozen fixture wording ("Rights pass
  through to the claiming business owner with no third-party
  claims") is the pattern; a delivered set whose `LICENSES.txt`
  documents only the licenses and not the owner's received rights is
  an incomplete documentation, the same fail-closed gap as a missing
  license entry. The exact wording is the owner's voice (open point
  1); the check pins that the frozen artifact fixture still tells
  both halves.
- **The displayed half** (frozen here): the claim origin renders, at
  the download step, a **rights notice** the owner reads before and
  with the download. It is a projection over the claim's own
  identity fields — never a stored record — and its allowlist is the
  whole of it:

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `download-rights-notice` | `rights_notice_malformed` |
| `workspace_id` / `lead_ref` | scoped; equals the claim's own | `rights_notice_malformed` |
| `artifact_id` / `bundle_sha256` | the exact version being delivered; the digest is the displayed verification value | `rights_notice_malformed` |
| `statement` | the displayed copy; carries the frozen markers below | `rights_undisclosed` / `license_undisclosed` / `lock_in_undisclosed` |

**A tier, price, or contact-capture field riding the notice refuses
`rights_notice_overprivileged`** — the rights display is
documentation, not a second offer surface. The CTA owns offers
([claim CTA §1](CLAIM-CTA-AND-TIER-OFFERS.md)); a rights page that
quotes prices is a paywall's cousin, and a rights page that captures
channels is a required call's cousin. The teeth are the allowlist, not
a denylist that could forget a field.

**The frozen markers** (placeholder strings for the owner's voice,
exactly as the CTA contract's offer markers are — open point 1), each
group refusing with its own code when absent:

| Group | Markers | The milestone's words |
|---|---|---|
| Rights | `you own`, `modify`, `host anywhere` | the documented rights: ownership, the right to change, the right to deploy to any host (ADR 0003's rejected mandatory hosting subscription) |
| License | `LICENSES.txt` | the documented asset license, and where it rides the ZIP |
| No lock-in | `no account`, `no provider` | the two lock-ins this bullet forbids forcing, said on the download page itself |

## 4. No forced account, no provider lock-in

The bullet's second half is enforced structurally, in three teeth:

1. **The request allowlist (§1).** The download request carries
   binding only — an account-creation demand, an email re-capture, a
   marketing consent, a session/account hint riding the request
   refuses by shape. The CTA contract already refuses any invented
   route step (`free_route_gated`); this is the same refusal one
   level down, inside the step's own mechanics, so an account demand
   cannot hide where the route validator cannot see it.
2. **The notice markers (§3).** The page says what the structure
   guarantees: no account and no provider are required to keep, use
   or re-host what was downloaded.
3. **The offer is never a gate (§5).** The download completes without
   the handoff, before it, and independently of it; an unavailable or
   declined handoff touches nothing the owner already has (ownership
   boundaries: "No ownership loss").

The portability half is imported, not restated: the export contract
froze a self-contained site with relative references only ([portable
site export](PORTABLE-SITE-EXPORT.md) §3–§4); the bundle contract
froze the absence of hosting configuration and provider shapes
([handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)); the storage
contract froze the deterministic plain ZIP (its §4). Together: the
owner can take the download to any static host, or open it from a
laptop, and nothing about it calls back to Lead Engine or presumes a
provider. ADR 0003's alternatives rejected record the decision:
"Mandatory hosting subscription. Rejected: the customer owns the site
and may host it anywhere."

## 5. The optional "Open in Launch & Own" handoff offer

The CTA contract froze the route's fourth step (`lo_handoff`,
optional, last); the handoff contract froze the exchange it opens.
This contract freezes the offer as the owner meets it at the
delivery: a projection over the claim's identity fields with two
modes and nothing else.

| Field | Rule | Refusal |
|---|---|---|
| `schema_version` / `kind` | `1` / `launch-handoff-offer` | `handoff_offer_malformed` |
| `workspace_id` / `lead_ref` | scoped; the claim's own | `handoff_offer_malformed` |
| `mode` | `available` \| `unavailable` — available: the handoff contract's §4 presentation is offered; unavailable: the automated import is down or not integrated | `handoff_offer_malformed` |
| `required` | present and `false`, by shape — mirroring the free route's `optional: true` step; an offer cannot be silent about being optional (absent refuses malformed, `true` refuses `handoff_offer_required`) | `handoff_offer_malformed` / `handoff_offer_required` |
| `fallback_note` | required iff `mode` is `unavailable`; wherever present, an instruction that names the manual upload path | `handoff_fallback_missing` |

Rules:

- **Never a gate.** A `required` offer — or an absent `required`
  field — refuses `handoff_offer_required`. The milestone's own
  words: the handoff is optional, and the free claim never requires
  it ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) step 2; ADR
  0003). The download has already completed; the offer adds a path,
  never a condition.
- **The degraded mode is still a path.** When the automated handoff
  is unavailable, the offer is replaced by — never merely decorated
  with — the manual fallback: the owner's downloaded ZIP uploads to
  Launch & Own's own import path, or to any static host, by hand. A
  fallback note that is not an instruction ("try again later")
  refuses `handoff_fallback_missing`: "ZIP download/manual upload
  remains fallback if automated handoff is unavailable" is the
  milestone's line, and a note that names no path does not satisfy
  it.
- **Declining the offer is not an event.** The handoff lifecycle's
  `abandoned` state belongs to a *presented ticket*, never to a
  declined offer; an owner who closes the offer box has simply
  finished claiming. Recording a declined offer as interest would
  make the optional handoff a tracking instrument — the
  minimize-data discipline is the activity contract's own.

## 6. What this contract does not define

| Topic | Owned by |
|---|---|
| The claim record, its authorization, the verification behind it | [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md), [owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) |
| The stored bytes, deterministic ZIP, single-bytes guarantee | [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) |
| ZIP shape, limits, importer rules | [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) §2 |
| The sealed ticket, exchange, consumption | [handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — the §5 offer terminates there |
| The claim origin, chrome, sessions | [origin separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) |
| The offers, the route, the assistance control | [claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) |
| Which licenses may ride a bundle at all | [business facts and assets](BUSINESS-FACTS-AND-ASSETS.md) §5 |
| L&O's import path, private preview, publication gate | L&O workstreams and the handoff contract |
| The lifecycle events vocabulary | M4 events workstream (the delivery is a root) |
| Re-authorization after claim expiry | open point 3 |
| Download pacing, abuse limits, where delivery records persist | platform workstream; open points 4–5 |

## 7. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **The notice, offer and `LICENSES.txt` wording** — the frozen
   marker strings are placeholders for the owner's voice, alongside
   the CTA contract's open point 1.
2. **Which digest the download page displays for owner-side archive
   verification** — today the notice carries the content identity
   `bundle_sha256`; should it also display the archive bytes' own
   `bundle_zip_sha256` (storage §4) labeled as the file checksum a
   `shasum` reproduces?
3. **Re-download after the claim's 24-hour owner-facing lifetime** —
   an expired claim refuses today (the records contract's own
   lifetime); should a returning verified owner re-claim idempotently
   through the verification contract's own replay path, never a
   payment and never a call?
4. **Download pacing and abuse limits** — per-claim attempt caps for
   the serve-time flow (the pure gate here has no clock and no
   counter); platform workstream.
5. **Where delivery records persist** — the D1 mirror (platform
   workstream) or an R2 prefix, mirroring the activity and preview
   contracts' own open points.
6. **The delivery's event mapping** — the M4 events workstream's
   proposed `claim.completed` and `site.imported` are this gate's
   roots; confirm the mapping when that set is frozen.

## 8. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/direct-download-check.mjs`. A fixture change fails the check
  until the pin is updated deliberately (AGENTS.md freeze policy;
  never re-freeze to make an unexplained failure green — include the
  full fixture diff in the pull request).
- The fixture is fictional. The canonical request and claim are the
  claim-bundle fixture's own frozen ticket (its `claims` set, plus
  the `state: minted` that ticket is by its own definition — sealed
  at G5, not yet presented); the canonical notice's identity fields
  are the frozen manifest's own. Every claim state beyond `minted`,
  every mutated notice and offer, and both offer modes are
  rehearsal data, marked `hypothetical`. Every case is marked
  `seed_story` (values cross-read from a frozen fixture) or
  `hypothetical` (invented scenario data), and the check requires
  the marking.
- The check requires every frozen refusal code, claim state, marker
  and offer mode to be rehearsed — no dead vocabulary can accrete —
  and it replays every table twice, requiring byte-identical output.
  It cross-reads the handoff fixture's ticket and manifest, asserts
  the handoff contract's §5 state table still partitions exactly into
  this module's two exported sets, imports the CTA module's own
  `FREE_ROUTE_STEPS` to require the `zip_download` step this gate
  completes is still frozen there, asserts ADR 0003 and the
  ownership boundaries still carry their download and no-loss lines,
  and pins that the frozen artifact fixture's own `LICENSES.txt`
  still tells both documentation halves.
- The module surface is verified pure: no imports at all, and no
  send-, fetch-, charge- or provisioning-shaped export — the module
  structurally cannot serve a byte, only decide who may receive one.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the
  claim record this gate reads; "one file set, three consumers," of
  which the direct download is one
- [Owner verification and claim binding](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
  — the authorization that minted the claim; the attempt discipline
  the request allowlist mirrors
- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the
  free route whose `zip_download` step this delivery completes; the
  deferral table that names this workstream
- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md)
  — the stored deterministic `bundle.zip` this gate serves; the
  "claim-gated download" line this gate defines; `LICENSES.txt`, the
  in-ZIP half this contract's rights story completes
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
  — the ZIP shape served; the ticket exchange the §5 offer
  terminates at; the §5 claim states this gate partitions
- [Portable site export](PORTABLE-SITE-EXPORT.md) — the
  self-contained, relative-references-only portability the no-lock-in
  half imports
- [Business facts and assets](BUSINESS-FACTS-AND-ASSETS.md) — the
  license allowlist and provenance the documentation displays
- [Origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  — the authenticated claim origin the download runs on
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) —
  "the free claim is never gated" and "no ownership loss," both made
  executable here
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; its §7 G5 question ("Can the owner
  receive the exact approved site?") is the question §1–§2 answer
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the free
  claim's ZIP "downloadable without payment or a sales call, with
  optional L&O import or independent deployment"; the rejected
  mandatory hosting subscription
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — the Claims
  and Artifacts module rows this gate sits between
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only; never publish or provision on the owner's behalf
