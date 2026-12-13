# Documentation

V1 behavior is documented in the root [`README.md`](../README.md). Everything here
describes the V2 migration and is additive until a workflow or service is
explicitly switched over.

## Start here

| Document | Answers |
|---|---|
| [V2 architecture](architecture/V2-ARCHITECTURE.md) | What the system is, its modules, data, contracts, and deployment shape |
| [Ownership boundaries](architecture/OWNERSHIP-BOUNDARIES.md) | Who owns which step across Lead Engine, Launch & Own, and 360Web Solutions |
| [Lifecycle and review gates](architecture/LIFECYCLE-AND-REVIEW-GATES.md) | How a lead, website, outreach, and claim move; who approves each gate |
| [Contracts](contracts/README.md) | The frozen V1 baseline — workflows, sheets, scoring, tests — the fixture freeze policy — the proposed L&O site-bundle and claim handoff contract — the provider-independent artifact and claim records with the launch-provider adapter port and mock L&O adapter — and the workspace-scoped lead store and lifecycle contract with its frozen D1 fixture — and the public contact verification and suppression boundary with its preserved V1 verification and opt-out checks — and the n8n ingestion and cutover contract with its idempotent decision table and dry-run V1 comparison — and the lead query and operator views contract with its frozen data fixture — and the generation approval contract with its frozen decision log and retry cap/budget — and the preview links and safety contract with its frozen link log, fail-closed resolution table and serve-time unofficial chrome — and the origin separation and serve sandbox contract with its frozen origin-policy, asset-path, cookie/session, projection and chrome-separation tables — and the claim CTA and tier offers contract with its three-tier offer set, ungated free route and separate assistance control — and the owner verification and claim binding contract with its two-method channel-control verification (email challenge, named manual review), no-link refusal and idempotent workspace/claimant/artifact-version binding — and the direct ZIP download, rights and ownership portability contract with its claim-gated exact-version delivery, documented rights and asset license, no forced account or provider, and optional Launch & Own offer with its manual upload fallback — and the versioned claim exchange contract with its short-lived single-use server-to-server token, audience/tenant binding, retry-safe consumption, revocation at both counters and its no-URL-fetch, no-query-string-secrets, no-client-artifact-ids and no-deployment-authorization teeth — and the L&O import path, private preview and publication gates contract with its one existing ZIP security path behind two doors, one content identity delivered, staged, previewed and approved, separate provider OAuth, explicit G6 publication approval, no automatic repo creation, deployment or account access, and the manual upload fallback through the same door — and the service orders and paid tracking contract with its intent-only guided/done-for-you requests, closed-table consultation tracking, three manual order/payment/fulfilment tracks, the mandatory acceptance gate birthing the initial unpaid snapshot only against the workspace's own attributed price history, append-only price history with per-order attribution re-verified on the money path, named-operator payment transactions as the only path to a paid order with their actual paid moments kept distinct from the operator's entries and the paid transition's frozen transaction id and paid moment read back by the projection alone, purchase projections from the paid moment only and no checkout-shaped field or export anywhere |
| [ADRs](adr/) | Why the boundaries and gates are what they are |

## Decision records

| ADR | Decision |
|---|---|
| [0001](adr/0001-modular-monolith-versioned-contracts.md) | Modular monolith, independently deployable, versioned contracts, workspace-scoped models |
| [0002](adr/0002-ownership-boundaries.md) | Three-party ownership: Lead Engine, Launch & Own, 360Web Solutions |
| [0003](adr/0003-website-first-free-claim.md) | Build and give away the website; charge for optional assistance |
| [0004](adr/0004-human-review-gates-and-manual-outreach.md) | Human approval for site use and outreach; manual sending in the MVP |
| [0005](adr/0005-explicit-redesign-segment.md) | Existing-site redesign is a separate reviewed segment; V1 eligibility is unchanged |
| [0006](adr/0006-vps-node-sqlite-stack.md) | API and dashboard as Node processes on the owner's VPS with SQLite; previews on their own subdomain; Cloudflare as proxy only; dashboard React choice still open |

## Conventions

- One decision per ADR. To change a decision, add a new ADR that supersedes the old
  one; do not rewrite the record.
- Link decisions to the code or contract they constrain, and name the gate that
  enforces them.
- Prefer concrete examples and fixtures over prose that guesses at implementation.
- No secrets, real prospects, or private contact data in docs or fixtures.
