# L&O import path, private preview and publication gates contract (Lead Engine ↔ Launch & Own)

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner, who also owns Launch & Own and signs for that side. The
contract is accepted as written: §9 records how each open point is decided.
Module code may implement this contract.

This contract freezes the fifth M4 bullet: **L&O must use its existing ZIP
security/import path, preserve imported content, show private preview, and
require separate provider OAuth and explicit publication approval. No
automatic repo creation, deployment or account access. ZIP download/manual
upload remains fallback if automated handoff is unavailable.** The
milestone's words map to the sections: the existing import path and its two
doors (§1), content preservation (§2), the private preview (§3), separate
provider OAuth (§4), explicit publication approval (§5), the no-automation
teeth (§6), the manual fallback (§7).

It is grounded in L&O's shipped importer and onboarding flow, not in a
design guess: `onboarding/website-zip.mjs` (`extractWebsiteZip`, `isSitePath`,
the limits), `onboarding/zip-artifacts.mjs` (`stageZip`, `retainZip`, the
re-verified staged artifact shape, `manifestDigest`), `onboarding/zip-preview-access.mjs`
(`createZipPreview` / `verifyZipPreview`, the sealed per-origin preview
ticket, the two stages), `onboarding/launch-jobs.mjs` (`approveJob`, the
approval snapshot digest), and `onboarding/worker.mjs` (the upload route,
the preview routes, the launch route), all in the `launch-and-own`
repository. If that code and this contract disagree, **the code wins and
this contract is wrong** until amended — the same grounding clause the
[handoff contract](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) froze. L&O's own shipped
promise says this journey in one line: "We connect your accounts, show you
a private preview, and ask you before publishing."

It is the workstream the frozen contracts already named. The [claim
exchange](VERSIONED-CLAIM-EXCHANGE.md) §8 wrote this bullet's assignment in
its third tooth: "the exchange authorizes a delivery only, never a
deployment … the import, the private preview and the publication decision
are L&O's, and the M4 L&O-own-workstream bullet governs them, not this
contract." The [handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) §4 step 5 wrote
the journey's order: "L&O validates the ZIP (§2), the owner authorizes
their accounts, and publication happens only at L&O's own gate (**G6**) —
Lead Engine never sees or holds L&O credentials." The [direct
download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) §6 deferred this scope
explicitly — "L&O's import path, private preview, publication gate" — and
its §5 offer named the door the fallback keeps: "the owner's downloaded ZIP
uploads to Launch & Own's own import path, or to any static host, by hand."
The [lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) G6 row is the
gate this contract rehearses: "Did the customer authorize publication?" And
the [ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) hard
line the retry and re-import rules keep is their own: "**No ownership
loss.**"

The boundaries already frozen elsewhere are **not restated** here:

- **the exchange and its consumption** — [versioned claim
  exchange](VERSIONED-CLAIM-EXCHANGE.md): the automated door's authority is
  that contract's own consumed exchange record, revalidated end to end;
  this contract's import gate reads the attempt a consumed exchange
  produces and adds no second exchange shape.
- **the owner-facing ticket, its presentation, its 24-hour lifetime, its
  single-use consumption at L&O** — [handoff
  §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): a consumed or replay-denied ticket
  never consumed the site, and a re-delivery after a lost import is the
  exchange's own re-mint, never a resurrection here.
- **the direct download and the offer modes** — [direct
  download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md): the ZIP the manual door
  uploads is that contract's own delivery, and the offer's unavailable mode
  is the fallback this contract's §7 keeps open.
- **the ZIP shape, limits and the importer's own validity table** —
  [handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): the security path this
  contract names enforces those rules and its own error table; this
  contract freezes which door, which path and whether the bytes are the
  delivered ones — it never re-validates ZIP bytes the importer already
  refused or passed.
- **the stored bytes and the digests** — [artifact versions and
  storage](ARTIFACT-VERSIONS-AND-STORAGE.md) and [artifact and claim
  records](ARTIFACT-AND-CLAIM-RECORDS.md): the delivered manifest is the
  records contract's own shape, and `bundle_sha256` is the cross-product
  identity formula both products already share — L&O's own `manifestDigest`,
  byte-identical.
- **the claim states** — [handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md):
  the journey this contract rehearses starts after the exchange delivered;
  the state row is that contract's, never this gate's to move.
- **the verification behind the claim** — [owner
  verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md): the claimant is
  the record's `owner_ref`, opaque to every provider; nothing in this
  journey carries lead or channel identity at all.
- **the origins** — [origin separation](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  on the Lead Engine side, and L&O's own onboarding/preview origin split on
  the L&O side (`zipPreviewConfigured` refuses any preview host that
  equals or sits under the onboarding host): the preview is private by
  construction on both sides of the boundary.
- **the lifecycle events** — the M4 events workstream's proposed
  `site.imported`, `onboarding.started`, `launch.approved` and
  `site.published` take this journey's moments as their roots; the
  vocabulary is that workstream's, and confirming the mapping is this
  contract's open point 5.

The frozen fixture
[`tests/fixtures/claim/lo-import.json`](../../tests/fixtures/claim/lo-import.json)
is rehearsed offline by `node tests/lo-import-check.mjs` against the rules
in [`src/claim/lo-import-rules.mjs`](../../src/claim/lo-import-rules.mjs).
The fixture's story is the claim family's own: the canonical exchange-door
attempt stages the [claim-exchange
fixture](../../tests/fixtures/claim/claim-exchange.json)'s own canonical
delivery — the consumed exchange `xch_7c3a9e1b5d2f4a608cba` of the harbor
light repair claim — whose delivered manifest is the frozen manifest
[tests/fixtures/claim-bundle/manifest.json](../../tests/fixtures/claim-bundle/manifest.json),
field for field, and whose imported file set is that manifest's own files;
the canonical manual attempt stages the direct-download contract's own
delivered ZIP, the same frozen file set uploaded by hand. The whole
canonical journey binds one content identity: the delivered, staged,
previewed and approved bytes agree by construction, which is the
milestone's acceptance line — imported bytes match approved preview — made
executable. Replaying the tables must reproduce every expected verdict
exactly, twice identically, and every frozen refusal code, import door and
preview stage must be rehearsed. A green rehearsal says nothing about
L&O's live importer, its preview worker, its provider OAuth, its launch
jobs or a real publication; per-deploy evidence is G7's job — and it stages
no byte, connects no account and publishes nothing.

## 1. One import path, two doors

The import has exactly two doors, and both are the doors the frozen
contracts already opened:

| Door | What enters | Authority |
|---|---|---|
| `exchange_delivery` | The bytes a consumed claim-exchange delivery carried in hand ([claim exchange](VERSIONED-CLAIM-EXCHANGE.md) §5) | The exchange's own consumed record, that contract's to revalidate |
| `manual_upload` | The owner's downloaded ZIP, uploaded by hand at L&O's own authenticated upload ([direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) §5's unavailable mode) | The owner's own hands; no delivery to verify against, by design |

Both doors pass through the **same existing ZIP security/import path** —
`extractWebsiteZip` in L&O's `onboarding/website-zip.mjs`, with its limits
(6 MiB archive / 8 MiB expanded / 2 MiB per file / 128 files), its
`isSitePath` rules, its UTF-8 and duplicate and case-conflict checks, and
its hosting-configuration rejection ([handoff
§2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)'s producer shape, enforced at the
consumer's own door). The frozen validator literal is
`extract-website-zip`; the import attempt carries that name and nothing
else ever passes.

**A delivery is never pre-trusted.** The exchange contract already verified
the manifest and the digests at redemption; the import runs the same
security path anyway. The tooth is the refusal `import_path_bypassed`: an
attempt claiming any other validator — `pre-validated`,
`exchange-trusted`, `skip-validation`, whatever a caller invents — refuses
before any value is read. There is no trusted lane for delivered bytes and
no shortcut around the door an untrusted stranger's upload enters.

**There is no third door.** A source outside the two — `api_push`,
`partner_feed`, a back-office feed — refuses `import_source_forbidden`.
The vocabulary is this contract's to widen, never a caller's to guess; a
new door is a contract change and a fixture re-freeze.

The import gate's decision table, in this order; the first refusal wins:

| # | Verdict | Rule |
|---|---|---|
| 1 | refuse `import_attempt_overprivileged` | an invented field riding the attempt — a url, a provider account grant, a repository id, a publish or deploy authorization — the attempt cannot even claim authority this gate must never accept |
| 2 | refuse `import_attempt_malformed` | shape: not exactly the seven frozen fields, `v`/`kind` wrong, a bad digest pattern, a file set that is not the frozen triple per entry, ascending by path, unique |
| 3 | refuse `import_source_forbidden` | `source` outside the two doors |
| 4 | refuse `import_path_bypassed` | `validator` is not the existing security path's own name |
| 5 | refuse `import_attempt_malformed` | the exchange door without its delivered manifest — no preservation cross-check, no staging; the manual door claiming one — the fallback never had a delivery, and a chosen-by-anyone document masquerading as content verification refuses |
| 6 | refuse `import_attempt_overprivileged` / `import_attempt_malformed` | the delivered manifest re-checked field for field against the frozen manifest's own allowlist — an invented field (a deploy target, a grant) is overreach; a broken one is malformed |
| 7 | refuse `import_content_mismatch` | the exchange door's preservation cross-check (§2) |
| 8 | **stage** | the staged projection: the door, the content identity, and the staged counts (`file_count`, `total_bytes`) mirroring the staged artifact L&O's own code records |

The import grants nothing: no account, no repository, no deployment, no
publication. It stages bytes for a preview that has not happened yet, and
an import that answers again answers the same way — the staging consumes
nothing, unlike the ticket's single use at L&O's boundary ([handoff
§4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) step 4).

## 2. Content preservation

What L&O stages is what Lead Engine delivered, byte for byte, and what the
preview shows and the approval approve is what was staged — one content
identity across the whole journey:

| Link | Rule | Refusal |
|---|---|---|
| Delivered → imported | The imported file set equals the delivered manifest's own, entry for entry, in the one order both contracts freeze (ascending by path): a tampered file, a missing file and an extra file all refuse | `import_content_mismatch` |
| Imported → staged | The staged record's `bundle_sha256` is the delivered manifest's own — the cross-product identity formula both products already share (L&O's `manifestDigest`, byte-identical), never the importer's choice | `import_content_mismatch` |
| Staged → previewed | The preview record binds the staged identity (§3) | `publication_preview_mismatch` |
| Previewed → approved | The approval binds the same identity (§5) | `publication_snapshot_mismatch` |

**The import mutates nothing.** No re-writing, no re-generation, no
"improvement" between delivery and staging: bytes the delivery never
carried cannot ride the import into the staged set (an addition is a
mutation, exactly like a deletion), and a staged record claiming another
version's digest for these bytes is a binding violation, refused like a
tampered file. L&O's own staging holds the same line from the other side —
`readZip` re-hashes every file on every read, and `retainZip` re-verifies
the draft before promoting it — so both products re-verify the preservation
this contract freezes, neither trusting the other's arithmetic.

The manual door has no delivered manifest to verify against — its
authority is the owner's own hands — so its preservation chain starts at
staging: the preview and the approval still bind the staged identity, and
the acceptance line (imported bytes match approved preview) holds on the
fallback door exactly as on the automated one.

## 3. The private preview

The imported site is shown to the owner **privately, before anything
publishes**. L&O's shipped preview is the grounding: a sealed preview
ticket under its own per-origin AAD (`website-zip-preview:<origin>`), served
from a preview host its own configuration refuses to let equal or sit
under the onboarding host, short-lived, in one of two stages — `draft` or
`approved`, the stages its own `verifyZipPreview` freezes.

This contract's teeth are three:

1. **The preview is a gate, not a decoration.** The publication gate
   refuses without a preview record (`publication_without_preview`): the
   owner saw nothing, so nothing publishes — G6's question (*did the
   customer authorize publication?*) presumes the customer saw what they
   authorized.
2. **The preview is a binding, not a gesture.** A preview record that
   binds other bytes than the staged identity refused
   `publication_preview_mismatch`: the owner never saw what publication
   would put live. This is the acceptance line — imported bytes match
   approved preview — enforced at the link it lives on.
3. **The preview is private by construction.** The frozen preview shape
   carries a stage from L&O's own two and a content identity, nothing
   else: a stage named `public` is not a stage this contract knows
   (malformed), and a `visibility` field cannot even enter the shape
   (overreach). Nothing in this journey is public before G6.

## 4. Separate provider OAuth

The owner connects their **own** GitHub and Cloudflare accounts by
explicit OAuth at L&O, on L&O's own origin, into L&O's own session store —
and the word "separate" has teeth:

- **Nothing in the handoff carries an account grant.** The exchange's
  sealed shapes have no account fields ([claim
  exchange](VERSIONED-CLAIM-EXCHANGE.md) §2's allowlists), the
  delivery hands over bytes and never a grant (its §5's anti-grant tooth),
  and this contract's import shapes have none either — a provider
  account, credential or repository id riding any shape refuses as
  overreach before any value is read.
- **The publication gate requires both connections.** `github` for the
  repository, `cloudflare` for the deployment; either unconnected — or no
  connection record at all — refuses `publication_without_oauth`. There is
  no automatic account access to fall back on: absence refuses, exactly
  like a refusal.
- **The connections shape carries facts, never secrets.** Two booleans —
  the fact that the owner's own OAuth connected each account. A token or
  credential cannot even enter the shape; the owner's credentials live in
  L&O's own session store and nowhere else.

Disconnecting fences the launch and requires a fresh approval — L&O's own
`needs_reauthorization` behavior, its code's to keep. No exchange, import,
delivery or preview can supply, imply or substitute a provider connection:
the milestone's "separate" is the boundary this section freezes.

## 5. Explicit publication approval

Publication happens only at L&O's own gate **G6**, by the owner's explicit
approval — the lifecycle's own row, the milestone's own word. The frozen
approval record carries the content identity the owner approved, marked
`approved: true`; who the approver was, on which session, through which
accounts, lives in L&O's own tables ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
step 5's own boundary), never in this rehearsal shape.

The teeth:

1. **No approval record, no publication** (`publication_without_approval`)
   — and an unmarked record reads exactly like a missing one: fail closed,
   never an error to route around.
2. **The approval binds the previewed content** — an approval of other
   bytes than the staged, previewed identity refuses
   `publication_snapshot_mismatch`. L&O's own message for the same tooth:
   your site changed since you reviewed it; review it again. The owner
   approves what they saw, or nothing.
3. **The approval is the only root of publication.** Preview and
   connections authorize nothing by themselves; the guard order is the
   journey's order — imported, then previewed, then connected, then
   approved — and the first missing act is the refusal that fires.

A re-approval after a failed deployment walks the same gate with a fresh
explicit act — the approved-stage preview and a new approval, L&O's own
re-approval flow. Nothing runs again until the owner approves again.

## 6. No automatic repo creation, deployment or account access

The milestone's sentence, enforced structurally in three teeth:

1. **No frozen shape can name a target.** The publication attempt's
   allowlist is four slots and no field anywhere in this contract's shapes
   can carry a repository, an account, a deploy or hosting target — the
   check refuses any url-, channel-, repository- or account-shaped field
   in every frozen allowlist, checked rather than assumed. Publication
   aims itself at the owner's own connected accounts inside L&O's launch
   job, after the approval, and nothing riding these shapes can redirect
   it.
2. **An invented grant refuses its own code.** A repository name, provider
   credentials, a deploy target or a publish authorization riding any
   shape refuses `import_attempt_overprivileged` or
   `publication_attempt_overprivileged` — the gates this contract freezes
   cannot even *claim* authority they must never have, the same anti-grant
   discipline the exchange's delivery envelope already carries.
3. **The gates are untouched.** The exchange authorized a delivery only,
   never a deployment ([claim exchange](VERSIONED-CLAIM-EXCHANGE.md) §8);
   the import stages bytes; the preview shows them; the approval is the
   owner's; and the repository creation and the deployment are L&O's own
   launch job on the owner's own connected accounts, at L&O, after G6 —
   never by Lead Engine, never by the exchange, never automatically.
   Lead Engine never sees or holds L&O credentials ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
   step 5's own line).

## 7. The manual fallback

"ZIP download/manual upload remains fallback if automated handoff is
unavailable" — the milestone's line, already frozen into the [direct
download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) contract's offer: whenever the
automated handoff is down or not integrated, the fallback note names the
manual upload path. This contract freezes what that note promises: **the
fallback is the same door, never a lesser one.** The owner's downloaded ZIP
uploads by hand into the same existing security path, passes the same
limits and the same `isSitePath` rules, stages through the same staging,
previews through the same private preview, and publishes through the same
G6 — with the one difference the door names: no delivered manifest, because
the fallback's authority is the owner's own hands.

The canonical manual case in the fixture stages the direct-download
contract's own delivered ZIP — the same frozen file set the exchange
delivered (one file set, every consumer) — and the manual-door publication
case completes the journey with **no purchase anywhere in the shape**: the
milestone's acceptance line, "an independent customer can complete a free
launch with no purchase once the L&O gate is satisfied," rehearsed offline
end to end.

## 8. What this contract does not define

| Topic | Owned by |
|---|---|
| The exchange, its routes, its consumption, its retry-safety | [versioned claim exchange](VERSIONED-CLAIM-EXCHANGE.md) |
| The owner-facing ticket, its presentation, its single use at L&O | [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) §4 |
| The ZIP shape, limits, the importer's own validity table and errors | [handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md); L&O's `onboarding/website-zip.mjs` and its own tests |
| The direct download, the offer modes, the fallback note requirement | [direct download](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) |
| The stored bytes, the digests, the identity formula | [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md); [artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) |
| The claim states and their owners | [handoff §5](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) |
| The verification behind the claim, the claimant identity | [owner verification](OWNER-VERIFICATION-AND-CLAIM-BINDING.md) |
| L&O's internal artifact ids, origin split, preview worker, session store, launch job mechanics, repo and Pages provisioning | L&O's own code and contracts, in the `launch-and-own` repository |
| G6's approver identity and approval-record persistence | [lifecycle](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) G6; L&O |
| The lifecycle events vocabulary and this journey's event mapping | M4 events workstream (open point 5) |

## 9. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **L&O's own confirmation that a consumed exchange delivery enters
   `extractWebsiteZip` exactly as a manual upload does** — no pre-staged,
   pre-trusted import lane in the bridge flow. This contract asserts it
   and the offline gate enforces its shape; L&O's sign-off confirms the
   shipped code keeps it.
2. **The preview stages' vocabulary** — `draft` | `approved` are L&O's
   own two today; a third stage is L&O's change and requires this
   contract's re-freeze.
3. **Whether the staged rehearsal should carry L&O's internal artifact id
   alongside the content identity** — today the frozen shapes bind content
   only (`bundle_sha256`), minimize-data; L&O's internal uuid stays its
   own.
4. **The re-authorization fencing vocabulary** — L&O's
   `needs_reauthorization` behavior is its own; whether this contract
   freezes a refusal code for the disconnected-then-reconnected journey or
   leaves it to L&O's own tables is L&O's call.
5. **The journey's event mapping** — the M4 events workstream's proposed
   `site.imported` at the staged import, `launch.approved` at the explicit
   approval, `site.published` at the launch job's completion; confirm the
   mapping when that set is frozen.
6. **Preview ticket lifetime and re-show behavior at L&O** — the sealed
   preview ticket's short lifetime is L&O's own; whether this contract
   needs a vocabulary for an expired-preview re-show is L&O's call, and any
   addition is a `schema_version` bump.

## 10. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/lo-import-check.mjs`. A fixture change fails the check until the
  pin is updated deliberately (AGENTS.md freeze policy; never re-freeze to
  make an unexplained failure green — include the full fixture diff in the
  pull request).
- The fixture is fictional. The canonical exchange-door attempt stages the
  claim-exchange fixture's own canonical delivery (its delivered manifest
  is the frozen manifest's own, field for field, and its file set is that
  manifest's own files); the canonical manual attempt stages the
  direct-download contract's own delivered ZIP — the same frozen file set;
  the staged records, previews, connections and approval bind the frozen
  manifest's own identity. The mutated cases' digests, the
  out-of-vocabulary doors and validators, and every refusal case are
  invented rehearsal data. Every case is marked `seed_story` (values
  cross-read from a frozen fixture) or `hypothetical` (invented scenario
  data), and the check requires the marking.
- The check requires every frozen refusal code, both import doors and both
  preview stages to be rehearsed — no dead vocabulary can accrete — and it
  replays every table twice, requiring byte-identical output. It
  cross-reads the frozen manifest, the handoff fixture's ticket and the
  claim-exchange fixture's canonical delivery; it requires the manifest
  and file-entry allowlists to still equal the frozen manifest's own field
  sets, in its own order, and the claim-exchange module's own — one
  manifest shape, every contract; and it asserts the owning documents
  still carry their boundary lines: the handoff contract's
  owner-authorizes, publication-gate and no-credentials lines, the
  claim-exchange contract's no-deployment line and its deferral of this
  workstream, the direct-download contract's manual-fallback line and the
  import path it names, the lifecycle's G6 question, the ownership
  boundaries' no-ownership-loss line, and ADR 0003's optional L&O import.
- The module surface is verified pure: no imports at all, and no fetch-,
  provisioning- or deployment-shaped export — the two gate functions
  decide what may happen next over plain records; the module structurally
  cannot move a byte, connect an account or publish anything.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list, landed
  with this contract.

## References

- [Versioned claim exchange](VERSIONED-CLAIM-EXCHANGE.md) — the consumed
  exchange whose delivery the automated door stages; the no-deployment
  line and the deferral that named this workstream
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — the
  ZIP shape the security path enforces; §4 step 5's journey order; the
  ticket's single use the import never shares
- [Direct ZIP download, rights and ownership portability](DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md)
  — the delivered ZIP the manual door uploads; the offer whose
  unavailable mode is this contract's fallback
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the
  delivered manifest's own shape; "one file set, three consumers," of
  which this import is the provider one
- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) — the
  stored bytes and the identity formula both products share
- [Owner verification and claim binding](OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
  — the authorization behind the claim this journey completes
- [Claim CTA and tier offers](CLAIM-CTA-AND-TIER-OFFERS.md) — the optional
  `lo_handoff` step whose offer opens the automated door
- [Origin separation and serve sandbox](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
  — the authenticated origins on the Lead Engine side of the boundary
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md) — "no
  ownership loss," the line the fallback and the retry rules keep
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; G6 is the publication gate this contract
  rehearses; G7 evidences the deployment
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the "optional L&O
  import or independent deployment" line this journey is the L&O half of
- [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md) —
  versioned contracts, workspace-scoped from day one
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures only;
  never publish, deploy or change an external account
