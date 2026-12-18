import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/server.mjs';
import { testConfig } from '../helpers.mjs';
import { seedClaimStore } from '../../../../tests/helpers/m5-fixture.mjs';

// HTTP harness for the guided-service slice. The app, router, SQLite store,
// migrations and request handlers are the real ones (src/server.mjs,
// src/implement-guided/guided.mjs, src/implement-manual/routes.mjs,
// migrations/0003). The shipped server registers both M5 slices inside
// createApp, so this harness only seeds any claim records the order tests
// need and speaks HTTP to the real edge. A green run still says nothing about
// a live operator or a sale — recording an intent here moves no money and
// books no revenue.

export async function withGuidedApi(run, overrides = {}, { claims } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-guided-'));
  const databasePath = path.join(dir, 'store.sqlite');
  const config = testConfig({ databasePath, ...overrides });
  const app = createApp(config);
  if (typeof claims === 'function') {
    for (const workspaceId of new Set(config.tokens.map((token) => token.workspace_id))) {
      const records = claims(workspaceId);
      if (Array.isArray(records)) for (const claim of records) seedClaimStore(app.db, claim);
    }
  }
  const client = {
    async call(method, route, { token, body } = {}) {
      const address = app.server.address();
      const res = await fetch(`http://${address.address}:${address.port}${route}`, {
        method,
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
    async run(fn) {
      await app.listen();
      try {
        return await fn({
          app,
          db: app.db,
          call: client.call,
        });
      } finally {
        await app.close().catch(() => {});
      }
    },
  };
  try {
    return await client.run(run);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
