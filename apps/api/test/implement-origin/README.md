# Origin separation tests — control plane (M3)

This slice's own regression suite for the control plane's half of
[origin separation](../../src/implement-origin/README.md). It complements —
never replaces — the milestone acceptance suite.

- `projection.test.mjs` — the §2 projection pruned to the allowlist with the
  stored record's envelope removed (every frozen stored record, revoked and
  superseded ones included, builds; a revoke-and-rotate republish serves the
  replacement and fails the old token safely over HTTP); every over-shaped
  field refuses the build (contact channel, claim ticket key, unknown link
  field, wrong record kind, suppression reason, cost figure, extra section);
  incomplete, ambiguous and duplicate entries refuse; publication is one atomic
  mode-0600 replacement with no temporary file left, byte-identical on repeat;
  a credential value refuses before any byte is written; a refused build is
  never published.
- `origin-env.test.mjs` — the preview environment is built from the allowlist
  only and the module never reads `process.env`; a shared credential value
  refuses; session cookies are issued only for the owning origin in the frozen
  Host-only/Secure/HttpOnly/SameSite shape and the untrusted origin gets none.

Every fixture is the contracts' own fictional data
(`tests/helpers/m3-fixture.mjs`) or a temporary directory. Run with
`npm --prefix apps/api test`. A green suite says nothing about a live deploy.
