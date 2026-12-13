# L&O adapter port, import and publication rehearsal (M4 workstream E)

The fifth M4 bullet: **implement the Launch & Own (L&O) adapter port in
`apps/api` against the mock adapter, with the manual ZIP upload path as the
fallback when the automated handoff is unavailable.**

Two frozen contracts govern this slice:

- [Artifact and claim records, and the launch-provider adapter port](../../../../docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md)
  §4–§5: exactly four provider steps — `validate_bundle`, `seal_handoff`,
  `consume_handoff`, `report_outcome` — and the mock L&O adapter.
- [L&O import, private preview and publication gates](../../../../docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md)
  §1–§7: one ZIP security path behind two doors, content preservation, the
  private preview, separate provider OAuth, the explicit G6 approval, no
  automatic repository/deployment/account access, and the manual fallback.

The gate decisions are **not re-implemented here**. `authorizeImport` and
`authorizePublication` in
[`src/claim/lo-import-rules.mjs`](../../../../src/claim/lo-import-rules.mjs)
are the contracts' executable tables; `node tests/lo-import-check.mjs` pins
them. This slice owns only the runtime the contracts leave open: the provider
port, the mock implementation, the request envelope, the HTTP mapping and the
availability/fallback mode.

## Surface

| Method | Path | Scope | What it does |
|---|---|---|---|
| `POST` | `/v1/launch-and-own/imports` | `admin` | `{ attempt }` → the staged import (`{ staged, adapter }`) |
| `POST` | `/v1/launch-and-own/publications` | `admin` | `{ attempt }` → the launch authorization (`{ launch, adapter }`) |
| `GET` | `/v1/launch-and-own/adapter` | `admin` | `{ adapter }` availability (read only) |

The workspace and actor come from the bearer token, never the path, query or
body. A delivered manifest from another workspace refuses
`workspace_mismatch`. An invented envelope field refuses
`import_request_overprivileged` / `publication_request_overprivileged` before
the attempt is read.

## The adapter port

`adapter-port.mjs` freezes the four-step interface and the §4 failure
vocabulary. Nothing provider-specific may exist outside an adapter:

| Step | Mock behavior |
|---|---|
| `validate_bundle` | recompute `bundle_sha256` from the imported file set with the cross-product `manifestDigest` formula; mismatch → `bundle_mismatch` |
| `seal_handoff` | project the claim record into the ten-field ticket, AES-256-GCM, base64url, AAD `lead-engine-claim-ticket:v1`, plaintext ≤ 2048 bytes; bad shape/key → `ticket_invalid` |
| `consume_handoff` | open → shape → revocation → lifetime → artifact availability → digest → single-use consumption; failures are exactly `ticket_invalid`, `ticket_expired`, `revoked_claim`, `bundle_unavailable`, `bundle_mismatch`, `claim_consumed`; no account step exists |
| `report_outcome` | the versioned, workspace-scoped `launch_outcome` event with a deterministic `evt_<20 hex>` id; a repeated report is the same fact |

The mock contacts nothing, fetches no URL and has no method to authorize an
account, create a repository, provision or deploy. The single-use ledger is a
workspace-scoped, append-only `lo_adapter_consumption` table in the live
SQLite store (or a process-local set in a pure module test).

## Availability and the manual fallback

`config.launchAdapterMode` is the direct-download offer's own knob
(`DIRECT-ZIP-DOWNLOAD-AND-RIGHTS` §5):

- `mock` (default) — the rehearsal adapter is available; both doors work.
- `unavailable` — the automated handoff is down or not integrated. The
  `exchange_delivery` door refuses `handoff_unavailable` with
  `fallback: 'manual_upload'`; the `manual_upload` door remains open, and it
  still runs the adapter's `validate_bundle` because the fallback is the same
  security path, never a lesser one. (`handoff_unavailable` is this HTTP
  seam's availability refusal, not one of the import gate's contract
  verdicts.)
- anything unrecognized fails closed to `unavailable`.

The environment reader for the wiring stream is `loadLaunchAdapterConfig(env)`
(`LAUNCH_ADAPTER_MODE`, `LAUNCH_HANDOFF_KEY_HEX`). The handoff key is a
per-environment shared secret in a real integration; the tests use the frozen
fixture-only mock-adapter key and never an environment key. The manual path is
offered in both modes: `manual_upload_fallback: true` in the status.

## Wiring (owned by the wiring stream)

`src/server.mjs` is scaffold-owned and is not edited by this slice. Add one
call inside `createApp`, after the router and `scoped`/`withJson` exist:

```js
import { registerLaunchAndOwnRoutes } from './implement-l/routes.mjs';

registerLaunchAndOwnRoutes({ add: router.add.bind(router), scoped, withJson, db, config });
```

Then remove `SKIP_LO_IMPORT` / `SKIP_FREE_LAUNCH` in
`apps/api/test/m4/ac-001.verified-owner.test.mjs` and
`apps/api/test/m4/ac-003.free-launch.test.mjs`. Until that call lands the M4
acceptance tests stay skipped; this slice's own HTTP suite
(`apps/api/test/implement-l/`) mounts the same registration seam and proves
the behavior now.

## Tests

`apps/api/test/implement-l/` runs the real `createApp` server over a
file-backed SQLite store and a mirrored bearer/scope edge:

- `ac-001.lo-import.test.mjs` — imported bytes and the approved preview are
  the downloaded ZIP bytes; both doors preserve the file set; a missing,
  extra or changed file stages nothing.
- `ac-002.handoff-port.test.mjs` — seal/open, foreign AAD/key, ticket
  allowlist and lifetime, revocation, expiry, missing/tampered artifacts,
  single-use replay across adapters, deterministic outcome events, and the
  exactly-four-step surface.
- `ac-003.free-launch.test.mjs` — manual and exchange staging, the free
  launch with no purchase, the manual fallback while the handoff is
  unavailable, the third-door/bypass/URL/tamper refusals, auth boundaries and
  the full G6 guard order.

A green rehearsal says nothing about L&O's live importer, preview worker,
provider OAuth, launch job or a real publication; actual L&O support remains
the contract's open point and G5/G6 remain human gates.
