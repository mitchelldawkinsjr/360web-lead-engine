# Business facts and assets contract

**Status:** Signed off at **G1** on 2026-12-12, revision 1 (`schema_version:
1`), by the owner. The contract is accepted as written: §8 records how each
open point is decided. Module code may implement this contract. Per [ADR
0006](../adr/0006-vps-node-sqlite-stack.md), read "D1" as the live SQLite
store and "R2" as the artifact directory on the same VPS, with the same keys
and layout; fixtures and pinned digests are unchanged.

This contract governs what a generated website may assert about a business:
the verified public facts, hours, services and contact details the M2
renderer consumes, and the licensed assets a generated bundle may ship. The
site is built before any sale
([ADR 0003](../adr/0003-website-first-free-claim.md)), so everything it says
must already be public, verified and citable — or absent. **An unknown fact
is omitted, never filled in.** No fake reviews, no claims, no unlicensed
imagery or logos, no invented credentials.

It reuses boundaries V1 and M1 already froze: a fact is a recorded human
judgment, never inferred from a search result; a filing supplies
registration facts only and is never a contact source
([public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md));
leads are identified by the provisional `name + city` key
([V1 baseline inventory](V1-BASELINE-INVENTORY.md)).

The frozen fixture
[`tests/fixtures/facts/business-facts.json`](../../tests/fixtures/facts/business-facts.json)
is rehearsed offline by `node tests/facts-check.mjs`. The check assembles
three fictional briefs — one per initial template industry (landscaping,
house cleaning, auto detailing) — replays the acceptance rules fact by fact
and asset by asset, and refuses the fail-closed cases. A green rehearsal
says nothing about live verification, rendering, or any delivered site; it
freezes this contract's decisions only. Wiring the check into the CI job
list is a separate change to `.github/workflows/validate.yml` (AGENTS.md
commands list), not part of this contract.

## 1. Shape

- **Scope:** the boundary between evidence about a business and what a
  generated site may assert. The **business brief** is the sole carrier of
  facts into generation; every rendered statement traces to an accepted
  brief fact. The renderer and copy adapter are separate contracts
  (template workstream) and may not source facts from anywhere else.
- **Workspace-scoped:** a brief always carries its `workspace_id`; nothing
  crosses workspaces.
- Envelope fields, `schema_version: 1`:

| Field | Shape |
|---|---|
| `workspace_id` | the owning workspace |
| `lead_id` | provisional `mi:name:city` key |
| `facts` | array of fact records (below) |
| `assets` | array of asset records (below) |

- Fact record: `{ kind, value, source_kind, source_url, observed_at,
  verified }`. `value: null` marks an unknown the pipeline could not verify;
  omission is a recorded state, not an empty string.
- Asset record: `{ kind, path, license, source_url, observed_at, verified }`
  plus `attribution` when the license requires it and `proof` when the
  license is `purchased-commercial`.
- A regeneration produces a new brief; briefs are never edited in place.
- The fixture adds rehearsal-only annotations (`frozen_at`, `note`,
  `expected*` fields, and the `edge_cases`/`refusal_cases` arrays); they are
  not part of the production envelope.

## 2. Prohibited and uncontracted kinds — fail closed

The frozen prohibited fact kinds: `review`, `testimonial`, `rating`,
`claim`, `award`.

- The schema cannot express opinions or unverifiable praise. A brief
  carrying any prohibited kind is **refused in full** so an operator sees
  the fabrication instead of a quietly filtered site. Refusal cases in the
  fixture carry the kind only — no fabricated review, claim or award text
  is ever committed to this repository.
- A fact kind outside this contract is **refused in full** — an
  uncontracted kind has no provenance rules yet. Fail closed first, extend
  by version bump.
- `business_phone` is exactly this today: the ingestion contract froze it
  out of V1 channels as its own open point, and display follows the same
  decision until both move together in a `schema_version: 2`.

## 3. Fact kinds and allowed sources

A fact is classified by where it was observed, never by what it looks
like. Sources are the ingestion contract's frozen set:
`state_filing`, `business_website`, `public_directory`,
`operator_verification`; an unrecognized source supplies nothing.

| `kind` | Value shape | May be supplied by | Never supplied by |
|---|---|---|---|
| `business_name`, `city`, `registered_date`, `industry` | registration strings | all four sources | — |
| `hours` | day map (below) | `business_website`, `public_directory`, `operator_verification` | `state_filing` — a filing says nothing about operation |
| `services` | array of the business's own listed service names | same three | `state_filing` |
| `service_area` | plain area description | same three | `state_filing` |
| `website_url` | the business's own public URL | same three | `state_filing` |
| `public_email`, `contact_url` | a channel the ingestion contract accepted as usable | same three | `state_filing` and unrecognized sources — never contact sources |
| `credential` | `{ "type": ..., "identifier": ... }` citing a public registry or certifier | `operator_verification` only | anything the operator cannot cite publicly |

- `verified: true` is a recorded human judgment, same semantics as V1's
  `contact_verified` and `operating_verified` — never inferred from a
  search result, never set by the pipeline on its own output.
- **Hours value shape:** keys from `mon`..`sun`; each value `"closed"` or an
  array of `["HH:MM","HH:MM"]` open/close intervals in the business's listed
  local time. A day the source does not mention is absent from the map —
  absent means unknown, not closed. No "open 24/7" default, no guessed
  time zone.
- **Services value shape:** unique, non-empty, plain service names as the
  business publicly lists them. No injected marketing language.
- **Credential value shape:** `type` from the frozen set
  `state_trade_license`, `certification`; `identifier` exactly as the public
  registry lists it. "Insured", "bonded" and "award-winning" are not
  credential values — they are claims, and claims are refused (§2).
- **Channel facts inherit, never re-verify:** a brief may carry
  `public_email`/`contact_url` only at values the ingestion contract already
  accepted as usable channels for that lead. The check cross-reads that
  contract's fixture so the two cannot drift apart silently.

## 4. Omitted means absent — never filled in

A fact is omitted when its value is `null`, when provenance is incomplete
or `verified` is not true, when the source is unrecognized, when a
`state_filing` offers a non-registration fact, or when the source is not
allowed for that kind.

- The renderer must render omission as absence: no section, no "Call for
  hours", no placeholder that reads as a fact. This line is frozen here
  because it is the whole difference between omitting and fabricating; the
  renderer contract owns its own enforcement.
- The brief has no field for marketing claims, so copy may only restate
  accepted facts. Quantitative or superlative copy ("best", "5-star",
  "100% guaranteed") is out of contract everywhere downstream; the copy
  adapter contract owns its own guard.

## 5. Assets — licensed, transferable, provenance recorded

- Frozen asset kinds: `photo`, `icon`, `font`. An uncontracted kind — a
  scraped logo, a third-party brand mark, a social avatar — is **refused,
  never bundled**. M2 generation happens before the owner is contacted,
  so no logo permission can exist yet: generated sites render logo-free.
- Frozen license allowlist: `CC0-1.0`; `CC-BY-4.0` (attribution text
  required, and rendered on the site); `OFL-1.1` (fonts);
  `purchased-commercial` (a `proof` reference required). Anything else, or
  missing, is refused.
- Every accepted asset records `path` (site-relative, inside the bundle),
  `license`, `source_url` (the licensor's own page — a search-result image
  is never a source), `observed_at`, and `verified: true`.
- Transferability is the point: the owner keeps the site
  ([ADR 0003](../adr/0003-website-first-free-claim.md)), so accepted assets
  must stay usable by them. The accepted list is what the artifact
  workstream records as the bundle's asset manifest and R2 license record;
  that storage contract owns the manifest's mechanics.

## 6. Acceptance decision table (executable form)

Facts, applied in order:

1. prohibited kind → `refuse_brief` (fail closed, whole brief refused)
2. kind outside this contract → `refuse_brief`
3. `value` is null → `omit_fact`
4. provenance incomplete (missing `source_kind`, `source_url` or
   `observed_at`) or `verified` not true → `omit_fact`
5. source not in the allowed set → `omit_fact`
6. `state_filing` supplying a non-registration kind → `omit_fact`
7. source not allowed for the kind (§3 table) → `omit_fact`
8. otherwise → `accept_fact`

Assets, applied in order:

1. kind outside `photo`/`icon`/`font` → `refuse_asset` (never bundled)
2. license outside the allowlist → `refuse_asset`
3. provenance incomplete or `verified` not true → `refuse_asset`
4. `CC-BY-4.0` without non-empty `attribution` → `refuse_asset`
5. `purchased-commercial` without `proof` → `refuse_asset`
6. otherwise → `accept_asset`

## 7. What this contract does not define

- Template selection (industry → template), the templates themselves, the
  renderer, and the copy adapter and its guards (template workstream).
- The site bundle, ZIP shape, manifest and R2 storage of digests and asset
  licenses (artifact workstream).
- QA, screenshots, accessibility and link checks; approve/reject workflow
  and retry budgets.
- Whether a public business phone may be displayed — a `schema_version: 2`
  candidate tied to the ingestion contract's own open point.
- Owner-supplied facts, logos and corrections after the owner is contacted
  (claim records contract).
- Trademark or rights clearance beyond recorded provenance — G3 site
  approval stays a human judgment; an agent may prepare the evidence, not
  approve it.

## 8. Sign-off decisions (2026-12-12)

Each point below was open at sign-off. The owner accepted the contract as
written on 2026-12-12, so each is decided the way the text above already
specifies: where a point asks whether to add, extend, relax or relocate
something the contract does not already do, the answer for this revision is
no, and any change is a later revision under this contract's freeze policy.
Where a point names a storage location, ADR 0006 applies (the live SQLite
store, or the artifact directory on the VPS).

1. Should `business_phone` become a displayable fact in
   `schema_version: 2`, moving together with the ingestion contract's
   channel question?
2. The owner-supplied logo path after a claim: where is permission
   recorded, and which contract owns it?
3. Does `purchased-commercial` proof belong in the brief, or only in the
   artifact manifest the owner receives?
4. Should unverified-but-cited observations ride along as visibly
   unverified operator evidence? Today they are omitted entirely.

## 9. Fixture and freeze policy

- The fixture is contract data: its SHA-256 is pinned inside
  `tests/facts-check.mjs`. A fixture change fails the check until the pin
  is updated deliberately (AGENTS.md freeze policy; never re-freeze to
  make an unexplained failure green — include the full fixture diff in the
  pull request).
- The fixture is fictional. Businesses reuse the repository's shared
  fictional leads (Demo Lawn Care/Caledonia, Demo Cleaning Co/Wyoming,
  Demo Auto Detailing/Byron Center); every URL is `https` on reserved
  `.invalid` hosts; refusal cases carry kinds only, so no fabricated
  review, claim or award text is ever committed.
- The check cross-reads the ingestion fixture
  ([public contact verification](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)):
  an accepted channel fact must match a channel that fixture accepted as
  usable, so a deliberate change to either fixture surfaces as a loud
  failure in the other.

## References

- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
  — the channel verification this contract inherits and never re-verifies
- [V1 baseline inventory](V1-BASELINE-INVENTORY.md) — the provisional key
  and the preserved verification judgments
- [ADR 0003](../adr/0003-website-first-free-claim.md) — why assets must be
  licensed and transferable to the owner
- [V2 architecture](../architecture/V2-ARCHITECTURE.md) — no contract in
  code before it is documented
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
  — G1 sign-off for this contract; G3 reviews its output on a delivered
  site
- [AGENTS.md](../../AGENTS.md) — non-negotiables on verification and
  fictional fixtures
