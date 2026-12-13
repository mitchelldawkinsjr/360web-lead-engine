# Preview app — M3 serve surface

The untrusted public preview origin: a plain Node HTTP process with a package
manifest, environment-driven config, an exact-path router, and a `test/`
layout. The preview link surface is mounted from
[`src/apps-preview/preview-routes.mjs`](src/apps-preview/preview-routes.mjs)
when its projection/artifact knobs are configured; without them the process
still answers `/healthz` and every link fails closed. The M3 feature slices
live in `src/<area>/` and `test/<area>/` behind their signed-off contracts:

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

## Routes

| Route | Purpose |
|---|---|
| `GET /healthz` | Liveness for the local supervisor and CI. The reverse proxy must not publish it; the public route inventory is frozen by the preview contract. |
| `GET`/`HEAD /robots.txt` | The frozen disallow-all file. |
| `GET`/`HEAD /p/{token}` | The pinned entry document wrapped in the serve-time preview chrome, after every resolution guard and byte check passes. |
| `GET`/`HEAD /p/{token}/{path}` | One manifest-gated asset from the same pinned version (origin separation §3); an unlisted path is the one safe failure. |
| anything else | Uniform JSON `404 {"error":"not_found"}` from the router fallback. |

Every refused link answers the one indistinguishable safe-failure page with
the composed preview headers. No auth, cookie, form, payment, directory,
search or external call exists here, and the origin holds no secret.

## Commands

```bash
npm --prefix apps/preview start  # listens on 127.0.0.1:8789 by default
npm --prefix apps/preview test   # tests/app-test-runner.mjs, Node >=22.13
```

## Configuration (`src/config.mjs`)

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. Keep it behind the reverse proxy; only the proxy is public. |
| `PORT` | `8789` | Listen port. |
| `PREVIEW_PROJECTION_FILE` | unset | The read-only, hash-only resolution projection. Setting it (with the artifact root) mounts the link surface. |
| `PREVIEW_ARTIFACT_ROOT` | unset | The private artifact root the origin reads manifest-gated bytes from. |
| `PREVIEW_NOW` | current time | Optional pinned serve-time clock for expiry tests and rehearsals. |
| `PREVIEW_ACTIVITY_LOG_DIR` | unset | Optional directory for the minimized, bounded per-request NDJSON window the control-plane collector ships out-of-band. Unset means no local log is written; the origin still never calls the API. |

Invalid input fails closed at startup. With no preview knobs the process still
starts for `/healthz`; with them, registration fails loud on a missing required
knob and a missing/unreadable projection fails every link closed at request
time. No credential is added here.
