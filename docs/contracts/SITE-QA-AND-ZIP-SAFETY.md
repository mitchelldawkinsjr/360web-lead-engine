# Site QA and ZIP safety contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §10 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract freezes the automated gate between a generated site `draft`
and the `validated` artifact state, plus the archive-level safety pass the
frozen ZIP must survive, and the QA result record the **G3 site approval**
gate consumes. In the artifact lifecycle
(`draft → validated → approved → frozen`), "validated" is defined here: a
site is `validated` when this contract's checks pass on it, and only a
`validated` site may be presented for G3 human approval.

The inputs and neighbors are already frozen elsewhere and are **not
restated** here:

- the **portable site export** — the directory that becomes the ZIP root —
  is owned by the export contract (`docs/contracts/PORTABLE-SITE-EXPORT.md`,
  `schema_version: 1`, landing via its own workstream; referenced by name
  until it merges). Its file-set shape, relative-reference rules,
  self-contained runtime, HTML baseline and secret gates apply upstream of
  every rule below. QA assumes a passing export. Every rule and failure code
  in this contract is new vocabulary on top of it, not a second opinion
  about it — no code below restates an export-contract verdict.
- the **site bundle** — ZIP shape, limits, out-of-band manifest, claim
  ticket — is owned by the
  [site bundle and claim handoff contract](SITE-BUNDLE-AND-CLAIM-HANDOFF.md).
  This contract enforces its §2 rules at the archive layer with mirrored
  constants (both products keep their own code, the same pattern as
  `bundle_sha256`).
- **facts, licensing and provenance** are owned by the
  [business facts and assets contract](BUSINESS-FACTS-AND-ASSETS.md); QA
  never re-verifies a fact, it only checks that the delivered bytes are
  structurally sound.

## 1. Position in the lifecycle

```text
draft ──(export contract passes)──► export ──(this contract passes)──► validated
                                                                        │
                                                         G3 human approval (screenshots + evidence)
                                                                        │
                                   freeze: ZIP packaged, archive rules re-run on real entries
```

QA runs twice on the same bytes: once on the export directory
(`draft → validated`), and once on the packaged archive at freeze and claim
delivery, so the "exact preview-to-ZIP file hashes" acceptance is checked on
both sides of packaging. A site that fails any check is not `validated`, is
never shown at G3, and cannot become outreach-eligible.

## 2. ZIP safety (archive layer)

The export contract governs the directory; this section governs the archive
built from it. Producer rules (bundle §2 verbatim): stored (0) or deflate (8)
compression only, UTF-8 flag only, no ZIP64 (`version-needed < 45`), regular
files and directory entries only.

**Validation is two-phase: the declared metadata gates first, then bounded
extraction verifies those declarations.** No entry is inflated, executed or
rendered before every metadata rule passes — a hostile archive is rejected,
fail closed, before a single byte of it is touched. But a ZIP header is a
claim, not a fact: an attacker can forge small
`uncompressedSize`/`compressedSize` values over a deflate stream that really
expands hugely, and every size, count and bomb limit in the table is
enforced on those claims. The second phase never trusts them — extraction
streams every entry under hard caps, counts the bytes that actually leave
the stream, and rejects any entry whose actual count disagrees with its
declared header:

| Rule | Value | Code |
|---|---|---|
| Entry names | non-empty, no absolute (`/…`) or backslash names, no `..` segment | `zip_empty_name` · `zip_absolute_path` · `zip_backslash_path` · `zip_path_traversal` |
| Names importable | file entries satisfy bundle §2 `isSitePath`; directory entries satisfy the same segment rules | `non_importable_path` |
| Duplicates | none, compared case-insensitively | `zip_duplicate_entry` |
| Entry kinds | regular files and directories only — symlinks, devices and other unix mode bits rejected | `zip_entry_kind` |
| Encryption | any encrypted entry rejected | `zip_encrypted` |
| Methods | stored (0) or deflate (8) | `zip_method` |
| ZIP64 | `version-needed ≥ 45` rejected | `zip64` |
| Declared sizes | per file ≤ 2 MiB, expanded ≤ 8 MiB, files ≤ 128 — enforced on the central directory's declared sizes **before** extraction | `file_bytes_limit` · `site_bytes_limit` · `file_count_limit` |
| Actual sizes | extraction streams every entry under the same 2 MiB per-file and 8 MiB total caps as hard aborts, counting real inflated bytes as they leave the stream; a count that is missing (stream aborted at a cap, or never terminated at its declared size), differs from the declared size, or exceeds a limit rejects the archive | `zip_actual_size_mismatch` · `file_bytes_limit` · `site_bytes_limit` |
| Bomb heuristic | declared compression ratio > 100:1 | `zip_bomb_suspect` |
| Structure | unreadable or non-array central directory | `zip_unreadable` |

Only after every metadata rule passes does extraction happen — inside the
QA sandbox (§5), never in the control plane — and it is a bounded stream,
not a trust fall: each entry inflates under the same 2 MiB per-file and
8 MiB total caps as hard aborts, actual inflated bytes are counted as they
leave the stream, and an entry whose recorded count differs from its
declared size — or whose stream is aborted at a cap before it can produce
a count — rejects the whole archive (`zip_actual_size_mismatch`). A forged
small header over a huge stream therefore fails even though every declared
limit passed; the lie is caught at the caps, never after the bytes it lied
about. Then the content-match rules run: the extracted set must equal the
frozen export set byte-for-byte (`zip_content_mismatch`), and each file's
recomputed SHA-256 must equal the out-of-band manifest's
(`manifest_mismatch`). Those two codes are this contract's vocabulary;
their digest mechanics are already rehearsed offline by
`tests/handoff-check.mjs` and `tests/mock-adapter-check.mjs`, which
recompute the shared `bundle_sha256` formula — they are not
re-implemented here.

## 3. L&O compatibility

The delivered ZIP must pass Launch & Own's importer unchanged
([bundle §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md#2-supported-zip-shape)). Lead
Engine runs the same rules on its own side at the archive layer (mirrored
constants, each product keeping its own code) so a bundle that would fail
import is caught before freeze — the claimer never receives a ZIP L&O would
reject. The offline rehearsal proves the fixture file set is importable
as-is; the live import remains L&O's own gate at **G5**, and nothing here
claims a live import was validated.

## 4. Navigation, broken links, accessibility smoke

Browser-facing checks over the export's HTML pages, enforced fail-closed:

| Check | Bar | Code |
|---|---|---|
| Reachability | every HTML page reachable from root `index.html` by internal links | `orphan_page` |
| Fragments | every in-page `#anchor` — same-page or cross-page — resolves to an `id`/`name` on its target page | `broken_fragment` |
| Link text | every link has accessible text (inner text, `aria-label`, `aria-labelledby`, `title`, or a non-empty `alt` on an inner image) | `empty_link_text` |
| Images | every `<img>` carries an `alt` (empty `alt` is the correct form for decoration) | `img_missing_alt` |
| Controls | text-like inputs, textareas and selects carry a programmatic label (`label for=id`, `aria-label`, `aria-labelledby`, `title`) | `unlabeled_control` |
| Headings | exactly one `<h1>`, no downward level skips | `missing_h1` · `multiple_h1` · `heading_skip` |
| Viewport | every page declares `<meta name="viewport" content="width=device-width…">` — without it phones render a shrunken desktop and the responsiveness check below is meaningless | `missing_viewport_meta` |

This is a **smoke bar, not a WCAG audit**: it is the floor a generated site
must clear before a human ever looks at it. Contrast, keyboard order, focus
visibility and screen-reader behavior stay human G3 judgments on the
preview — a green smoke run says the floor is met, nothing more.

## 5. Responsiveness and screenshot quality

- **Frozen viewport matrix** (`QA_VIEWPORTS`): `mobile` 390×844 and `desktop`
  1280×800. Every HTML page is rendered at every viewport — one screenshot
  per page × viewport, no exceptions.
- **Runtime browser verdicts**, recorded by the sandbox (not computable
  offline): no horizontal overflow at mobile width
  (`document.scrollWidth` ≤ viewport width) → `horizontal_overflow`; a page
  that fails to load inside the per-page budget → `page_timeout`; delivered
  JS that throws during enhancement → `js_error`; a screenshot whose pixels
  are uniform (variance below floor) → `blank_screenshot`.
- **Screenshot bytes** are validated offline wherever they travel: PNG
  signature and IHDR present (`screenshot_signature`), IHDR dimensions equal
  the declared viewport (`screenshot_dimensions`), size ≥ 1 KiB — a
  full-viewport PNG under 1 KiB is almost certainly blank
  (`screenshot_size_floor`). Screenshots are QA evidence for G3; they are
  never packaged into the ZIP or served on the preview origin.

## 6. Isolation, resource limits, no untrusted execution

- **Static checks only in the control plane.** The rules module is pure:
  it parses delivered bytes and never executes them. No delivered-site byte
  is `eval`'d, `Function`-constructed, `vm`-run, dynamically `import`ed or
  rendered in the control plane or any privileged worker — anywhere, ever.
- **Browser QA runs only in the isolated QA worker**: a separate sandbox
  host (the epic's Playwright-on-VPS plan), which serves the frozen export
  from a local static file server with **no network egress** (`egress:
  "none"` is a recorded field, not a hope). Delivered JS executes only
  inside that sandbox browser, sandboxed and disposable.
- **The QA worker holds no privileged credentials**: no external account
  access, no direct D1/R2 writes. It posts the QA result to the control
  plane API under a scoped worker token; the control plane records it.
- **Resource limits, fail closed** (`QA_BUDGET`): per page 15 s
  (`page_timeout`), per QA pass 10 min wall clock and 512 MiB peak RSS, one
  screenshot per page × viewport. A breach kills the pass and is recorded as
  `qa_budget_exceeded` with a `fail` verdict and the partial evidence — a
  budget breach is a result, never a silent skip.
- Generation runs under the same discipline: the generator builds from a
  brief (facts contract) and templates, with no network access of its own
  beyond the configured model adapter, which is out of scope here.

## 7. The QA result record

`schema_version: 1`, `kind: "site-qa-result"`, workspace-scoped, produced by
the isolated QA worker and stored with the artifact (the storage record
itself is the artifact workstream's contract):

| Field | Shape |
|---|---|
| `schema_version`, `kind`, `qa_rules_version` | `1` · `site-qa-result` · the rules revision (1) |
| `workspace_id`, `artifact_id` | the owning workspace and the site version this result describes |
| `generated_at` | ISO-8601 instant |
| `verdict` | `pass` \| `fail` — pass requires zero violations and no failing check |
| `environment` | `runtime: "isolated-qa-worker"`, `browser`, `qa_worker_version` (semver), `egress: "none"` |
| `budget` | `pages`, `screenshots`, `wall_clock_ms`, `peak_rss_bytes` — within §6 limits or `qa_budget_exceeded` is reported |
| `checks` | exactly the frozen gate set, one verdict each: `zip_safety` · `lo_compatibility` · `navigation` · `accessibility` · `responsiveness` · `broken_links` · `screenshot_quality` |
| `screenshots` | one entry per page × viewport: `page`, `viewport`, `bytes`, `sha256`, `non_blank`, `horizontal_overflow` |
| `violations` | `[{ code, path, detail }]` from the closed vocabulary below |

**Faithfulness is part of the schema:** the envelope validator re-runs the
smoke rules over the same file set, cross-checks the archive verdict
(`validateZipEntries`, and any extraction-count verdict the worker records)
the same way, and refuses a report whose verdict disagrees with either of
them (`report_invalid`). It refuses unknown codes, refuses screenshot
entries for pages or viewports outside the pass's frozen matrix
(`report_invalid`), and pins every screenshot's `bytes`/`sha256` to real
bytes (`screenshot_missing` · `screenshot_duplicate` ·
`screenshot_hash_mismatch`). A faithful **failed** result is a *valid*
record — QA failing a bad site is the system working; the envelope's only
job is to record the verdict truthfully.

The failure vocabulary is closed and frozen in
[`src/qa/qa-rules.mjs`](../../src/qa/qa-rules.mjs) (`VIOLATION_CODES`):
archive codes (§2), smoke codes (§4), screenshot codes (§5), runtime browser
codes (`horizontal_overflow`, `page_timeout`, `js_error`, `blank_screenshot`),
`qa_budget_exceeded`, and `report_invalid`. Adding a code is a contract
change requiring G1 review; a breaking change is a `schema_version` bump.

## 8. Where the rules live, and the freeze

- The rules are executable and pure (no filesystem, no network, no clock) in
  [`src/qa/qa-rules.mjs`](../../src/qa/qa-rules.mjs)
  (`QA_RULES_VERSION = 1`): the isolated QA worker and the offline check
  import the same module, so the contract cannot drift from its enforcement
  — the role `src/lead-rules.js` plays for V1 and
  `src/export/portable-rules.mjs` for the export contract.
- Frozen fixture: [`tests/fixtures/qa/`](../../tests/fixtures/qa/) — the
  shared fictional lead **Demo Cleaning Co / Wyoming** (facts contract
  universe; every email is `@example.invalid`; never contact), a two-page
  script-free site with fragment navigation, a labeled structure, responsive
  CSS and hand-authored SVGs; plus four frozen PNG screenshots (one per
  page × viewport) and the frozen `qa-report.json` envelope over both.
- `node tests/qa-check.mjs` pins every fixture file's SHA-256, validates
  the fixture against the full rule set, and rehearses the failure
  vocabulary on synthetic archives and extraction records — including a
  forged small header over a huge stream — on synthetic sites and on
  synthetic reports, so the rejection rules are tested, not just trusted.
  A fixture change fails the pins until they are updated deliberately, with
  the full diff in the pull request — the same policy as the
  [V1 baseline inventory](V1-BASELINE-INVENTORY.md).
- Wiring the check into the CI job list is a separate change to
  `.github/workflows/validate.yml` (AGENTS.md commands list), not part of
  this contract.
- This is an offline rehearsal on fictional bytes. A green run says nothing
  about a live preview origin, R2, a real business, or a live Launch & Own
  import; per-site evidence is the human G3 gate's job.

## 9. Not covered here

| Topic | Owned by |
|---|---|
| Export file-set shape, relative references, runtime self-containment, secrets | Portable site export contract |
| ZIP shape/limits, manifest mechanics, `bundle_sha256`, claim ticket | [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) |
| Verified facts, hours, services, contact details, asset licenses | [Business facts and assets](BUSINESS-FACTS-AND-ASSETS.md) |
| Templates, renderer, copy adapter | Template workstream |
| R2 immutability, preview hosting, generation model/cost/template records | Artifact and preview workstreams |
| Approve/reject/regenerate workflow and retry caps | Human-gate workstream ([gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md) G3) |
| Live L&O import, ZIP validation on import, publication | Launch & Own (G5/G6) |

## 10. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. The viewport matrix — 390×844 mobile, 1280×800 desktop. Right defaults, or
   should tablets be a third class from day one?
2. The smoke bar (§4) — alt, labels, headings, link text, viewport meta,
   reachability, fragments. Anything missing that G3 reviewers keep catching
   by hand? Contrast is deliberately *not* smoke.
3. The bomb heuristic — 100:1 declared ratio on top of the absolute
   2 MiB / 8 MiB / 128-file caps. The caps do the real work; is the ratio
   guard worth keeping?
4. The 1 KiB screenshot byte floor plus the runtime blank-pixel variance
   flag — two heuristics for the same thing; is one enough?
5. Per-page 15 s and per-pass 10 min / 512 MiB budgets — generous enough for
   a 128-file site in a sandbox, tight enough to matter?
6. `js_error` fails the pass: delivered JS is progressive enhancement only,
   so any thrown error is a defect. Keep, or warn-only in v1?

## References

- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — the
  ZIP shape and limits the archive layer mirrors
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — where the
  QA result is stored with the artifact
- [Business facts and assets](BUSINESS-FACTS-AND-ASSETS.md) — the verified
  facts QA never re-verifies
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — `validated` in the artifact lifecycle; G3 consumes this evidence
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [ADR 0003](../adr/0003-website-first-free-claim.md) — why the claimer must
  receive exactly these bytes
- [ADR 0001](../adr/0001-modular-monolith-versioned-contracts.md)
- [AGENTS.md](../../AGENTS.md) — non-negotiables, including fictional
  fixtures and the freeze policy
