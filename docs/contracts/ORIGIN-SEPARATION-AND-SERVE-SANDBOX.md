# Origin separation and serve sandbox contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §8 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the second M3 bullet: **the untrusted website
origin is a different origin from the authenticated admin/API/claim
controls, and what each origin may do — sandbox, CSP, safe asset paths,
restricted network capabilities, and no shared auth cookies or secrets —
with preview and claim chrome served separately so exported files carry
no outreach tracking.** It is the workstream the preview links contract
named when it deferred "origin isolation, CSP, sandboxing, and the claim
chrome" (its §5 and not-covered table), and the structural reason the
storage contract's rule could stay absolute (its §5): chrome is
serve-time on disjoint origins, so no delivered byte ever needs to carry
it.

The boundaries already frozen elsewhere are **not restated** here:

- **what the preview origin says** — banner wording, robots meta, cache
  headers, the one safe failure —
  [preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) §5; this
  contract freezes only the sandbox that origin runs in.
- **resolution guards and the indistinguishable failure** — preview
  links §4: every refusal below feeds the same one safe failure; no new
  failure page exists to fingerprint.
- **stored versions, the R2 layout, the single-bytes guarantee** —
  [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md);
  the asset-path rules below gate exactly that contract's manifest.
- **delivered-content rules** — relative references only, no network
  APIs, complete pages —
  [portable site export](PORTABLE-SITE-EXPORT.md); the CSP below is the
  serve-side backstop over those bytes, not a second content rule.
- **claim ticket mechanics and lifecycle** —
  [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) §4.
- **the claim entry link format, owner verification steps, tier choice
  records** — the claims workstream (G5); this contract freezes only
  which origin serves them.
- **activity events, bot filtering, "a visit is never identity"** — the
  M3 events workstream; both chromes carry no tracking, and each
  origin's request log is the only signal a visit produces.
- **the authenticated origins' own hardening** — platform workstream;
  this contract binds them only where they meet the untrusted origin or
  the cookie jar.

The frozen fixture
[`tests/fixtures/origin/origin-separation.json`](../../tests/fixtures/origin/origin-separation.json)
is rehearsed offline by `node tests/origin-separation-check.mjs`
against the rules in
[`src/origin/origin-separation-rules.mjs`](../../src/origin/origin-separation-rules.mjs).
The check cross-reads the artifact storage contract's frozen versions
([`tests/fixtures/artifacts/`](../../tests/fixtures/artifacts/)) for the
servable asset paths and the resolution projection, the preview links
contract's frozen link log
([`tests/fixtures/preview/preview-links.json`](../../tests/fixtures/preview/preview-links.json))
for the link half of that projection, and the preview rules module for
the robots and cache headers and the banner anchor this contract
composes with and never restates. A green rehearsal says nothing about a
live origin, a deployment, a real browser, or a real handoff; per-deploy
evidence is G7's job.

## 1. Two trust classes, three origins

Fictional fixture hosts (production naming is open point 1; the class
rules are the freeze, not the hostnames):

| Origin (fixture) | Trust class | Serves | Accepts |
|---|---|---|---|
| `previews.360web-lead-engine.example.invalid` | untrusted | the preview links contract's three response shapes only: `/robots.txt`, `/p/{token}` (site bytes wrapped in preview chrome), and the one safe failure | nothing — no session, no cookie, no form, no claim control |
| `claim.360web-lead-engine.example.invalid` | authenticated | the claim chrome: owner verification, tier choice, the free ZIP download, the Launch & Own ticket presentation ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)) | the owner-claim session |
| `app.360web-lead-engine.example.invalid` | authenticated | the operator console, the `/v1` module APIs, and the n8n ingestion endpoint ([ingestion contract](N8N-INGESTION-AND-CUTOVER.md)) | the operator session |

1. **Different hosts, always.** The untrusted origin never shares a
   host — nor a port-variant alias of one — with any authenticated
   origin. Authenticated session cookies are Host-only (§5), so no
   cookie scope can span them anyway; the host split is the belt to
   that brace.
2. **No origin serves another's routes.** A claim route on the preview
   host does not exist — the request gets the preview contract's
   indistinguishable safe failure like any unknown path
   ([preview §1](PREVIEW-LINKS-AND-SAFETY.md)). Site chrome never
   renders on the admin/API origin either: operators review concept
   previews at the preview origin, like anyone holding the link, or in
   the QA screenshots.
3. **Trust classes never merge.** The untrusted origin is the V2
   deployment shape's separate serving box — the one split
   [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md)
   already allows where failure isolation earns its keep: it is
   stateless, cookie-free, static-only, and holds none of the
   authenticated origins' logic. It may share a repository and contract
   versions with the control plane; it never shares a runtime surface,
   a cookie, or a secret with it.

## 2. The untrusted origin's capabilities

Restricted by construction; anything not named here does not exist:

| Direction | May | Never |
|---|---|---|
| Ingress | GET and HEAD of the three routes above ([preview §1](PREVIEW-LINKS-AND-SAFETY.md)) | any other method, any form handler, any session, any checkout — the preview contract's `method_not_handled` is the resolution-side half; this table is the origin-side half |
| Egress | read-only fetches of frozen version prefixes from the artifact store | a route to the control-plane API, external providers, the public internet, or any email path — a compromised origin can only ever leak bytes it was already serving |
| Writes | none, anywhere | revocation, expiry, G3 state, and suppression all arrive through the projection below; the origin never records a decision |

**The resolution projection.** The only lead data the untrusted origin
holds is a one-way, read-only projection of exactly what the preview
contract's resolution guards read (§4 there):

| Section | Fields | Why |
|---|---|---|
| `link` | `workspace_id`, `lead_ref`, `artifact_id`, `token_sha256`, `issued_at`, `expires_at`, `revoked_at` | the token lookup and guards 3–5; `revoked_by` and `revoke_reason` stay behind — the origin needs *whether* a link died, never *who* or *why* |
| `version` | `approval_state`, `qa_result` | the outreach-eligibility derivation's inputs (guard 6) |
| `lead` | `suppressed` | the boolean only (guard 7); the suppression *reason* never crosses |
| `files` | `path`, `sha256` | the servable set and the serve-time hash re-verification input (guard 8) |

A projection carrying any field beyond this table is refused
(`projection_overprivileged`): contact channels, suppression reasons,
revocation identities, claim ticket fields, cost figures, evidence rows
— none of them ever reach the untrusted origin. The projection is
one-way (control plane → untrusted origin) and **current at read time**:
expiry, revocation, a G3 revoke, and an opt-out take effect on the next
request ([preview §4](PREVIEW-LINKS-AND-SAFETY.md)), so whatever
mechanism carries it may not lag the store (open point 3).

The runtime halves — egress rules, the read-only credential scope, the
projection transport — are serve-time properties an offline check cannot
observe, exactly like the preview contract's CSPRNG: the guards above
refuse every over-shaped projection a pipeline could push instead, and
the deployment is reviewed at G1 with per-deploy evidence at G7.

## 3. Safe asset paths

Within a resolved link serve, the untrusted origin serves exactly the
pinned version's manifest `files[]` set and nothing else:

| Rule | Refusal (internal log only) |
|---|---|
| one percent-decode; an undecodable path (`index%zz.html`) | `malformed_path` |
| decoded path absolute (`/…`), backslashed (`..\x`), a `..` segment (`%2e%2e/…`), or control bytes | `unsafe_path` |
| decoded path not byte-equal to a manifest entry — unlisted files, case variants (`INDEX.HTML`), double-encoded shapes (`%252e…`), and the internal records (`manifest.json`, `generation.json`, `asset-licenses.json`, `bundle.zip`, which live beside `files/`, never inside it) | `path_not_in_manifest` |

The internal records are refused by the same gate rather than a special
one: they are not manifest entries, so no second rule exists to get
wrong. Every refusal answers with the preview contract's one safe
failure — the origin's log records the code, the response never does.
The served file's hash is then re-verified against the manifest
([preview §4](PREVIEW-LINKS-AND-SAFETY.md) guard 8): unlisted paths are
never fetched, and fetched paths are never served unverified.

## 4. Serve sandbox and CSP

Frozen byte-for-byte in the rules module; every response the untrusted
origin sends — site pages and safe failures alike — carries the set, and
a CSP that is not byte-equal the frozen one is refused
(`sandbox_csp_missing`):

| CSP directive | Value | Why |
|---|---|---|
| `default-src` | `'none'` | everything starts refused; the export contract's no-external-reference rule is the content half, this is the serve half |
| `img-src` / `media-src` | `'self'` | a compliant export keeps its images and media in the file set |
| `style-src` | `'self' 'unsafe-inline'` | delivered pages may carry inline styles ([export §3](PORTABLE-SITE-EXPORT.md) scans them); styles cannot execute code, and external style fetches stay blocked |
| `script-src` | `'self'` | delivered enhancement JS ships as files — the frozen export fixture does — and inline scripts are refused; the origin adds no script of its own |
| `manifest-src` | `'self'` | `webmanifest` is an allowed content type ([handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)) |
| `connect-src` | `'none'` | the browser-level network kill: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon` can reach nothing — tracking included |
| `worker-src` | `'none'` | no worker contexts |
| `form-action` | `'none'` | no submission target exists; the origin handles no POST |
| `frame-ancestors` | `'none'` | nobody embeds a prospect's concept page |
| `base-uri` | `'none'` | no `<base>` injection |
| `sandbox` | `allow-scripts` | **the sandbox**: the served page runs in an opaque origin — no same-origin access, so `document.cookie` and storage are unavailable even to delivered JS — with forms, modals, popups, plugins, and top navigation blocked; only scripts stay allowed so a compliant export's enhancement JS runs |

| Header | Value | Why |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | no MIME confusion on served bytes |
| `Referrer-Policy` | `no-referrer` | the token URL never leaks to any external navigation |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()` | the untrusted origin uses no powerful browser features; `payment=()` restates "no payments" at the platform layer |
| `X-Robots-Tag`, `Cache-Control` | owned by the preview contract's serve headers | imported by the rules module, never restated, so the two header sets cannot drift |

The full response header set is the composition of this table's three
headers with the preview contract's `SERVE_HEADERS`; the rules module
imports the latter, and the check requires the passing rehearsal to
carry the composed set exactly.

## 5. Cookies and secrets

| Rule | Enforcement |
|---|---|
| the untrusted origin sets no cookie and accepts none | any `Set-Cookie` on any preview-origin response — served page or safe failure — is refused `cookie_on_untrusted_origin`; the CSP `sandbox`'s opaque origin strips same-origin cookie access as defense-in-depth beneath it |
| authenticated cookies are Host-only | any `Domain` attribute is refused `cookie_not_host_only` — a domain-scoped cookie is the one shape that can span hosts, so it never exists |
| `Secure` and `HttpOnly`, always | `cookie_not_secure` / `cookie_not_http_only` |
| SameSite frozen per session kind | operator session `Strict` (the console is never entered cross-site); owner-claim session `Lax` — the claimer may return from the Launch & Own handoff redirect on a top-level GET ([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)); anything else `cookie_samesite_mismatch` |
| session kinds never cross | an operator session on a claim route, an owner-claim session on an admin/API route, and any session at all on the preview origin are refused `session_wrong_origin`; the kinds use distinct cookie names and distinct validation keys, so a leaked cookie of one kind is inert on the other origin |
| no secret serves two origins | the untrusted origin holds exactly the §2 projection plus one read-only artifact-store credential; session signing keys, the L&O shared ticket key, provider and Gmail credentials, and the ingestion endpoint's credentials never project to it, and no credential value is valid on two origins |

The L&O handoff crosses origins by sealed ticket, never by cookie
([handoff §4](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)); the authenticated
origins' own session infrastructure beyond these boundary rules is the
platform workstream's.

## 6. Preview and claim chrome, served separately

Two chrome sets, two origins, never one:

- **Preview chrome** — the unofficial banner, robots meta, and the
  preview contract's headers — wraps rendered concept pages, and is
  served **only by the untrusted origin**.
- **Claim chrome** — owner verification, tier choice, the free ZIP
  download, the L&O ticket presentation — is served **only by the
  authenticated claim origin**, under the owner-claim session.

Frozen rules:

1. **Disjoint by anchor.** The preview chrome is anchored
   `unofficial-preview-banner` (owned by the preview rules module);
   claim chrome is anchored `claim-portal-chrome` (this contract). The
   preview banner's anchor id inside claim chrome, the claim anchor
   inside preview chrome, claim chrome served by the preview origin,
   or preview chrome served by an authenticated origin all refuse
   `chrome_crossed_origins`. The claim chrome's wording is the claims
   workstream's (G5); only its anchor and its separation are frozen
   here.
2. **No claim control on the untrusted origin.** The preview origin
   implements no claim route, no POST, no session — a request shape
   carrying claim controls is refused `claim_control_on_untrusted_origin`,
   and nothing answerable exists to find. The banner stays text-only
   ([preview §5](PREVIEW-LINKS-AND-SAFETY.md) `banner_not_text`), so
   not even a claim link can ride it.
3. **Independent lifetimes.** A preview link's death — expiry,
   revocation, supersession — never touches the claim path, and the
   claim flow never depends on a live preview link: a prospect-origin
   outage cannot stall an owner mid-claim, and a revoked concept cannot
   revoke a claimed site.
4. **The claim origin never renders site bytes.** The free claim
   delivers the stored `bundle.zip` as a download
   ([ADR 0003](../adr/0003-website-first-free-claim.md)); the owner has
   already seen the preview. No second chrome ever wraps site pages,
   so no second wrapper exists to leak or forget.
5. **No tracking in either chrome.** Scripts, pixels, beacons, and
   outreach parameters are refused `tracking_in_chrome` in both chromes
   and in every serve header; each origin's request log is the only
   signal, and classifying it is the events workstream's
   ([M3 events](../architecture/V2-ARCHITECTURE.md)).
6. **Exported files stay clean by construction.** The delivered bytes
   never need a claim URL baked in — the owner reaches the claim flow
   through the handoff path, and an absolute claim URL inside a
   delivered file would already be rejected by the export contract
   ([export §3](PORTABLE-SITE-EXPORT.md)). Both chromes being
   serve-time on disjoint origins is what keeps that rule absolute; the
   stored side is enforced by the storage contract's §5 denylist
   ([storage](ARTIFACT-VERSIONS-AND-STORAGE.md)) and the export
   contract's `preview_chrome` rule, and this contract's check
   cross-scans the frozen delivered fixture for both chrome anchors.

## 7. What this contract does not define

| Topic | Owned by |
|---|---|
| Banner wording, robots meta, cache headers, the safe failure page | [preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) |
| Link issuance, resolution guards, token shape | [preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) |
| Stored versions, manifests, R2 layout, ZIP determinism | [artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) |
| Delivered-content rules (references, JS, SVG, secrets) | [portable site export](PORTABLE-SITE-EXPORT.md) |
| Claim ticket sealing, exchange, lifecycle | [site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) |
| Claim entry link format, owner verification, tier records, claim wording | claims workstream (G5) |
| Operator console/API hardening, ingestion auth, session infrastructure | platform workstream; [n8n ingestion](N8N-INGESTION-AND-CUTOVER.md) |
| Activity events, scanner/bot filtering, dedupe | M3 events workstream |
| Notifications, prioritization, follow-up drafts | M3 notification workstreams |

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. **Host naming.** A dedicated subdomain versus a separate registrable
   domain for the untrusted origin — the latter also keeps the
   operator's brand domain out of unsolicited-preview URLs.
2. **`script-src 'self'` without `'unsafe-inline'`.** Inline scripts
   are refused today; every compliant export ships JS as files. Freeze
   files-only permanently, or pre-agree the wording of any loosening
   (a `schema_version` bump, never a silent relax)?
3. **Projection transport.** Synchronous read-through, a replica with
   propagation-before-acknowledge, or pushed snapshots — any of them,
   provided it never lags the store (§2).
4. **The Permissions-Policy feature set.** Right denylist, right
   syntax for the deployed browsers?
5. **Claim-origin robots.** Claim URLs are owner-facing and unguessable
   — should the claim origin carry its own disallow-all robots (the
   claims workstream's call)?
6. **Session cookie names** (`__Host-` prefix convention) — freeze
   here or with the platform workstream's session infrastructure?

## 9. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/origin-separation-check.mjs`. A fixture change fails the check
  until the pin is updated deliberately (AGENTS.md freeze policy;
  never re-freeze to make an unexplained failure green — include the
  full fixture diff in the pull request).
- The fixture is fictional. The hosts are under `example.invalid`, the
  workspace, lead, and pinned version are the storage contract's own
  frozen fixture (`mi:green ridge landscaping:cedar park`), the link
  projection cross-reads the preview contract's frozen `live-link`
  record, and the servable asset paths are the artifacts fixture's own
  manifest entries. Violation cases carry only the shape needed to fire
  one rule each.
- The check requires every frozen refusal code to be rehearsed, so no
  dead vocabulary can accrete, and it cross-scans the frozen delivered
  files for both chrome anchors so the export-cleanliness side of §6
  cannot drift silently.
- Wiring the check into the CI job list is a change to
  `.github/workflows/validate.yml` and the AGENTS.md commands list,
  landed with this contract.

## References

- [Preview links and safety](PREVIEW-LINKS-AND-SAFETY.md) — its §5
  deferral is answered here; the banner anchor, serve headers, and safe
  failure this contract composes with and never restates
- [Artifact versions and storage](ARTIFACT-VERSIONS-AND-STORAGE.md) —
  its §5 chrome rule is the stored half; the manifest this contract's
  asset paths gate; its §8 open point 2 is where this check's CI wiring
  lands alongside
- [Portable site export](PORTABLE-SITE-EXPORT.md) — `preview_chrome`:
  the no-baked-chrome rule this contract makes structural
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) —
  the sealed-ticket handoff that crosses origins without a cookie
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the opt-out whose boolean is the only suppression datum that
  reaches the untrusted origin
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 reviews this contract; G5 owns the claim flow this contract
  seats on its own origin; G7 evidences the deployment properties
- [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md) — the
  one split that earns its keep: untrusted static serving
- [ADR 0002](../adr/0002-ownership-boundaries.md) — why boundaries are
  product rules, not org charts
- [ADR 0003](../adr/0003-website-first-free-claim.md) — the free claim
  delivered as a ZIP, never gated and never re-wrapped
- [ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md) —
  why no origin exists that can send, publish, or charge
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — the
  deployment shape whose serving box this contract freezes
- [AGENTS.md](../../AGENTS.md) — non-negotiables: fictional fixtures
  only, never contact, never publish
