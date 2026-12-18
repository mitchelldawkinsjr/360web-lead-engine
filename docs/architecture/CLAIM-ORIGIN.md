# Claim origin

**Status:** Implemented (M4 wiring). This page describes how the owner
reaches the claim page. The contracts stay the source of truth:
[origin separation](../contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) §1,
§5 and §6, [owner verification and claim binding](../contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md)
§1 to §4, [claim CTA and tier offers](../contracts/CLAIM-CTA-AND-TIER-OFFERS.md)
and [direct ZIP download and rights](../contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md).

The claim origin is `apps/claim`: a third plain Node process
([ADR 0006](../adr/0006-vps-node-sqlite-stack.md)) on its own public host,
beside the API/dashboard origin and the untrusted preview origin. It serves
the business owner's claim page and nothing else. It holds no store; it calls
the API over HTTP under its own service token.

## The owner's journey

1. **The operator prepares an invite.** `POST /v1/claims/invites`
   `{ invite: { lead_ref, artifact_id } }` (`admin`). The API checks the
   version exists for that lead and is G3 outreach-eligible (approved and
   QA-passed), issues one owner challenge for the lead's verified public
   email, and creates a single-use entry token. It answers one **prepared
   email** with the claim link (`<CLAIM_ORIGIN>/c/<entry token>`) and the
   6-digit code. Nothing is sent: the operator reviews it and sends it from
   the business mailbox by hand
   ([ADR 0004](../adr/0004-human-review-gates-and-manual-outreach.md)).
2. **The owner opens the link.** `GET /c/<entry token>` shows the business
   name and one field for the code. Opening the link opens no session and
   mints nothing.
3. **The owner enters the code.** `POST /c/<entry token>` sends the code to
   the API, which completes the `email_challenge` verification and authorizes
   the claim (the existing idempotent binding). Only then does the claim
   origin set its session cookie and redirect to `/claim`.
4. **The claim page.** `/claim` renders the CTA chrome (`claim-portal-chrome`)
   with the business name, the free ZIP download, the three offers (free
   first, never preselected paid) and the separate help request. The page's
   forms post tier choices and help requests back to the API through the claim
   origin.
5. **The download.** `/claim/download` streams the exact stored `bundle.zip`
   for the session's claim from the API's claim-bound ZIP route.

The link alone grants nothing (owner verification §3): the code proves
control of the business inbox, and the claim exists only after the
verification record does. A malformed code is refused on the claim origin and
never spends one of the challenge's five attempts; five wrong codes close the
link.

## Routes

Claim origin (`apps/claim`):

| Method | Path | Session | Behaviour |
|---|---|---|---|
| `GET` | `/` | none | how to claim: open the link from your email |
| `GET`/`HEAD` | `/c/{entry token}` | none | code page for a live invite, or a plain refusal page |
| `POST` | `/c/{entry token}` | none | `code` → verification + claim → session → `303 /claim` |
| `GET`/`HEAD` | `/claim` | owner | the CTA page |
| `POST` | `/claim/tier-choice` | owner + CSRF | `csrf_token`, `tier` |
| `POST` | `/claim/assistance` | owner + CSRF | `csrf_token` |
| `GET`/`HEAD` | `/claim/download` | owner | the bound ZIP, `Content-Disposition: attachment` |
| `POST` | `/claim/sign-out` | owner + CSRF | clears the session |
| `GET` | `/healthz` | none | liveness for the supervisor; the proxy must not publish it |

API (`apps/api/src/claim-origin`):

| Route | Token scope | Behaviour |
|---|---|---|
| `POST /v1/claims/invites` `{invite}` | `admin` | prepare the invite email (never sent) |
| `POST /v1/claim-origin/entries/resolve` `{entry_token}` | `claim` | is the link live; the business name |
| `POST /v1/claim-origin/entries/complete` `{entry_token, code}` | `claim` | verification + claim; the grant the session carries |
| `GET /v1/claim-origin/cta?claim_id=&owner_ref=` | `claim` | the CTA for a held claim |
| `POST /v1/claim-origin/tier-choice` `{claim_id, owner_ref, choice}` | `claim` | the tier choice for a held claim |
| `POST /v1/claim-origin/assistance` `{claim_id, owner_ref, assistance}` | `claim` | the help request for a held claim |
| `GET /v1/claims/{claim_id}/zip?owner_ref=&artifact_id=&bundle_sha256=` | `admin` or `claim` | the existing bound ZIP; the notice step stays `admin` only |

The `claim` scope is the claim origin's own service identity. It reaches only
these routes; an `admin` token never reaches them, and a `claim` token never
reaches an admin route. Every `claim-origin` call names the claim and its
`owner_ref`; the API derives the lead and artifact from the stored claim and
re-checks the owner, the 24-hour claim lifetime and revocation on each call.

## The owner-claim session

- Cookie `__Host-lead_engine_claim`: host-only (no `Domain`), `Path=/`,
  `Secure`, `HttpOnly`, `SameSite=Lax` (origin separation §5). Its name and
  key are used by no other origin.
- Stateless: the cookie seals the claim binding the API returned (workspace,
  lead, artifact, digest, claim id, `owner_ref`, expiry, business name) with
  AES-256-GCM under a key derived from `CLAIM_SESSION_KEY_HEX`. It is not an
  API credential; the claim origin's own token makes every API call.
- It ends with the claim's lifetime (`Max-Age` and a server-side check). After
  that the owner needs a new invite.
- CSRF: every form carries an HMAC of the session id under a second derived
  key, checked in constant time. Every `POST` is also refused when its
  `Origin` is another origin or its `Sec-Fetch-Site` is cross-site.
- Every response is `no-store`, `Referrer-Policy: no-referrer`, framed by no
  one, and carries `default-src 'none'` with inline style only: no script,
  image, web font or external URL.

## Storage

`claim_invite` (lazy, idempotent, provisioned on registration like the CTA
and exchange slices): one row per invite with the SHA-256 of the entry token,
never the token; the lead, artifact and digest it opens; the challenge it
issued; expiry; and `issued` or `used` with the claim it produced. The code
lives only in the challenge table's digest. The verification and claim are the
owner slice's own records (migration 0002).

## Configuration

| Knob | App | Meaning |
|---|---|---|
| `CLAIM_ORIGIN` | api, claim | the claim host's https origin; the invite link is built from it, and the claim app checks `Origin` against it. Absent on the API, invites refuse `claim_origin_unconfigured` |
| `CLAIM_INVITE_TTL_SECONDS` | api | how long an invite link and its code stay open (default 7 days) |
| `API_TOKENS` entry with `"scope":"claim"` | api | the hash of the claim origin's service token |
| `API_ORIGIN` | claim | where the API listens (loopback or the private network) |
| `CLAIM_API_TOKEN` | claim | the claim origin's service token (the clear value of the `claim` entry) |
| `CLAIM_SESSION_KEY_HEX` | claim | 64 hex characters; the session sealing and CSRF master key |
| `HOST`, `PORT` | claim | default `127.0.0.1:8790` |

The claim app needs all four of `CLAIM_ORIGIN`, `API_ORIGIN`,
`CLAIM_API_TOKEN` and `CLAIM_SESSION_KEY_HEX`, or none: a bare process serves
`/healthz` only, and a half configuration refuses to start.

## Not in this slice

- **Sending the invite.** The operator sends the prepared email. No mail is
  sent by any app.
- **A dashboard button for invites.** The operator calls the admin route; a
  dashboard page can follow.
- **The Launch & Own ticket presentation** on the claim page. The L&O routes
  stay operator routes until the live L&O bridge exists.
- **Deployment.** A claim hostname, its proxy host and the keys are the
  owner's to set up.

## Tests

- `apps/api/test/claim-origin/claim-origin.test.mjs`: invites, the entry
  checks, scope separation, held-claim CTA and records, expiry.
- `apps/claim/test/owner-session/owner-claim.test.mjs`: the shipped API and
  claim app end to end, from the invite email to the exact ZIP bytes.
- `apps/claim/test/owner-session/session.test.mjs`, `apps/claim/test/config.test.mjs`
  and `apps/claim/test/serve-claim/` (the CTA chrome, moved from `apps/preview`).
