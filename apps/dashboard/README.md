# Dashboard app — M1 runnable scaffold

Runnable skeleton for the authenticated operator dashboard of the V2 lead
platform. It starts an HTTP server with exactly two routes: the operational
liveness probe `GET /healthz` and a placeholder page at `GET /`. **No features
are implemented**: the M1 streams fill the `src/<area>/` and `test/<area>/`
layouts behind their signed-off contracts in
[docs/contracts/](../../docs/contracts/).

Zero npm dependencies — Node >= 22 only, so the scaffold runs offline with no
`npm install`. The runtime is decided in
[ADR 0006](../../docs/adr/0006-vps-node-sqlite-stack.md): the dashboard runs
as a plain Node process on the owner's VPS, on its own admin subdomain apart
from public previews. **Whether the UI uses React (+ TypeScript) is still
open**; ADR 0006 leaves it undecided, and the scaffold stays plain Node until
a later ADR settles it.

## Commands

```bash
npm --prefix apps/dashboard start  # start: listens on 127.0.0.1:8788 by default
curl http://127.0.0.1:8788/
curl http://127.0.0.1:8788/healthz
npm --prefix apps/dashboard test   # test: node --test 'test/**/*.test.mjs'
```

## Configuration (`src/config.mjs`)

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. Loopback only: the scaffold has no authentication yet. |
| `PORT` | `8788` | Listen port. |
| `API_ORIGIN` | `http://127.0.0.1:8787` | Where the API is reached over HTTP. The scaffold itself never calls the API; feature slices read this knob. |

Invalid input fails closed at startup instead of binding somewhere unexpected.

## Layout

See [src/README.md](src/README.md) and [test/README.md](test/README.md): one
directory per feature area (`src/<area>/`, `test/<area>/`), with each area's
routes registered in `src/server.mjs`. House rules live in
[AGENTS.md](../../AGENTS.md); the dashboard calls the API over HTTP and never
imports API or migration code (`.seos/bans.json`: apps-talk-over-http).

## CI

The `dashboard` job in
[`.github/workflows/apps.yml`](../../.github/workflows/apps.yml) starts the
server, probes `/` and `/healthz`, and runs the tests on Node 22. The V1
validation job in
[`.github/workflows/validate.yml`](../../.github/workflows/validate.yml) is
untouched.
