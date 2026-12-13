# implement-cost — dashboard cost and revenue report (M5 workstream D)

Server-rendered operator view over the API's
`GET /v1/reports/economics`. The dashboard never imports API code
(`.seos/bans.json`: apps-talk-over-http); `createEconomicsRoute(api)` takes
the dashboard's own authenticated API call helper and renders the report.

The page prints every number exactly as the API sent it and labels every
amount **observed** or **estimate**. It never recomputes a ratio, never turns
a part-per-million into a percentage and never shows an expected, assumed or
target conversion. Contribution margin is shown under its own observed label;
the estimate block stays beside it, never inside it.

## Wiring

```js
app.router.add('GET', '/reports/economics', createEconomicsRoute(api));
```

The dashboard's global HTTP Basic sign-in runs before route dispatch, so an
unauthenticated request never reaches the API. An API refusal is shown as the
API's own code, not swallowed into an empty report.

## Open gap

The reporting contract (#70 / PR #89) has not merged. The view renders the
report shape this workstream's API returns; it will need a render check
against that contract's final field names once it passes G1.
