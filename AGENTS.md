# Agent operating instructions — 360Web Lead Engine

Read this file, `README.md`, and the V2 docs in `docs/` before changing anything.
V1 is the working baseline. V2 is an additive, docs-first migration of the same
repository — not a rewrite and not a second product in this checkout.

## Non-negotiables

- **Never send email, submit contact forms, publish a site, deploy to production,
  or change an external account.** Outreach is prepared by the system, approved by
  a human, and sent manually. See [ADR 0004](docs/adr/0004-human-review-gates-and-manual-outreach.md).
- **Never commit credentials, real lead data, personal or registered-agent
  addresses, or private contacts.** Use fictional fixtures.
- **Preserve V1:** `workflows/00-demo` through `04-requalify`, manual approvals,
  opt-out/suppression handling, the `name + city` provisional dedupe key, and
  `node tests/check.mjs`.
- **A filing is not proof of operation. A missing search result is not proof of
  no website.** Verification stays a human judgment recorded in the data.
- **Do not silently weaken eligibility.** Existing-site leads stay on hold in V1.
  Redesign work is a separate, separately reviewed segment (ADR 0005), not a
  scoring tweak.
- **No microservices.** Build a modular monolith with versioned contracts, and
  allow independent deployment only where it earns its keep (ADR 0001).
- **Scope every model and query by `workspace_id` from day one.** No implicit
  single-tenant shortcuts.

## Where things live

| Path | Contents | Change rule |
|---|---|---|
| `workflows/` | V1 n8n workflow JSON | Preserve behavior; exports only, no credentials or pinned data |
| `src/lead-rules.js` | V1 normalization, dedupe key, scoring | Keep embedded Code copies in workflows in sync; tests first |
| `templates/` | Sheet/CSV headers | Additive changes only; update README and tests together |
| `tests/` | Offline checks | `check.mjs` is the V1 contract; add new checks in new files |
| `docs/architecture/` | V2 architecture, ownership, lifecycle and gates | Review before implementation changes |
| `docs/adr/` | Decisions and their consequences | One decision per ADR; supersede, never rewrite history |
| `docs/contracts/` | V1 baseline inventory; versioned V2 schemas and examples as they are introduced | Contract changes need explicit review and a fixture re-freeze; V2 schemas additionally need a version bump |
| `.github/workflows/` | CI | Keep V1 validation job; add jobs, do not remove coverage |

## Work loop

1. **Claim the scope.** State the workstream, intended paths, branch, and starting
   commit. Do not start an overlapping claim.
2. **Docs and contracts before code.** For behavior changes, land the decision or
   contract first. Prefer a small fixture over speculative implementation.
3. **Make the smallest change that satisfies the workstream.** Do not build
   adjacent V2 modules "while here".
4. **Run the checks.** `node tests/check.mjs`, `node tests/discovery-check.mjs`,
   `node tests/docs-check.mjs`,
   `node tests/fixtures-check.mjs`, `node tests/handoff-check.mjs`,
   `node tests/mock-adapter-check.mjs`, `node tests/lead-store-check.mjs`,
   `node tests/public-contact-check.mjs`,
   `node tests/resolve-index-conflicts-check.mjs`,
   `node tests/ingestion-check.mjs`, `node tests/lead-query-check.mjs`,
   `node tests/render-check.mjs`, `node tests/facts-check.mjs`,
   `node tests/export-check.mjs`, `node tests/qa-check.mjs`,
   `node tests/artifact-check.mjs`, `node tests/approval-check.mjs`,
   `node tests/preview-links-check.mjs`,
   `node tests/origin-separation-check.mjs`,
   `node tests/preview-activity-check.mjs`,
   `node tests/notifications-check.mjs`,
   `node tests/outreach-check.mjs`,
   `node tests/claim-cta-check.mjs`,
   `node tests/owner-verification-check.mjs`, and
   `node tests/direct-download-check.mjs`, and
   `node tests/claim-exchange-check.mjs`, and
   `node tests/lo-import-check.mjs`, and
   `node tests/lifecycle-events-check.mjs`, and
   `node tests/orders-check.mjs`, `node tests/funnel-check.mjs`,
   `node tests/economics-check.mjs`, and
   `node tests/m2-acceptance-check.mjs`, and
   `node tests/m3-acceptance-check.mjs`, and
   `node tests/m4-acceptance-check.mjs`, and
   `node tests/m5-acceptance-check.mjs`.
   Run `npm --prefix apps/api test`, `npm --prefix apps/preview test`,
   `npm --prefix apps/dashboard test` and `npm --prefix apps/claim test` for
   the app suites. Report exact
   commands and results. Never claim a live system or external account was
   validated from an offline test.
5. **Request the right review.** Human gates in
   [LIFECYCLE-AND-REVIEW-GATES](docs/architecture/LIFECYCLE-AND-REVIEW-GATES.md)
   cannot be self-approved by an agent.

## Review gates (summary)

Scope → spec/contract → CI → site approval → outreach approval → claim/handoff →
external publication (Launch & Own) → release → learning. Full definitions, owners,
and required evidence are in
[`docs/architecture/LIFECYCLE-AND-REVIEW-GATES.md`](docs/architecture/LIFECYCLE-AND-REVIEW-GATES.md).

## Commands

```bash
node tests/check.mjs             # V1 workflow graphs, Code syntax, scoring, offline demo
npm --prefix apps/api test       # API: SQLite store, ingestion, operator routes, M4 claim/L&O and M5 orders/funnel/reporting surfaces
npm --prefix apps/preview test   # preview origin: opaque links, safe assets, M3/M4 acceptance
npm --prefix apps/dashboard test # dashboard: sign-in, queues, lead page, forwarded actions, M5 funnel and economics views
npm --prefix apps/claim test     # claim origin: owner sign-in, claim page, ZIP download
node tests/m4-acceptance-check.mjs # M4 acceptance wiring; preview M4 suite through the milestone gate
node tests/m5-acceptance-check.mjs # M5 acceptance wiring; AC-001..AC-002 named and enabled, M5 index links resolve, shipped servers mount the slices, CI carries the suites
node tests/discovery-check.mjs   # 01-discovery Places nodes; 30/day and 900/month cap, rotation, place-id dedupe, discovery priority, no keys
node tests/docs-check.mjs        # required V2 docs, ADR format, relative links
node tests/fixtures-check.mjs    # frozen scoring fixture; embedded rule copies in sync
node tests/handoff-check.mjs     # frozen claim-bundle fixture; ZIP shape/limits, manifest digest, ticket
node tests/mock-adapter-check.mjs # mock L&O adapter; seal/open, consume, digest, outcome over the frozen fixture
node tests/lead-store-check.mjs  # frozen lead-store fixture; workspace scoping, dedupe, entry state, suppression, append-only, frozen rules, gating
node tests/public-contact-check.mjs # frozen contact-boundary fixture; prohibited kinds fail closed, suppression skips, verified-only channels
node tests/resolve-index-conflicts-check.mjs # additive index conflicts keep both sides
node tests/ingestion-check.mjs   # frozen n8n-ingestion fixture; idempotent ingestion decision table, replay, suppression precedence, dry-run V1 comparison
node tests/lead-query-check.mjs  # frozen lead-query fixture; workspace scoping, read model, review queues, transitions, batches
node tests/render-check.mjs      # frozen site-template fixture; brief validation, three packs, deterministic render, copy adapter, QA smoke, fail-closed refusals
node tests/facts-check.mjs       # frozen business-facts fixture; provenance, omitted unknowns, licensed assets, prohibited-kind refusal
node tests/export-check.mjs      # frozen portable-export fixture; root index.html, relative references, no runtime/SPA/secrets
node tests/qa-check.mjs          # frozen site-QA fixture; seven gate checks, ZIP/L&O limits, unfaithful-report refusals
node tests/artifact-check.mjs    # frozen artifact fixture; immutable version records, per-file SHA-256, manifest/ZIP digest, license and chrome rules
node tests/approval-check.mjs   # frozen generation-approval fixture; G3 approve/reject/regenerate table, outreach eligibility, retry cap and budget
node tests/preview-links-check.mjs  # frozen preview-links fixture; opaque issuance/supersession, fail-closed resolution, unofficial serve-time chrome
node tests/origin-separation-check.mjs  # frozen origin-separation fixture; untrusted/authenticated origin split, sandbox CSP, manifest-gated asset paths, cookie/session and chrome separation
node tests/preview-activity-check.mjs  # frozen preview-activity fixture; event vocabulary, scanner/bot/retry filters, minimized records, transparent notice, never-identity invariant
node tests/notifications-check.mjs  # frozen notifications fixture; qualifying-only n8n notifications, per-event dedupe, per-lead cooldown, workspace pacing, follow-up tiers, opt-out-refusing follow-up drafts
node tests/outreach-check.mjs  # frozen outreach fixture; preserved V1 one-draft guard and draft-only Gmail nodes, suppression fail-closed at preparation and G4, accurate sender/subject, postal address, opt-out, preserved approved drafts, no bulk send
node tests/claim-cta-check.mjs  # frozen claim-cta fixture; three-tier offer set at configured prices with the $0 free claim named, no paywall or required call on the free route, assistance request separate from the claim, paid preselection refused
node tests/owner-verification-check.mjs  # frozen owner-verification fixture; two-method channel-control verification (email challenge, named manual review for ambiguous cases), no link alone grants ownership, idempotent claim bound to workspace, claimant and immutable artifact version
node tests/direct-download-check.mjs  # frozen direct-download fixture; claim-gated download of the exact bound version repeatable and never consumed, every provider-journey state still downloads, rights/asset-license notice with no-lock-in markers, optional L&O offer with manual upload fallback
node tests/claim-exchange-check.mjs  # frozen claim-exchange fixture; short-lived single-use server-to-server token, audience/tenant binding, private artifact retrieval with checksum/manifest verification, retry-safe consumption and revocation, no URL fetch or query-string secrets, no client-supplied artifact ids, no deployment authorization
node tests/lo-import-check.mjs  # frozen lo-import fixture; one existing ZIP security path behind two doors (exchange delivery, manual upload), content preservation across delivered/staged/previewed/approved bytes, private preview as gate and binding, separate provider OAuth, explicit G6 publication approval, no automatic repo creation, deployment or account access
node tests/lifecycle-events-check.mjs  # frozen lifecycle-events fixture; the seven consented event types projected from the owning contracts' own roots, referral-only context, deterministic ids, POST-only signed delivery, direction binding, 600-second replay window, idempotent first-acceptance ledger, mock initially — actual L&O support is the contract's open point 1
node tests/orders-check.mjs  # frozen orders fixture; guided/done-for-you requests as intent-only records, consultation tracking on the closed status table, the three manual order/payment/fulfilment tracks with one act per update, the mandatory acceptance gate that births the initial unpaid snapshot only against the workspace's own attributed price history, append-only price history with per-order attribution bound to the order's own workspace and re-verified on the money path (a typed-in price is never born, never paid, never projected), the named-operator payment transaction as the only thing that marks an order paid, its actual paid moment kept distinct from the operator's entry (the transition freezing the transaction's id and paid moment onto the snapshot, the projection reading those frozen facts only — a doctored copy under the same id with a shifted moment cannot move the reported paid instant), the purchase projected from the paid moment only (the events contract's own root and emission gate cross-validated), and no checkout-shaped field or export at all — paid checkout integration only after owner approval
node tests/m2-acceptance-check.mjs  # M2 acceptance wiring; AC ids named and enabled, M2 index links resolve, shipped servers mount the M2 slices, CI carries the new suites
node tests/m3-acceptance-check.mjs  # M3 acceptance wiring; AC-001..AC-003 named and enabled, the M3 index links resolve, the shipped servers mount the slices, CI carries the suites, and apps/preview (AC-001) runs under the milestone gate
node tests/funnel-check.mjs   # frozen funnel fixture; nine stages plus paid_assistance parallel branch, dedupe, floored integer denominators, observed-only cost divisions
node tests/economics-check.mjs # frozen unit-economics fixture; observed vs estimate bases, assumption sets, refunds, recurring attachment and mixed contribution margin
node tests/m5-acceptance-check.mjs # M5 acceptance wiring; AC-001..AC-002 named and enabled, the M5 index links resolve, shipped servers mount the orders/funnel/reporting slices, CI carries the suites
```

M3's runtime surfaces — preview links, origin separation, activity events,
notifications/follow-up and outreach drafts — are indexed in
[`docs/architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md`](docs/architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md).

M5's runtime surfaces — guided intent and consultations, manual orders and
payments, funnel views and cost/revenue reporting — are indexed in
[`docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md`](docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md).

When `git merge origin/main` conflicts in an index file (`AGENTS.md`, `README.md`,
`docs/README.md`, `docs/contracts/README.md`, or `.github/workflows/validate.yml`),
run `node scripts/resolve-index-conflicts.mjs`. It unions an added check, contract
bullet, or fixture clause and leaves any other conflict marked.

## Handoff format

Report: agent/model | workstream | branch/PR | changed paths | commands and exact
results | unverified items | next gate. Keep it short enough to review in one read.
