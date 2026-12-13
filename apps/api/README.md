# API app — M1 lead platform

The authenticated API of the V2 lead platform: the workspace-scoped SQLite
lead store, the n8n ingestion endpoint, and the operator routes the dashboard
uses. It implements the three M1 contracts signed off at G1 on 2026-12-12:

- [Lead store and lifecycle](../../docs/contracts/LEAD-STORE-AND-LIFECYCLE.md) —
  [`migrations/0001_lead_store.sql`](../../migrations/0001_lead_store.sql) is
  the frozen fixture DDL without its fictional seed; the workspace and its rule
  seed are provisioned idempotently at startup.
- [n8n ingestion and cutover](../../docs/contracts/N8N-INGESTION-AND-CUTOVER.md) —
  `POST /v1/ingest/leads`; the frozen fixture replays through it byte for byte.
- [Public contact verification and suppression](../../docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) —
  the fail-closed contact guard runs first on every ingested item.

Runtime per [ADR 0006](../../docs/adr/0006-vps-node-sqlite-stack.md): a plain
Node process on the owner's VPS with `node:sqlite` (Node >= 22.13), zero npm
dependencies. Nothing here sends email, calls an external service, or deploys.

## Routes

| Route | Token scope | Contract |
|---|---|---|
| `GET /healthz` | none | liveness only |
| `POST /v1/ingest/leads` | `ingest` | ingestion §2–§5: batch ≤ 10, decision table, idempotent replay, `dry_run` |
| `GET /v1/leads?state=&page=&page_size=` | `admin` | workspace-scoped list, `opportunity_score DESC, updated_at DESC, lead_id ASC`, `engagement_score: null` |
| `GET /v1/lead?lead_id=` | `admin` | lead row, evidence, timeline, suppression rows, allowed next transitions |
| `POST /v1/lead/transitions` `{lead_id,to_state,reason}` | `admin` | lead store §4: rule re-asserted first, state + audit row in one transaction |
| `POST /v1/suppression` `{lead_id,reason,note}` | `admin` | lead store §5: insert-once, keyed by the provisional key, `other` needs a note |

The workspace and the recorded actor come from the bearer token, never from
the request body. Search filters, review-queue presentation rules and batch
actions are not here yet: they belong to the
[lead query contract](../../docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md),
signed off 2026-12-12 and built in M3.

## Commands

```bash
npm --prefix apps/api start    # node --env-file=.env works too (Node 22)
curl http://127.0.0.1:8787/healthz
npm --prefix apps/api test     # node --test 'test/**/*.test.mjs'
```

## Configuration (`src/config.mjs`, template in [`.env.example`](../../.env.example))

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | Bind address. Keep it private; a reverse proxy fronts the admin host. |
| `PORT` | `8787` | Listen port. |
| `DATABASE_PATH` | `data/lead-engine.sqlite` | SQLite file (git-ignored). Migrations apply on start, forward-only. |
| `WORKSPACE_ID`, `WORKSPACE_SLUG` | unset | The workspace provisioned at startup. |
| `API_TOKENS` | `[]` | JSON array of `{sha256, scope, actor, workspace_id}`. Only token hashes are configured; with none, every business route answers 401. |

Invalid input fails closed at startup.

## Not in M1

The one-time V1 Sheets → store migration (its source → destination map is
lead store §3, but the copy, reconciliation and rollback procedure is not
yet written down), operator-recorded evidence, the full lead query surface,
and the `02-research` cutover itself, which is a human action after a
reviewed dry-run report (ingestion §5).
