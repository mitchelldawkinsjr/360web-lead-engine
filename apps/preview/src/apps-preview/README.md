# Opaque preview links and the safe failure (M3 workstream A)

The runtime half of
[docs/contracts/PREVIEW-LINKS-AND-SAFETY.md](../../../../docs/contracts/PREVIEW-LINKS-AND-SAFETY.md)
and the serve half of
[docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md](../../../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
§2: the untrusted preview origin resolves `GET|HEAD /p/{token}` from a
read-only projection that carries only token **hashes**, reads expiry,
revocation, suppression and the pinned version's eligibility at request
time, re-verifies the served file's SHA-256 against the manifest, injects
the unofficial-concept banner and the activity notice, and answers **one
indistinguishable safe failure** for every refusal. It serves
`/robots.txt` (disallow-all) and nothing else: no directory, listing,
search, form, payment or session route exists.

The verdicts are not re-implemented here. `src/preview/preview-link-rules.mjs`
owns resolution, issuance, revocation, the chrome bytes, the headers and the
safe failure; `src/origin/origin-separation-rules.mjs` owns the frozen CSP,
the composed response header set and the projection allowlist; and
`src/events/preview-activity-rules.mjs` owns the activity notice. This slice
owns the HTTP edge, the projection read, the artifact read and the
serve-time composition.

## Files

| File | Contents |
|---|---|
| `projection.mjs` | `readResolutionProjection(file)` — reads, validates against the origin contract's allowlist, and indexes the projection by `token_sha256`; any over-privileged or malformed entry refuses the whole projection |
| `preview-routes.mjs` | `createPreviewHost({ config })` (the surface) and `registerPreviewRoutes({ router, config })` — the one wiring seam |

## Wiring (owned by the wiring stream)

`src/server.mjs` and `src/config.mjs` are scaffold-owned and are not edited
by this slice. Two small changes mount it; neither weakens the scaffold's
existing checks.

1. `src/config.mjs` — read the three knobs from the environment, and only
   add the block when one is present so the existing
   `loadConfig({})` deep-equal stays exact:

   ```js
   const preview = {
     projectionFile: env.PREVIEW_PROJECTION_FILE ?? null,
     artifactRoot: env.PREVIEW_ARTIFACT_ROOT ?? null,
     now: env.PREVIEW_NOW ?? null,
   };
   const hasPreview = Object.values(preview).some((value) => value !== null);
   return { host, port, ...(hasPreview ? { preview } : {}) };
   ```

2. `src/server.mjs` — register the surface once, after the router exists:

   ```js
   import { registerPreviewRoutes } from './apps-preview/preview-routes.mjs';

   const previewHost = registerPreviewRoutes({ router, config });
   ```

Registration throws when `config.preview.projectionFile` or
`config.preview.artifactRoot` is absent (fail loud on misconfiguration); a
missing or unreadable projection afterwards fails closed at request time —
every link answers the one safe failure.

What registration installs:

- exact `GET`/`HEAD /robots.txt` (the frozen disallow-all file), and
- a lookup fallback for the `/p` family (`/p`, `/p/{token}`, and any deeper
  `/p/...` shape, which is refused) because the scaffold router matches
  exact paths only. No other path is affected.

The preview contract §1's full inventory also answers the *same* safe
failure for every other path. That last step is the server edge's
(existing unmatched branch), not a route this slice can claim: the wiring
stream can replace the scaffold's `sendJson(res, 404, { error: 'not_found' })`
with `previewHost.safeFailure(req, res)`, and update the scaffold test that
pins the placeholder JSON 404. The acceptance tests below only exercise the
`/p` family and `/robots.txt`.

The `apps/preview/test/m3` acceptance suite (workstream G) turns its
`skip` options on once this seam is wired; the tests in
`apps/preview/test/apps-preview/` drive the same HTTP surface through the
seam today.

## Invariants

- **Hash-only lookup.** The projection carries `token_sha256` and never a
  cleartext token; the origin hashes the request token and compares. A
  leaked projection is a list of dead hashes.
- **Current at read time.** The projection is re-read per request, so
  expiry, revocation, a G3 revoke and an opt-out take effect on the next
  request without a restart or a cache flush.
- **Fail closed.** Unknown, malformed, revoked, expired, superseded,
  suppressed, ineligible, unverified and wrong-method requests all answer
  byte-identical safe failures: 404, the frozen page, the composed headers,
  no cookie, no banner, no business name, no reason.
- **Verify what is served.** The entry document's bytes are read from the
  artifact store and hashed; a mismatch with the projection's manifest entry
  (stale projection or substituted bytes) is refused before any byte is sent.
- **No trusted chrome in stored bytes.** The banner, robots meta and
  activity notice are injected at serve time; the stored page is untouched.
- **No active business control.** Only `GET`/`HEAD` exist; no POST, form
  handler, checkout or payment path is registered, and the served page is
  refused if it adds one.
- **No session, secret or network egress.** No cookie is set or read, no
  credential is held, and serving performs no outbound call.

## A contract point this slice cannot close

The banner's frozen wording substitutes `{business_name}`
([preview §5](../../../../docs/contracts/PREVIEW-LINKS-AND-SAFETY.md)), but
the resolution projection allowlist
([origin separation §2](../../../../docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)),
and its frozen fixture, carry no business name: only `link`, `version`,
`lead.suppressed` and `files`. Rather than invent a name from the page or
from the provisional `lead_ref` key, the serve fills the slot with the
neutral, true phrase **"this business"** — every frozen wording marker is
present and no fact is asserted by guesswork. Carrying the display name is
a contract revision (an allowlist field plus a fixture re-freeze) for the
owning streams, not a change this slice may make silently.
