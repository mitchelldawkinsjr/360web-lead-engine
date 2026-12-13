# Origin separation tests — untrusted preview origin (M3)

This slice's own regression suite for
[origin separation](../../src/implement-origin/README.md). It complements —
never replaces — the milestone acceptance suite in `test/m3/`, which stays
skipped until the preview serving slice lands the route registration in
`src/server.mjs`.

- `sandbox.test.mjs` — the byte-frozen CSP and composed header set on every
  response (page, asset, robots, safe failure, HEAD), no `Set-Cookie`
  anywhere, the preview chrome and activity notice on a served page and neither
  on the failure page, and the response gate refusing a cookie, tracking, claim
  chrome and a non-GET/HEAD method.
- `asset-gate.test.mjs` — every manifest entry serves verbatim and nothing
  outside it does; the contract's frozen path refusal table; every path probe
  answers the one safe failure; corruption in the artifact store refuses
  `hash_mismatch` and never rewrites the fixture; the read guard's size,
  prefix and digest refusals.
- `capabilities.test.mjs` — the frozen capability record, the egress guard
  (artifact read only; control plane, provider, internet and email refused),
  the session-cookie edge refusal, the boot-time credential boundary, and a
  source scan proving no network client, filesystem write or process spawn.
- `projection.test.mjs` — device-independent live serve; the eight refusal
  cases with their internal codes; revocation effective on the next request
  (no cached snapshot); an over-shaped entry refusing its own token; a missing
  projection failing closed; a query string refused; the acceptance projection
  published verbatim still serving its live link; the contract's projection
  cases refused.
- `chrome-and-export.test.mjs` — the delivered version stores neither chrome
  anchor, no activity notice and no tracking; the origin injects its own chrome
  and writes nothing; a delivered file smuggling claim chrome or a tracker is
  refused like a dead link; no claim route exists.
- `support.mjs` — the harness: a real listener, the preview fixture's
  projection (pruned to the §2 allowlist unless a test asks for the verbatim
  acceptance transport), the artifact store's frozen bytes, projection
  mutation and a private artifact clone.

Run with `npm --prefix apps/preview test`. Every fixture is fictional; a green
suite says nothing about a live origin, a real link or a real browser.
