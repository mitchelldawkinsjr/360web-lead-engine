# Portable site export contract (generator → bundle/preview)

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §8 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

The [site bundle and claim handoff contract](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
freezes how a site crosses the Lead Engine → Launch & Own boundary: ZIP shape,
limits, and the out-of-band manifest. This contract freezes the step before
it: **what the website generator may emit as a portable site export** — the
directory that is simultaneously the preview origin's content root and the ZIP
root the owner claims. One file set, two deliveries, identical bytes: the
milestone's "exact preview-to-ZIP file hashes" acceptance starts here. If the
two deliveries ever differ, the export contract was violated upstream of both.

## 1. The export is the bundle

The export directory is the ZIP root, unmodified: no file is added, removed,
renamed, or rewritten between preview freeze and ZIP packaging. Every rule in
[bundle §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md#2-supported-zip-shape) therefore
applies to the export verbatim — importable paths (`isSitePath`), allowed
content types, file/size limits, UTF-8, no hosting configuration, no
case-variant duplicates. The rules are not restated here; the executable
rules module mirrors the same constants, and
`node tests/handoff-check.mjs` keeps the bundle side frozen. A portable export
must pass both this contract and bundle §2 as-is.

## 2. Required shape

| Rule | Value | Why |
|---|---|---|
| Entry point | `index.html` at the export **root**, non-empty (`missing_entry_point`, `empty_entry_point`) | same commitment as bundle §2; the free claim is "the site you saw" |
| HTML baseline | every `*.html` starts `<!doctype html>`, declares `<html lang="…">`, and has a non-empty `<title>` (`missing_doctype`, `missing_lang`, `missing_title`) | a static site that skips these is a build bug, and screen readers and tabs show it |
| Encoding | every text-bearing file (HTML, CSS, JS, JSON, SVG, TXT, XML, …) decodes as UTF-8 (`non_utf8_text`) | bundle §2 requires it for HTML; the export holds the rest to the same bar |
| Complete pages | every HTML page carries its own visible content as markup — text outside `<script>`/`<template>`/comments — not a shell that only mounts content via JS (`spa_shell_html`; the bar is §8 open point 1) | L&O imports a static site and the owner can re-deploy it anywhere; an export that needs a build step or a JS runtime to show anything is an unsupported unbuilt SPA, not a portable site |
| Preview chrome | never baked in: no `noindex`/`noarchive` robots meta and no `sendBeacon` anywhere in a delivered page (`preview_chrome`); preview banners, claim links, and tracking pixels that reach an external origin are rejected outright by §3/§4, and origin-free banner markup is what G3 review of preview screenshots catches | preview signals belong to the preview origin and the claim chrome, which wrap the export at serve time ([ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)); the delivered site must be clean for the owner's own launch |
| Internal identifiers | no `workspace_id`, `lead_ref`, or `artifact_id` in any delivered file — the name alone is a violation (`internal_identifier`, scanned across every text-bearing file) | those live only in the out-of-band manifest (bundle §3); delivered files publish to the customer's live site |

## 3. Relative references only

Every reference a file makes to another file must resolve **inside the
export, relative to the referring file's own directory**. This is what makes
the export portable: it can be served at any base path, opened from the ZIP on
a laptop, or imported into any host without a rewrite.

Scanned surfaces: HTML `href`/`src`/`srcset`/`action`/`poster`/`formaction`/
`data` (object)/`manifest`/`ping` attributes (`ping` is a space-separated
list; `<meta http-equiv="refresh">` targets included), CSS `url(…)` and
`@import` — run over `*.css` files, every inline `<style>` body, and every
`style=""` attribute, resolved against the referring page's own directory —
and SVG `href`/`xlink:href`.

| Reference | Verdict |
|---|---|
| Relative path, resolves inside the export to an existing file | allowed |
| `mailto:` / `tel:` | allowed — public contact channels are verified facts, not fetches |
| Fragment only (`#…`) | allowed; anchor targets are the QA workstream's checks, not validated here |
| `https://…`, `http://…`, `file:`, `data:`, `javascript:`, any other scheme | **rejected** (`absolute_reference`) |
| Protocol-relative `//…` | **rejected** (`external_origin`) |
| Root-relative `/…` | **rejected** (`root_relative_reference`) — the export may live at any depth |
| `..` that climbs above the export root | **rejected** (`reference_escapes_export`) |
| Relative path whose target file is absent | **rejected** (`missing_reference_target`) |

`data:` URIs are rejected with the rest of the schemes: they bloat small
files, dodge the manifest's per-file accounting, and can hide payloads from
review.

## 4. Self-contained at runtime

No proprietary runtime dependencies, no external origins:

- **Nothing may be fetched or loaded from outside the export** — no CDN
  scripts or styles, no webfonts, no third-party iframes, no analytics or
  beacons of any kind. Fonts use system font stacks (`system-ui` et al.).
  The no-scheme/no-`//` rules in §3 are the enforcement hook.
- **Delivered JS is plain browser ECMAScript, shipped as-is**: progressive
  enhancement only. No `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`,
  `sendBeacon`, or `importScripts` (`js_network_api`); no bare module
  specifiers (`js_bare_import`) — static or dynamic, and scanned in `.js`
  files, `<script>` bodies, and `on*` handler attributes alike; no `require()`
  (`js_commonjs_require`); no `https://`/`http://` literals — with all network
  APIs forbidden, a scheme literal in delivered JS has no legitimate use.
- **Delivered SVGs are images**: no `<script>` and no `on*` event handlers
  inside them (`svg_script`, `svg_event_handler`) — an SVG that runs code when
  opened directly is a document, not an asset.
- **The export is built output, not a project**: no `package.json`,
  lockfiles, `node_modules/`, `tsconfig.json`, bundler/framework configs, or
  `_next/`/`.nuxt/` build trees (`unbuilt_spa_marker`). Source-only
  extensions (`.ts`, `.tsx`, `.jsx`, `.scss`, `.vue`, …) are already
  unimportable under bundle §2's content types.
- **Hosting configuration is rejected, not imported** (bundle §2): the
  export must never contain `functions/`, `_worker.js`, `_headers`,
  `_redirects`, `_routes.json`, or `wrangler.*` (`hosting_config`). Lead
  Engine does not provision or configure the customer's hosting
  ([ADR 0003](../adr/0003-website-first-free-claim.md)).

## 5. No secret-bearing files

Two layers, both frozen:

- **By name** (`secret_file`): `.env*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`,
  `id_rsa*`/`id_dsa*`/`id_ecdsa*`/`id_ed25519*`, `.npmrc`, `.netrc`,
  `.htpasswd`, `credentials*`, `secrets*`, `.git/`, `.ssh/`. Names that
  bundle §2 would reject anyway still report `secret_file` — the more
  specific diagnosis wins, and the export never reaches packaging.
- **By content** (`secret_content`), scanned across text files as
  defense-in-depth: PEM private-key blocks, AWS `AKIA…` access keys, model
  provider `sk-…` keys, GitHub `ghp_`/`gho_`/`ghu_`/`ghs_`/`github_pat_`
  tokens, Slack
  `xox?-…` tokens, Google `AIza…` keys, JWT headers, `Bearer <literal>`, and
  `api_key|secret|token|password` assigned a quoted literal. Heuristic by
  design — the filename gate and G3 human review are the real barriers; this
  layer exists so an accident fails loudly and offline.

## 6. Where the rules live, and the freeze

- The rules are executable and pure (no filesystem, no network) in
  [`src/export/portable-rules.mjs`](../../src/export/portable-rules.mjs)
  (`EXPORT_RULES_VERSION = 1`), the way `src/lead-rules.js` is the executable
  V1 rules: the generator-side export validation and the offline check import
  the same module, so the contract cannot drift from its enforcement.
- Frozen fixture:
  [`tests/fixtures/export/site/`](../../tests/fixtures/export/site/) — the
  fictional **Maple Ridge Landscaping**, Hastings, Michigan. All content
  fictional; every email is `@example.invalid`; never contact. It exercises
  the contract's positive paths: root `index.html`, a second page with
  fragment navigation, assets in a subdirectory, a CSS `url()` resolved
  against the CSS file's own directory, hand-authored SVG artwork, and
  vanilla progressive-enhancement JS.
- `node tests/export-check.mjs` pins every fixture file's SHA-256, validates
  the fixture against the full rule set, and rehearses the failure vocabulary
  on synthetic bad exports so the rejection rules are tested, not just
  trusted. A fixture change fails the pins until they are updated
  deliberately, with the full diff in the pull request — the same policy as
  the [V1 baseline inventory](V1-BASELINE-INVENTORY.md). A contract change
  needs G1 review and a `schema_version` bump if breaking.
- This is an offline rehearsal of the contract on fictional bytes. A green
  run says nothing about a live preview origin, R2, a real business, or a
  live L&O import; per-site evidence is G3's job.

## 7. Not covered here

| Topic | Owned by |
|---|---|
| ZIP entry mechanics, limits, out-of-band manifest, `bundle_sha256` | [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) |
| Generation quality, verified facts, asset licensing/provenance | M2 brief/template workstreams |
| Responsiveness, accessibility, screenshots, anchor-level link QA | M2 QA workstream |
| R2 immutability, preview hosting, chrome injection at serve time | M2 artifact/preview workstreams |
| Human approve/reject before outreach eligibility | [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) (G3/G4) |

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. The complete-page bar: ≥ 120 characters of visible text per HTML page,
   measured outside scripts/templates/comments. Right threshold?
2. v1 forbids **all** network APIs in delivered JS (no `fetch` even to
   relative paths). Simpler to freeze, revisitable when a delivered-site
   feature ever justifies one.
3. `data:` URIs rejected outright (§3) even though self-contained.
4. System font stacks only; no webfont files in the export at all.
5. `tel:` allowed alongside `mailto:`.
6. Delivered SVGs are images: no `<script>`, no `on*` handlers inside them.

## References

- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md)
- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [ADR 0001: modular monolith, versioned contracts](../adr/0001-modular-monolith-versioned-contracts.md)
- [ADR 0003: website-first, free claim](../adr/0003-website-first-free-claim.md)
