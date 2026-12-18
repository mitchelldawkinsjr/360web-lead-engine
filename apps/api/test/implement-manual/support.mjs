// Test harness for the manual order, payment and fulfilment tracks.
//
// The store is the real file-backed SQLite database the app opens (ADR 0006),
// never an in-memory imitation. The shipped API registers the area inside
// createApp (registerManualOrderRoutes) over the M4 claim log, so this helper
// seeds any claim records the test asks for and speaks HTTP to the real edge.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { FIXTURE, frozenRules, testConfig } from '../helpers.mjs';
import { buildClaim, seedClaimStore } from '../../../../tests/helpers/m5-fixture.mjs';

export const CLAIM = buildClaim();
export const ONE_CLAIM = (workspaceId) => (workspaceId === CLAIM.workspace_id ? [CLAIM] : []);

/**
 * Start the app on an ephemeral port with the manual-order routes wired and
 * a client that speaks HTTP.
 */
export async function withManualOrdersApi(run, { claims = ONE_CLAIM, databasePath } = {}) {
  const dir = databasePath ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'm5-manual-orders-'));
  const file = databasePath ?? path.join(dir, 'store.sqlite');
  const frozenAt = Date.parse(FIXTURE.frozen_at);
  let tick = 0;
  const now = () => new Date(frozenAt + tick++).toISOString();
  const config = testConfig({ databasePath: file });
  const app = createApp(config, { now, rules: frozenRules });
  if (typeof claims === 'function') {
    for (const workspaceId of new Set(config.tokens.map((token) => token.workspace_id))) {
      const records = claims(workspaceId);
      if (Array.isArray(records)) for (const claim of records) seedClaimStore(app.db, claim);
    }
  }

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  const call = async (method, routePath, { token, body } = {}) => {
    const res = await fetch(base + routePath, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    await run({ app, base, call, db: app.db });
  } finally {
    await app.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
  return { base };
}
