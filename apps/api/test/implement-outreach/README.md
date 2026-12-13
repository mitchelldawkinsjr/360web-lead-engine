# Outreach draft API tests (M3 AC-003)

The suite runs `createApp()` exactly as it ships — the routes
`apps/api/src/server.mjs` registers itself, over the real SQLite store. Nothing
is mounted or mirrored by the tests, so a forgotten registration fails them, as
does a missing-route answer being read as a missing lead.

- `ac-003.outreach.test.mjs` — one clean draft to the stored verified channel;
  forged recipient, verification, suppression, live drafts, sender, postal
  address and approval fields ignored; unverified channel refused; stored
  opt-out refused at preparation and again at G4; one live draft per lead;
  cross-tenant prepare/read/approve refused; approved draft immutable and
  supersession append-only; opt-out blocks a follow-up after supersession;
  two-lead and duplicate-lead batches refused; admin-only authentication.
- `ac-003.eligibility.test.mjs` — preparation and G4 refuse `hold`, terminal
  `suppressed`/`opted_out`, existing-website and not-operating-verified leads;
  a changed channel refuses G4; the dry-run preflight; the Sheets bridge (an
  unstored lead clears on the sheet facts, sheet facts never store a draft,
  an unstored lead answers `lead_not_in_store`, and a stored lifecycle state
  is never bridged).
- `ac-003.workflow.test.mjs` — `workflows/03-gmail-draft.json` has exactly one
  Gmail node (`draft`/`create`), no send operation, the one-draft `slice(0,1)`,
  postal-placeholder, unsubscribe, example-domain and duplicate-draft guards;
  the API slice exports no send path.
- `ac-003.workflow-run.test.mjs` — the workflow's Code nodes and request
  expressions run against `createApp()` as shipped, with the HTTP, Gmail and
  Sheets nodes stood in for: one Gmail draft for a clean or Sheet-verified lead,
  none for a store opt-out, an unreachable API, a missing route or a compliance
  refusal; the record after Gmail; and the bridged run that leaves the sheet as
  the record because the store holds no lead.

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repository root. A green run is offline evidence only: it says nothing about a
live n8n instance, a live Gmail account, a delivered draft or a real operator,
and it sends nothing.
