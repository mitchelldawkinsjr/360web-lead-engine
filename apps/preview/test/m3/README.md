# M3 acceptance tests (AC-001) — preview surface

This directory holds the preview origin's half of the M3 acceptance suite
(workstream G, verification-first). Every test is named with its AC id and
every fixture is fictional (`AGENTS.md`: no real lead, contact, token or
credential; hosts use the reserved `.invalid` TLD, RFC 2606).

The acceptance line:

> preview link works on phone/desktop, revoked previews fail safely

Run with `npm test` in `apps/preview`, or
`npm --prefix apps/preview test` from the repo root:
`node --test 'test/**/*.test.mjs'`. The CI `Apps` workflow runs exactly that.
The milestone gate does not call `apps/preview` directly; it reaches this
suite through `tests/m3-acceptance-check.mjs`, which runs it and fails on any
failing test.

## The map: clause → file → status

| AC clause | File | Status today |
|---|---|---|
| AC-001 — live link serves the concept page on phone and desktop | `ac-001.preview-link.test.mjs` | awaiting the preview serving slice |
| AC-001 — every refused link answers one indistinguishable safe failure | `ac-001.preview-link.test.mjs` | awaiting the preview serving slice |
| AC-001 — the failure page carries no banner, business name or token | `ac-001.preview-link.test.mjs` | awaiting the preview serving slice |
| AC-001 — resolution, issuance and served-page properties | `ac-001.link-safety.property.test.mjs` | awaiting the preview serving slice |

Each test carries a `skip` option naming the stream that turns it on. The
implementing stream removes the option when the surface lands. If the landed
surface differs, adjust the declared expectations below and this table first;
the contract behavior asserted by the tests is not adjustable here.

## Declared expectations (pending the preview serving slice)

The HTTP suite starts the app through `createApp(loadConfig(env))` on an
ephemeral port. It declares these configuration knobs and reads:

- `PORT` — `'0'` for an ephemeral listener (already scaffolded).
- `PREVIEW_PROJECTION_FILE` — a JSON file carrying the read-only resolution
  projection: `{ schema_version: 1, kind: 'preview-resolution-projection',
  links: [{ link, version, lead, files }] }`, one entry per token. Each entry
  is exactly the origin-separation contract's §2 projection (`link` record,
  `version` eligibility inputs, `lead.suppressed`, `files[].path/sha256`).
- `PREVIEW_ARTIFACT_ROOT` — the artifact store root; a served version lives at
  `<root>/<artifact_id>/files/<path>`, the storage contract's layout.
- `PREVIEW_NOW` — the serve-time clock, pinned to a fixture instant so expiry
  assertions are stable. When absent, the app uses its wall clock.

Routes exercised:

- `GET /p/{token}` — resolve the pinned version and serve its entry page with
  the preview chrome and activity notice; `HEAD` is allowed.
- `GET /robots.txt` — the frozen disallow-all file.
- every refusal (revoked, superseded, expired, unknown, malformed,
  ineligible, suppressed, hash mismatch, wrong method) — HTTP 404 with the
  one frozen safe-failure page and the same headers.

Serve-time byte verification is per served file. The hash-mismatch link's
projection corrupts the recorded hash of the entry page `index.html`
(`PREVIEW_ENTRY_PATH`, chosen by path through `corruptedFiles`), which is the
file `/p/{token}` serves. A server that verifies the bytes it serves must
answer that link with the safe failure.

The contract itself fixes the token shape, TTL, chrome, headers and safe
failure; those assertions are not declared expectations.

## Shared fixtures and helpers

The feature streams can reuse these instead of re-deriving:

- `tests/fixtures/m3-acceptance/scenario.json` — fictional preview tokens,
  hosts, device user agents and activity times. The preview workspace, lead,
  artifact and tokens are the preview links contract's own frozen fixture
  values, so the tests serve the storage contract's frozen bytes.
- `tests/helpers/m3-fixture.mjs` — `createPreviewFixtureDir` (writes the
  projection from the frozen link records and artifact manifest),
  `previewConfigEnv`, `previewLinkRecord`, `buildLinkRecord`,
  `buildPreviewProjection`, `deviceHeaders`, plus the activity, event,
  suppression and outreach builders the API suites use.
- `tests/helpers/http-app.mjs` — `withHttpApp`, `httpFetch` (status, headers,
  text and JSON), `startStubServer` (records method, path, query and body).
- `tests/helpers/property.mjs` — the repository's zero-dependency seeded
  property harness.

A green test says nothing about a real prospect, a sent link, a live preview
origin or a browser; per-site evidence belongs to the preview contracts and
the human gates.
