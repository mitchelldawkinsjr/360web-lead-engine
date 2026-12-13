# Outreach draft API tests (M3 AC-003)

The suite mounts `registerOutreachRoutes` on the scaffold router exactly as the
wiring stream will, then speaks HTTP to the real SQLite store.

- `ac-003.outreach.test.mjs` — one clean draft to the stored verified channel;
  forged recipient, verification, suppression, live drafts, sender, postal
  address and approval fields ignored; unverified channel refused; stored
  opt-out refused at preparation and again at G4; one live draft per lead;
  cross-tenant prepare/read/approve refused; approved draft immutable and
  supersession append-only; opt-out blocks a follow-up after supersession;
  two-lead and duplicate-lead batches refused; admin-only authentication.
- `ac-003.workflow.test.mjs` — `workflows/03-gmail-draft.json` has exactly one
  Gmail node (`draft`/`create`), no send operation, the one-draft `slice(0,1)`,
  postal-placeholder, unsubscribe, example-domain and duplicate-draft guards;
  the API slice exports no send path.

Run with `npm test` in `apps/api`, or `npm --prefix apps/api test` from the
repository root. A green run is offline evidence only: it says nothing about a
live Gmail account, a delivered draft or a real operator, and it sends nothing.
