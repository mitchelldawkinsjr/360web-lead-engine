# M4 acceptance tests — API surface (AC-001, AC-002, AC-003)

This directory holds the API half of the M4 acceptance suite (workstream H,
verification-first). Every test is named with its acceptance id and every
fixture is fictional (`AGENTS.md`: no real lead, contact, token or credential;
hosts use the reserved `.invalid` TLD, RFC 2606).

The acceptance lines:

> verified owner obtains exact ZIP; imported bytes match approved preview

> unauthorized/expired/replayed claims cannot access artifacts

> independent customer can complete free launch with no purchase once L&O gate
> is satisfied

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repo root: `node --test 'test/**/*.test.mjs'`. The milestone gate also runs
`tests/m4-acceptance-check.mjs`, which proves the preview half of AC-001 and
AC-003 (the gate does not call `apps/preview` directly).

## The map: acceptance line → file → status

| AC line | File | Status today |
|---|---|---|
| AC-001 — verified owner downloads the exact bound ZIP, byte-identically and repeatably | `ac-001.verified-owner.test.mjs` | Wired; run by the app suite |
| AC-001 — a tampered or replaced stored version refuses and serves no bytes | `ac-001.verified-owner.test.mjs` | Wired; run by the app suite |
| AC-001 — the claim is idempotent and bound to workspace, claimant and one immutable version | `ac-001.verified-owner.test.mjs` | Wired; run by the app suite |
| AC-001 — no link, visit or other workspace verifies an owner | `ac-001.verified-owner.test.mjs` | Wired; run by the app suite |
| AC-001 — the optional L&O offer never gates the download; unavailable mode keeps manual upload | `ac-001.verified-owner.test.mjs` | Wired; run by the app suite |
| AC-001 — imported bytes and the approved private preview are the downloaded ZIP bytes | `ac-001.verified-owner.test.mjs` | Wired; run by the app suite |
| AC-001 — the binding and bytes survive a restart over the same store | `ac-001.verified-owner.test.mjs` | Wired; run by the app suite |
| AC-002 — anonymous, ingest-scoped, cross-tenant and unbound callers never receive the ZIP | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — expired, revoked and invented claim states fail closed | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — revocation after a successful download refuses the next request; received bytes stay owned | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — the mint refuses stale/future/overlong/wrong-audience/query/cross-tenant requests | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — an in-window retry is the identical delivery; after the window it is a replay denial | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — a token before its `iat`, for another audience, or with an extra identity field refuses | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — expiry or revocation between mint and counter refuses at the counter | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — a failed store verification consumes nothing; restored bytes deliver first | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — duplicate/concurrent redemptions produce exactly one first delivery | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — a cross-tenant exchange token resolves nothing | `ac-002.unauthorized-artifacts.test.mjs` | Wired; run by the app suite |
| AC-002 — pure gate properties: states, request shape, counter re-read, window, idempotent binding | `ac-002.claim-gates.property.test.mjs` | Wired; run by the app suite |
| AC-003 — the CTA offers $0/guided/done-for-you at configured prices, with no paywall or required call | `ac-003.free-launch.test.mjs` | Wired; run by the app suite |
| AC-003 — the free tier choice and the assistance request are separate acts | `ac-003.free-launch.test.mjs` | Wired; run by the app suite |
| AC-003 — an independent customer completes the free launch from the manual ZIP with no purchase | `ac-003.free-launch.test.mjs` | Wired; run by the app suite |
| AC-003 — publication refuses until import, preview, owner OAuth and explicit approval all exist | `ac-003.free-launch.test.mjs` | Wired; run by the app suite |
| AC-003 — a third import door, a bypassed validator or tampered bytes never stage | `ac-003.free-launch.test.mjs` | Wired; run by the app suite |
| AC-003 — pure gate properties: no purchase/credential field, free-route gates, content preservation, G6 snapshot, free tier | `ac-003.free-launch.property.test.mjs` | Wired; run by the app suite |

The wiring stream (I) mounted the M4 routes in the shipped apps, so these
tests run unskipped. If the landed shape differs, adjust the declared surface
in `m4-api.mjs` and this README **first**; the contract behavior asserted by
the tests is not adjustable here.

## Declared surface

All route helpers and config knobs are named once in `m4-api.mjs` and
`tests/helpers/m4-fixture.mjs`. The HTTP suite starts the shipped API through
`createApp(config, { now, rules })` on an ephemeral port over a real
file-backed SQLite store and a temporary artifact directory (ADR 0006). The
workspace and actor come from the bearer token, never a body.

### Config

- `databasePath` — the live SQLite file the app opens.
- `artifactsDir` — the private artifact root. A version lives at
  `<artifactsDir>/<artifact_id>/files/<path>`, with the out-of-band
  `manifest.json` and the deterministic `bundle.zip` beside `files/`
  (`tests/helpers/m4-fixture.mjs` `seedArtifact` writes this layout).
- `claimExchangeKeyHex` — the rehearsal-only 64-hex AES-256-GCM key. Never an
  environment key.
- `claimCtaPricing` — the frozen claim-CTA fixture's offer values projected
  into a `claim-pricing-config` record, so the CTA proves configured prices
  rather than a hardcoded table. A deployment supplies the same record through
  `CLAIM_CTA_PRICING_CONFIG` / `CLAIM_CTA_PRICING_FILE`.
- `launchAdapterMode: 'mock'` — the L&O adapter port runs against the mock.
- The harness clock is passed as `createApp`'s `now` option; the exchange
  windows are proved by advancing it (no sleeping).

### Routes

| Method and path | Caller | Body / query | Answer |
|---|---|---|---|
| `POST /v1/claims/challenges` | admin bearer | `{ challenge: { lead_ref } }` | the challenge (with its generated `owner_ref`) and the prepared manual-send message carrying the single-use code |
| `POST /v1/claims/challenges/complete` | admin bearer | `{ completion: { challenge_id, code } }` | the stored `email_challenge` verification — the only way that method is written |
| `POST /v1/claims/verifications` | admin bearer | `{ verification }` | a named `manual_review` only, with `reviewed_by` equal to the token's actor; an `email_challenge` body refuses `verification_requires_challenge` |
| `POST /v1/claims/authorize` | admin bearer | `{ attempt }` | a claim id (top level, under `claim`, or under `binding`) plus an `idempotent` marker (top level or under `binding`/`claim`); the version must exist at `<artifactsDir>/<artifact_id>/manifest.json` with this workspace, lead and digest, so seed the artifact first |
| `GET /v1/claims/{claim_id}/download` | admin bearer | — | the rights/license notice projection, and the optional handoff offer at `offer` or `offers[0]` |
| `GET /v1/claims/{claim_id}/zip` | admin bearer | `owner_ref`, `artifact_id`, `bundle_sha256` in the query | `application/zip` bytes exactly equal to the stored deterministic archive; repeatable |
| `GET /v1/claim-cta` | admin bearer | `lead_ref`, `artifact_id` | the composed CTA (`offers`, `free_route`, `preselected_tier`, `controls`, `pricing_config_version`) |
| `POST /v1/claim-cta/tier-choice` | admin bearer | `{ choice }` | the recorded tier choice |
| `POST /v1/claim-cta/assistance` | admin bearer | `{ assistance }` | the recorded assistance request |
| `POST /v1/claim-exchange/mint` | sealed request (no bearer) | `{ request: <sealed blob> }` | `{ token: <sealed opaque blob> }` |
| `POST /v1/claim-exchange/redeem` | sealed token (no bearer) | `{ token }` | `{ delivery, first, bundle_zip_base64 }` |
| `POST /v1/launch-and-own/imports` | admin bearer | `{ attempt }` | the staged import (`staged` or the bare record) |
| `POST /v1/launch-and-own/publications` | admin bearer | `{ attempt }` | the launch authorization (`launch` or the bare record) |
| `GET /v1/lifecycle-events` | admin bearer | `claim_id` | the claim's events under `events`, `results` or `rows` |

The two exchange route literals are contract-frozen
(`docs/contracts/VERSIONED-CLAIM-EXCHANGE.md` §3–§4). The other paths are this
suite's declared surface; they are not frozen by a contract. A refusal is a
JSON body with the contract code under `error` or `refusal` and one of
400/401/403/404/409/410/422.

The exchange blobs use the shipped sealed-ticket pattern: AES-256-GCM under
the 64-hex key, one base64url blob of `iv | ciphertext | tag`, and a
per-purpose AAD (`lead-engine-claim-exchange-request:v1`,
`lead-engine-claim-exchange-token:v1`). `sealRecord`/`openRecord` in
`tests/helpers/m4-fixture.mjs` are the test-side implementation.

### Exchange delivery envelope

A successful redemption answers `application/json`:

```json
{
  "delivery": {
    "schema_version": 1,
    "kind": "claim-exchange-delivery",
    "exchange_id": "xch_<20 lowercase hex>",
    "manifest": { "...": "the frozen out-of-band manifest" },
    "bundle_zip_sha256": "<64 hex of the decoded ZIP bytes>"
  },
  "first": true,
  "bundle_zip_base64": "<the stored bundle.zip>"
}
```

The manifest never rides a header: at the handoff limits (128 files, 240-char
paths) it overflows default client and proxy header buffers. `redeem` in
`m4-api.mjs` decodes the archive into `bytes` for the suites.

An in-window retry returns the identical bytes and envelope with
`first: false`; an at/after-`exp` replay returns no bytes and refuses
`exchange_replay_denied`.

## Invariants the HTTP suites hold

- **The claim binds the token's workspace, the verified claimant and one
  immutable artifact version.** A client-supplied claim/artifact id/digest is
  a claim to verify against the store, never an address to resolve. The
  verified claimant comes from a completed email challenge (`verifyOwner` in
  `m4-api.mjs`) or a named manual review; a posted `email_challenge` record
  verifies nobody.
- **The direct download serves the stored `bundle.zip` verbatim and never
  consumes the claim.** Every live/outcome/security-recorded claim state still
  downloads; only `revoked` and `expired` refuse.
- **The exchange re-reads the claim at the counter** (a mint-time approval is
  worth nothing), verifies the stored file set and both digests before
  consuming, and consumes exactly once. A retry inside `[iat, exp)` returns the
  same delivery; a replay at/after `exp` refuses.
- **A failed delivery spends nothing.** A tampered file or archive refuses,
  and the same token can deliver first after the bytes are restored.
- **Nothing in either shape can name a destination or a grant.** A URL,
  account hint, artifact id on the redemption body, deploy flag or provider
  credential refuses by shape. The token authorizes a delivery only, never a
  deployment.
- **A free launch has no purchase.** Neither the import, the publication, the
  rights notice nor the offer carries a price, payment, checkout, order or
  credential field; the L&O gate (import + preview + owner OAuth + explicit
  approval) is the only condition.

## Adversarial cases

- anonymous, ingest-scoped, cross-tenant and unbound callers;
- expired, revoked and out-of-vocabulary claim states;
- revocation after a successful download (received bytes remain the owner's);
- stale, future and overlong mint windows; wrong audience; query string or GET
  on a frozen POST route;
- a token before its `iat`, a foreign-purpose seal, an overlong token life, an
  extra `owner_ref` on the token, and a body carrying an `artifact_id`, URL or
  deploy flag;
- expiry or revocation between mint and redemption (the counter re-read);
- a tampered stored file before redemption, then restoration (no consumption
  on the failed attempt);
- two concurrent redemptions and a later retry (exactly one `first: true`);
- cross-tenant exchange tokens and download binds;
- a third import door, a bypassed validator, a manual attempt claiming a
  delivered manifest, and tampered imported bytes;
- a publication without import, preview, owner OAuth or approval, an approval
  of other bytes, and an attempt carrying a repository/deploy/provider
  credential.

## Shared fixtures and helpers

The feature streams can reuse these instead of re-deriving:

- `apps/api/test/m4/m4-api.mjs` — the declared HTTP seam: `withM4Api`,
  `seedClaimWorld`, `seedArtifact`, `seedVerificationStore`, `seedClaimStore`,
  `verifyOwner` (the challenge → complete flow), `recordVerification`
  (manual review only), `authorizeClaim`, `downloadZip`, `readNotice`, `mint`,
  `redeem`, `postImport`, `postPublication`, `readClaimCta`,
  `recordTierChoice`, `recordAssistance`, `readLifecycleEvents`,
  `deliveryEnvelopeOf`, `assertRefused`, the clock and `ROUTES`/`TOKENS`.
- `tests/helpers/m4-fixture.mjs` — frozen-claim builders: verification and
  manual-review records, claim attempts and records, download requests,
  rights notices, handoff offers, exchange requests/tokens/records/artifacts,
  L&O import/staged/preview/connection/approval attempts, the CTA offer set and
  free route, the preview fixture directory/config, the lead item, lifecycle
  event constants, `ROUTES`, `M4_CONFIG`, `purchaseShapedKeys` and
  `assertManifestIdentity`.
- `tests/helpers/zip.mjs` — the deterministic ZIP profile builder/parser and
  the shared `bundle_sha256` formula, used to compare served, previewed and
  imported bytes without trusting the app's arithmetic.
- `tests/helpers/property.mjs` — the repository's zero-dependency seeded
  property harness.
- `apps/api/test/helpers.mjs` — the existing frozen-clock HTTP harness and
  fictional tokens (`withApi`, `testConfig`, `TOKENS`, `frozenRules`).

A green acceptance run says nothing about a live L&O bridge, a real email
challenge, a provider account or a publication; those remain human-gated
(G5/G6). It charges nothing, contacts nobody and publishes nothing.
