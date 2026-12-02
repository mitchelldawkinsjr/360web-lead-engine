# 0001 — Modular monolith with versioned contracts

- **Status:** Proposed
- **Date:** 2026-12-02
- **Owners:** Lead Engine
- **Supersedes:** none

## Context

V1 is a set of n8n workflows plus one shared scoring module. V2 adds discovery,
research, generation, previews, engagement, claims, orders, and attribution. The
platform must be independently deployable and useful for more than one workspace,
but the team is small and the product is still being validated. A fleet of
microservices would multiply operational work before the domain is understood.

## Decision

Build V2 as a **modular monolith**:

- One repository, one primary control-plane deployment, and replaceable workers.
- Modules are separated by code boundaries and versioned contracts, not by network
  hops. A module may not read another module's tables directly.
- Public APIs are path-versioned (`/v1/...`). Events and artifacts carry
  `schema_version`. Additive fields are allowed; breaking changes require a new
  version and a migration note.
- Every persisted record and query is scoped by `workspace_id` from the first
  migration. No implicit single-tenant assumptions.
- A module may become its own deployment only with a recorded reason (load,
  failure isolation, release cadence) and an ADR. Do not split pre-emptively.

## Consequences

- Faster delivery and simpler local development now.
- Contract discipline must be enforced by review and tests, because there is no
  network boundary to expose accidental coupling.
- Workspace scoping is a schema and query rule from day one; retrofitting it later
  is treated as a security defect, not a refactor.
- Independent deployment remains possible without committing to microservices.

## Alternatives considered

- **Microservices now.** Rejected: operational cost and distributed failure modes
  exceed the team's current needs.
- **Single-tenant monolith.** Rejected: the owner direction explicitly evaluates
  standalone agency SaaS potential, and retrofitting tenancy is expensive.
- **Keep extending n8n workflows indefinitely.** Rejected: approvals, claims, and
  attribution need transactional state and typed contracts that workflow JSON
  cannot express cleanly.

## References

- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [Lifecycle and review gates](../architecture/LIFECYCLE-AND-REVIEW-GATES.md)
