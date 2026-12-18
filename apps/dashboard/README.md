# Dashboard app — M1 operator views, M2 G3 gate, M3 follow-up queue, M5 funnel and economics

Server-rendered operator views over the API: the `needs_review`, `review`,
`hold` and M3 `follow_up` queues, a lead page (facts, both scores, timeline,
evidence, suppression rows), a qualification form that offers only the
transitions the frozen rules allow, and a suppression form. Every action goes
through the API, which re-asserts the rules and writes the audit row; the
follow-up queue renders the API's own tier and engagement-score order and never
recomputes it.

## M2 G3 approve / reject / regenerate

The M2 operator gate is registered in `src/server.mjs` from
[`src/g3-approve/`](src/g3-approve/README.md):

| Route | Purpose |
|---|---|
| `GET /artifacts?queue=pending` | QA-passed drafts waiting for G3; rejected versions never appear |
| `GET /artifact?artifact_id=` | QA evidence, stored ZIP hash, preview link and the allowed decisions |
| `POST /artifact/decision` | relay exactly one human decision to the API |
| `GET /artifact/preview?artifact_id=&path=` | proxy the stored preview bytes from the API |

The signed-in operator is the recorded reviewer; a form-supplied reviewer is
ignored. Cross-origin decisions are refused before the API is called, and a
rejected or QA-failed version offers no approve or contact control. The runtime
index is
[docs/architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md](../../docs/architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md).

## M5 funnel and unit-economics views

The M5 operator views are registered in `src/server.mjs` over the existing
authenticated API client; the runtime index is
[docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md](../../docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md).

| Route | Purpose |
|---|---|
| `GET /funnel?cohort_from=&cohort_to=` | render the API's funnel projection verbatim: nine stages, paid-assistance branch, attribution and observed costs; no recomputed rate |
| `GET /reports/economics?period_from=&period_to=&assumptions_version=` | render the API's labelled observed, estimate and mixed-margin rollup; no revenue write control |

Both routes use the existing `API_ORIGIN`, `API_TOKEN`, `DASHBOARD_USER` and
`DASHBOARD_PASSWORD` bindings; M5 adds no dashboard config or migration.

Runtime per [ADR 0006](../../docs/adr/0006-vps-node-sqlite-stack.md): a plain
Node process on the owner's VPS, on its own admin subdomain apart from public
previews. **Whether the UI uses React (+ TypeScript) is still open**; these
views are plain HTML with no client script so they commit to nothing, and a
later ADR can replace them without touching the API.

The dashboard calls the API over HTTP and never imports API or migration code
(`.seos/bans.json`: apps-talk-over-http).

## Security

- HTTP Basic sign-in (`DASHBOARD_USER` / `DASHBOARD_PASSWORD`); with either
  unset every page answers 401. Serve it only behind TLS.
- Form posts must carry this origin (`Origin`/`Referer`), so a cross-site page
  cannot ride the browser's Basic credentials.
- Every value is HTML-escaped; responses carry `no-store` and a CSP with no
  script sources.

## Commands

```bash
npm --prefix apps/dashboard start  # listens on 127.0.0.1:8788 by default
npm --prefix apps/dashboard test   # tests/app-test-runner.mjs, Node >=22.13
```

## Configuration (`src/config.mjs`, template in [`.env.example`](../../.env.example))

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. |
| `PORT` | `8788` | Listen port. |
| `API_ORIGIN` | `http://127.0.0.1:8781` | Where the API is reached. |
| `API_TOKEN` | empty | Admin-scoped API token; its hash is in the API's `API_TOKENS`. |
| `DASHBOARD_USER`, `DASHBOARD_PASSWORD` | empty | Operator sign-in. |
