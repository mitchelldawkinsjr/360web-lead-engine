# Portable site export (M2 workstream C)

Implements the third M2 bullet against
[`docs/contracts/PORTABLE-SITE-EXPORT.md`](../../../../docs/contracts/PORTABLE-SITE-EXPORT.md)
and the executable rules in
[`src/export/portable-rules.mjs`](../../../../src/export/portable-rules.mjs).
The export is the directory that becomes the site bundle's ZIP root unchanged:
`index.html` at the root, relative references only, no proprietary runtime, no
unbuilt SPA/project markers, and no secret-bearing files.

The renderer runtime owns facts → files. This stage owns the export boundary:
it takes the renderer's file set, freezes it in private storage, and returns
the record later stages consume. It never renders, calls a model, executes a
delivered byte, serves preview chrome or decides approval.

## Surface

| Method and path | Scope | Answer |
|---|---|---|
| `POST /v1/portable-exports` | admin bearer | `201` the frozen export record; `422` the contract's violations |
| `GET /v1/portable-exports?export_id=<uuid>` | admin bearer | `200` the verified record plus delivered text; `409` on a tampered export |

The request envelope is exact:

```jsonc
{
  "schema_version": 1,
  "kind": "site-export-request",
  "files": [
    { "path": "index.html", "text": "<!doctype html>…" },
    { "path": "assets/logo.svg", "text": "<svg …>…</svg>" }
  ]
}
```

A file carries exactly one content field: `text` (UTF-8) or canonical
`base64` (binary). Paths, content types, file/size limits and every delivery
rule come from the export contract. The request names no workspace, lead,
artifact, preview URL, price or deploy target; the workspace comes from the
bearer token. The body limit is the scaffold edge's JSON limit.

Success records are workspace-scoped:

```jsonc
{
  "schema_version": 1,
  "kind": "portable-site-export",
  "workspace_id": "…",             // from the token, never the body
  "export_id": "…",                // lowercase uuid
  "entry_point": "index.html",
  "export_rules_version": 1,
  "created_at": "…",
  "files": [{ "path": "index.html", "bytes": 2078, "sha256": "…" }],
  "export_digest": "…"             // sorted path/bytes/sha256 set
}
```

## Files

- `export.mjs` — request normalization, `buildPortableExport` (the pure
  validation + record builder), the export digest and the text projection.
- `storage.mjs` — private export root resolution, atomic staged writes
  (`<root>/<workspace_id>/<export_id>/files/…` with `export.json` beside
  `files/`, never inside it), and verified read-back: declared paths/bytes/
  hashes, no extra or missing files, no symlinks, the contract re-run on the
  stored bytes, and the export digest recomputed.
- `routes.mjs` — the one registration seam and the two admin routes.

## Wiring

Inside `createApp`, after the store is open:

```js
import { registerPortableExportRoutes } from './implement-portable/routes.mjs';
registerPortableExportRoutes({ add, scoped, withJson, config });
```

`config.portableExportsDir` is the private storage root; `config.artifactsDir`
is accepted as a fallback for the VPS layout and gets its own
`portable-exports/` child so the export stage never collides with artifact
version directories. Without either, every request fails closed with
`export_store_unconfigured` and nothing is written. The wiring stream may pass
its own `now` through the scaffold `ctx` (it does by default), so `created_at`
uses the app's clock.

## Refusals

The envelope vocabulary is `export_request_invalid` (400),
`export_store_unconfigured` (503), `export_exists` (409),
`export_not_found` (404), `export_tampered` (409) and
`export_write_failed` (500). A file set that violates the contract answers
`422 export_not_portable` with `violations: [{ code, path, detail }]` from
`src/export/portable-rules.mjs`; this module adds no substitute code. Unknown
or other-workspace export ids answer `404`; a stored export whose bytes no
longer match its record answers `409` and serves no file text.

## Tests

`test/implement-portable/` starts the real `createApp` over a temporary
private export root, mounts the slice exactly as the wiring stream will, and
drives the real HTTP edge (bearer auth included). It proves:

- the frozen six-file export fixture is accepted, stored with `index.html` at
  the `files/` root, and read back byte-identically by hash;
- relative references, `mailto:`/`tel:`/fragment references, binary assets and
  a second page resolve; absolute, protocol-relative, root-relative, escaping
  and missing references are refused with the contract's codes;
- a missing/empty/nested-only `index.html`, `package.json`, `node_modules/`,
  bundler config, hosting config, a SPA shell, JS `fetch`/bare imports/
  `require`/external literals, SVG scripts/handlers, secret file names,
  secret content, preview chrome and internal identifiers are refused before
  anything is written;
- anonymous and ingest-scoped callers are refused; another workspace's export
  is invisible; malformed envelopes and non-canonical base64 are refused;
- a second write at the same export id is refused without changing the first
  frozen bytes, and a byte, manifest or extra file change is detected on read
  as `export_tampered` with no bytes served.

Run `npm --prefix apps/api test` from the repo root. The M2 acceptance suite in
`test/m2/` remains enabled where its own stream owns the surface; this slice's
tests are the runtime proof of the export stage.
