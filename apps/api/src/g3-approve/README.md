# G3 approve / reject / regenerate (API)

The API half of the M2 G3 operator flow: the executable
[generation approval contract](../../../../docs/contracts/GENERATION-APPROVAL.md)
over the immutable versions stored by the renderer stream.

The wiring stream mounts the slice with one call inside `createApp`:

```js
registerG3ApproveRoutes({ router, config, now });
```

`router` is the scaffold router, `config` carries the bearer tokens and
`artifactsDir` (the private VPS artifact root), and `now` is accepted for
symmetry with the other slices. The slice also accepts `store` (the renderer's
`createArtifactStore`, same four-method shape) if the wiring stream prefers to
share one reader.

## Routes (admin bearer scope)

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/v1/artifacts` | the token workspace's versions, newest lineage first |
| `GET` | `/v1/artifacts/{artifact_id}` | one version with derived state and `outreach_eligible` |
| `GET` | `/v1/artifacts/{artifact_id}/decisions` | the append-only decision log |
| `POST` | `/v1/artifacts/{artifact_id}/decisions` | `approve` / `reject` / `regenerate` / `revoke` |
| `GET` | `/v1/artifacts/{artifact_id}/files/{path}` | one stored preview file (`draft` / `approved` only) |
| `GET` | `/v1/artifacts/{artifact_id}/bundle.zip` | the exact stored ZIP, outreach-eligible only |

The workspace always comes from the bearer token. Unknown or other-workspace
artifact ids answer `404`; a refused decision answers `409` with the frozen
refusal code (`already_decided`, `hash_mismatch`, `approve_requires_qa_pass`,
`decision_requires_human`, `cap_exhausted`, `budget_exhausted`, …).

## Where state lives

Versions stay write-once in the storage contract's layout
(`<root>/<workspace>/<artifact>/…`). Human decisions are append-only records in
`<root>/.approval/<workspace>/<artifact>/<ordinal>-<uuid>.json`, one file per
decision, never rewritten. Reads replay those records through the same
`src/approval/approval-rules.mjs` `decide()` the route calls, so the read model
and the write gate cannot drift.

An unreadable, schema-invalid or unreplayable record marks the whole log
invalid: the version is not eligible, preview and ZIP are refused, and further
decisions answer `409 decision_log_invalid` until an operator repairs the file.

A version is `outreach_eligible` only when the derived state is `approved` and
the stored QA result is `pass`. Rejected, revoked, QA-failed, draft and
stored-state-invariant records all answer `false`, which is what makes
rejected output un-contactable by construction.

## Retry cap and budget

`regenerate` is authorized from the lead's stored lineage: the number of
stored generation records (attempts, including rejected/QA-failed ones) and
their recorded `cost_micro_usd`. `5` attempts and `5,000,000` micro-USD
($5.00) are the contract's frozen values, imported rather than copied. A
refused decision writes no record and changes no state; the direct generation
route enforces the same limits before it calls the copy/model adapter.
