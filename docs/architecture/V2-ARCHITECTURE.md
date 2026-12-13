# V2 architecture

**Status:** Proposed. V1 remains the shipped baseline until a component is
explicitly migrated.

V2 turns the V1 n8n starter kit into an independently deployable, API-first
prospect-to-website-to-customer acquisition platform. It is the same product and
the same repository. The n8n workflows stay in place while their responsibilities
are extracted behind contracts.

## Principles

1. **Website first.** A verified owner can take the actual website for free. No
   payment, sales call, or subscription is required to claim it.
2. **One deployable, clear modules.** Start as a modular monolith. Split a module
   into its own deployment only when load, failure isolation, or a different
   release cadence proves it necessary.
3. **Contracts before code.** Every cross-module and cross-product interaction is
   a versioned contract (HTTP/JSON, event, or artifact manifest) with examples.
4. **Workspace-scoped from day one.** Every persisted record carries
   `workspace_id`; queries, jobs, and artifacts are scoped by it. There is no
   global table that relies on "we only have one customer".
5. **Evidence over inference.** Research records what was observed and when.
   Scores are derived from evidence, never presented as facts about a business.
6. **Humans own judgment.** Site approval, outreach approval, sending, claims,
   publication, and paid fulfilment are gated. See
   [LIFECYCLE-AND-REVIEW-GATES](LIFECYCLE-AND-REVIEW-GATES.md).

## Logical modules

| Module | Responsibility | V1 source |
|---|---|---|
| Discovery | Find candidate openings and sources; record provenance | `01-discovery` |
| Research / evidence | Enrich candidates; store observations, links, timestamps | `02-research` |
| Qualification | Normalize, dedupe, score, segment, hold reasons | `src/lead-rules.js`, `04-requalify` |
| Generation | Build a personalized website concept from verified facts and licensed assets | New in V2 |
| Artifacts | Validate, freeze an immutable ZIP, render a hosted preview from the same files | New in V2 |
| Outreach | Prepare personalized drafts; enforce suppression; require human approval | `03-gmail-draft` |
| Engagement | Capture privacy-conscious events; separate likely bot scans from human activity | New in V2 |
| Claims | Verify owner, record tier choice, deliver ZIP or L&O handoff | New in V2 |
| Pipeline / orders | Track claim, optional service, and payment state (no free-claim gate) | New in V2 |
| Attribution | Attribute cost and conversion per lead, site, and channel | New in V2 |
| Pricing config | Versioned, workspace-scoped offers; not hardcoded in scoring | New in V2 |

Modules communicate through contracts. They may share a database in the monolith,
but they must not reach into each other's tables directly; use a module API or a
versioned event.

## Deployment shape

```text
                 ┌──────────────────────────────────────────┐
   operator ───▶ │ control plane (API + scheduler + admin)  │
                 │  auth · workspace scope · module APIs    │
                 └───────────────┬──────────────────────────┘
                                 │ versioned jobs/events
                 ┌───────────────▼──────────────────────────┐
                 │ workers (research, generation, artifacts,│
                 │ preview, engagement, email-draft prep)    │
                 └───────────────┬──────────────────────────┘
                                 │ versioned contracts
        ┌────────────────────────┼─────────────────────────┐
        ▼                        ▼                         ▼
   data store              artifact store             external APIs
 (workspace-scoped)     (immutable ZIP + preview)   (search, LLM, email)
```

- **Runtime and hosting are decided in
  [ADR 0006](../adr/0006-vps-node-sqlite-stack.md):** the API and the
  dashboard run as plain Node processes on the owner's VPS beside n8n and
  Ollama, storage is SQLite, public previews get their own subdomain apart
  from the admin dashboard, and Cloudflare may front the VPS as a
  DNS/TLS/caching proxy only. Whether the dashboard UI uses React is still
  open.
- One relational database per environment (SQLite, ADR 0006). Migrations are forward-only and
  reviewed like code.
- Artifacts are immutable once approved. A change produces a new version; the old
  version stays addressable for audit.
- Workers are replaceable. A job must be safe to retry and must record enough
  context to resume without duplicating outreach or charges.
- The V1 n8n workflows may run alongside V2 during migration. They keep their own
  activation and approval rules; nothing activates automatically.

## Core entities

Names are indicative, not a frozen schema. Contracts and migrations are the
source of truth once they exist.

| Entity | Purpose | Key invariants |
|---|---|---|
| `workspace` | Tenant and configuration boundary | Every other row references it |
| `lead` | A candidate business and its qualification state | Stable provisional key; never merged silently |
| `evidence` | Observed facts with source URL and timestamp | Append-only; no overwriting a prior observation |
| `segment` | `no_site`, `redesign`, or `hold` | Redesign is separately gated (ADR 0005) |
| `site_artifact` | Generated site version | Immutable after approval; hash recorded |
| `preview` | Hosted rendering of an artifact | Serves the same files as the ZIP |
| `outreach` | Prepared message + approval + send state | Suppression checked at preparation and send |
| `engagement_event` | Visit/claim/help signal | Classified human vs likely automated |
| `claim` | Owner verification and tier choice | Free tier never requires payment |
| `order` | Optional paid service | Separate from website ownership |
| `attribution_event` | Cost or conversion fact | Append-only, workspace-scoped |

## Contract and version rules

- Public HTTP APIs are path-versioned (`/v1/...`). Breaking changes require a new
  version and a migration note; additive fields are allowed in place.
- Artifact handoff uses a manifest with `schema_version`, file list, hashes, and
  the generating workspace. Launch & Own validates it independently.
- Events carry `event_id`, `workspace_id`, `occurred_at`, `schema_version`, and a
  type. Consumers must tolerate unknown additive fields.
- A contract change requires review by the owning module and every consumer named
  in the ADR or contract header.
- Contracts and examples live under `docs/contracts/` when introduced. Do not
  invent a contract in code before it is documented.

## V1 coexistence

- V1 workflow files, scoring rules, sheet headers, dedupe, suppression, and
  `node tests/check.mjs` stay valid for the life of the migration.
- V2 reads V1-shaped rows through an adapter; it does not require a big-bang data
  migration.
- New V2 behavior ships behind configuration, off by default, with an explicit
  owner approval to enable it.
- The V1 `existing`/`hold` outcome is unchanged. Redesign proposals enter a new
  segment with their own review, not a relaxed V1 rule.

## Non-goals

V2 does not re-implement Launch & Own's deployment, provisioning, editor, or
publication approval, and does not take ownership of a customer's site. It does
not auto-send outreach, auto-publish sites, or auto-charge for the free claim.
Paid service fulfilment stays with 360Web Solutions.

## References

- [Ownership boundaries](OWNERSHIP-BOUNDARIES.md)
- [Lifecycle and review gates](LIFECYCLE-AND-REVIEW-GATES.md)
- [ADR 0001: modular monolith and versioned contracts](../adr/0001-modular-monolith-versioned-contracts.md)
- [V1 README](../../README.md)
