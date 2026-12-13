# V1 baseline inventory

**Status:** Accepted. This is a factual inventory of V1 as shipped — the
workflows, data contracts, scoring rules and offline tests that V2 must not
silently change. It describes what exists; it is not a new design. V2 versioned
contracts are added alongside as they are introduced, never by editing this
record's meaning.

Sources of truth: `workflows/*.json`, `src/lead-rules.js`, `templates/*.csv`,
`tests/*.mjs`, `tests/fixtures/v1-scoring.json`. If this document disagrees with
those files, the files win and this document is wrong.

## How to read it

- Every workflow is `active: false` on export. Activation is a human action in
  n8n, after sandbox validation (README "Quick start").
- Every Gmail node is operation `create` (draft only); `tests/check.mjs` fails
  on any other Gmail operation. Nothing in V1 sends email.
- The five Code nodes named under "Embedded rules" embed `src/lead-rules.js`
  byte-identically; `tests/fixtures-check.mjs` fails if any copy drifts.

## Workflow contracts

| Workflow | Trigger | Chain | External calls | Sheets writes |
|---|---|---|---|---|
| `00-demo` | Manual | Demo leads and scoring | none | none (offline demo) |
| `01-discovery` | Manual or daily 06:00 America/Detroit | Places cap and queries → Places text search → Collect places → Normalize and score places → Upsert Sources | Google Places Text Search (New), ≤ 30/day, ≤ 900/month | `Sources` appendOrUpdate by `source_id` |
| `02-research` | Manual or daily 07:00 America/Detroit | Read Intake → Read existing Leads → Prepare Research → Tavily research → Attach research evidence → Ollama advisory note → Score and draft → Upsert Leads | Tavily search, Ollama (internal) | `Leads` appendOrUpdate by `lead_id` |
| `03-gmail-draft` | Manual only | Read Intake suppression → Read approved Leads → Select one approved lead → Create Gmail draft → Record draft ID → Mark drafted | Gmail (create draft) | `Leads` update `lead_id,status,draft_id` |
| `04-requalify` | Manual only | Read Leads for review → Requalify reviewed rows → Update qualified rows | none | `Leads` update `lead_id,score,offer,status,draft_subject,draft_body` |

All nodes have unique names within a workflow; every connection references an
existing node; both properties are asserted by `tests/check.mjs`.

### 00-demo (offline demonstration)

Four fictional rows built in code; `normalize` drops the fourth (Detroit, outside
the city allowlist). Three survive: one eligible at score 100 / `$299`, one
`needs_review` hold (website status `unknown`), one hold from `do_not_contact`.
Output rows carry `research_status='demo_only'` and
`ai_note='Fictional data; never contact'`. No credentials, no Sheets write.
`tests/check.mjs` asserts the exact output shape (3 rows, score 100,
`needs_review`, `hold`).

### 01-discovery (source discovery)

Changed 2026-12-12: the Tavily news searches were replaced by Google Places
Text Search. The full rules are in the
[Places discovery spec](PLACES-DISCOVERY.md); the Tavily version is in git
history.

- Business type × town queries over the same five regional areas (Grand
  Rapids/Kent County, Middleville/Hastings/Barry County, Byron Center/
  Caledonia/Wayland, Holland/Zeeland/Ottawa County, Allegan County), rotated
  by a cursor; at most 30 requests a day and 900 a month, counted in workflow
  static data; manual runs capped at 3.
- `Normalize and score places` dedupes by place id, sets `source_id` =
  `places:<id>`, truncates title (300) and snippet (1200), prefixes
  sheet-unsafe strings, stamps `discovered_at`, and adds the place columns and
  a `discovery_score` (no website or Facebook-only ranks highest).
- Upsert keyed by `source_id`; discovery never edits Intake or Leads.
- A source row is a candidate for manual verification, never a
  registered-business fact; a missing website in Places is not proof of no
  website (README "Workflows"). `tests/discovery-check.mjs` checks the cap,
  dedupe and scoring offline.

### 02-research (evidence + qualification)

- Reads all `Intake` and all existing `Leads` rows every run.
- `Prepare Research` selects at most 10 rows per run: normalizes each Intake
  row, skips rows that normalize to `null`, rows whose `lead_id` already exists
  in Leads, in-run duplicates, and rows blocked by Intake `do_not_contact`
  (matched via the `name + city` dedupe key, so suppression survives spelling
  and punctuation differences).
- Research never overwrites an existing Lead; only new `lead_id`s are upserted.
- `Attach research evidence` records up to 5 valid result URLs
  (`research_links`, `research_results`) and stamps
  `research_status='search_complete_manual_verification_required'`. A Tavily
  result is recorded evidence, not a fact about the business.
- `Ollama advisory note` is advisory only: `ai_note` ≤ 500 chars, default
  "AI unavailable; review links manually." It never changes verification
  fields or the score.
- `Score and draft` = `sheetSafe(qualify(row))` plus the two research columns;
  upsert keyed by `lead_id`.

### 03-gmail-draft (at most one approved draft, never sends)

`Select one approved lead` picks at most **one** candidate per manual run. A
candidate must satisfy all of:

- `status='approved'`, a `lead_id`, and no `draft_id` yet;
- not blocked via Intake `do_not_contact` (dedupe key match), own
  `do_not_contact` not yes;
- `operating_verified` and `contact_verified` yes,
  `website_status='not_found_after_review'`, no `website_url`;
- `offer` in `Free DIY | $99 | $299`;
- a syntactically valid `public_email` not on an `example.*` domain (demo and
  fixture rows can never be drafted);
- `draft_subject` and `draft_body` present, body without the
  `[INSERT VALID BUSINESS POSTAL ADDRESS]` placeholder and containing
  `unsubscribe`.

`Create Gmail draft` is operation `create` only. `Record draft ID` throws if the
Gmail response has no draft id ("check Gmail before retrying" — the duplicate
-draft guard), sets `status='drafted'`, and `Mark drafted` writes exactly
`lead_id,status,draft_id`. Sending is manual, by a human, in Gmail.

### 04-requalify (recompute, don't invent)

Only `Leads` rows with `status='needs_review'`, a `lead_id`, no `draft_id`, and
no opt-out are considered. Each row is re-normalized and must round-trip to its
own `lead_id` (an edited row whose name/city no longer produces the stored key
is skipped, not guessed). Only rows whose recomputed status is `review` are
written back, with exactly `lead_id,score,offer,status,draft_subject,draft_body`
— verification fields are never touched by 04.

## Data contracts (sheets and headers)

Headers are frozen in `templates/*.csv` and are the sheet contracts:

- `Sources`: `source_id,title,url,snippet,query,discovered_at`, plus the
  additive Places columns
  `place_id,address,types,phone,review_count,has_website,website_uri,website_kind,discovery_score`
  (2026-12-12) — upsert key `source_id`.
- `Intake`: `business_name,city,registered_date,industry,source_url,
  operating_verified,website_status,website_url,public_email,contact_url,
  contact_verified,do_not_contact` — manual entry after LARA verification;
  also the suppression record (`do_not_contact` rows are never deleted).
- `Leads`: `lead_id,business_name,city,registered_date,industry,source_url,
  operating_verified,website_status,website_url,public_email,contact_url,
  contact_verified,do_not_contact,score,offer,status,research_status,
  research_links,ai_note,draft_subject,draft_body,created_at,draft_id` —
  upsert key `lead_id`.

Invariants:

- The provisional dedupe key is `key(r) = 'mi:' + normalized(name) + ':' +
  normalized(city)` (lowercase, non-alphanumerics collapsed to single spaces).
  It is provisional; leads are never merged silently.
- Formula-like strings (leading `= + - @`, tab/CR) are escaped by `sheetSafe`
  before every Sheets write; plain values pass through untouched.
- Writes are column-scoped (03 and 04 update only the listed columns) or
  full-row upserts (01, 02). A partial write must never blank other fields
  (README "Sheets mappings and operations").
- `registered_date` is plain text `YYYY-MM-DD`; a date-cell export fails
  normalization.

## Scoring rules (`src/lead-rules.js`)

`normalize(row)` returns `null` unless: `business_name` and city are non-empty,
the city is in the 24-city West Michigan allowlist, `source_url` is absolute
`http(s)`, and `registered_date` is a real calendar date in `YYYY-MM-DD` with
age between −1 and 90 days. Surviving rows are coerced to canonical values
(`yes/no` booleans from `yes/true/1`; `website_status` limited to
`unknown | not_found_after_review | existing`; `public_email` kept only when
`contact_verified` and syntactically valid; `contact_url` only when verified;
all text trimmed and capped at 500 chars).

`qualify(row)` scores:

| Signal | Points |
|---|---|
| Local (city allowlist) | +5 |
| Registered ≤ 30 days ago | +15 |
| `website_status='not_found_after_review'` and no site | +30 |
| `operating_verified='yes'` | +20 |
| Verified contact with a usable email or contact_url | +15 |
| Service-industry keyword in `industry` | +15 |
| Existing site (`website_status='existing'` or any `website_url`) | −40 |

Score is clamped to 0–100. Hold (blocked, `needs_review`, no draft) whenever
any of: `do_not_contact`, existing site, `operating_verified` not yes,
`website_status` not `not_found_after_review`, contact not verified, or no
contact channel. Offers: ≥80 → `$299`, ≥60 → `$99`, ≥40 → `Free DIY`, else
hold. Draft subject/body are fixed templates (postal-address placeholder +
unsubscribe line); they exist only on `review` rows.

Known V1 fact, deliberately recorded: the `$299/$99/Free DIY` offers are
hardcoded in `qualify`. V2 moves pricing into versioned, workspace-scoped
configuration (V2 architecture "Pricing config"); that change must be a
reviewed migration, not a scoring tweak.

## Tests and frozen fixtures

| Check | Command | Enforces |
|---|---|---|
| V1 contract | `node tests/check.mjs` | Unique node names; `active:false`; connections reference existing nodes; Code syntax parses; Gmail is `create` only; lead-rules assertions; offline demo output |
| Docs | `node tests/docs-check.mjs` | Required V2 docs exist; ADR filename/status/heading format; relative links resolve |
| Fixture replay | `node tests/fixtures-check.mjs` | The five embedded rule copies are byte-identical to `src/lead-rules.js`; every frozen case replays identically under the frozen clock |

All three run in CI (`.github/workflows/validate.yml`) on push and pull
request. They are offline checks: they say nothing about live n8n import,
credentials, Sheets mappings, or conversion.

`tests/fixtures/v1-scoring.json` freezes the scoring contract at
`frozen_at: 2026-12-02T12:00:00.000Z`: 18 scoring cases (eligible tiers,
every hold reason, every normalization-null reason, coercion, contact_url-only
eligibility), 4 dedupe-key cases, 6 sheetSafe cases. All rows are fictional;
domains use `example.invalid`; never contact.

### Freeze policy

The fixture is the regression baseline. Expected values regenerate only from
`src/lead-rules.js` itself, so an accidental rule change makes the check fail
rather than silently re-blessing itself.

1. Land the decision first: an ADR if a boundary or gate moves, a contract
   file here if only a schema/detail moves.
2. Change `src/lead-rules.js`, then update the five embedded copies in the
   workflows (the check fails until they are byte-identical again).
3. Re-freeze deliberately: `node tests/fixtures-check.mjs --update`, and
   include the full fixture diff in the pull request.
4. All three checks pass locally and in CI.

Never re-freeze to make an unexplained failure green. An unexpected fixture
diff means the contract changed by accident; revert it instead.
