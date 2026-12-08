# M1 acceptance tests (AC-001) — dashboard surface

This directory holds the dashboard's half of the M1 acceptance suite
(workstream AZ, verification-first): the operator-facing proof of the
acceptance line "operator can qualify a lead without external calls"
(milestone M1). Every test is named with its AC id, and every fixture is
fictional (`AGENTS.md`: no real lead, contact, token or credential; URLs use
the reserved `.invalid` TLD, RFC 2606).

The API's half of the same clause — the action, its rule gating, its audit
row, and the zero-external-calls proof at the API layer — lives in
`apps/api/test/m1/` (see its README for the full AC-001 map). The two suites
compose: the API suite proves the judgment lands offline; this suite proves
the dashboard relays it and calls nothing but its API.

The dashboard never imports API code (`.seos/bans.json`:
apps-talk-over-http): it reaches the API over HTTP. So a dashboard test
stands a **recording stub API** in for the real one
(`tests/helpers/http-app.mjs`: `startStubServer`) and asserts what the
dashboard actually sends — path, method, and the action tuple — plus, via
the outbound guard (`tests/helpers/no-external-calls.mjs`), that nothing
beyond the configured API origin ever leaves the app. The judgment itself is
the operator's and lands in the API's audit
(`docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md` §6); the dashboard relays
it, it never re-derives or invents it.

Run with `npm test` in `apps/dashboard`, or `npm --prefix apps/dashboard
test` from the repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps`
workflow runs exactly that, so this suite must stay green — the skipped
tests skip loudly with the reason attached, they never fail.

## Enablement protocol

Each skipped test carries a `skip` option naming what it waits for (the M1
dashboard operator views). When that stream lands:

1. If the landed surface matches the declared expectations below, remove
   the file's `skip` options — nothing else should need to change.
2. If the landed dashboard contract differs, adjust the **declared** surface
   first, then enable. The action tuple the dashboard relays is contracted
   (`LEAD-QUERY-AND-OPERATOR-VIEWS.md` §6) and is asserted exactly; the
   route shape, the session mechanism, and the refusal's status form are
   declared expectations, adjustable here.

Never delete a skipped test to make a stream land green: the acceptance
suite is the milestone's proof, not an obstacle to it.

## Declared expectations (pending the dashboard contract)

- **Config knobs** (`loadConfig(env)`): `PORT` and `API_ORIGIN` (already
  scaffolded — the dashboard's API origin, validated as an absolute URL),
  plus `SESSION_TOKENS`: the dashboard's offline operator-session map, the
  same JSON `{ "<token>": "<workspace_id>" }` shape the API suites use for
  their token knobs. The operator identity comes from the session, never
  from the request body.
- **Route**: `POST /leads/{leadId}/transitions` with body
  `{ to_state, reason }` — the dashboard attaches the session's `actor` and
  relays the contracted action tuple to the API's
  `POST /v1/leads/{leadId}/transitions`, answering with the API's result.
- **Unauthenticated refusal**: a sessionless action is refused (401 / 403 /
  a login redirect — the exact form follows the dashboard contract) and
  never reaches the API.

## Shared helpers

See `apps/api/test/m1/README.md` for the full list of shared fixtures and
builders (`tests/helpers/`); the dashboard suites use
`tests/helpers/http-app.mjs` (`withHttpApp`, `jsonFetch`, `startStubServer`),
`tests/helpers/no-external-calls.mjs` (`guardOutbound`), and the fictional
constants in `tests/helpers/m1-fixture.mjs`.
