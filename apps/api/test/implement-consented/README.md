# Consented lifecycle events — API regression (M4 workstream F)

The slice's own suite over the real file-backed SQLite store and the mounted
routes. It does not enable `test/m4` (stream H's acceptance suite): that suite
needs the claim, download, CTA and L&O import routes the other M4 streams own,
and those files are outside this workstream's scope.

| File | Proves |
|---|---|
| `lifecycle-events-http.test.mjs` | All seven frozen types project from the owning roots, match the frozen fixture event for event, persist exactly the allowlist, replay idempotently, append only, refuse unsafe roots, never turn a free tier into a purchase, and read back workspace-scoped |
| `lifecycle-events-delivery.test.mjs` | The emitter signs the frozen envelope, the mock counter accepts first and dedupes a fresh retry, stale/tampered/cross-tenant/cross-direction deliveries never reach the ledger, a missing credential leaves the event pending, and an adapter failure is a retry-safe attempt |
| `lifecycle-events-inbound.test.mjs` | The contract-frozen `POST /v1/lifecycle-events/deliver` counter: signed LO events are accepted first, retries answer with the original acceptance, a 601-second replay is stale, and every unresolved, cross-tenant, cross-direction, tampered, overprivileged, future or query-string attempt refuses without writing anything |

The fixture roots and expected events are the frozen
`tests/fixtures/events/lifecycle-events.json`; the credentials are the
fixture's fictional rehearsal keys. The mock adapter contacts nothing and
publishes nothing. Actual Launch & Own support stays the contract's open
point 1.

Run with `npm --prefix apps/api test`.
