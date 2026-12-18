# Claim origin API — invites and held-claim routes

The API half of [the claim origin](../../../../docs/architecture/CLAIM-ORIGIN.md).
It prepares the owner's invite and answers the claim origin (`apps/claim`),
which calls it over HTTP as its own `claim` service identity.

## Files

| File | Contents |
|---|---|
| `schema.mjs` | `ensureClaimInviteSchema(db)` — the lazy, idempotent `claim_invite` table |
| `invites.mjs` | `createClaimOriginService(...)` — invites, entry resolve/complete, held-claim CTA, tier choice and assistance |
| `routes.mjs` | `registerClaimOriginRoutes({ add, scoped, withJson, ... })` |

## Routes

| Route | Scope | Behaviour |
|---|---|---|
| `POST /v1/claims/invites` `{invite:{lead_ref, artifact_id}}` | `admin` | checks the version exists and is G3 outreach-eligible, issues one owner challenge, and answers the prepared invite email (`kind: claim-invite-message`) with the link and code. Nothing is sent. |
| `POST /v1/claim-origin/entries/resolve` `{entry_token}` | `claim` | `{entry:{business_name, expires_at}}` for a live link; 404 `entry_not_found`, 409 `entry_already_used`, 410 `entry_expired` |
| `POST /v1/claim-origin/entries/complete` `{entry_token, code}` | `claim` | completes the challenge, authorizes the claim, marks the link used, answers `{grant}` for the claim origin's session |
| `GET /v1/claim-origin/cta?claim_id=&owner_ref=` | `claim` | the composed CTA for a held claim |
| `POST /v1/claim-origin/tier-choice` | `claim` | `{claim_id, owner_ref, choice}` → the tier-choice record |
| `POST /v1/claim-origin/assistance` | `claim` | `{claim_id, owner_ref, assistance}` → the assistance record |

Every held-claim call re-checks the claim's `owner_ref` (constant time), its
revocation and its 24-hour lifetime (410 `claim_revoked` / `claim_expired`),
and derives the lead and artifact from the stored claim, never the request.

## Records

`claim_invite` keeps the SHA-256 of the entry token, never the token; the lead,
artifact and digest it opens; the challenge id; expiry; and `issued` or `used`
with the claim id it produced. The code is held only as the owner slice's
challenge digest.

## Invariants

- the link alone opens nothing: the session exists only after the
  `email_challenge` verification record;
- one invite opens one claim, once;
- a `claim` token reaches only these routes and the bound ZIP; an `admin`
  token never reaches the `claim-origin` routes;
- nothing here sends email.
