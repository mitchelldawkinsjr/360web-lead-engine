# M4 acceptance tests — preview surface (AC-001, AC-003)

This directory holds the preview origin's half of the M4 acceptance suite
(workstream H, verification-first). Every test is named with its acceptance id
and every fixture is fictional (`AGENTS.md`: no real lead, contact, token or
credential; hosts use the reserved `.invalid` TLD, RFC 2606).

The acceptance lines proved here:

> verified owner obtains exact ZIP; imported bytes match approved preview

> independent customer can complete free launch with no purchase once L&O gate
> is satisfied

The preview origin is the untrusted public surface. The ZIP and the L&O
import are consumers of the same frozen artifact ("one file set, three
consumers", artifact records §2). These tests read the served preview bytes
and compare them with the deterministic ZIP entries, so "approved preview"
and "imported bytes" cannot drift.

Run with `npm test` in `apps/preview`:
`node --test 'test/**/*.test.mjs'`. The milestone gate does not call
`apps/preview` directly; `tests/m4-acceptance-check.mjs` runs this directory
and fails on any failing test, and `tests/m3-acceptance-check.mjs` runs the
rest of the preview suite.

## The map: acceptance line → file → status

| AC line | File | Status today |
|---|---|---|
| AC-001 — a served preview asset is byte-identical to its ZIP entry and frozen manifest hash | `ac-001.preview-zip-bytes.test.mjs` | awaiting the M3 preview serving slice and the M4 claim-bundle wiring |
| AC-001 — the entry page adds only the serve-time chrome; the delivered site bytes survive | `ac-001.preview-zip-bytes.test.mjs` | awaiting the M3 preview serving slice |
| AC-001 — preview and claim download resolve the same content identity | `ac-001.preview-zip-bytes.test.mjs` | awaiting the M3/M4 serving slices |
| AC-003 — the preview carries no purchase, checkout, call or claim control | `ac-003.no-purchase-on-preview.test.mjs` | awaiting the M3 preview serving slice |
| AC-003 — the preview is GET/HEAD only; a POST starts no purchase or claim | `ac-003.no-purchase-on-preview.test.mjs` | awaiting the M3 preview serving slice |

Each test carries a Node `skip` option naming the stream that turns it on.
The implementing stream removes the option when the surface lands. If the
landed surface differs, adjust the declared expectations below and this table
first; the contract behavior asserted by the tests is not adjustable here.

## Declared expectations

The suite starts the app through `createApp(loadConfig(env))` on an ephemeral
port and declares the same knobs and projection shape the M3 preview suite
uses:

- `PORT` — `'0'` for an ephemeral listener.
- `PREVIEW_PROJECTION_FILE` — a JSON file carrying the read-only resolution
  projection: `{ schema_version: 1, kind: 'preview-resolution-projection',
  links: [{ link, version, lead, files }] }`. The link is the frozen
  preview-link record (token stored only as SHA-256); `files` is the frozen
  manifest's `{ path, sha256 }` set.
- `PREVIEW_ARTIFACT_ROOT` — a version lives at
  `<root>/<artifact_id>/files/<path>` with its out-of-band manifest beside
  `files/`.
- `PREVIEW_NOW` — a pinned serve-time clock so expiry assertions are stable.

Routes exercised:

- `GET /p/{token}` — the entry page, wrapped in the preview chrome and the
  activity notice at serve time.
- `GET /p/{token}/<manifest path>` — one manifest-gated asset, byte-verified
  before serving.
- A `POST` to the preview origin or to `/checkout`/`/claim` — no handler; the
  origin never starts a purchase or a claim.

The preview origin must never carry a claim control or a payment mechanism:
the claim CTA lives on the authenticated claim origin
(`docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md` opening section; origin
separation §6 refuses `claim_control_on_untrusted_origin`). That is why the
AC-003 preview test asserts the absence of any claim/purchase/call control
rather than looking for a CTA here.

## Adversarial cases

- a served asset's hash differs from the ZIP entry and the frozen manifest
  (the byte comparison fails, not just a status check);
- the entry page is wrapped for the preview but the delivered body copy is
  unchanged;
- a POST to the preview or a purchase/claim-looking path has no handler and
  sets no session cookie;
- the preview sets no cookie and no payment/checkout marker appears in the
  served page.

## Shared fixtures and helpers

- `tests/fixtures/claim-bundle/` — the frozen artifact: `site/` (the ZIP
  root), the out-of-band `manifest.json`, and the deterministic archive
  profile rebuilt by `tests/helpers/zip.mjs`.
- `tests/helpers/m4-fixture.mjs` — `createClaimPreviewFixtureDir` (writes the
  projection and artifact tree for the frozen claim bundle),
  `previewConfigEnv`, `M4_PREVIEW_TOKEN`, `M4_PREVIEW_NOW`, `buildBoundZip`,
  `parseDeterministicZip`, `sha256Hex`.
- `tests/helpers/http-app.mjs` — `withHttpApp` on an ephemeral listener.

A green test says nothing about a real prospect, a sent link, a live preview
origin or a browser; per-site evidence belongs to the preview contracts and
the human gates.
