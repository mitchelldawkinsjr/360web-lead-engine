# Origin separation — control plane (M3)

The authenticated-origin half of
[docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md](../../../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md):
it builds and publishes the read-only projection the untrusted preview origin
holds (§2), provisions that process with an allowlisted environment, keeps the
credential families apart (§5), and issues a session cookie only for the origin
that owns its session kind — never for the untrusted origin.

The frozen per-origin session rules stay in
`src/origin/origin-separation-rules.mjs` and are imported, never restated.

## Files

| File | Contents |
|---|---|
| `projection.mjs` | `buildPreviewProjection({ links })`, `publishPreviewProjection(file, projection, { credentialValues })`, `previewProjectionDigest` |
| `origin-env.mjs` | `previewOriginEnvironment`, `assertNoCredentialServesTwoOrigins`, `issueSessionCookie`, the env allowlist and the session-cookie names |

## The projection

`buildPreviewProjection` takes the control plane's stored records — the link
(the stored record's envelope — `schema_version`, `kind`, `supersedes`,
`revoked_by`, `revoke_reason` — is pruned, so a revoked or rotated link still
publishes with only `revoked_at` crossing), the pinned version's
`approval_state`/`qa_result`, the suppression boolean and the manifest's
`path`/`sha256` set — and returns exactly the §2 table. Every other field
refuses the whole build (`projection_overprivileged`): contact channels, claim
ticket fields, unknown link fields, suppression reasons, cost figures. A
duplicate token hash refuses.

`publishPreviewProjection` replaces the file atomically (temporary file written
`wx` at mode `0600`, then rename), so the origin never reads a half-written
snapshot; a refused build writes nothing. `credentialValues` lets the caller
name the authenticated origins' secret values: if one appears anywhere in the
serialized snapshot, publication refuses `credential_in_projection`.

## The environment and the cookie boundary

- `previewOriginEnvironment` builds `{ HOST, PORT, PREVIEW_PROJECTION_FILE,
  PREVIEW_ARTIFACT_ROOT, PREVIEW_NOW }` from explicit arguments only. It never
  reads `process.env`, so an API session key, L&O ticket key, provider
  credential or Gmail refresh token cannot ride along.
- `assertNoCredentialServesTwoOrigins` refuses when a credential value appears
  in the preview environment, whatever the variable name.
- `issueSessionCookie({ origin, session, value })` refuses the untrusted origin
  (`session_wrong_origin`) and any wrong origin/kind pair; for the owning origin
  it returns a Host-only (no `Domain`), `Secure`, `HttpOnly` cookie with the
  frozen SameSite (`operator` Strict, `owner-claim` Lax), round-tripped through
  the contract's own `checkAuthenticatedCookie`.

## Wiring (owned by the wiring stream)

No route is registered here: there is no preview-link table in the M1 store and
this slice does not create one. The projection publisher is called by whichever
control-plane act owns links (issuance, revocation, suppression) after it has
the records, then the preview origin reads the file on its next request. The
console/claim wiring uses `issueSessionCookie` for its own origin; nothing on
the preview origin calls it.

## Commands

```bash
npm --prefix apps/api test   # full API suite, this slice included
```
