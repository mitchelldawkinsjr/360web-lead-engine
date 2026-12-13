// Test harness for the engagement notifications slice.
//
// The store is the real SQLite database the app opens (ADR 0006), never an
// in-memory imitation. The HTTP edge is mounted the way the wiring stream will
// mount it: `registerNotificationRoutes` on the scaffold router. The
// scaffold's own `scoped`/`withJson` live inside `createApp` and are not
// exported, so the small mirror below reproduces the bearer/scope edge exactly
// (the M1 server tests own the edge's own behavior).

import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerNotificationRoutes } from '../../src/implement-notifications/routes.mjs';
import { FIXTURE, frozenRules, testConfig } from '../helpers.mjs';

export const SEED_ITEM = FIXTURE.cases.find((entry) => entry.name === 'create_eligible_from_intake').request.items[0];
export const DASHBOARD_TEMPLATE =
  'https://admin.example.invalid/w/{workspace_id}/leads/{lead_id}/follow-up';

const sha256 = (value) => createHash('sha256').update(value).digest();

function mirrorEdge(config) {
  const authenticate = (req) => {
    const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    if (!match) return null;
    const presented = sha256(match[1]);
    return config.tokens.find((token) => timingSafeEqual(Buffer.from(token.sha256, 'hex'), presented)) ?? null;
  };
  const scoped = (scope, handler) => async (req, res, url) => {
    const token = authenticate(req);
    if (!token) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'unauthorized' }));
    }
    if (token.scope !== scope) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'forbidden' }));
    }
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now: () => new Date().toISOString() };
    const { status, body } = await handler(ctx, req, url);
    const payload = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) });
    res.end(payload);
  };
  return { scoped };
}

/**
 * Start the app on an ephemeral port with the notification routes mounted and
 * a client that speaks HTTP.
 */
export async function withNotificationsApi(run, { databasePath, config: overrides = {} } = {}) {
  const dir = databasePath ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'm3-notifications-'));
  const file = databasePath ?? path.join(dir, 'store.sqlite');
  // The HTTP claim path runs on the app's injected clock. Start it after the
  // fixture's fixed engagement instants (2026-12-12T00:xx) so a handoff that
  // is due is offered; direct claimDueHandoffs calls below pin their own now.
  const frozenAt = Date.parse('2026-12-12T01:00:00.000Z');
  let tick = 0;
  const now = () => new Date(frozenAt + tick++).toISOString();
  const config = testConfig({
    databasePath: file,
    notifications: { dashboardUrlTemplate: DASHBOARD_TEMPLATE },
    ...overrides,
  });
  const app = createApp(config, { now, rules: frozenRules });
  const { scoped } = mirrorEdge(config);
  registerNotificationRoutes({
    add: (method, routePath, handler) => app.router.add(method, routePath, handler),
    scoped,
    db: app.db,
    config,
  });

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
    await run({ app, base, call, db: app.db, config });
  } finally {
    await app.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function seedLead(call, token) {
  const response = await call('POST', '/v1/ingest/leads', { token, body: { schema_version: 1, items: [SEED_ITEM] } });
  if (response.status !== 200) throw new Error(`seed failed: ${JSON.stringify(response.body)}`);
  return response.body.results[0].lead_id;
}
