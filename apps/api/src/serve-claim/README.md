# Serve the claim CTA — API slice (M4 workstream A)

The API half of [the claim CTA and tier offers contract](../../../../docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md)
(`schema_version: 1`): compose the one offer set — **$0 ZIP ownership**, a
configured guided launch and a configured introductory professional launch —
from the workspace's versioned pricing configuration and one frozen artifact,
and record the CTA's two separate controls.

The offer rules, the free route, the tier-choice and assistance allowlists and
the CTA composition are **not re-implemented here**. They live in
[`src/claim/claim-cta-rules.mjs`](../../../../src/claim/claim-cta-rules.mjs),
which `node tests/claim-cta-check.mjs` pins. This slice owns only the runtime
the contract leaves open: the artifact/pricing reads, the SQLite records, and
the authenticated HTTP seam.

## Surface

| Method | Path | Scope | What it does |
|---|---|---|---|
| `GET` | `/v1/claim-cta?lead_ref=&artifact_id=` | `admin` | the composed CTA (`{ cta }`): three offers, free route, `preselected_tier: 'free'`, both controls, `pricing_config_version`, artifact identity |
| `POST` | `/v1/claim-cta/tier-choice` | `admin` | `{ choice: { workspace_id, lead_ref, tier, chosen_at } }` → the recorded choice |
| `POST` | `/v1/claim-cta/assistance` | `admin` | `{ assistance: <assistance-request-record> }` → the recorded request |

The workspace and actor come from the bearer token, never the body or query.
A body that names another workspace refuses `workspace_mismatch`. The CTA read
refuses unknown query fields (`cta_request_malformed`), an unknown lead
(`lead_not_found`), an unknown artifact (`artifact_not_found`) and a manifest
bound to another workspace, lead or version (`artifact_version_mismatch`).

The two controls are separate routes with separate allowlists: a tier choice
carrying an `assistance_note`, `book_call` or any other field refuses
`claim_bundles_assistance`; an assistance request carrying a tier, price,
contact channel or message body refuses `assistance_request_overprivileged`.

## Prices come from configuration

`pricing-config.mjs` reads a `claim-pricing-config` record from the app config
(one of `config.claimCtaPricing`, `config.claimPricing`,
`config.claimCta.pricing`, or the file named by `config.claimCta.pricingFile`).
`loadClaimPricingConfig(env)` is the environment reader the wiring stream may
call from `src/config.mjs` (`CLAIM_CTA_PRICING_CONFIG` inline JSON or
`CLAIM_CTA_PRICING_FILE` a path).

```json
{
  "schema_version": 1,
  "kind": "claim-pricing-config",
  "workspaces": [{
    "workspace_id": "5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41",
    "pricing_config_version": "pricing-2026-12-v1",
    "guided": { "price_usd": 99 },
    "done_for_you": { "price_usd": 299, "introductory": true, "standard_price_usd": 399 }
  }]
}
```

The free claim is always `$0`; a config that prices it refuses
`free_tier_priced`. A paid tier with no positive configured price refuses
`price_not_configured`. Optional `statement` wording may ride the config; if it
does not display the configured price (or the standard price for an
introductory offer), the frozen rules refuse rather than render. A missing
config refuses `pricing_unavailable` — there is no hardcoded fallback. Because
the source is read per request, a config change re-renders the CTA; it never
edits a record.

## Wiring (owned by the wiring stream)

`src/server.mjs` is scaffold-owned and is not edited by this slice. Add one
call inside `createApp`, after the router and `scoped`/`withJson` exist:

```js
import { registerClaimCtaRoutes } from './serve-claim/routes.mjs';

registerClaimCtaRoutes({ add: router.add.bind(router), scoped, withJson, db, config });
```

`config` must carry the artifact root (`artifactsDir`) and one pricing source.
The claim origin (`apps/claim`) calls the held-claim versions of these routes
(`/v1/claim-origin/...`, [`claim-origin`](../claim-origin/README.md)) over HTTP
under its own `claim` token; it does not import this app.

## Records

`claim_tier_choice` and `claim_assistance_record` are created lazily in the
same SQLite file (ADR 0006), workspace-scoped and append-only (update/delete
triggers abort). The assistance table carries only the contract's allowlist
plus an internal `recorded_at`; there is no column for a tier, price, contact
channel or message body. An identical tier choice or assistance id replayed
appends nothing twice.

## Invariants

- all three tiers always offered, paid ones included; free is `$0`;
- no payment or call step on the free route; the assistance ask is never a step;
- only `free` may be the highlighted default, and it is the only value this
  slice composes;
- workspace scoping from the token on every read and write;
- the claim reference on an assistance record is verified against the claim
  store when that store is present;
- no charge, checkout, call, send or publish path exists here.

A green slice test says nothing about a live claim origin, a real claimant or
a rendered page; per-deploy evidence remains G7's.
