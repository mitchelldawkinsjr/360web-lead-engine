# Serve the claim CTA — claim chrome slice (M4 workstream A)

The presentation half of [the claim CTA and tier offers contract](../../../../docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md):
render the composed CTA inside the authenticated claim chrome
(`claim-portal-chrome`), and carry its **two controls, never one** — a tier
choice and a separate assistance request.

This is the **claim origin's** chrome, not the untrusted preview origin's.
[docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md](../../../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
§1/§6 forbids a claim route, form or anchor on the preview host. The surface
here is mounted only by the claim origin, `apps/claim/src/server.mjs`; it must
never be added to `apps/preview/src/server.mjs`'s preview router. Its slice
tests start it on its own listener and assert that `/p/...` is not
intercepted.

## Files

| File | Contents |
|---|---|
| `claim-chrome.mjs` | `validateClaimCta(cta)` and `renderClaimCta(cta, { actionPrefix, csrfToken })` — the pure HTML renderer |
| `surface.mjs` | `createClaimCtaSurface({ authorize, loadCta, recordTierChoice, recordAssistance })` and `registerClaimCtaRoutes({ add, ... })` — the claim origin's HTTP half |
| `demo.mjs` | a local evidence runner (fictional in-memory session and callbacks) for `curl` |

## Routes

| Method | Path | Behaviour |
|---|---|---|
| `GET`/`HEAD` | `/claim` | the CTA page for the owner-claim session |
| `POST` | `/claim/tier-choice` | `csrf_token`, `tier` → the API's tier-choice record |
| `POST` | `/claim/assistance` | `csrf_token` → its own assistance-request record |

No query string is accepted (`claim_query_not_allowed`); the page is
`no-store`, sets no cookie, carries a `default-src 'none'` CSP with
`form-action 'self'`, and emits no script, image, iframe or external URL.

## The two acts are structural

Every offer has its own tier-choice form carrying only a session-bound CSRF
token and the tier. The assistance form is a separate `<section
id="assistance-request">` carrying only the CSRF token — no tier, no price, no
contact channel, no note. An extra field on either form refuses at the edge
(`claim_bundles_assistance` / `assistance_request_overprivileged`) before the
API callback runs, so a bundle never becomes a surprise call.

The renderer re-validates the CTA through `composeClaimCta` before rendering:
a paywalled route, a preselected paid tier, a missing assistance control, a
preview chrome anchor, or a CTA bound to another workspace, lead or artifact
renders nothing. The free route is shown as verification → choice → download
with no payment or call step. Prices are whatever the API's configured CTA
carries; this module contains no price table.

## Wiring

`apps/claim/src/server.mjs` mounts it with the owner-claim session from
[`owner-session`](../owner-session/session.mjs) and the API client
([`api-client.mjs`](../api-client.mjs)), which calls `apps/api` over HTTP as
the claim origin's own `claim` service identity (apps talk over HTTP, never by
import):

```js
import { registerClaimCtaRoutes } from './serve-claim/surface.mjs';

registerClaimCtaRoutes({
  add: router.add.bind(router),
  authorize: (req) => sessions.read(req),               // sealed owner-claim cookie
  loadCta: ({ session }) => api.readCta(session),       // GET /v1/claim-origin/cta
  recordTierChoice: ({ session, choice }) => api.recordTierChoice(session, choice),
  recordAssistance: ({ session, record }) => api.recordAssistance(session, record),
  pageOptions: ({ session }) => ({ businessName, downloadPath, signOutPath }),
  renderResult: ({ act, status, body }) => htmlPage,    // for browser form posts
});
```

Browser form posts (`Accept: text/html`) get a short HTML page back; other
callers get the JSON body. No session key or credential lives in this module.

## Invariants

- claim chrome is anchored `claim-portal-chrome`; preview chrome is never emitted;
- all three offers render, free first, paid tiers never preselected;
- the free route carries no payment, call or assistance gate;
- assistance is a separate record and a separate control;
- identity comes from the session, never the form;
- CSRF is session-bound and checked in constant time;
- no cookie, no tracking, no external asset, no charge or call path.

A green slice test says nothing about a live claim origin or a real owner;
per-deploy evidence remains G7's.
