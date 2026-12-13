# M3 acceptance tests (AC-003) — dashboard surface

This directory holds the dashboard's half of the M3 acceptance suite
(workstream G, verification-first). Every test is named with its AC id and
every fixture is fictional (`AGENTS.md`: no real lead, contact, token or
credential; hosts use the reserved `.invalid` TLD, RFC 2606).

The acceptance line:

> operator gets notification on qualifying human engagement, opt-out blocks
> follow-up

The API half — the qualifying set, notification records, suppression refusal
at preparation and at G4 — lives in `apps/api/test/m3/` (see its README for
the full map). This suite proves the operator-facing queue: the dashboard
asks its API for the follow-up priority view, renders the tier and engagement
score, and stays server-rendered with no client script.

Run with `npm test` in `apps/dashboard`, or
`npm --prefix apps/dashboard test` from the repo root:
`node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow runs exactly that.

## The map: clause → file → status

| AC clause | File | Status today |
|---|---|---|
| AC-003 — the follow-up queue shows the API's priority read | `ac-003.follow-up-queue.test.mjs` | awaiting the M3 dashboard queue |
| AC-003 — an empty priority answer presents no follow-up work | `ac-003.follow-up-queue.test.mjs` | awaiting the M3 dashboard queue |
| AC-003 — an unauthenticated queue is refused before the API is called | `ac-003.follow-up-queue.test.mjs` | awaiting the M3 dashboard queue |

Each test carries a `skip` option naming the stream that turns it on. The
implementing stream removes the option when the view lands. If the landed
surface differs, adjust the declared expectations below and this table first.

## Declared expectations (pending the dashboard queue)

- **Route** — `GET /?queue=follow_up`, rendered server-side through the
  dashboard's existing queue route.
- **API query** — the dashboard sends
  `GET /v1/leads?state=follow_up&page_size=200` to its configured
  `API_ORIGIN` with the admin bearer token. The API owns the priority order
  and suppression exclusion; the dashboard renders the answer.
- **Rendered fields** — the qualifying lead's `business_name`,
  `follow_up_tier` and `engagement_score` are visible. No client script is
  emitted; the page remains the existing no-script HTML with its CSP.
- **Authentication** — an unauthenticated request gets the existing 401 and
  never reaches the API.

The dashboard never imports API code (`.seos/bans.json`:
apps-talk-over-http), so the test uses `tests/helpers/http-app.mjs`'s
`startStubServer` and asserts the exact request the dashboard makes.

## Shared helpers

See `apps/api/test/m3/README.md` for the full list. This suite uses
`tests/helpers/http-app.mjs` (`withHttpApp`, `httpFetch`, `startStubServer`).
