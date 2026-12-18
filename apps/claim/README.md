# Claim origin app — the owner's claim page

The authenticated claim origin of the V2 lead platform
([origin separation §1](../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)):
the page a business owner reaches from the invite email to verify they control
the business inbox, see the claim offers and download their site's ZIP.
The journey, routes, session and defaults are in
[docs/architecture/CLAIM-ORIGIN.md](../../docs/architecture/CLAIM-ORIGIN.md).

Runtime per [ADR 0006](../../docs/adr/0006-vps-node-sqlite-stack.md): a plain
Node process on its own public host, zero npm dependencies, no store. It calls
`apps/api` over HTTP with its own `claim` token and never imports API or
migration code.

## Layout

| Path | Contents |
|---|---|
| `src/server.mjs` | `createApp(config)` and the process entry point |
| `src/config.mjs` | the four claim knobs (all or none) and `HOST`/`PORT` |
| `src/api-client.mjs` | the HTTP calls to the API's claim-origin and ZIP routes |
| `src/owner-session/` | the sealed session cookie, the entry link and code pages, download and sign-out |
| `src/serve-claim/` | the CTA chrome ([README](src/serve-claim/README.md)), moved from `apps/preview` |

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `8790` | Bind address; a reverse proxy fronts the claim host over TLS. |
| `CLAIM_ORIGIN` | unset | This host's public origin, e.g. `https://claim.example.com`. |
| `API_ORIGIN` | unset | Where the API listens, e.g. `http://127.0.0.1:8787`. |
| `CLAIM_API_TOKEN` | unset | The clear token whose hash is the API's `claim` scope entry. |
| `CLAIM_SESSION_KEY_HEX` | unset | 64 hex characters for sealing the session cookie and CSRF tokens. |

With none of the four set, the process serves `/healthz` only. With some but
not all, it refuses to start.

## Run

```sh
npm --prefix apps/claim start
npm --prefix apps/claim test
```

The tests start the real API and this app together and walk the owner journey
end to end with fictional fixtures. Nothing here sends email or deploys.
