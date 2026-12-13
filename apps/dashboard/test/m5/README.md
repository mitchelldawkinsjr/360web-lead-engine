# M5 acceptance tests — dashboard funnel (AC-002)

This directory holds the dashboard's half of the M5 acceptance suite
(workstream F, verification-first): the operator-facing proof that the funnel
view renders the API's own projection, with the ten milestone names and the
paid-assistance parallel branch, and never invents a conversion rate.

The API's half — the live SQLite projection and the frozen-fixture comparison
— lives in `apps/api/test/m5/` (see its README for the full map). The
dashboard never imports API code (`.seos/bans.json`: apps-talk-over-http), so
this suite stands a recording stub API in for the real one and asserts both
what the dashboard sends and what it renders.

Run with `npm test` in `apps/dashboard`, or `npm --prefix apps/dashboard test`
from the repo root: `node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow
and the milestone gate run exactly that. The runtime test lands with a `skip`
option naming the dashboard funnel stream; the implementing stream removes it.

## Declared expectations (pending the dashboard funnel stream)

- **Route**: `GET /funnel?cohort_from=<instant>&cohort_to=<instant>` with the
  existing HTTP Basic operator sign-in. The dashboard forwards the window to
  `GET {API_ORIGIN}/v1/funnel?cohort_from=...&cohort_to=...` with the admin
  bearer token and no other query change.
- **Response**: the API's `{ funnel: { workspace_id, cohort_from, cohort_to,
  denominator, stages, parallel, attribution, costs, leads } }` shape from
  `docs/contracts/FUNNEL-METRICS.md`. The page renders the nine stages in the
  milestone's order — discovered, qualified, generated, approved, contacted,
  engaged, claimed, imported, published — and the parallel `paid_assistance`
  branch separately, including `free_publications` and
  `paid_without_publication`.
- **Numbers**: counts, the denominator, `of_denominator_ppm`,
  `of_previous_ppm`, `step_ms_median` and the observed cost divisions are
  rendered as the API sent them. The dashboard never recomputes a rate, never
  rounds a part-per-million into a percentage and never shows an expected,
  assumed, forecast or target conversion.
- **Refusals**: an API refusal (for example `entry_window_mismatch`) is shown
  as a notice on the page, not swallowed; an unauthenticated request is
  refused before the API is called.

## Adversarial cases

- an API refusal (a stubbed `entry_window_mismatch`, for example) is shown as
  the API's refusal, not an empty or silently widened funnel; the API itself
  selects the cohort by window, so a narrower window returns only its own
  leads rather than refusing;
- a stub with unusual counts (not the frozen fixture's) is rendered verbatim,
  so a dashboard that hardcodes or recomputes the numbers fails;
- an unauthenticated funnel request never reaches the API;
- the page offers no checkout, payment or contact control (the funnel is a
  read-only projection);
- the page contains no expected/assumed/forecast/target conversion language.

## Shared helpers

`tests/helpers/m5-fixture.mjs` loads the frozen orders and funnel fixtures,
exports the declared routes (`ROUTES.dashboardFunnel`), `expectedFunnel()` and
`startRecordingApi()` — a recording JSON stand-in that captures the path,
query, bearer token and body the dashboard actually sends.
`tests/helpers/property.mjs` is the repo's seeded property harness, used by
the API foundation tests.
