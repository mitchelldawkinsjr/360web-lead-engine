# G3 approval tests (API)

Regression suite for the API half of the G3 approve / reject / regenerate
flow. It drives the real `createApp` bearer edge and the real artifact
directory layout; `support.mjs` mounts the slice exactly as the wiring stream
will (`registerG3ApproveRoutes({ router, config })`) and writes fictional,
generated-UUID versions in the frozen storage layout.

Run with `npm --prefix apps/api test`, or directly:

```bash
node --test test/g3-approve/*.test.mjs
```

Coverage highlights:

- approve pins the exact `bundle_zip_sha256`; stale/substituted hashes refuse
  `hash_mismatch` and change nothing;
- reject closes the version: approval, preview, ZIP and eligibility all
  refuse, while an approved sibling stays eligible;
- duplicate/concurrent decisions leave exactly one record;
- the frozen 5-attempt cap and $5.00 lineage budget refuse `regenerate`
  without writing a version or a decision;
- QA-failed, automation-reviewer, missing-reason and missing-instant refusals;
- cross-tenant reads/decisions/files/ZIP answer `404`;
- preview serves only manifest bytes and refuses traversal/QA-failed versions;
- a body-supplied artifact id cannot decide a version other than the path's;
- the surface is admin-only, and an unconfigured artifact root answers `503`.
