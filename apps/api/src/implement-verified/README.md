# Verified business facts and licensed assets (M2)

The live-store half of [business facts and assets](../../../../docs/contracts/BUSINESS-FACTS-AND-ASSETS.md).
A generated site may assert only verified public facts and ship only licensed,
attributable assets. This slice stores both with their provenance, omits an
unknown instead of filling it in, and refuses a prohibited fact kind or an
unlicensed asset before anything is written.

It owns no renderer, copy adapter, artifact version, ZIP, preview or
outreach. The generation stream reads the accepted set; the artifact stream
records the accepted assets in its own license manifest.

## What it implements

| Contract clause | Where |
|---|---|
| §1 envelope (`workspace_id`, `lead_id`, `facts`, `assets`) | [`rules.mjs`](rules.mjs) `validateBriefEnvelope` |
| §2 prohibited/uncontracted kinds refuse the whole brief | `PROHIBITED_FACT_KINDS`, `FACT_KINDS`, `validateBriefEnvelope` |
| §3 fact kinds, allowed sources, value shapes | `classifyFact`, `sourceAllowed`, `validateFactValue` |
| §4 omitted means absent (no value is ever stored or returned) | `business_fact.value_json` (NULL on omission), [`store.mjs`](store.mjs) |
| §5 licensed assets with attribution/proof and provenance | `classifyAsset`, `assetPathValid`, `business_asset` |
| §6 acceptance decision tables | `classifyFact`, `classifyAsset` |
| §9 fixture freeze | `node tests/facts-check.mjs` stays the offline rehearsal |

## Store

[migrations/0004_business_facts_and_assets.sql](../../../../migrations/0004_business_facts_and_assets.sql)
adds three workspace-scoped, append-only tables:

- `business_brief` — one immutable version per recording (`brief_id`,
  `lead_id`, `recorded_at`, `recorded_by`). It has a foreign key to the lead
  in the same workspace, so facts cannot attach to a lead that does not
  exist. A regeneration is a new brief, never an edit.
- `business_fact` — one row per offered fact kind, with the §6 `decision`
  and reason. An accepted row carries `value_json`, `source_kind`,
  `source_url`, `observed_at` and `verified = 1`. An omitted row carries the
  kind, reason and reviewed provenance but **`value_json` is NULL**: the
  unverified value is never stored.
- `business_asset` — one row per offered asset path, with `license`,
  `source_url`, `observed_at`, `verified`, and the attribution/proof its
  license requires. Only `decision = 'accept_asset'` rows are materializable;
  a refused asset keeps its reason and is never bundled.

Migration triggers abort every `UPDATE` and `DELETE` on the three tables.
Named `CHECK`s additionally make an accepted fact without provenance, an
omitted fact with a value, or an accepted unlicensed asset impossible at the
store boundary.

## Routes

All routes are admin-scoped; the workspace comes from the bearer token. The
paths are exact literals with query parameters, so the shared router is not
changed.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/business/briefs` | Record one brief version; returns the stored record with accepted facts/assets and the omissions/refusals |
| `GET` | `/v1/business/briefs?lead_id=&limit=` | List the workspace's briefs, newest first |
| `GET` | `/v1/business/brief?brief_id=` | One stored brief with provenance |
| `GET` | `/v1/business/brief/latest?lead_id=` | The newest brief for one lead |

Request body (contract §1, plus the renderer's `kind` label when present):

```json
{
  "schema_version": 1,
  "kind": "business-brief",
  "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
  "lead_id": "mi:demo lawn care:caledonia",
  "facts": [
    { "kind": "business_name", "value": "Demo Lawn Care",
      "source_kind": "state_filing",
      "source_url": "https://lara.example.invalid/filings/2026-demo-lawn-care",
      "observed_at": "2026-11-24", "verified": true }
  ],
  "assets": []
}
```

Response (abridged):

```json
{
  "schema_version": 1,
  "kind": "verified-business-brief",
  "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
  "brief_id": "brief_0123456789abcdef0123",
  "lead_id": "mi:demo lawn care:caledonia",
  "recorded_at": "2026-12-02T12:00:00.000Z",
  "recorded_by": "operator:fixture",
  "facts": [ { "kind": "business_name", "value": "Demo Lawn Care",
               "source_kind": "state_filing", "source_url": "https://…",
               "observed_at": "2026-11-24", "verified": true } ],
  "omitted": [ { "kind": "hours", "reason": "unknown" } ],
  "assets": [],
  "refused_assets": [],
  "summary": { "accepted_facts": 1, "omitted_facts": 1,
               "accepted_assets": 0, "refused_assets": 0 }
}
```

An `omitted` entry never carries a `value`. A `refused_assets` entry carries
`kind`, `path`, `license` and `reason`, never bytes.

### Refusals (nothing is written)

| Status | `error` | When |
|---|---|---|
| 401 / 403 | `unauthorized` / `forbidden` | the scaffold edge: no token, or not admin scope |
| 403 | `verification_requires_human` | the admin actor's first segment names automation (`n8n`, `agent`, `automation`, …): a recorded verification belongs to a human |
| 403 | `workspace_mismatch` | the body's `workspace_id` is not the token's workspace |
| 404 | `lead_not_found` | no such lead in this workspace |
| 404 | `brief_not_found` | unknown or other-workspace brief |
| 422 | `unsupported_schema_version` | `schema_version` is not `1` |
| 422 | `brief_invalid` | malformed envelope/fact/asset record; `field` and `reason` name the problem (unknown field, duplicate kind/path, bad value shape, unsafe asset path) |
| 422 | `brief_refused` | a prohibited kind (`review`, `testimonial`, `rating`, `claim`, `award`) or an uncontracted kind (`business_phone`, …) refused the whole brief; `reason` is `prohibited_kind` or `uncontracted_kind` |
| 422 | `brief_query_invalid` | unknown/malformed list or lookup query |

## Acceptance behavior worth naming

- **A prohibited kind refuses the entire brief.** A valid fact in the same
  request is not saved. No partial brief survives.
- **Unknown means absent.** `value: null`, missing provenance, an unknown
  source, a filing offering a non-registration fact, and an unverified
  channel all produce an omission row with no value. The response never
  echoes the dropped value.
- **Channel facts inherit, never re-verify.** `public_email`/`contact_url` is
  accepted only at the exact value the lead store recorded with
  `contact_verified = 'yes'` by the ingestion contract. A channel the
  ingestion contract rejected is omitted (`channel_not_accepted_by_ingestion`).
- **A brief cannot rename its lead.** `business_name` and `city` must match
  the lead row they are filed under, or they are omitted
  (`conflicts_with_lead_record`); identity is not silently rewritten.
- **Credentials are narrow.** Only `{type, identifier}` with
  `state_trade_license` or `certification`, only from
  `operator_verification`, only with a public source URL. "Insured",
  "bonded" and "award-winning" cannot be expressed.
- **Assets are transferable.** `CC0-1.0`, `CC-BY-4.0` (attribution required),
  `OFL-1.1` and `purchased-commercial` (proof required) only. A logo, a
  scraped photo or an unknown license is refused. An absolute, traversal,
  URL-shaped or query-bearing path refuses the whole brief.
- **No URL is fetched.** The store records the licensor's page; it never
  downloads an asset or follows a citation.

## Wiring

The wiring stream adds one call inside `createApp`, after the store is open:

```js
import { registerVerifiedFactsRoutes } from './implement-verified/routes.mjs';

registerVerifiedFactsRoutes({ add, scoped, withJson, db });
```

It returns the store, whose `acceptedBrief(workspaceId, leadId)`,
`acceptedFacts(...)` and `acceptedAssets(...)` are the direct read seam for
the generation stream.

## Tests

`apps/api/test/implement-verified/` drives the real `createApp` HTTP server
and the real SQLite store (the scaffold's `scoped`/`withJson` are not
exported, so the harness mirrors the bearer edge exactly, as the M3 preview
harness does):

- `facts.test.mjs` — the frozen facts fixture's three briefs replayed
  through `POST /v1/business/briefs`; accepted/omitted sets and asset
  sets match the fixture; edge cases, refusal cases, provenance and
  omission-without-value; channel inheritance and lead-identity conflicts;
  value-shape refusals.
- `assets.test.mjs` — license allowlist, attribution/proof, kind refusal,
  path safety, and a recording outbound guard proving a source URL is never
  fetched.
- `surface.test.mjs` — auth and scope, workspace isolation, listing/read/latest,
  append-only triggers, restart persistence, and the human-actor guard.

Run `npm --prefix apps/api test` from the repository root.
