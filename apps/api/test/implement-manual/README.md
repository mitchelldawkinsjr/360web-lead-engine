# Manual order slice tests (M5 workstream B)

This slice's own regression suite for the manual order, payment and
fulfilment tracks. It complements — never replaces — the milestone acceptance
suite in `test/m5/`, which runs enabled through the shipped `src/server.mjs`
wiring. The harness seeds the frozen claim fixture into M4's `claim_record`
table; M5 adds no claim write route.

- `orders-http.test.mjs` — AC-001's behavior over HTTP against the live
  file-backed SQLite store: the canonical birth → named-operator payment →
  frozen paid moment → revenue story; intent never counted; unauthenticated,
  ingest-scoped and cross-tenant refusals; unrecorded, altered and mismatched
  payment evidence; one act per track; typed-in price refusal; duplicate and
  concurrent retries; no checkout-shaped field; reference resolution. The
  routes are mounted exactly as the wiring stream will mount them; the edge
  used here mirrors the scaffold's frozen M1 auth wrapper (see
  `support.mjs`).
- `orders-store.test.mjs` — idempotent provisioning, the append-only triggers,
  price-history conflict and tenancy, consultation transitions, and a restart
  of the same SQLite file reproducing the paid order and revenue.
- `orders-review-fixes.test.mjs` — regressions for the PR #190 review:
  F-001 a same-instant price row spelled differently refuses 409 and leaves
  revenue unchanged; F-002 offset-spelled and mixed-precision timestamps on
  orders and consultations read back in append order (no second paid act),
  plus a source ban on `ORDER BY` over raw client timestamps; F-003 every
  `service_*` row stores the bearer token's actor apart from `recorded_by`,
  and a write with no actor is refused with nothing stored.
- `support.mjs` — the harness: a real `createApp` instance on an ephemeral
  port, a temporary file-backed store, the fixture's frozen clock, and seeded
  `claim_record` rows the shipped `listClaimRecords` reader resolves.

Run with `npm --prefix apps/api test` from the repo root, or
`node --test 'test/implement-manual/*.test.mjs'` from `apps/api`. Every
fixture is fictional and comes from `tests/helpers/m5-fixture.mjs` (the
frozen orders fixture), never re-typed here.
