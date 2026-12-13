# Site templates and renderer contract (Generation module)

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §9 records how each
open point is decided. Module code may implement this contract.

This contract governs the Generation module's three inputs and one output: the
reusable **template packs** (`templates/sites/`), the structured **business
brief**, the deterministic **renderer** (`src/render/`), and the
importable file set it emits. The file set enters the artifact lifecycle at
`draft` and must satisfy the `validated` state requirements
([lifecycle §2](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)); freezing,
preview, and delivery belong to the Artifacts module
([artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md)).

Grounding: the emitted file set must pass Launch & Own's import rules unchanged
([handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — those rules win at the
boundary and this file is wrong until amended if they drift). Verified facts and
their evidence live in the lead store
([lead store and lifecycle](LEAD-STORE-AND-LIFECYCLE.md)); the brief carries
facts, never the evidence rows themselves.

## 1. Scope and boundaries

| This contract owns | It never does |
|---|---|
| Template pack layout, manifest, and v1 content rules | Publish, preview, or provision anything |
| Business brief schema and its fail-closed rules | Verify facts — evidence is recorded upstream, in the lead store |
| Deterministic renderer behavior (brief + pack → files) | Decide eligibility, scoring, or pricing |
| The copy/model adapter port for `copy` slots only | Generate, infer, or embellish `facts` |
| Machine QA smoke on the rendered file set | Human suitability judgment — **G3 Site approval** stays human |

The renderer emits the exact delivered file set. Preview chrome, analytics,
tracking pixels, and any generation metadata stay outside it — they would
publish on the customer's live site and would break the
preview-must-equal-ZIP rule
([lifecycle §2](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).

## 2. Template pack layout

A pack is a directory `templates/sites/<template_id>/` containing:

| File | Rule |
|---|---|
| `template.json` | The pack manifest (§2.1); the only place slots are declared |
| `index.html` | The single entry page; root of every rendered bundle |
| `styles.css` | Pack styling; self-contained, no external requests |
| `assets/` | Optional, licensed only (§2.2); v1 packs ship none |

The three initial packs are `landscaping`, `cleaning`, and `auto-detailing`.
Every pack file path must be importable as-is: the path/extension/limit rules of
[handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) apply verbatim (≤ 128 files,
≤ 2 MiB per file, no hosting configuration, allowed extensions only). A pack
that cannot be imported unchanged is invalid, not a rendering problem.

**v1 pack content rules (machine-enforced):** packs contain HTML and CSS only —
no `<script>`, `<form>`, `<input>`, `<iframe>`, or binary assets. Scripts and
images need a contract revision that first defines their QA and licensing rules;
until then a pack carrying them is invalid. No external references of any kind:
no `http(s)://`, no protocol-relative `//`, no `@import`, no `url(...)` — the
bundle must work offline from any static host.

### 2.1 Pack manifest (`template.json`)

```jsonc
{
  "schema_version": 1,               // breaking change ⇒ new schema_version
  "kind": "site-template",
  "template_id": "landscaping",      // equals the directory name
  "name": "Landscaping one-page",
  "description": "Single-page site for lawn and landscape services",
  "version": "1.0.0",               // any pack file change bumps this
  "entry_point": "index.html",
  "files": ["index.html", "styles.css"],  // exactly the pack's file set, sorted
  "assets": [],                      // asset provenance entries (§2.2)
  "slots": {
    "copy": ["headline", "about"],   // operator/model-editable, with defaults
    "facts_required": ["business_name", "city", "state"],
    "facts_optional": ["phone", "email", "service_area", "year_established"],
    "repeat": {
      "services": { "item_fields": ["name"], "required": true },
      "hours":    { "item_fields": ["days", "open", "close"], "required": false }
    }
  },
  "copy_defaults": {                 // deterministic no-model defaults
    "headline": "Lawn and landscape care in {{city}}, {{state}}",
    "about": "…"
  }
}
```

Rules: `files` equals the actual directory contents exactly; a slot used by a
template file but missing from the manifest is an error; `copy_defaults` keys
must be `copy` slots and their values may reference only fact slots (defaults
are substituted with facts, keeping every render deterministic).

### 2.2 Asset licensing (when a pack ships assets)

Assets must be licensed/transferable with recorded provenance: each
`assets/` entry carries `{path, license, source, source_url}` where `license`
is a named, redistributable license (for example CC0, CC-BY with attribution
kept, or a purchased transferable license). Unlicensed imagery, scraped photos,
third-party logos, and invented credentials never enter a pack. v1 ships no
assets, so the rule is enforced on the empty set until the first asset lands
with a deliberate fixture re-freeze.

## 3. Slot grammar

Templates reference brief values through three constructs — nothing else:

| Construct | Form | Renders when |
|---|---|---|
| Substitution | `{{slot}}` | The slot resolves; otherwise the render fails (§5) |
| Conditional | `{{#slot}} … {{/slot}}` | The slot is present and non-empty; the block is omitted otherwise |
| Repeat | `{{#each slot}} … {{/each}}` | The slot is a non-empty array; one block per item |

Rules:

- **Fail-closed.** A required slot or a bare optional slot outside its own
  conditional fails the render; the renderer never invents a placeholder value
  and never falls back to an older artifact
  ([lifecycle §6](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).
- **Omit, never guess.** Conditional and optional-repeat blocks are how an
  unknown fact disappears from a page: hours unknown ⇒ no hours section.
- **Escape everything.** Every substituted value is HTML-escaped on output;
  templates are trusted, brief values are not.
- **Bounded nesting.** The only nesting allowed is a repeat block inside a
  conditional on the same slot — the hours-section pattern (`{{#hours}} …
  {{#each hours}} … {{/each}} … {{/hours}}`, depth 2). Any other nesting
  requires a `schema_version` bump.
- **Repeat items are objects.** Inside a `{{#each}}` block, `{{field}}` binds to
  the current item's field; item fields must be declared in the manifest and
  must not collide with any fact or copy slot.
- A repeat slot may not be used bare (`{{services}}`) — only inside its own
  conditional or `each` block.

## 4. Structured business brief

The brief is the sole fact input to a render. Fictional frozen examples:
[`tests/fixtures/templates/`](../../tests/fixtures/templates/).

```jsonc
{
  "schema_version": 1,
  "kind": "business-brief",
  "note": "fictional …",              // fixture-only field; never part of a real brief
  "workspace_id": "<lowercase uuid>",
  "lead_ref": "mi:<name>:<city>",     // the V1 provisional dedupe key shape
  "template_id": "landscaping",
  "facts": { "business_name": "…", "city": "…", "state": "…", "phone": "…",
             "email": "…", "service_area": "…", "year_established": 2019,
             "services": [ { "name": "Weekly mowing" } ],
             "hours": [ { "days": "Monday–Friday", "open": "8:00 AM", "close": "6:00 PM" } ] },
  "copy": { "headline": "…", "about": "…" },
  "copy_source": "operator"            // iff copy is present; see §6
}
```

| Field | Rule |
|---|---|
| `facts.business_name`, `city`, `state` | Required, non-empty |
| `facts.phone` / `facts.email` | Optional; **at least one must be present** — a site with no contact channel cannot reach `validated` |
| `facts.services` | Required, 1–12 items, each `{name}` only |
| `facts.hours` | Optional array; each item exactly `{days, open, close}`, non-empty strings — omitted entirely when hours are unknown |
| `facts.service_area`, `year_established` | Optional; `year_established` is an integer, stated only when verified |
| `facts.*` otherwise | Rejected — unknown keys are typos, not extensions |
| `copy.*` | Optional; keys must be declared pack copy slots; values are final strings (no slot tokens) |

**Forbidden everywhere (fail-closed, including nested):** review, rating,
testimonial, award, certification/license claims, insurance/bond claims,
guarantees, accreditations, credentials. No fake reviews, invented credentials,
or unverifiable claims ever enter a brief, a pack, or a rendered file. A factual
field (say, a verified contractor license number) would require a deliberate
contract revision with a verification story first — v1 refuses it entirely.

**Verification is upstream.** Every non-empty fact must trace to recorded
evidence before a render can reach `validated`; the brief carries facts only
and the generation module asserts the lead store rows exist
([lead store](LEAD-STORE-AND-LIFECYCLE.md),
[ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)).

**Fixture-only data rules** (mirroring the
[claim-bundle fixture](../../tests/fixtures/claim-bundle/)): every brief
fixture uses fictional names and West Michigan cities, `@example.invalid`
emails, and `555-01xx` phone numbers. Fixture briefs may carry a `note` field
starting with `fictional`; it is not part of any schema and must never appear
in a production brief.

## 5. Deterministic renderer

The renderer is a pure function: `(pack files, brief) → output file set`,
implemented in `src/render/` (`render.mjs` orchestrates `brief.mjs`
validation, the `grammar.mjs` slot engine, and `copy.mjs` copy resolution).
This section stays the frozen contract for it — `node tests/render-check.mjs`
renders the three frozen briefs through the real renderer and freezes §5–§7
behavior: byte-identical repeat renders, fail-closed rejection, copy
sources, provenance, escaping, `tel:` normalization, and omit-unknowns.

1. **No nondeterminism.** No clock, randomness, network, environment, or
   locale-dependent formatting. Same pack + brief ⇒ byte-identical files on
   every platform and every run. Nothing embeds a generation date: the footer
   carries no copyright year, and no build watermark enters the output.
2. **Output = pack `files`**, rendered by substitution only — no file added,
   removed, renamed, or reordered. `index.html` sits at the root; all paths
   stay relative.
3. **Fail-closed.** A brief that violates §4, or a pack that violates §2/§3,
   produces no output at all — never a partial site
   ([lifecycle §6](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)).
4. **Importable as-is.** The emitted set must pass the L&O ZIP rules
   ([handoff §2](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)) unchanged — that is the
   whole point of a static template.
5. **No chrome inside.** No preview banner, analytics, or tracking of any
   kind enters the delivered files; preview decoration is added outside the
   file set by the Artifacts module.
6. **Scheme-safe hrefs.** Inside a `tel:` href the renderer normalizes the
   phone to digits plus an optional leading `+` (`tel:2695550142`, never
   `tel:(269) 555-0142`); `mailto:` hrefs use the brief's email verbatim.
   Raw punctuation inside `tel:` is a renderer bug, not a style choice.
7. **Generation provenance.** A render is recorded beside the artifact record:
   `template_id`, template `version`, `copy_source`, and — when a model adapter
   produced copy — the adapter/model id and its recorded cost. This extends the
   [artifact record](ARTIFACT-AND-CLAIM-RECORDS.md) additively and is an open
   point for its owner's review (§9).

## 6. Copy and model adapter

Model-generated text enters through one port only, and only for `copy` slots:

| Port step | Rule | Failure codes |
|---|---|---|
| `propose_copy` | Given the brief's verified facts, propose values for declared copy slots — nothing else | `brief_invalid`, `slot_unknown` |
| `record` | Record adapter id, model, prompt version, tokens/cost per call | `budget_exceeded` (refuse, never degrade facts) |

Rules:

- **Deterministic by default.** With no adapter configured, copy resolves from
  `copy_defaults` (substituted with facts) — no model call, no cost, identical
  output every time. `copy_source: "template-default"` records that path.
- **Facts are never model output.** The adapter receives facts as read-only
  context; it may not add services, hours, claims, or contact details, and its
  output is operator-editable before render (`copy_source: "operator"`).
- **A model source is labeled.** `copy_source: "model:<adapter>/<model>"` must
  match the recorded provenance; unlabeled model copy fails validation.
- Budget caps are enforced per render; a capped render fails rather than
  shipping half-generated copy.

## 7. Rendered-output QA smoke

Machine checks at the `validated` state (the offline portion runs in
`node tests/render-check.mjs`, which drives the real renderer in
`src/render/` over the frozen fixtures and re-runs these checks on its
emitted output):

- L&O import rules re-pass on the emitted set (paths, extensions, limits).
- Every internal `href="#…"` resolves to an `id` present **in that render**
  (a conditional section removes its anchor's target too).
- No external references anywhere; no forms, scripts, iframes, or inline
  handlers.
- Accessibility smoke: `lang` attribute, UTF-8 charset, viewport meta, non-empty
  `title`, exactly one `<h1>`, skip link to main content, and no trust-claim
  vocabulary (§4's forbidden list) in any rendered text.
- Responsiveness and visual quality remain human judgment at **G3**; a green
  smoke says nothing about design quality.

## 8. Fixtures and freeze policy

- [`tests/fixtures/templates/`](../../tests/fixtures/templates/) holds one
  fictional brief per initial pack plus one deliberately invalid brief
  (`landscaping/brief-rejected-fake-review.json`) that must always be refused
  by §4.
- `node tests/render-check.mjs` freezes §2–§4 on the real packs and briefs
  (pack manifest/file-set agreement, grammar and slot discipline, import-safe
  paths, the script-free/external-free rules, accessibility smoke, brief
  shape, the contact rule, fixture-fictional data rules, and the fail-closed
  rejection of the forbidden-field brief — brief validation itself runs from
  `src/render/brief.mjs`, the exact rule set the renderer enforces), and
  §5–§7 on the renderer's real output: the three briefs render with
  byte-identical repeat renders, copy resolves through the operator,
  template-default and adapter paths with provenance recorded, omit-unknowns
  and escaping hold end-to-end, `tel:` hrefs are digit-normalized, the
  adapter port fails closed on `slot_unknown`/`brief_invalid`/
  `budget_exceeded`, and the rendered-output QA smoke re-runs on every page.
- The check is **not yet wired into `.github/workflows/validate.yml` or the
  `AGENTS.md` command list, and this file is not yet indexed in
  `docs/contracts/README.md`** — all three files are owned outside this
  workstream's scope. They land together as one separately scoped change
  (the CI job, the command line, and the index entry), tracked on the work
  thread; until then the check runs offline on demand.
- Change policy as in [handoff §6](SITE-BUNDLE-AND-CLAIM-HANDOFF.md): G1
  review, a `schema_version` bump for breaking changes, then a deliberate
  fixture re-freeze with the full diff in the pull request. Never re-freeze to
  make an unexplained failure green.

## 9. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. The three initial packs (`landscaping`, `cleaning`, `auto-detailing`) and
   the script-free v1 content rule (§2).
2. The three-construct grammar with fail-closed substitution and the one
   allowed nesting pattern (§3).
3. The brief schema, the at-least-one-contact-channel rule, and the v1 ban on
   every credential/review/guarantee field (§4).
4. Determinism rules strong enough to freeze output bytes (§5), including the
   no-copyright-year footer and scheme-safe `tel:` normalization.
5. The additive generation-provenance fields on the artifact record (§5.7) —
   owned by the artifact record contract; needs its owner's review.
6. The copy/model adapter as the only model surface (§6), including
   `copy_source` labeling.

## References

- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md)
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md)
- [Lead store and lifecycle](LEAD-STORE-AND-LIFECYCLE.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
- [Ownership boundaries](../architecture/OWNERSHIP-BOUNDARIES.md)
- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [ADR 0003: website-first, free claim](../adr/0003-website-first-free-claim.md)
- [ADR 0004: human review gates and manual outreach](../adr/0004-human-review-gates-and-manual-outreach.md)
- Template packs: [`templates/sites/`](../../templates/sites/)
- Brief fixtures: [`tests/fixtures/templates/`](../../tests/fixtures/templates/)
