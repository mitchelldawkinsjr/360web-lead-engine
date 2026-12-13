# apps-preview slice tests (M3 workstream A)

`node --test 'test/**/*.test.mjs'` (or `npm --prefix apps/preview test`) runs
these beside the scaffold checks. They stand up the real preview HTTP edge —
`src/server.mjs`'s `createApp` plus this slice's wiring seam
`registerPreviewRoutes({ router, config })` — against the preview links
contract's frozen fixture and artifact bytes.

The `test/m3` suite (workstream G) keeps its `skip` options until
`src/server.mjs` and `src/config.mjs` are wired, which those scaffold-owned
files' owner does (see `src/apps-preview/README.md`). This file drives the same
surface through the same seam today, so the behaviour is proven before the
mount lands.

## Requirement → test

| Requirement (M3 bullet 1) | Test |
|---|---|
| preview link resolves on phone and desktop | `AC-001: a live preview link serves the concept page on phone and desktop` |
| every refused link answers one indistinguishable safe failure (revoked, superseded, expired, unknown, malformed, ineligible, suppressed, hash mismatch, wrong method) | `AC-001: every refused preview answers the one indistinguishable safe failure` |
| the failure page carries no banner, business name or token | `AC-001: the safe-failure page carries no banner or business name` |
| expiry and revocation are read at serve time, no restart | `expiry and revocation take effect on the next request without a restart` |
| serve-time byte re-verification (stale or substituted bytes are never served) | `a stale or substituted artifact is refused before any byte is served` |
| the projection is minimized; over-privileged data fails closed | `an over-privileged projection fails closed for every link`, `the projection is pruned to the origin allowlist before it is used` |
| only `/p/{token}` and `/robots.txt` exist; no directory, query strings, traversal | `malformed link paths and query strings answer the one safe failure`, `the surface claims the link family and the frozen robots route only` |
| the origin holds only token hashes; one live link per prospect | `the projection stores only SHA-256 token hashes and keeps one live link per prospect` |
| no network egress while serving | `the preview origin makes no network call while serving` |
| misconfiguration fails loud; missing data fails closed | `registration fails closed when a required knob is missing`, `a missing projection file fails closed at request time` |

A green run says nothing about a real prospect, a sent link, a live origin or
a browser; per-site evidence belongs to the preview contracts and the human
gates.
