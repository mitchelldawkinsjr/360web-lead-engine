# Owner verification and idempotent claim binding (M4)

The runtime half of
[docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md](../../../../docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md):
an email challenge to the business's verified `public_email`, named manual
review for the ambiguous cases (§1–§2), no link alone granting ownership (§3),
and the idempotent claim binding on workspace, claimant and immutable artifact
version (§4), over the live SQLite store (ADR 0006) and the claim record's
frozen exchange-facing shape
([records §3](../../../../docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md)).

The verdicts are not re-implemented here. `src/claim/owner-verification-rules.mjs`
owns record validation and the authorize decision table; this module loads the
workspace's own logs, hands them to those rules and stores the verdict.
`tests/owner-verification-check.mjs` keeps the rules and their fixture in step.

## Files

| File | Contents |
|---|---|
| `tables.mjs` | The three table names, in one place |
| `schema.mjs` | Executes the migration's own DDL idempotently on registration and refuses a store with an older shape |
| `owner-verification.mjs` | The store-backed verification, challenge and binding operations (`prepareOwnerChallenge`, `completeOwnerChallenge`, `recordOwnerVerificationRecord`, `authorizeOwnerClaim`, the claim/verification readers) |
| `routes.mjs` | `registerOwnerClaimRoutes({ add, scoped, withJson, db, config, tierChoice })` — the one wiring seam |

The schema is
[`migrations/0002_owner_verification_claim_binding.sql`](../../../../migrations/0002_owner_verification_claim_binding.sql).
`openStore` applies it in name order; `ensureOwnerClaimSchema` re-executes the
same file when the area registers, so the migration is the single source of
truth and provisioning is idempotent.

## Wiring (owned by the wiring stream)

`src/server.mjs` is the scaffold entry point and is not edited by this slice.
The wiring stream adds one import and one call inside `createApp`, after the
store is opened and the live `scoped`/`withJson` helpers exist:

```js
import { registerOwnerClaimRoutes } from './implement-owner/routes.mjs';

// inside createApp, after provisionWorkspace(...)
registerOwnerClaimRoutes({
  add: (method, path, handler) => router.add(method, path, handler),
  scoped,
  withJson,
  db,
  config,
  // Optional: the CTA slice's recorded tier for this binding. Omitted, a fresh
  // claim is the free claim (`free`).
  tierChoice: ({ leadRef, artifactId }) => /* 'free' | 'guided' | 'done_for_you' */ undefined,
});
```

Every route is `scoped('admin', ...)`. The declared surface is in
`OWNER_CLAIM_ROUTES`:

| Method and path | Caller | Body | Answer |
|---|---|---|---|
| `POST /v1/claims/verifications` | admin bearer | `{ verification }` — a `manual_review` only, `reviewed_by` = the token's actor | the stored manual-review record |
| `POST /v1/claims/authorize` | admin bearer | `{ attempt }` | `claim_id`, `idempotent`, the claim record and binding |
| `POST /v1/claims/challenges` | admin bearer | `{ challenge: { lead_ref } }` | the challenge plus the prepared manual-send message |
| `POST /v1/claims/challenges/complete` | admin bearer | `{ completion: { challenge_id, code } }` | the stored `email_challenge` verification |

The workspace and actor come from the bearer token, never the body. No route
carries a price, payment, checkout, provider credential or deploy capability.

The claim reader is exported for the order and lifecycle slices:
`listClaimRecords(db, workspaceId)` / `getClaimRecord(db, workspaceId, claimId)`
project the frozen record (`v`, `claim_id`, workspace, lead, `owner_ref`,
`tier`, artifact, digest, `iat`/`exp`, `state`). The table is exactly the
frozen exchange-facing shape; the verification record's internal `actor`
(G5's human) never rides the claim projection.

## Invariants

- **Every read and write is workspace-scoped.** A body workspace that is not
  the bearer token's refuses `workspace_mismatch` before any lookup; an attempt
  may omit `workspace_id`, and the token's value is used. Every query filters
  by `workspace_id`. A record from another workspace verifies nobody here.
- **The record is the contract's, not the caller's.** The pure rules own the
  allowlist: the channel *kind* rides the record, never the address, code,
  message, link token, session or IP. An invented field refuses
  `verification_record_overprivileged`; a `link_visit` or engagement method
  refuses `verification_method_unknown`.
- **Only an authorized public business channel**. The lead must exist in this
  workspace with a non-empty `public_email` and `contact_verified: 'yes'` (the
  public contact contract's recorded human judgment). Absent, the challenge or
  record refuses `verification_channel_unknown` — fail closed.
- **The two methods are the whole list.** `email_challenge` names no reviewer;
  `manual_review` must name its human (`manual_review_without_reviewer`).
  Ambiguity routes to review, never around verification.
- **Each method has exactly one writer.** An `email_challenge` record is
  written only by `POST /v1/claims/challenges/complete`, after the code,
  expiry and attempt cap pass. The direct `POST /v1/claims/verifications`
  route takes a `manual_review` only: an `email_challenge` body refuses
  `verification_requires_challenge` (403) and writes nothing, and a review
  whose `reviewed_by` is not the bearer token's actor refuses
  `reviewer_not_actor` (403). There is no attested or out-of-band email path.
- **The artifact version is the store's, not the caller's.** Before any write,
  `authorizeOwnerClaim` reads `<config.artifactsDir>/<artifact_id>/manifest.json`
  and requires its `workspace_id`, `lead_ref` and `bundle_sha256` to equal the
  token's workspace and the attempt's lead and digest. An unknown artifact, a
  non-segment id, another tenant's manifest or no configured root refuses
  `artifact_not_found` (404); this workspace's manifest for another lead or
  digest refuses `claim_binding_mismatch` (409). Either way no claim row is
  written, so a mistyped digest can never pin an artifact. The root is the
  same `config.artifactsDir` the CTA and download slices read; production
  config must supply it (wiring stream), and without it every claim refuses.
- **The email challenge is single-use and hashed at rest.** Fifteen minutes,
  six decimal digits, five attempts (configuration may override the first two
  with positive integers). At rest only a per-challenge SHA-256 of the code;
  the clear code exists only in the prepared operator message, and the module
  has no send path (ADR 0004's manual-send discipline).
- **No link alone grants ownership.** `authorizeOwnerClaim` refuses
  `owner_unverified` without a passing record in this workspace's own log,
  whatever link, session or portal the claimant arrived through.
- **The binding key is the milestone's triple.** Deterministic
  `claim_<20 hex>` from workspace + claimant + immutable version
  (`artifact_id` + `bundle_sha256`, with `lead_ref` held equal): the same
  triple returns the same claim; a changed digest under the same artifact id
  refuses `claim_binding_mismatch`; a different version is a different claim;
  the older claim stays addressable. The digest check holds across claimants
  too: the artifact version is immutable for the workspace, so a second
  verified claimant presenting other bytes under the same `artifact_id`
  refuses rather than minting a contradictory version.
- **A fresh claim starts `minted`** with a 24-hour owner-facing lifetime, the
  handoff lifecycle's own first state. This slice never downloads, exchanges or
  deploys anything; those are other M4 slices and remain human-gated (G5/G6).
- **The shared claim table is intentionally permissive.** No CHECK on `state`
  or verification `method`: an adversarial rehearsal must be able to store an
  out-of-vocabulary state and prove the *read* gate refuses it, rather than have
  the store reject the fixture.

## This slice's own challenge codes

The contract leaves challenge mechanics to the platform workstream (open point
1), so these are documented implementation codes, not a contract vocabulary:
`challenge_malformed` (400), `challenge_not_found` (404), `challenge_expired`
(410), `challenge_already_used` (409), `challenge_locked` (409),
`challenge_code_invalid` (403) and `challenge_clock_invalid` (500). The route
guards add `verification_requires_challenge` (403), `reviewer_not_actor` (403)
and `artifact_not_found` (404). Record and binding verdicts otherwise stay
exactly the pure rules' frozen codes.

A green test run says nothing about a sent challenge email, a live claim origin,
a real claimant or a publication; those remain human-gated.
