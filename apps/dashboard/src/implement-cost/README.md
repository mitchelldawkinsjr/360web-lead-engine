# implement-cost — cost and revenue report view (M5 workstream D)

The operator-facing half of the reporting bullet: a read-only page over the
API's own unit-economics rollup
([`docs/contracts/UNIT-ECONOMICS.md`](../../../../docs/contracts/UNIT-ECONOMICS.md)).

The dashboard talks to the API over HTTP (`.seos/bans.json`:
apps-talk-over-http). It prints the API's numbers verbatim and never
recomputes a ratio, assumes a conversion, or turns a part-per-million or
permyriad into an invented percentage.

## What it shows

- **Observed** generation, outreach and support lines (attempts, entries,
  corrections, messages, minutes, micro-USD costs);
- **Observed** revenue: paid orders, gross, refunds and net;
- **Observed** recurring attachment: agreements, attached orders, prior
  attached orders, paid orders and the per-10,000 attachment rate;
- **Estimate**: the declared assumption set, its rates, and the priced
  support minutes and outreach messages;
- **Mixed** contribution margin, which names `support_cost_micro_usd` as its
  estimated component;
- a note that intent is never revenue, with no checkout, card, provider or
  contact control anywhere on the page.

## Route

`GET /reports/economics?period_from=<instant>&period_to=<instant>&assumptions_version=<optional>`

The dashboard forwards the window to
`GET {API_ORIGIN}/v1/reports/economics` with the admin bearer token and no
other query change. An API refusal is shown as that refusal on the page, not
swallowed into an empty report. An unauthenticated request never reaches the
API.

## Wiring

The wiring stream mounts one route inside the dashboard's existing
authenticated server:

```js
router.add('GET', '/reports/economics', createEconomicsRoute(api));
```

`api` is the dashboard's existing authenticated call helper.

## Evidence

`apps/dashboard/test/implement-cost/report-view.test.mjs` stands a recording
stub API in for the real one and asserts what the page sends and renders: the
API's own observed and estimate blocks, the mixed margin and its named
estimated component, the exact numbers, the refusal path and the
unauthenticated path. It is a rehearsal; it charges nothing and contacts
nobody.
