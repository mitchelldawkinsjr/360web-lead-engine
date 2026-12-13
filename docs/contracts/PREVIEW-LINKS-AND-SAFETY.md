# Preview links and safety contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §7 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the first M3 bullet: **how a prospect receives a
preview link, how that link dies, and what the preview origin must
inject — and may never add — when it serves.** Opaque high-entropy
per-prospect links, expiry and revocation, no searchable directory,
noindex/noarchive and cache controls, the unofficial marking of
unsolicited concepts, and no active business forms, payments, or
misleading impersonation. It is the workstream the storage contract named
when it deferred "preview link format/expiry/revocation… including byte
re-verification on serve" (its §5 and open point 4) and the approval
contract named when it deferred "preview link format, expiry and
serve-time byte re-verification" (its §6).

The boundaries are already frozen elsewhere and are **not restated** here:

- the **stored versions and the single-bytes guarantee** —
  [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) §5
  keeps the preview and the ZIP the same validated files; this contract
  adds only the link record and the serve-time resolution that
  re-verifies those bytes per request.
- the **human G3 gate and the outreach-eligibility derivation** —
  [generation approval](GENERATION-APPROVAL.md) §4: a link may only be
  issued on an eligible version, and serving re-derives eligibility, so
  a G3 revoke after issuance kills the link without touching it.
- **suppression** — [public contact verification and
  suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) and the
  [lead store](LEAD-STORE-AND-LIFECYCLE.md); resolution reads it at serve
  and fails closed (§4), so an opt-out takes effect on the next request.
- **delivered bytes and the no-baked-chrome rule** —
  [portable site export](PORTABLE-SITE-EXPORT.md) §2 (`preview_chrome`):
  everything this contract adds is injected at serve time and never
  stored under `files/` or inside `bundle.zip`.
- **origin isolation, CSP, sandboxing, and the claim chrome** — the M3
  origin-separation workstream; this contract freezes what the preview
  origin says, not the sandbox it runs in.
- **engagement events, bot filtering, and "a visit is never confirmed
  identity"** — the M3 activity events workstream; this contract
  contributes only that every resolution refusal answers identically
  (§4), so a visit carries no signal about why a token died.

The frozen fixture
[`tests/fixtures/preview/preview-links.json`](../../tests/fixtures/preview/preview-links.json)
is rehearsed offline by `node tests/preview-links-check.mjs` against the
rules in [`src/preview/preview-link-rules.mjs`](../../src/preview/preview-link-rules.mjs).
The check replays the frozen issuance and revocation log over the
storage contract's own frozen versions
([`tests/fixtures/artifacts/`](../../tests/fixtures/artifacts/)) and
requires the replay to reproduce every stored link record exactly, and
a serve to re-verify the served file's hash against that fixture's own
manifest — so this contract, the storage contract, and the approval
contract cannot drift apart silently. A green rehearsal says nothing
about a live preview origin, R2, a real prospect, a sent link, or a real
browser; per-site evidence is G3's job.

## 1. One opaque link per prospect

| Rule | Value | Why |
|---|---|---|
| URL shape | `https://{preview-host}/p/{token}` — nothing else in the path, no query string | one route to resolve; every other path is the §4 safe failure |
| Token | ≥ 128 bits of CSPRNG entropy, URL-safe unpadded charset `[A-Za-z0-9_-]`, 22–64 chars (base64url of ≥ 16 bytes is 22) | the guessing space is ≥ 2¹²⁸; with no directory (below) scanning is the only attack, and §4 makes scanning useless |
| Opacity | the token never encodes `workspace_id`, `lead_ref`, `artifact_id`, lineage, dates, or counters; an issuance whose token contains an internal identifier or a ≥ 4-letter word of the business name or city is refused (`derived_token`) | a token that names what it points at is a directory entry, not a secret. A refused token is re-rolled, never weakened |
| Per prospect | at most one live (unrevoked, unexpired) link per `workspace_id` + `lead_ref`; a reissue must name the live link's `token_sha256` in `supersedes` (`live_link_exists` / `unknown_supersedes` otherwise), and the superseded link is revoked at the same instant | one prospect, one current concept; rotation and revocation are explicit, never silent |
| Token storage | only `token_sha256` persists; the cleartext token exists in the issued URL and nowhere else | a leaked link table is a list of dead hashes, not live URLs |
| No directory | the origin exposes exactly three response shapes: `/robots.txt` (§5, disallow-all), `/p/{token}` (§4), and the §4 safe failure for everything else — no index, listing, sitemap, search, feed, or enumeration route exists | nothing can be listed because nothing enumerable exists; unknown and dead URLs answer identically (§4) |

The CSPRNG itself is a serve-time property an offline check cannot
observe; the guards above refuse every guessable spelling a generator
could produce instead, and the implementation is reviewed at G1 like
the human-reviewer rules of the approval contract.

**Serve-time URL note (M4 wiring, pending contract review).** The issued
link stays `/p/{token}`. The `apps/preview` serve answers a GET or HEAD of
it with a `308` to `/p/{token}/` and serves the entry document there, so the
page's relative references resolve under the token (`<base>` is impossible
because the CSP sets `base-uri 'none'`). The redirect is decided before any
lookup, so live, dead and unknown tokens answer it the same way, and the
refusals below are unchanged at the destination. Manifest files are served
at `/p/{token}/<path>` per [origin separation §3](ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md),
and every served HTML page carries the §5 chrome.

## 2. The link record

Every issued link is a durable record, append-only like the approval
contract's decisions: a correction is a new record, never an edit.

| Field | Rule |
|---|---|
| `schema_version` / `kind` | `1` / `preview-link-record` |
| `workspace_id` / `lead_ref` | the prospect; the record never crosses workspaces |
| `artifact_id` | the frozen version the link pins — the lineage's outreach-eligible version at issue |
| `token_sha256` | hex64 lookup key (§1: cleartext never persists) |
| `issued_at` / `expires_at` | expiry; `expires_at` is a valid instant after `issued_at`, at most the frozen TTL (30 days) beyond it (`invalid_expiry` / `ttl_exceeds_max`) |
| `supersedes` | the superseded link's `token_sha256`, or `null` |
| `revoked_at` / `revoked_by` / `revoke_reason` | `null` until revoked. A revocation carries a valid instant, a non-empty identity, and a reason — the same auditable-record discipline as a G3 decision. The supersession flow names itself (`preview-link-issuance`, reason `superseded by <token_sha256>`); an explicit kill names the human or operator who decided. Revocation is the safe direction — it only removes access — so automation may supersede, but never issue (§3 guard 5 keeps the human gate upstream) |

- **No contact or eligibility fields.** A link record carries no
  recipient, channel, or contactability marker; eligibility is derived
  at serve (§4), mirroring the storage and approval contracts'
  no-contact-fields rule.
- **Where records persist is an open point (§7)** — the D1 mirror or an
  R2 prefix would amend the storage contract's layout, which this
  workstream does not own.

## 3. Issuance and supersession (executable form)

Guards apply in this order; the first refusal wins, and the refusal
codes are the frozen vocabulary (`src/preview/preview-link-rules.mjs`):

1. token outside the `[A-Za-z0-9_-]{22,64}` shape → `malformed_token`
2. token contains an internal identifier or name/city fragment → `derived_token`
3. `expires_at` missing, invalid, or at/before `issued_at` → `invalid_expiry`
4. `expires_at` beyond the frozen 30-day TTL → `ttl_exceeds_max`
5. version not outreach-eligible (approved + QA pass — the approval
   contract §4 derivation mirrored, nothing looser) → `version_not_eligible`
   — **rejected output can never get a live link by construction**
6. a live link exists and the record does not name it → `live_link_exists`
7. `supersedes` does not name the prospect's live link → `unknown_supersedes`

Outcomes:

- A surviving issuance creates the §2 record and pins exactly one
  frozen version.
- A superseding issuance revokes the named link at its own `issued_at`
  with `revoked_by` `preview-link-issuance` and reason
  `superseded by <new token_sha256>`.
- An explicit revocation — an owner objection, an operator decision —
  kills a live link the same way; revoking an unknown link is refused
  `unknown_token`, re-revoking a revoked one `link_revoked`. Expiry frees
  the prospect without any record: a second link may issue once the
  first has expired, no supersession needed.
- Issuance is mechanical, not a gate: the human gates are G3 (which made
  the version eligible) and G4 (which approves the outreach that carries
  the URL). What the outreach email says is the outreach workstream's,
  not this contract's.

## 4. Resolution — fail closed, and indistinguishable

A GET or HEAD of `/p/{token}` resolves **iff every guard passes**. The
origin projects the stored link, the pinned version's stored
approval/QA state, the lead's suppression, and the served file's
SHA-256 against the manifest's; the module owns only the decision.
Guards in this order:

1. method outside GET/HEAD → `method_not_handled` — the origin serves
   static files only: no form handler, no checkout, no payment path
   exists to probe (§5 is the content half of this rule)
2. token outside the frozen shape → `malformed_token`
3. no stored record for `sha256(token)` → `unknown_token`
4. `revoked_at` present → `link_revoked` (revocation binds before expiry)
5. `now ≥ expires_at` → `link_expired`
6. version not outreach-eligible → `version_not_eligible` — a G3 revoke
   recorded after issuance, or a stored-state invariant violation; both
   die here, fail closed
7. suppressed → `lead_suppressed` — read at serve, never cached on the
   link, so an opt-out takes effect on the next request without touching
   any record
8. served file's hash ≠ the manifest's → `hash_mismatch` — the
   serve-time byte re-verification the storage contract §5 deferred
   here: unverified bytes are never served, whatever the reason

**Indistinguishable failure.** Every refusal — expired, revoked,
unknown, malformed, suppressed, ineligible, unverified — answers with
the one frozen safe failure: HTTP 404, the safe-failure page, the §5
robots and cache headers, no version bytes, no business name, no
redirect, no reason. A scanner learns nothing about which tokens exist
or why a token died; the refusal code lives only in the origin's
internal log, and classifying that log is the events workstream's, not
the link's. **This is the milestone's "revoked previews fail safely"
acceptance line: failing safely means the failure is indistinguishable
from the link never having existed.** It is also the real teeth behind
"no searchable directory" — enumeration returns one answer for every
probe.

A resolved request serves the pinned version's `files/<path>` verbatim,
wrapped with the §5 chrome, and nothing else: preview = ZIP = export
bytes ([storage §5](ARTIFACT-VERSIONS-AND-STORAGE.md)).

## 5. Serve-time chrome: the unofficial marking

Everything in this section is injected by the preview origin at serve
time and never stored under `files/` or inside `bundle.zip`
([storage §5](ARTIFACT-VERSIONS-AND-STORAGE.md)), never baked into the
export ([export §2](PORTABLE-SITE-EXPORT.md) `preview_chrome`). The
canonical bytes live in the rules module so the origin and the offline
check cannot drift.

- **The unofficial banner**, injected as the first content in `<body>`
  of every served HTML page, frozen wording (open point 1):

  > **Concept preview — unofficial.** 360Web Solutions prepared this
  > unsolicited website concept for {business_name}. It is not
  > {business_name}'s website and is not affiliated with or endorsed
  > by {business_name}. Nothing here is for sale; no payment or account
  > is required.

  Rules: it renders visible without any stylesheet (plain markup, which
  is also why nothing may hide it — `banner_hidden`), it is not
  dismissible, it is text-only (`banner_not_text` — a banner that
  carries a form, link, image, or script becomes its own outreach or
  tracking vector), it leads the page (`banner_missing` also fires on a
  banner buried below content), and it must carry the markers
  *unofficial*, *unsolicited*, *not affiliated* (`banner_wording`). An
  unmarked concept preview is the worst failure on this page, so the
  banner checks precede every other content rule.
- **Robots.** `<meta name="robots" content="noindex, noarchive">` in
  every served page's `<head>` **and** `X-Robots-Tag: noindex, noarchive`
  on every response, site and failure alike (`robots_meta_missing`),
  plus `/robots.txt` = disallow-all at the origin root. These are
  best-effort exclusion signals, not the guarantee — the guarantees are
  the unguessable token (§1), the absent directory (§1), and fail-closed
  resolution (§4).
- **Cache controls.** `Cache-Control: private, no-store` on every
  response: expiry and revocation must take effect on the next request,
  and no shared cache or CDN may hold prospect content — or the failure
  page — under a token.
- **No tracking in the chrome.** The chrome is banner + activity
  notice + meta + headers: the activity notice is the [activity
  events contract](PREVIEW-ACTIVITY-EVENTS.md) §5's frozen visible
  disclosure text — the one further text element this chrome carries,
  recorded in both contracts — and beyond it: no scripts, pixels,
  beacons, or fingerprinting of any kind. The only signal a visit
  produces is the origin's own request log, which the events
  workstream owns and the milestone already bounds ("a scanner-like
  GET does not trigger hot-lead status"; "never treat link visit as
  confirmed identity").
- **No active business forms or payments.** The preview origin handles
  only GET/HEAD of static files (`method_not_handled` is the
  enforcement) — it implements no form handler, no checkout, no payment
  path, so none exists to find. Defense-in-depth over the served page:
  no `<form method="post">` (`form_method_post`), no `formaction`
  attribute (`formaction_attribute`), no payment-processor hostname
  from the frozen denylist — paypal.com, stripe.com, venmo.com,
  cash.app, squareup.com (`payment_mechanism`). The site may show a
  business's real services and prices as content; it can never collect
  anything or take a payment.
- **No misleading impersonation.** The banner's not-affiliated
  statement is the structural defense — a page that visibly says it is
  not the business's website cannot masquerade as one — and the origin
  serves only from its own dedicated preview host, never from a
  hostname resembling the business's. Content truthfulness (no invented
  reviews, credentials, or claims) is the facts contract's and G3's,
  not restated here.
- **The safe-failure page** is minimal static HTML — "This preview link
  is not available." — with the robots meta and the same headers; no
  banner (nothing is being previewed), no business name, no further
  links. The link is a plain HTTPS URL that renders on phone and
  desktop in any browser; the failure page keeps that true when the
  link is dead.

## 6. What this contract does not define

| Topic | Owned by |
|---|---|
| Stored versions, R2 layout, ZIP determinism, per-file manifest | [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) |
| The G3 decisions and the eligibility derivation | [generation approval](GENERATION-APPROVAL.md) |
| QA checks and results | [site QA and ZIP safety](SITE-QA-AND-ZIP-SAFETY.md) |
| Delivered-bytes rules; no chrome baked into the export | [portable site export](PORTABLE-SITE-EXPORT.md) |
| Suppression semantics and opt-out handling | [public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md), [lead store](LEAD-STORE-AND-LIFECYCLE.md) |
| Origin isolation, CSP, sandbox, safe asset paths, claim chrome | M3 origin-separation workstream |
| Activity events, scanner/bot filtering, dedupe, visit ≠ identity | M3 activity events workstream |
| Notifications, prioritization, follow-up drafts | M3 notification and outreach workstreams |
| What the outreach email says, and G4 | [lifecycle §3](../architecture/LIFECYCLE-AND-REVIEW-GATES.md), Gmail-draft workstream |

## 7. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. The banner's final wording — the frozen text above is a placeholder
   for the owner's voice — and whether it should carry an opt-out
   contact, which pulls in the suppression workstream.
2. The 30-day TTL: right default, and should it become per-workspace
   configuration at the platform layer (a `schema_version` bump, never a
   per-lead adjustment by the pipeline)?
3. Extra robots directives — `nosnippet`, `noimageindex` — beyond the
   frozen `noindex, noarchive`?
4. The payment denylist frozen at five hostnames — sufficient, and who
   extends it?
5. Where link records persist: the D1 mirror (platform workstream) or
   an R2 prefix amending the storage contract's layout?
6. Should a completed claim auto-revoke the outreach link (the claim's
   own lifecycle owns delivery; today revocation stays explicit)?

## 8. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/preview-links-check.mjs`. A fixture change fails the check until
  the pin is updated deliberately (AGENTS.md freeze policy; never
  re-freeze to make an unexplained failure green — include the full
  fixture diff in the pull request).
- The fixture is fictional. The lead, workspace and pinned versions are
  the storage contract's frozen fixture's own
  (`mi:green ridge landscaping:cedar park`), so replaying the issuance
  log reproduces that contract's stored link outcomes exactly, and a
  serve re-verifies against that fixture's own manifest hash; the
  reviewer is a fictional human; the tokens are rehearsal constants,
  never production CSPRNG output.
- Refusal cases carry only the shape needed to fire one rule each; the
  check requires every frozen refusal code to be rehearsed, so no dead
  vocabulary can accrete.
- Wiring the check into the CI job list is a separate change to
  `.github/workflows/validate.yml` (AGENTS.md commands list), not part of
  this contract.

## References

- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) —
  its §5 deferral and open point 4 are answered here; the single-bytes
  guarantee this contract re-verifies at serve
- [Generation approval](GENERATION-APPROVAL.md) — its §6 deferral is
  answered here; the eligibility derivation this contract mirrors at
  issue and at serve
- [Portable site export](PORTABLE-SITE-EXPORT.md) — `preview_chrome`:
  the chrome this contract defines is the serve-time half the export
  refused to bake in
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the opt-out that §4's `lead_suppressed` guard answers at serve
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G3 made the version eligible, G4 approves what carries the URL out
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the free claim
  the banner's "no payment or account is required" states on the page
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) —
  why a link is issued only after a human gate, and why revocation — the
  safe direction — is the only mechanical link change
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — no contract in
  code before it is documented
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only, never contact, never publish
