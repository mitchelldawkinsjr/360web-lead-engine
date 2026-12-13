// Test harness for outreach and follow-up drafts.
//
// The tests run against `createApp()` exactly as it ships: the store is the
// real SQLite database the app opens (ADR 0006) and the outreach routes are
// the ones `apps/api/src/server.mjs` registers itself. Nothing is mounted or
// mirrored here, so a route the server forgets to register fails this suite —
// the workflow 03 regression run depends on the same wiring.

import { withApi } from '../helpers.mjs';
import { M3_API_CONFIG } from '../m3/m3-api.mjs';

/**
 * Start the shipped app on an ephemeral port with the frozen ingestion clock
 * (one millisecond per write, so preparation and G4 order deterministically)
 * and a client that speaks HTTP. The sender identity is the workspace's
 * recorded sender (`M3_API_CONFIG`), the one outreach contract §5 requires.
 */
export function withOutreachApi(run, configOverrides = M3_API_CONFIG) {
  return withApi(run, configOverrides);
}
