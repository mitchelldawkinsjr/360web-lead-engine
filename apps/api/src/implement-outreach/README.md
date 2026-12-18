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
  the one seam `apps/api/src/server.mjs` calls to join the authenticated edge.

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
vocabulary has no code of its own for this). A stored lifecycle state is a
human judgment: no request field bridges it.

G3 is re-read too ([generation approval](../../../../docs/contracts/GENERATION-APPROVAL.md)
§4; the outreach contract's "a draft presupposes a G3-approved artifact").
The server injects the shared G3 approval service's derived view as
`artifactEligibility(workspaceId, leadRef)`. A lead with artifact versions,
none of them outreach-eligible (`approved` with QA `pass`), answers 409
`suppressed_no_draft` with `reason: "no_outreach_eligible_artifact"`. This
applies at preparation (dry run included) and again at G4, so a version
rejected or revoked after preparation closes G4 and nothing is stored. A lead
with no version keeps the V1 path unchanged. A gate that throws or answers
malformed refuses.

## The Sheets bridge (before cutover)

Ingestion contract §5/§6 keeps the Leads sheet as the record until a reviewed
cutover, and `02-research` posts with `dry_run: true`, so a real V1 lead is
usually **not** in this store when `03-gmail-draft` runs. A dry run may
therefore carry the Sheet's own verified facts:

```json
{ "lead_id": "mi:demo lawn care:caledonia", "subject": "…", "body": "…",
  "dry_run": true,
  "sheet": { "business_name": "…", "recipient_email": "…",
             "contact_verified": "yes", "operating_verified": "yes",
             "website_status": "not_found_after_review", "website_url": "" } }
```

- The same ordered verdicts judge them: suppression first, then the one-live
  draft guard, the verified channel, the accurate sender and subject, the
  recorded postal address and the opt-out line, then the V1 eligibility facts.
  A sheet row that is not verified or has a website clears no draft.
- They are honoured **only** on a dry run. The recording call still needs the
  lead in the store, so sheet facts can never become a stored draft; an
  unstored lead answers 404 `lead_not_in_store` — a distinct code, so a
  workflow never reads a missing route as a missing lead.
- The response says which path cleared it: `{ "dry_run": true, "bridge": true,
  "storable": false, "draft": { … } }` for the bridge, `bridge: false` and
  `storable: true` for a lead the store holds. On the bridge path the sheet's
  own `draft_id` stays the record, exactly as in V1; G4 and the immutable
  record apply to drafts the store holds.

## The draft workflow

1. `POST /v1/outreach/drafts` with `dry_run: true` (and the Sheet's facts)
   runs every verdict and stores nothing. A refusal or an unreachable API stops
   the run before Gmail.
2. Gmail creates one draft from the words and recipient the API cleared.
3. The Leads row is marked drafted, then — when the store holds the lead — the
   draft id, subject and body are posted to the API. A refusal here says not to
   send and to delete the draft. The row stays marked, so a rerun cannot create
   a duplicate.

Before using it: set `SENDER_BUSINESS_NAME` and `SENDER_POSTAL_ADDRESS` on the
API, replace `REPLACE_WITH_API_ORIGIN`, and attach an admin-token Header Auth
credential to both HTTP nodes.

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
unauthenticated or non-admin caller 401/403. Two store-state answers are this
API's own, not draft verdicts: `lead_not_in_store` and `bridge`/`storable`
above — neither adds to the frozen vocabulary in
`src/outreach/outreach-rules.mjs`.

## Wiring

`apps/api/src/server.mjs` registers this area itself, next to the other M3/M4
slices:

```js
import { registerOutreachRoutes } from './implement-outreach/routes.mjs';
registerOutreachRoutes({ add, scoped, withJson, db, config });
```

The scaffold router matches exact paths, so the module adds the per-draft G4
routes itself when it registers and whenever it prepares a new draft. The tests
run against `createApp()` exactly as it ships, so a forgotten registration fails
them.

## Tests

`apps/api/test/implement-outreach/` runs over the real SQLite store and the
shipped routes: clean preparation, forged caller fields, an unverified channel,
a stored opt-out at preparation and at G4, one live draft, cross-tenant
refusal, bulk refusal, append-only approval/supersession, the preserved
draft-only workflow guards, and the Sheets bridge (a verified Sheet row with no
stored lead still drafts once; an opt-out or a missing route never does).
