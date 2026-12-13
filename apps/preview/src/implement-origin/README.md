# Origin separation and serve sandbox (M3, untrusted preview origin)

The runtime half of
[docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md](../../../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md):
the byte-frozen sandbox CSP, manifest-gated asset paths with serve-time hash
verification, restricted network capabilities, and no auth cookie or secret
shared with the admin, API or claim origins. Preview chrome is served here and
only here; claim chrome has no route, anchor or handler on this origin, and the
delivered files carry no outreach tracking.

The rules themselves are frozen in
`src/origin/origin-separation-rules.mjs` and `src/preview/preview-link-rules.mjs`
(kept in step by `node tests/origin-separation-check.mjs` and
`node tests/preview-links-check.mjs`). This slice is the serve-time flow that
applies them — it imports the canonical bytes rather than restating a header,
banner or refusal.

## Files

| File | Contents |
|---|---|
| `origin.mjs` | `createPreviewOrigin({ projectionFile, artifactRoot, now, log, env })` → `{ respond, handle, reader, capabilities, routes }`: the route surface, the request pipeline (§2 ingress, projection lookup, §3 gate, hash verify, §4 resolution guards, §4–§6 response policy) |
| `projection-reader.mjs` | the read-only §2 snapshot: envelope + per-entry allowlist, token→SHA-256 lookup, a fresh read on every request, fail closed on anything over-shaped |
| `asset-gate.mjs` | `gateAssetPath` (the frozen `servableAssetPath` plus the manifest entry) and `readVerifiedAsset` (prefix-confined read, size cap, SHA-256 re-verification) |
| `sandbox.mjs` | the composed frozen header set, `safeFailure()`, `composeServedPage` (banner + robots meta + activity notice, both contracts' checks) and `finalizeResponse` (the one response gate) |
| `capabilities.mjs` | the frozen capability record, the egress guard, the session-cookie guard and the boot-time credential boundary |
| `demo.mjs` | a bare-listener runner for local evidence — the production entry point is still `src/server.mjs` |

## Routes (the preview links contract's own inventory)

| Method | Path | Answer |
|---|---|---|
| `GET`/`HEAD` | `/robots.txt` | the frozen disallow-all file |
| `GET`/`HEAD` | `/p/{token}` | the pinned version's entry page, wrapped in preview chrome + activity notice; its relative `href`/`src`/`poster`/`srcset` values are prefixed with `{token}/` at serve time so they resolve under `/p/{token}/` (no `<base>`, no redirect; export bytes untouched) |
| `GET`/`HEAD` | `/p/{token}/<manifest path>` | one manifest entry's bytes, hash-verified |
| any other method, path, query or session | — | the one indistinguishable 404 safe failure |

A refused link and an unknown path answer the *same* bytes with the same
headers; the refusal code exists only in the `log` callback.

## Wiring (owned by the wiring stream)

`src/server.mjs` is the scaffold entry point and is not edited by this slice.
The wiring stream mounts the origin as the request fallback, after the
scaffold's `/healthz` route and instead of the JSON 404:

```js
import { createPreviewOrigin } from './implement-origin/origin.mjs';

// inside createApp, after the router exists
const origin = createPreviewOrigin({
  projectionFile: config.previewProjectionFile,
  artifactRoot: config.previewArtifactRoot,
  now: config.previewNow,
  // The provisioned settings, not the ambient shell (the control plane builds
  // this object in apps/api/src/implement-origin/origin-env.mjs).
  env: {
    HOST: config.host,
    PORT: config.port,
    PREVIEW_PROJECTION_FILE: config.previewProjectionFile,
    PREVIEW_ARTIFACT_ROOT: config.previewArtifactRoot,
    PREVIEW_NOW: config.previewNow,
  },
  log: (event) => console.log(JSON.stringify(event)),
});

// inside the http.createServer callback, after the router lookup
if (origin.handle(req, res, url)) return;
```

`config.mjs` is scaffold-owned; the wiring stream adds the three
`PREVIEW_PROJECTION_FILE`, `PREVIEW_ARTIFACT_ROOT` and `PREVIEW_NOW` knobs and
passes them here. The projection file is written by the control plane
(`apps/api/src/implement-origin/projection.mjs`).

## Invariants

- **One frozen header set.** Every response — page, asset, robots, failure —
  carries `FULL_PREVIEW_HEADERS` (the contract's CSP/sandbox/permissions set
  composed with the preview contract's robots and cache headers) and no
  `Set-Cookie`. A response that fails the gate is replaced by the safe failure.
- **One safe failure.** Malformed, unknown, revoked, expired, suppressed,
  ineligible, unverified, unlisted-path and wrong-method requests all answer
  the same 404 bytes; the code never reaches the response.
- **The manifest is the served set.** One percent-decode, unsafe shapes
  refused, byte-equality against the pinned manifest; internal records
  (`manifest.json`, `generation.json`, `asset-licenses.json`, `bundle.zip`) are
  refused by the same gate. Paths are confined to
  `<artifactRoot>/<artifact_id>/files/` and bytes are hashed before serving.
- **No session, no cookie, no secret.** Any `__Host-`/session cookie on a
  request refuses `session_wrong_origin`; the origin sets none; the process
  refuses to boot on a secret-named environment variable or on a value the
  authenticated origins call a credential.
- **Restricted egress.** One read of the frozen version prefix. The module
  source holds no network client, no write and no process spawn; the test
  suite scans for them.
- **Serve-time chrome only.** The preview banner, robots meta and activity
  notice are injected per response; the stored bytes are never rewritten, and a
  delivered file that smuggles claim chrome (`chrome_crossed_origins`) or a
  tracker (`tracking_in_chrome`) refuses like a dead link.
- **Current at read time.** The projection file is re-read on every request, so
  a revocation, expiry or opt-out lands on the next serve.
- **Only contract refusal codes are contract codes.** `malformed_path`,
  `unsafe_path`, `path_not_in_manifest`, `hash_mismatch`, the resolution codes
  and the §4–§6 origin codes come from the frozen vocabulary. A handful of
  process-only labels (`projection_unavailable`, `asset_unavailable`,
  `egress_not_permitted`, `query_not_handled`) never leave the log and never
  become a response body; the frozen vocabulary is not extended.

## The acceptance projection

`tests/helpers/m3-fixture.mjs` publishes the stored link records verbatim as
the acceptance projection, and the stored records for a revoked or superseded
link carry `revoked_by` and `revoke_reason`. The reader prunes the record's
envelope (`schema_version`, `kind`, `supersedes`, `revoked_by`,
`revoke_reason`) and refuses any of it that holds a value: the live entry
serves, those entries refuse themselves with the one safe failure. A
control-plane projection built by `apps/api/src/implement-origin/projection.mjs`
carries none of that envelope: the builder prunes it (keeping `revoked_at`), so
a revocation or rotation always republishes. If stream G prefers the whole snapshot refused on
any over-shaped entry, the fixture builder must prune to the §2 allowlist first
(one line, `tests/helpers/m3-fixture.mjs`, outside this slice).

## Commands

```bash
npm --prefix apps/preview test       # full preview suite, this slice included
node apps/preview/src/implement-origin/demo.mjs   # local listener (env below)
curl -i http://127.0.0.1:8799/robots.txt
```

`demo.mjs` needs `PREVIEW_PROJECTION_FILE`, `PREVIEW_ARTIFACT_ROOT` and
optionally `PREVIEW_NOW`, `HOST`, `PORT`. Every test fixture is the contracts'
own fictional data; a green suite says nothing about a live origin or a real
browser.
