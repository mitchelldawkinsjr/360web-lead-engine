# 0006 — Node processes and SQLite on the owner's VPS

- **Status:** Accepted
- **Date:** 2026-12-12
- **Owners:** Lead Engine
- **Supersedes:** none. It settles the runtime and storage that the epic's
  proposed stack (Cloudflare Workers, D1, React + TypeScript dashboard) left
  "subject to owner review". The dashboard UI framework stays open (below).

## Context

The M1 scaffolds in [`apps/api`](../../apps/api/README.md) and
[`apps/dashboard`](../../apps/dashboard/README.md) are zero-dependency
`node:http` servers. The epic proposed Cloudflare Workers with D1 for the API
and a React + TypeScript dashboard, pending owner review. The signed-off M1
contracts ([lead store](../contracts/LEAD-STORE-AND-LIFECYCLE.md),
[n8n ingestion](../contracts/N8N-INGESTION-AND-CUTOVER.md)) are written in the
SQLite dialect and rehearsed offline against SQLite.

n8n and Ollama already run on the owner's own VPS. The research chain posts to
the ingestion endpoint, and Ollama must stay on a private network. Running the
API on a different platform would put a public hop between n8n and the store.
It would also add a second deployment model and a second secret store.

Preview pages serve untrusted generated sites. The
[origin separation contract](../contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
requires them on an origin separate from the authenticated admin, API and
claim origins.

## Decision

- **Runtime:** the API (`apps/api`) and the dashboard (`apps/dashboard`) run as
  plain Node processes on the owner's VPS, next to n8n and Ollama. They do not
  run on Cloudflare Workers.
- **Storage:** SQLite, one database file per environment on the VPS. The
  frozen DDL fixtures stay the schema source of truth. Where a contract says
  "D1", read "the live SQLite store". The dialect is unchanged.
- **Origins:** public preview pages get their own subdomain, separate from the
  admin dashboard's subdomain. No cookie or session is shared between them,
  as the origin separation contract already requires.
- **Cloudflare is a proxy only.** It may sit in front of the VPS for DNS, TLS
  and caching. It runs no application code and holds no application data:
  no Workers, no D1, no KV, no R2 for this system.
- **Still open: React for the dashboard.** This ADR does not decide whether the
  dashboard UI uses React (with or without TypeScript). The scaffold stays
  dependency-free plain Node until a later ADR settles it. Whatever is chosen
  runs inside the Node process decided here.

## Consequences

- n8n reaches the API over the VPS's private network. The ingestion token stays
  an n8n Header Auth credential, as the ingestion contract says.
- One host runs n8n, Ollama, the API, the dashboard and the database. Backups
  of the SQLite file and process supervision (restart on failure) are
  operational work that must land before the cutover. A host outage takes all
  of them down together; that is accepted for the MVP.
- SQLite allows one writer at a time. That fits a single-workspace MVP with
  batch ingestion of at most 10 items. Splitting out a store is a later ADR
  if load proves it necessary ([ADR 0001](0001-modular-monolith-versioned-contracts.md)).
- Contract text that says "D1" or "wrangler" is read as the SQLite store and
  its migrations. Fixtures and pinned digests do not change.
- Contract text that says "R2" is read as an artifact directory on the same
  VPS, keeping the contract's keys and layout (recorded at the M2–M5 contract
  sign-off, 2026-12-12). It is backed up with the SQLite file.
- Cloudflare caching must never cache authenticated responses. Preview
  responses already carry `no-store` under the
  [preview links contract](../contracts/PREVIEW-LINKS-AND-SAFETY.md).
- The dashboard framework decision can land later without touching the
  runtime, storage or origin decisions.

## Alternatives considered

- **Cloudflare Workers + D1 (the epic's proposal).** Rejected: it splits the
  system across two platforms, puts n8n → API traffic on the public internet,
  and adds a second deployment and secrets model for no MVP benefit.
- **Postgres on the VPS.** Rejected for now: the contracts and fixtures are
  already SQLite, and one workspace does not need a database server.
- **Previews on a path of the admin host.** Rejected: it breaks the
  origin separation contract, which needs a separate origin for untrusted
  content.

## References

- [V2 architecture](../architecture/V2-ARCHITECTURE.md)
- [Lead store and lifecycle](../contracts/LEAD-STORE-AND-LIFECYCLE.md)
- [n8n ingestion and cutover](../contracts/N8N-INGESTION-AND-CUTOVER.md)
- [Origin separation and serve sandbox](../contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md)
- [ADR 0001: modular monolith, versioned contracts](0001-modular-monolith-versioned-contracts.md)
