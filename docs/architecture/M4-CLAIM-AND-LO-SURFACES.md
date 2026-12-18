# M4 claim and L&O surfaces

**Status:** Implemented wiring index. The contracts remain the source of
truth; this page names the runtime, config and migration surfaces the M4
streams add or reuse so an index link resolves to the code that runs them.

M4 is the free claim and Launch & Own (L&O) handoff milestone. The API is the
authenticated control plane; `apps/preview` is the untrusted public origin.
The claim chrome belongs to the claim origin only — the preview origin never
carries a claim route, form or session cookie. The claim origin is its own
app, `apps/claim`: see [the claim origin](CLAIM-ORIGIN.md) for the owner's
journey, its routes and its session.

## Wiring matrix

| M4 stream | Contract | Router and registration | App config | Migration or lazy schema |
|---|---|---|---|---|
| Claim CTA and three tier offers | [claim CTA](../contracts/CLAIM-CTA-AND-TIER-OFFERS.md) | [`apps/api/src/serve-claim/routes.mjs`](../../apps/api/src/serve-claim/routes.mjs), registered in [`apps/api/src/server.mjs`](../../apps/api/src/server.mjs); claim-origin chrome [`apps/claim/src/serve-claim/surface.mjs`](../../apps/claim/src/serve-claim/surface.mjs), registered in [`apps/claim/src/server.mjs`](../../apps/claim/src/server.mjs) | `CLAIM_CTA_PRICING_CONFIG` or `CLAIM_CTA_PRICING_FILE` → `claimCtaPricing` | [`apps/api/src/serve-claim/schema.mjs`](../../apps/api/src/serve-claim/schema.mjs) — idempotent lazy tables, no migration file |
| Owner verification and claim binding | [owner verification](../contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md) | [`apps/api/src/implement-owner/routes.mjs`](../../apps/api/src/implement-owner/routes.mjs), registered in `server.mjs` | `ARTIFACTS_DIR`, `OWNER_VERIFICATION_TTL_SECONDS`, `OWNER_VERIFICATION_MAX_ATTEMPTS` | [`migrations/0002_owner_verification_claim_binding.sql`](../../migrations/0002_owner_verification_claim_binding.sql) plus the same idempotent DDL in `implement-owner/schema.mjs` |
| Claim origin: invite, owner sign-in and session | [owner verification](../contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md) §3, [origin separation](../contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) §5 | [`apps/api/src/claim-origin/routes.mjs`](../../apps/api/src/claim-origin/routes.mjs), registered in `server.mjs`; [`apps/claim/src/owner-session/entry.mjs`](../../apps/claim/src/owner-session/entry.mjs), registered in `apps/claim/src/server.mjs` | API: `CLAIM_ORIGIN`, `CLAIM_INVITE_TTL_SECONDS`, an `API_TOKENS` entry with scope `claim`; claim app: `CLAIM_ORIGIN`, `API_ORIGIN`, `CLAIM_API_TOKEN`, `CLAIM_SESSION_KEY_HEX` | [`apps/api/src/claim-origin/schema.mjs`](../../apps/api/src/claim-origin/schema.mjs) — idempotent lazy `claim_invite` table, no migration file; the session is a sealed cookie with no store |
| Direct authorized ZIP download and rights | [direct ZIP download](../contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) | [`apps/api/src/implement-direct/routes.mjs`](../../apps/api/src/implement-direct/routes.mjs), registered in `server.mjs` | `ARTIFACTS_DIR`, `RIGHTS_NOTICE_STATEMENT`, `LAUNCH_ADAPTER_MODE` | Reuses `claim_record` from migration 0002; no table of its own |
| Versioned claim exchange | [versioned claim exchange](../contracts/VERSIONED-CLAIM-EXCHANGE.md) | [`apps/api/src/implement-versioned/routes.mjs`](../../apps/api/src/implement-versioned/routes.mjs), registered in `server.mjs` | `CLAIM_EXCHANGE_KEY_HEX`, `ARTIFACTS_DIR` | [`apps/api/src/implement-versioned/schema.mjs`](../../apps/api/src/implement-versioned/schema.mjs) — idempotent lazy `claim_exchange` ledger, no migration file |
| L&O adapter port and manual upload fallback | [L&O import, preview and publication gates](../contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md) | [`apps/api/src/implement-l/routes.mjs`](../../apps/api/src/implement-l/routes.mjs), registered in `server.mjs` | `LAUNCH_ADAPTER_MODE` (`mock` initially), `LAUNCH_HANDOFF_KEY_HEX` | None; the mock adapter holds no table and the claim/artifact records are reused |
| Consented lifecycle events | [consented lifecycle events](../contracts/CONSENTED-LIFECYCLE-EVENTS.md) | [`apps/api/src/implement-consented/routes.mjs`](../../apps/api/src/implement-consented/routes.mjs), registered in `server.mjs` | `LIFECYCLE_CREDENTIALS` (per-workspace, per-direction key and receiver token hash) | [`apps/api/src/implement-consented/schema.mjs`](../../apps/api/src/implement-consented/schema.mjs) — idempotent lazy event/delivery/ledger tables, no migration file |
| Preview bytes the claim must match | [preview links and safety](../contracts/PREVIEW-LINKS-AND-SAFETY.md), [origin separation](../contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) | [`apps/preview/src/apps-preview/preview-routes.mjs`](../../apps/preview/src/apps-preview/preview-routes.mjs), registered in [`apps/preview/src/server.mjs`](../../apps/preview/src/server.mjs) | `PREVIEW_PROJECTION_FILE`, `PREVIEW_ARTIFACT_ROOT`, `PREVIEW_NOW` | None; the origin reads a hash-only projection and the private artifact root |

Every route is reached through the app's existing bearer-token edge, except
the two frozen POST-only exchange bridges (sealed server-to-server payloads)
and the lifecycle delivery counter (its own delivery credential). Workspace
and actor identity come from the credential, never from a body, path or query.

## Tests and CI

- API acceptance: [`apps/api/test/m4/README.md`](../../apps/api/test/m4/README.md)
  runs inside `npm --prefix apps/api test`.
- Preview acceptance: [`apps/preview/test/m4/README.md`](../../apps/preview/test/m4/README.md)
  runs inside `npm --prefix apps/preview test` and through
  [`tests/m4-acceptance-check.mjs`](../../tests/m4-acceptance-check.mjs).
- Claim origin: [`apps/claim/test/`](../../apps/claim/test) runs inside
  `npm --prefix apps/claim test`, including the API and claim app end to end;
  the API half runs in `apps/api/test/claim-origin`.
- Offline contract checks: `claim-cta-check`, `owner-verification-check`,
  `direct-download-check`, `claim-exchange-check`, `lo-import-check`,
  `lifecycle-events-check`, and the M4 acceptance check.
- CI entry point: [`.github/workflows/validate.yml`](../../.github/workflows/validate.yml)
  runs the offline checks including `node tests/m4-acceptance-check.mjs`, and
  [`.github/workflows/apps.yml`](../../.github/workflows/apps.yml) runs the API,
  preview, dashboard and claim suites.

## Surfaces that do not apply

- **`apps/dashboard`** — M4 adds no operator dashboard page or route. The
  dashboard suite runs in the milestone command as an M1 regression only.
- **`workflows/`** — no n8n workflow is added or changed; M4 is Node runtime
  code and one prepared email challenge for manual sending, never an automatic
  send.
- **`migrations/`** — no M4 migration is added beyond migration 0002. The CTA,
  exchange and lifecycle slices provision their own append-only tables
  idempotently on registration; migration 0003 belongs to the M5 guided
  intent, not M4.
- **The preview origin's claim control** — not applicable and forbidden:
  `apps/preview` serves no `/claim`, tier form, purchase or session route.

## Claim chrome: mounted on the claim origin

The CTA chrome moved from `apps/preview` to `apps/claim`, the claim origin's
own process, so the preview origin carries no claim code at all. The owner
reaches it through an emailed link and a 6-digit code: the link alone opens
nothing, and the claim exists only after the `email_challenge` verification
record does. The operator still sends the invite email by hand. Details,
defaults and what is not in this slice: [the claim origin](CLAIM-ORIGIN.md).

`tests/m4-acceptance-check.mjs` enforces this index: every runtime module
linked in the matrix's router column has to be imported by its app's
`src/server.mjs`, unless its row says **not mounted**.
- **A live L&O bridge, provider OAuth, publication or email send** — not
  simulated as live. The mock adapter and prepared challenge are rehearsals;
  real L&O support remains the contract's open point and G5/G6 stay human
  gates.
