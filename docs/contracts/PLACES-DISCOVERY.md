# Google Places discovery spec

**Status:** Accepted by the owner on 2026-12-12, revision 1. It replaces V1's
Tavily news-search discovery in `01-discovery`. The workflow export in
[`workflows/01-discovery.json`](../../workflows/01-discovery.json) implements
it. `node tests/discovery-check.mjs` checks the cap, query rotation, dedupe and
scoring offline. No live Places request, n8n import or Google Cloud setting has
been validated by that check.

## 1. Why

V1 discovery ran five Tavily web searches a day for news of openings and ribbon
cuttings ([V1 baseline inventory](V1-BASELINE-INVENTORY.md)). It returned news
clippings, not businesses: every row needed a human to find out whether a
real business sat behind the link. Google Places API (New) Text Search returns
real business listings with a stable place id, an address, categories, a phone
number, a review count, and whether Google knows a website.

## 2. What stays the same

- **The output is still the `Sources` sheet**, upserted by `source_id`. The six
  V1 columns keep their names and meaning. The new columns are additive only
  ([`templates/sources.csv`](../../templates/sources.csv)). This is what the
  signed-off [n8n ingestion contract](N8N-INGESTION-AND-CUTOVER.md) §6 fixes for
  `01-discovery`: sources are candidates for manual verification, not store
  records, and discovery posts to no endpoint.
- **Discovery never edits Intake or Leads.** A source row is a candidate. An
  operator still verifies the business and enters an Intake row by hand.
- **The schedule is unchanged:** manual, or daily at 06:00 America/Detroit
  once activated. The workflow ships inactive.
- `02-research` is unchanged and still uses Tavily for research evidence.

## 3. Searches

One Text Search request per query, `textQuery: "<business type> in <town>, MI"`,
`pageSize: 20`, first page only (no pagination, so one query is one billed
request).

**Areas.** The five V1 discovery areas, expanded to the towns in each that are
on the V1 city allowlist in [`src/lead-rules.js`](../../src/lead-rules.js), so
a candidate can pass `normalize` later:

| V1 area | Towns searched |
|---|---|
| Grand Rapids / Kent County | Grand Rapids, East Grand Rapids, Kentwood, Wyoming, Grandville, Walker, Comstock Park, Rockford, Lowell, Ada, Cutlerville |
| Middleville / Hastings / Barry County | Middleville, Hastings |
| Byron Center / Caledonia / Wayland | Byron Center, Caledonia, Wayland, Dorr |
| Holland / Zeeland / Ottawa County | Holland, Zeeland, Hudsonville, Jenison |
| Allegan County | Allegan, Plainwell, Otsego |

**Business types.** The service industries the V1 score already rewards:
lawn care, landscaping, cleaning service, contractor, repair shop, hair salon,
barber, photographer, fitness studio, plumber, electrician, auto detailing,
painter, pet grooming, catering, bakery, coffee shop, spa, roofing, handyman.

**Rotation.** 24 towns × 20 types = 480 queries. A cursor in workflow static
data walks them town-first, so each day's 30 queries spread across the region.
The full set repeats about every 16 days.

## 4. Request and field mask

```
POST https://places.googleapis.com/v1/places:searchText
X-Goog-Api-Key: <from the n8n credential>
X-Goog-FieldMask: places.id,places.displayName,places.formattedAddress,places.types,places.nationalPhoneNumber,places.websiteUri,places.userRatingCount
Content-Type: application/json

{"textQuery": "lawn care in Caledonia, MI", "pageSize": 20}
```

The field mask is required: Text Search (New) has no default field list and
returns an error without one. `nationalPhoneNumber` is used rather than
`internationalPhoneNumber`. Both are in the same SKU, and the national form
does not start with `+`, which the sheet escape would otherwise prefix.

## 5. Stored fields

Per place, deduped by place id within a run, and across runs by the upsert key
`source_id = "places:" + id`:

| Column | From | Notes |
|---|---|---|
| `source_id` | `"places:" + id` | upsert key; dedupe |
| `title` | `displayName.text` | ≤ 300 chars, sheet-escaped |
| `url` | `https://www.google.com/maps/place/?q=place_id:<id>` | link the operator opens to verify |
| `snippet` | address, types, review count, website kind | ≤ 1200 chars |
| `query` | the `textQuery` | provenance |
| `discovered_at` | run time | ISO 8601 |
| `place_id` | `id` | |
| `address` | `formattedAddress` | public listing address |
| `types` | `types`, `\|`-joined | category |
| `phone` | `nationalPhoneNumber` | see §7 |
| `review_count` | `userRatingCount` | 0 when absent |
| `has_website` | `websiteUri` present | `yes` / `no` |
| `website_uri` | `websiteUri` | empty when absent |
| `website_kind` | derived | `none`, `facebook_only`, `website` |
| `discovery_score` | derived | §6 |

## 6. Discovery priority

`discovery_score` ranks candidates for the operator. It is not the V1 score,
it never feeds `qualify`, and it is never stored as a fact about a business.

| Website | Base | Reviews ≥ 10 | Reviews 1–9 |
|---|---|---|---|
| none (`websiteUri` absent) | 70 | +30 | +15 |
| Facebook only (`facebook.com`, `fb.com`, `fb.me` hosts) | 60 | +30 | +15 |
| any other website | 0 | — | — |

Reviews raise the score because they suggest a business that operates. A
business with a real website scores 0 and is kept only as a record; V1 holds
existing-site leads, and redesign is a separate segment
([ADR 0005](../adr/0005-explicit-redesign-segment.md)).

**A missing `websiteUri` is not proof of no website.** Google's listing can be
incomplete. Before a lead reaches review, the research step must still check
for a website: the operator researches the candidate (02-research's search
evidence plus their own check) and records `website_status =
not_found_after_review` only after that review. Nothing from Places sets
`website_status`, `operating_verified` or `contact_verified`.

## 7. Contact boundary

The signed-off [public contact verification contract](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
does not allow a phone as a contact channel in `schema_version: 1` (§8,
decision 2). The `phone` column is therefore a discovery observation from a
public business listing, for the operator's verification only. It never
enters Intake or the lead store as a contact channel and is never used for
outreach until a `schema_version: 2` contract adds phone with source rules.
Addresses come from the public business listing; registered-agent or personal
data is never requested or stored.

## 8. Rate limits and cost

**Caps.** At most **30 Places requests a day** and **900 a month**. When the
monthly count reaches 900, discovery makes no request until the next calendar
month (America/Detroit). 30 × 31 = 930, so in a 31-day month the monthly cap
stops the last day's run early. 900 leaves 100 events of headroom under
Google's 1,000 free monthly Enterprise events (§9) for manual test runs and
retries.

**Counter.** The counter lives in n8n workflow static data
(`$getWorkflowStaticData('global')`) in the `Places cap and queries` node:
`places_day`, `places_day_count`, `places_month`, `places_month_count` and the
rotation `places_cursor`. A request is counted when it is planned, before it is
sent, so a failed call still counts. Static data fits because the signed-off
ingestion contract gives discovery no store or endpoint; the SQLite store
([ADR 0006](../adr/0006-vps-node-sqlite-stack.md)) holds leads, not discovery
bookkeeping.

**Known limit.** n8n saves static data only for production (trigger) runs.
Manual runs therefore get a fixed cap of 3 requests and are not counted. The
100-event headroom covers about 33 manual runs a month. The Cloud Console
quota below is the hard backstop.

**Hard backstop: Google Cloud Console quota.** In the Google Cloud project that
owns the key: APIs & Services → Places API (New) → Quotas → set the
requests-per-day limit for Text Search (`SearchTextRequest per day` or the
equivalent row) to about **30**. Google then refuses further calls that day,
whatever the workflow does. Also set a billing budget alert on the project.

**Key restrictions.** In APIs & Services → Credentials, restrict the API key to
the **Places API (New)** only, and add an **IP address** application
restriction for the VPS's public IP.

## 9. Billing, as checked on 2026-12-12

| Source | What it said |
|---|---|
| [Places SKU details](https://developers.google.com/maps/billing-and-pricing/sku-details/places.md.txt) | `places.id` triggers Text Search Essentials (IDs Only). `places.displayName`, `places.formattedAddress` and `places.types` trigger Text Search Pro. `places.websiteUri`, `places.nationalPhoneNumber`, `places.internationalPhoneNumber` and `places.userRatingCount` trigger **Text Search Enterprise**. A request is billed at "the highest SKU applicable to the requested fields". |
| [Places usage and billing](https://developers.google.com/maps/documentation/places/web-service/usage-and-billing) | "You are then billed at the highest SKU applicable to your request." Free caps per tier: Pro 5,000 events a month, Enterprise 1,000 events a month; Essentials (IDs Only) is unlimited. |
| [Pricing list](https://developers.google.com/maps/billing-and-pricing/pricing) | Text Search Enterprise and Enterprise + Atmosphere: **1,000** free billable events a month. The first paid band for Text Search Enterprise is $35.00 per 1,000 events. |
| [Text Search (New)](https://developers.google.com/maps/documentation/places/web-service/text-search) | POST `https://places.googleapis.com/v1/places:searchText`. "There is no default list of returned fields in the response. If you omit the field mask, the method returns an error." `pageSize` is 1–20; at most 60 results across pages. |

So this field mask bills every request as one **Text Search Enterprise** event,
the highest tier among its fields, with 1,000 free events a month. That matches
the planning assumption, so the 30-a-day / 900-a-month caps stand. Prices and
caps change; re-check these pages before raising a cap.

## 10. Keys and credentials

- The API key never appears in git, workflow JSON, fixtures or docs.
- In n8n, create a **Header Auth** credential with name `X-Goog-Api-Key` and the
  key as its value, and select it in the `Places text search` node. This is the
  same pattern the Tavily and ingestion credentials use. An environment
  variable on the VPS is the only other acceptable home.
- The repository has no `.env.example`, so no placeholder was added.
- `tests/discovery-check.mjs` fails if a Google API key pattern appears in the
  workflow export.

## 11. Known gap: the V1 90-day window

Places returns established businesses, and it gives no registration date.
V1 `normalize` still requires a Michigan filing date within the last 90 days.
An operator verifying a Places candidate still looks up the LARA filing; a
business filed more than 90 days ago will not pass `normalize` and will not
become a lead. This spec does not change eligibility (AGENTS.md: do not
silently weaken eligibility). Admitting established no-website businesses
needs its own reviewed decision and scoring change, like the redesign segment.

## 12. Rollback

The Tavily version of `01-discovery` is in git history. Rollback is re-importing
that export and reselecting the Tavily credential. The `Sources` sheet keeps the
added columns, which the old workflow leaves empty.

## References

- [V1 baseline inventory](V1-BASELINE-INVENTORY.md)
- [n8n ingestion and cutover](N8N-INGESTION-AND-CUTOVER.md)
- [Public contact verification and suppression](PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md)
- [ADR 0006: Node and SQLite on the owner's VPS](../adr/0006-vps-node-sqlite-stack.md)
