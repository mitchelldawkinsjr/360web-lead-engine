# Contracts

This directory holds the V1 baseline inventory and, as V2 introduces them, the
versioned contracts and examples that modules and products exchange.

- [V1 baseline inventory](V1-BASELINE-INVENTORY.md) — every shipped workflow,
  sheet, scoring rule and test, plus the fixture freeze policy
- [Site bundle and claim handoff](SITE-BUNDLE-AND-CLAIM-HANDOFF.md) — proposed
  Lead Engine ↔ Launch & Own contract: supported ZIP shape, file/size/security
  limits, out-of-band manifest and shared bundle digest, claim ticket exchange
  and lifecycle (`schema_version: 1`, awaiting L&O sign-off)
- [Artifact and claim records](ARTIFACT-AND-CLAIM-RECORDS.md) — the
  provider-independent records Lead Engine owns, the launch-provider adapter
  port, and the mock L&O adapter that runs the port offline against the
  shared fixture (`schema_version: 1`, awaiting sign-off)
- [n8n ingestion and cutover](N8N-INGESTION-AND-CUTOVER.md) — the
  authenticated, idempotent ingestion endpoint the V1 research chain posts
  to instead of the `Leads` sheet, the dry-run V1 comparison that must pass
  before that write path flips, and the per-workflow adaptation plan
  (`schema_version: 1`, awaiting G1 sign-off)
- V2 contracts land here as separate versioned files. Do not invent a contract
  in code before it is documented here
  ([V2 architecture rule](../architecture/V2-ARCHITECTURE.md)).
