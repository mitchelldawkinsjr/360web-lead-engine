# Outreach and follow-up drafts API slice (M3 workstream E)

Implements the platform half of
[`docs/contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md`](../../../../docs/contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md)
on top of the frozen, offline rules in
[`src/outreach/outreach-rules.mjs`](../../../../src/outreach/outreach-rules.mjs)
(pinned by `node tests/outreach-check.mjs`).

## What this slice owns

- `schema.mjs` — the workspace-scoped, append-only `outreach_draft` snapshot
  table. A prepared, approved and superseded snapshot each append one row; the
  triggers refuse every `UPDATE` and `DELETE`, so an approved draft can never
  be edited in place.
- `store.mjs` — preparation, G4 approval, supersession and reads over the live
  SQLite store. Suppression, live drafts and the stored verified channel are
  read from the store; the workspace and actor come from the bearer token.
- `routes.mjs` — `registerOutreachRoutes({ add, scoped, withJson, db, config })`,
  the single wiring seam stream G calls from `apps/api/src/server.mjs`.

Nothing here sends, calls Gmail or touches a prospect channel. The workflow
[`workflows/03-gmail-draft.json`](../../../../workflows/03-gmail-draft.json)
stays draft-create-only; a human reviews and sends every draft manually
(ADR 0004).

## Eligibility

Preparation and G4 re-read the lead. It must be operating-verified, have no
website, and be in `needs_review` (the ingestion entry state), `review`,
`site_approved`, `outreach_ready`, `approved`, `sent` or `engaged`. Anything
else, including `hold`, `suppressed` and `opted_out`, answers 409
`suppressed_no_draft` with `reason: "lead_not_eligible"` (the frozen
vocabulary has no code of its own for this).

## The draft workflow

1. `POST /v1/outreach/drafts` with `dry_run: true` runs every verdict and stores
   nothing. A refusal or an unreachable API stops the run before Gmail.
2. Gmail creates one draft from the words and recipient the API cleared.
3. The Leads row is marked drafted, then the draft id, subject and body are
   posted to the API. A refusal here says not to send and to delete the draft.
   The row stays marked, so a rerun cannot create a duplicate.

Before using it: set `SENDER_BUSINESS_NAME` and `SENDER_POSTAL_ADDRESS` on the
API, replace `REPLACE_WITH_API_ORIGIN`, and attach an admin-token Header Auth
credential to both HTTP nodes. Until the routes are wired, the workflow creates
no drafts.

An operator can still edit a draft inside Gmail; the API holds the words the
workflow created and cannot see later edits.

## HTTP surface

| Method | Path | Scope | Purpose |
|---|---|---|---|
| `POST` | `/v1/outreach/drafts` | admin | prepare at most one draft for one lead |
| `GET` | `/v1/outreach/drafts?lead_id=` | admin | one lead's current draft records |
| `POST` | `/v1/outreach/drafts/{draft_id}/approve` | admin | G4: re-read suppression, record who/when |
| `POST` | `/v1/outreach/drafts/{draft_id}/supersede` | admin | end liveness, retain every word and the G4 record |

The stable `POST /v1/outreach/drafts/approve` and
`POST /v1/outreach/drafts/supersede` take `draft_id` in the body, so a process
that restarted between preparation and G4 still has an approval path. The
declared surface is exported as `OUTREACH_ROUTES`.

### Preparation body

```json
{ "lead_id": "mi:demo lawn care:caledonia", "draft_id": "gmail-draft-id", "subject": "…", "body": "…" }
```

Everything else is supplied by the API:

- `workspace_id` and the actor from the bearer token;
- `recipient_email` from the lead's stored verified public channel;
- `sender_business` and `postal_address` from `config.sender`
  (`SENDER_BUSINESS_NAME` and `SENDER_POSTAL_ADDRESS`);
- suppression rows and live drafts from the store;
- `prepared_at` from the API clock.

A body naming two leads (or the same lead twice) through `lead_ids`/`leads`
refuses `bulk_send_forbidden`. The draft id is the external Gmail draft id,
recorded never computed, and is never reused in one workspace.

## Refusals

The frozen codes answer `{ "error": "<code>" }` (the acceptance suite reads
`error` or `refusal`): suppression and liveness conflicts answer 409, shape and
compliance refusals 422, an absent or cross-tenant lead 404, and an
unauthenticated or non-admin caller 401/403.

## Wiring (stream G)

In `apps/api/src/server.mjs`, after the existing `scoped`/`withJson` closures:

```js
import { registerOutreachRoutes } from './implement-outreach/routes.mjs';
registerOutreachRoutes({ add: (m, p, h) => router.add(m, p, h), scoped, withJson, db, config });
```

The scaffold router matches exact paths, so the module adds the per-draft G4
routes itself when it registers and whenever it prepares a new draft.

## Tests

`apps/api/test/implement-outreach/` runs over the real SQLite store and the
mounted routes: clean preparation, forged caller fields, an unverified channel,
a stored opt-out at preparation and at G4, one live draft, cross-tenant
refusal, bulk refusal, append-only approval/supersession, and the preserved
draft-only workflow guards. The milestone suite in `apps/api/test/m3/` stays
gated on the wiring stream; this slice's own suite runs today.
