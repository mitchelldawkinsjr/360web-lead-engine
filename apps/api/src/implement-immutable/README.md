# Immutable artifact versions (M2)

The storage half of
[artifact versions and storage](../../../../docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md):
one generated site becomes one **immutable version** in the private VPS
artifact directory, indexed by a workspace-scoped SQLite schema in
[`migrations/0005_artifact_versions.sql`](../../../../migrations/0005_artifact_versions.sql).

It owns no renderer, copy adapter, HTTP route or human decision. The renderer
stream builds the records and calls `writeVersion`; the G3 approval stream
reads the same store and appends its decision log elsewhere. The wiring stream
injects this store wherever those slices accept one.

## What a version is

Exactly the contract's layout, under `config.artifactsDir`:

```text
<root>/<workspace_id>/<artifact_id>/files/<path>        delivered site bytes
<root>/<workspace_id>/<artifact_id>/manifest.json       artifact record (§3.1)
<root>/<workspace_id>/<artifact_id>/asset-licenses.json per-file rights (§3.2)
<root>/<workspace_id>/<artifact_id>/generation.json     model/cost/QA/lineage (§3.3)
<root>/<workspace_id>/<artifact_id>/bundle.zip          deterministic ZIP (§4)
```

`migrations/0005` adds the D1 index over those bytes:

| Table | Holds |
|---|---|
| `artifact_version` | one row per committed version: lead/lineage, template version, renderer/model/adapter/seed, cost in micro-USD, QA result + checks, manifest/ZIP SHA-256, initial approval state, and the three record JSONs |
| `artifact_version_file` | one row per manifest file: safe path, byte count, SHA-256 |
| `artifact_asset_license` | one row per delivered file: named license, provenance source, https source for a third-party asset, attribution note |

All three tables are append-only (triggers abort `UPDATE` and `DELETE`). A
regeneration writes a **new** `artifact_id`; the old version stays addressable
for audit.

## The store

```js
import { createImmutableArtifactStore } from './implement-immutable/store.mjs';

const store = createImmutableArtifactStore({ db, artifactsDir: config.artifactsDir, now });
```

`createArtifactStore` is exported as the same seam under the renderer's
historical name. The method shape matches the renderer/approval stores:

| Method | Behavior |
|---|---|
| `writeVersion({ workspaceId, artifactId, files, manifest, licenses, generation, zip })` | Stages the prefix, renames it into place, then commits the index transaction. A duplicate id throws `artifact_exists`; a bad ordinal/supersession throws `lineage_conflict`; a bad record throws `artifact_invalid`. |
| `readVersion(workspaceId, artifactId)` | Re-verifies every stored file against the manifest and the index, rebuilds the deterministic ZIP, and returns `{ artifact_id, manifest, generation, licenses, files, bundle_zip }` or `null`. |
| `listVersions(workspaceId)` | The workspace's versions, newest lineage first. |
| `readLineage(workspaceId, leadRef)` | `{ attempts, spent_micro_usd, next_ordinal, latest_artifact_id }` from the immutable records (the approval contract's cap/budget input). |
| `readPreviewFile(workspaceId, artifactId, path)` | One delivered file's bytes, verbatim, for a `draft` or `approved` version. |
| `readBundleZip(workspaceId, artifactId)` | The stored deterministic ZIP, only for an `approved` + QA-`pass` version. |

## Wiring

The wiring stream (which owns `src/server.mjs`) creates one store after the
SQLite store is open and passes it to both slices that need the same bytes:

```js
import { createImmutableArtifactStore } from './implement-immutable/store.mjs';
import { registerRendererRoutes } from './implement-renderer/routes.mjs';
import { registerG3ApproveRoutes } from './g3-approve/routes.mjs';

const artifactStore = createImmutableArtifactStore({
  db,
  artifactsDir: config.artifactsDir,
  now,
});

registerRendererRoutes({ add, scoped, withJson, config, now, store: artifactStore });
registerG3ApproveRoutes({ router, config, now, store: artifactStore });
```

`registerRendererRoutes` writes a version through `writeVersion`; the G3 slice
reads it through `readVersion` and derives approval state from its own
append-only decision log. Neither slice rewrites a committed version.

The shipped `src/server.mjs` currently registers the renderer's write-once file
store and the G3 reader directly. Both operate on this same on-disk layout, so
the preview, ZIP and approval behavior is identical. Injecting the
SQLite-backed store into the HTTP edge additionally requires a provisioned
`workspace` row for every token's workspace (the `0005` foreign key); the
acceptance and storage suites exercise the store directly against a real
SQLite database.

## Invariants enforced by the store

- **Write-once.** A version prefix is staged under `<root>/.staging` and
  renamed into place; a second commit to the same id is refused. Nothing is
  ever rewritten in place.
- **One validated byte set.** The manifest must equal the recomputed file set
  (paths, sizes, per-file SHA-256), `bundle_sha256` must match the L&O digest,
  and `bundle.zip` must be the deterministic rebuild of the same files. Reads
  repeat the verification, so preview bytes and ZIP entries are the same bytes
  or the version is not served at all.
- **Licenses cover the set exactly.** Every delivered file has one named
  license (`generated-original` or an SPDX id) with provenance; `unknown` and
  unlicensed assets have no accepted shape. A third-party asset must name its
  `https` source page.
- **No chrome inside.** Preview banners, analytics/tracking markers and the
  out-of-band records (`manifest.json`, `generation.json`,
  `asset-licenses.json`, `qa-report.json`, screenshots) are refused in the
  delivered file set. Chrome belongs to the preview origin at serve time.
- **No contact state.** A stored generation record cannot contain
  `outreach_eligible`, a preview URL, or any contactability marker. Eligibility
  is derived by the approval stream; a rejected or QA-failed version has no
  state that serves a ZIP.
- **Tenant scope.** The workspace id is in every key and every query. Another
  workspace reads `null`/an empty list, never a byte or a state.

## Migration note

`openStore` applies migrations in name order and records the count in
`PRAGMA user_version`, so `0005` needs no separate runner. The renderer
stream's first version is ordinal `1` with `supersedes: null`; each later
version takes `readLineage(...).next_ordinal` and names the previous artifact
id.

## Tests

`apps/api/test/implement-immutable/` runs against a real in-memory SQLite store
(with `0005` applied) and a real temporary artifact directory:

- `ac-001.records.test.mjs` — all three template packs render, pass export/QA,
  commit, read back with the full record set, and pass the independent L&O mock
  import.
- `ac-002.preview-zip.test.mjs` — preview bytes, manifest hashes and ZIP entries
  are one byte set; drafts preview but deliver no ZIP; tampering or stored
  chrome fails closed.
- `ac-003.immutability.test.mjs` — rejected/QA-failed output never serves a ZIP,
  approved-with-QA-fail cannot be written, the tables are append-only, lineage
  is contiguous, and eligibility is never stored.

```bash
npm --prefix apps/api test                 # from the repository root
node --test 'test/implement-immutable/*.test.mjs'   # from apps/api
```

A green run says nothing about a live preview origin, the G3 decision log, a
real reviewer, R2/the VPS disk or any sent outreach; those stay human-gated.
