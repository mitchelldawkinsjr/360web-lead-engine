# Direct authorized ZIP download (M4 workstream C)

Implements the third M4 bullet:
[`docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md`](../../../../docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md).
The verified owner's claim record authorizes the exact bound `bundle.zip`;
the download is repeatable and never consumed, carries the documented
rights/asset-license notice, forces no account or provider, and offers the
"Open in Launch & Own" handoff as an option only.

## Surface

| Method and path | Scope | Answer |
|---|---|---|
| `GET /v1/claims/{claim_id}/download` | admin bearer | `{ notice, offer }` — the §3 rights notice and §5 optional handoff offer |
| `GET /v1/claims/{claim_id}/zip?owner_ref=&artifact_id=&bundle_sha256=` | admin bearer | `application/zip`, the exact stored deterministic archive |

The workspace always comes from the bearer token, never the path, query or
body. The zip query is binding only: an invented field (a URL, session id,
account hint, tier or price) refuses `download_request_malformed`. The claim
record is read from the workspace's own log — `claim_record` today, with
read-only fallbacks for `claims`/`claim`; the wiring stream may inject a
resolver instead.

## Files

- `routes.mjs` — `registerDirectDownloadRoutes({ router, db, config, claims })`
  the one wiring seam; auth mirrors the scaffold edge's bearer contract and
  the ZIP is written as bytes, not JSON. Also exports `createDirectDownloadHandler`
  and the declared `DIRECT_DOWNLOAD_ROUTES`.
- `claims.mjs` — read-only workspace-scoped claim-log access.
- `storage.mjs` — serve-time verification of the stored version: manifest
  identity, per-file size/SHA-256, recomputed `bundle_sha256`, and equality of
  `bundle.zip` with the deterministic rebuild. Any divergence refuses before
  a byte is sent.
- `zip.mjs` — the §4 deterministic ZIP profile used by that verification.
- `notice.mjs` — the frozen notice/offer projections, markers and fallback
  copy; `resolveHandoffMode` reads `launchHandoffMode` (or the L&O adapter
  mode) and degrades to the manual upload path.

## Wiring

Inside `createApp`, after the store is open:

```js
import { registerDirectDownloadRoutes } from './implement-direct/routes.mjs';
registerDirectDownloadRoutes({ router, db, config, now });
```

`now` is `createApp`'s own clock. A `minted` or `presented` claim whose `exp`
is not an integer greater than now refuses `claim_expired` (410) on both routes,
the same rule as `src/claim/claim-exchange-rules.mjs`; later states stay
downloadable past `exp`.

The route paths are parameterized. The scaffold router currently matches exact
paths only, so registration installs a narrow `:claim_id` matcher for these two
routes; exact routes keep their existing behavior. If the wiring stream adds
native parameter matching, the same registration works unchanged.

`config` supplies `tokens`, `artifactsDir` (private artifact root), and the
optional `launchHandoffMode: 'available' | 'unavailable'` and
`rightsNoticeStatement` (the owner's voice; every frozen marker is still
required).

## Tests

`test/implement-direct/` starts the real `createApp` over a real file-backed
SQLite store and the frozen claim-bundle artifact, mounts the slice exactly as
the wiring stream will, and proves:

- exact bytes, `application/zip`, repeatable download, displayed digests;
- rights markers, the optional two-mode offer, the manual fallback note;
- tampered file and tampered archive refusals with no ZIP body;
- anonymous/ingest/cross-tenant/unbound/wrong-owner/wrong-version/wrong-digest
  refusals; invented and duplicate query fields;
- expired/revoked/out-of-vocabulary states; revocation after a successful
  download; the binding and bytes surviving a restart;
- all seven downloadable states still download (no ownership loss).

Run `npm --prefix apps/api test` from the repo root. The M4 milestone suite in
`test/m4` stays skipped for this slice until the verification/claim-binding
routes and the wiring land; its direct-download assertions are mirrored here
without weakening them.
