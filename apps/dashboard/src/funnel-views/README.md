# Funnel views dashboard slice

`GET /funnel?cohort_from=<instant>&cohort_to=<instant>` forwards the operator's
window to the API's `/v1/funnel` with the admin bearer token and renders the
returned projection verbatim: the nine stages in the milestone's order, the
`paid_assistance` parallel branch, cohort denominators, stage instants and
medians, per-source attribution and observed cost divisions.

The module never imports API or migration code, never recomputes a count or
ratio, and never rounds a part-per-million into a percentage. The view is
read-only: no form, checkout or contact control.

## Wiring (stream G)

Inside `apps/dashboard/src/server.mjs`'s `createApp`, after `config` exists:

```js
import { registerFunnelViews } from './funnel-views/funnel-views.mjs';
// ...
registerFunnelViews({ router, config });
```

The dashboard's existing HTTP Basic sign-in, `no-store` and CSP headers apply
to the registered route. The AC-002 view tests in
`apps/dashboard/test/funnel-views/` register the slice the same way and stand a
recording stub API in for the real one.
