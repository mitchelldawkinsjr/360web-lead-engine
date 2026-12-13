# Preview app — runnable scaffold

Runnable skeleton for the untrusted public preview origin: a plain Node HTTP
process with a package manifest, environment-driven config, an exact-path
router, and `src/` and `test/` layouts. **It serves no concept page, claim
control or ZIP yet.** Feature slices fill `src/<area>/` and `test/<area>/`
behind their signed-off contracts:

- [preview links and safety](../../docs/contracts/PREVIEW-LINKS-AND-SAFETY.md) —
  opaque per-prospect links, expiry/revocation, no directory, robots and
  cache controls, the unofficial-concept chrome, no forms or payments.
- [origin separation and serve sandbox](../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) —
  the byte-frozen CSP and sandbox, manifest-gated asset paths, restricted
  network capabilities, and no session cookie or secret shared with the admin,
  API or claim origins.
- [preview activity events](../../docs/contracts/PREVIEW-ACTIVITY-EVENTS.md) —
  the closed event vocabulary, bot/scanner filtering, deterministic ids and
  the minimized record.

The M4 claim CTA, owner verification and direct ZIP download live on the
authenticated claim origin, not here: the preview origin exposes no claim
control, session or form
([origin separation §6](../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)).

Runtime per [ADR 0006](../../docs/adr/0006-vps-node-sqlite-stack.md): a plain
Node process on the owner's VPS, on its own public subdomain apart from the
admin dashboard, zero npm dependencies. It calls the control plane through a
versioned projection and never imports API or migration code
(`.seos/bans.json`: apps-talk-over-http).

## Routes in the scaffold

| Route | Purpose |
|---|---|
| `GET /healthz` | Liveness for the local supervisor and CI. The reverse proxy must not publish it; the public route inventory is frozen by the preview contract. |
| anything else | Uniform JSON `404 {"error":"not_found"}` from the router fallback. |

No auth, cookie, form, payment, directory, search or external call exists
here, and the scaffold holds no secret.

## Commands

```bash
npm --prefix apps/preview start  # listens on 127.0.0.1:8789 by default
npm --prefix apps/preview test   # node --test 'test/**/*.test.mjs'
```

## Configuration (`src/config.mjs`)

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. Keep it behind the reverse proxy; only the proxy is public. |
| `PORT` | `8789` | Listen port. |

Invalid input fails closed at startup. Feature slices extend this config
rather than reading `process.env` directly, and no credential is added here.
