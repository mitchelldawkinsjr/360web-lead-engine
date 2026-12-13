# Versioned claim exchange (M4 workstream D)

The runtime half of
[`docs/contracts/VERSIONED-CLAIM-EXCHANGE.md`](../../../../docs/contracts/VERSIONED-CLAIM-EXCHANGE.md)
(`schema_version: 1`): a short-lived single-use opaque token, minted from an
opened owner-facing ticket and redeemed server-to-server by Launch & Own. The
token is bound to one audience and one workspace tenant, retrieves the private
artifact with checksum and manifest verification, consumes retry-safely, and
refuses a revoked or expired claim at the counter.

The verdicts are **not re-implemented here**. They live in
[`src/claim/claim-exchange-rules.mjs`](../../../../src/claim/claim-exchange-rules.mjs),
which `node tests/claim-exchange-check.mjs` pins. This slice owns only the
runtime the contract leaves open: sealing, the claim/store reads, the
consumption ledger, and the authenticated-server HTTP seam.

## Surface

| Method | Path | Caller | Answer |
|---|---|---|---|
| `POST` | `/v1/claim-exchange/mint` | sealed bridge request, no bearer | `{ token: <sealed opaque blob> }` |
| `POST` | `/v1/claim-exchange/redeem` | sealed token, no bearer | `{ delivery, first, bundle_zip_base64 }` |

Both are the contract's frozen literals. Any query string or non-POST method
refuses `exchange_route_forbidden` before the body is read. The mint body is
exactly `{ request }`; the redemption body is exactly `{ token }`. An artifact
id, URL, account hint, deploy flag or other invented field refuses by shape.

The redemption body is JSON: `delivery` is the contract envelope
(`schema_version`, `kind`, `exchange_id`, `manifest`, `bundle_zip_sha256`),
checked by `checkDeliveryEnvelope` before it is sent; the retry marker `first`
and the ZIP (`bundle_zip_base64`) sit beside it. Nothing that grows with the
bundle rides a header, so a maximum-shape bundle reaches a default client.

## Files

| File | Contents |
|---|---|
| `routes.mjs` | `registerVersionedClaimExchangeRoutes({ add, db, config, claims, now })` — the one wiring seam; body allowlists, method/query teeth, delivery response |
| `exchange.mjs` | `createVersionedClaimExchange` — unseal, mint projection, counter re-read, store verification, single-use consumption, delivery |
| `seal.mjs` | the shipped AES-256-GCM/base64url sealed-ticket mechanism, per-purpose AAD, 2048-character plaintext cap |
| `claims.mjs` | read-only workspace-scoped claim-log access (`claim_record`, then `claims`/`claim`; injectable) |
| `storage.mjs` | serve-time verification of the stored version: manifest identity, per-file SHA-256, recomputed `bundle_sha256`, deterministic archive rebuild |
| `zip.mjs` | the storage contract's deterministic ZIP profile used by that verification |
| `schema.mjs` | the workspace-scoped append-only `claim_exchange` ledger |

## Wiring (owned by the wiring stream)

`src/server.mjs` is the scaffold entry point and is not edited by this slice.
Inside `createApp`, after the store is open and the existing areas are
registered:

```js
import { registerVersionedClaimExchangeRoutes } from './implement-versioned/routes.mjs';

registerVersionedClaimExchangeRoutes({
  add: (method, path, handler) => router.add(method, path, handler),
  db,
  config,
  // Optional: the claim store's own resolver, (workspaceId, claimId) => claim[].
  // Omitted, the workspace's `claim_record` table is read read-only.
  // claims: (workspaceId, claimId) => ...,
  now, // the same clock createApp was given
});
```

`config` supplies `claimExchangeKeyHex` (the per-environment 64-hex shared
key), `artifactsDir` (the private artifact root), and `tokens` is not used by
these routes. The claim record is read from `claim_record` by default; a
differently shaped store injects its resolver through `claims`.

## Invariants

- **Binding only crosses.** The token carries no `lead_ref`, `owner_ref`,
  tier, price, channel value or URL. The bridge request's artifact id and
  digest are cross-checked against the workspace's own claim record; the token
  is projected from the record's values, never echoed from the client.
- **The mint is repeatable; consumption is single-use.** A lost mint response
  retries to a fresh token. Redemption records one ledger row under
  `(workspace_id, exchange_id)` in an immediate transaction before the bytes
  leave; an in-window retry is the identical delivery with `first: false`.
- **The counter re-reads the claim.** Revocation or expiry between mint and
  redemption refuses before any byte moves. Revocation outranks an in-window
  retry.
- **The store is verified, not trusted.** The served bytes are the stored
  deterministic `bundle.zip`; per-file SHA-256, the file set, the recomputed
  `bundle_sha256` and the archive rebuild must all agree. A failed read spends
  nothing, so the same token delivers first after the bytes are restored.
- **No URL fetch, no client address.** The routes are two frozen literals;
  there is no URL field and no fetch code path. The artifact is resolved only
  from Lead Engine's own root by the claim's binding.
- **No deployment authority.** The envelope is delivery-only. A URL, account,
  repository, deploy or publish field cannot ride the envelope or manifest;
  the token authorizes a delivery and nothing else.
- **Append-only audit.** The exchange ledger aborts UPDATE and DELETE.

## Tests

`apps/api/test/implement-versioned/` starts the real `createApp` over a real
file-backed SQLite store and the frozen claim-bundle artifact, mounts the slice
exactly as the wiring stream will, and proves:

- the canonical mint's opaque shape, projected binding, 60-second window and
  fresh repeatable token;
- stale/future/overlong/wrong-audience/wrong-purpose/wrong-key/query/GET
  refusals and client-supplied artifact-id/digest/owner/tenant cross-checks;
- exact ZIP bytes, envelope identity, in-window retry idempotence, replay and
  unused-token expiry;
- before-`iat`, foreign-audience, identity-field, overlong and overprivileged
  body refusals;
- revocation/expiry between mint and counter, revocation after delivery,
  tampered file and archive (no consumption), missing store, concurrent
  redemptions (exactly one `first`), cross-tenant/unknown/wrong-version tokens,
  every exchangeable state still delivering, and a restart over the same store;
- the transport/source teeth and the append-only ledger.

Run `npm --prefix apps/api test` from the repo root. The M4 milestone suite in
`test/m4` stays skipped for this slice until the verification/claim-binding
routes and the wiring land; its exchange assertions are mirrored here without
weakening them. A green run says nothing about a live L&O bridge, a real shared
key or R2; per-deploy evidence is G7's job, and nothing here fetches,
provisions or deploys.
