# API app — M1 runnable scaffold

Runnable skeleton for the authenticated admin API of the V2 lead platform.
It starts an HTTP server whose only route is the operational liveness probe
`GET /healthz`. **No features are implemented**: the M1 streams fill the
`src/<area>/` and `test/<area>/` layouts behind their signed-off contracts in
[docs/contracts/](../../docs/contracts/).

Zero npm dependencies — Node >= 22 only, so the scaffold runs offline with no
`npm install`. The runtime is decided in
[ADR 0006](../../docs/adr/0006-vps-node-sqlite-stack.md): this API runs as a
plain Node process on the owner's VPS beside n8n and Ollama, with SQLite
storage. It does not run on Cloudflare Workers; Cloudflare may only proxy
DNS/TLS/caching in front of the VPS.

## Commands

```bash
npm --prefix apps/api start    # start: listens on 127.0.0.1:8787 by default
curl http://127.0.0.1:8787/healthz
npm --prefix apps/api test     # test: node --test 'test/**/*.test.mjs'
```

## Configuration (`src/config.mjs`)

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. Loopback only: the scaffold has no authentication yet. |
| `PORT` | `8787` | Listen port. |

Invalid input fails closed at startup instead of binding somewhere unexpected.

## Layout

See [src/README.md](src/README.md) and [test/README.md](test/README.md): one
directory per feature area (`src/<area>/`, `test/<area>/`), with each area's
routes registered in `src/server.mjs`. House rules live in
[AGENTS.md](../../AGENTS.md); every model and query must be scoped by
`workspace_id` from day one.

## CI

The `api` job in [`.github/workflows/apps.yml`](../../.github/workflows/apps.yml)
starts the server, probes `/healthz`, and runs the tests on Node 22. The V1
validation job in [`.github/workflows/validate.yml`](../../.github/workflows/validate.yml)
is untouched.
