// Test harness for the manual order, payment and fulfilment tracks.
//
// The store is the real file-backed SQLite database the app opens (ADR 0006),
// never an in-memory imitation. The HTTP edge is mounted the way the wiring
// stream will mount it: `registerManualOrderRoutes` on the scaffold router.
//
// The scaffold's own `scoped`/`withJson`/body-reader live inside
// `createApp` and are not exported; the small mirror below reproduces them
// exactly (bearer hash lookup, admin scope, JSON body). The production
// registration passes the scaffold's closures instead — see
// apps/api/src/implement-manual/routes.mjs — and the existing M1 server tests
// own the edge's own behavior.

import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerManualOrderRoutes } from '../../src/implement-manual/routes.mjs';
import { FIXTURE, frozenRules, testConfig } from '../helpers.mjs';
import { buildClaim } from '../../../../tests/helpers/m5-fixture.mjs';

export const CLAIM = buildClaim();
export const ONE_CLAIM = (workspaceId) => (workspaceId === CLAIM.workspace_id ? [CLAIM] : []);

const sha256 = (value) => createHash('sha256').update(value).digest();

function mirrorEdge(config) {
  const authenticate = (req) => {
    const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    if (!match) return null;
    const presented = sha256(match[1]);
    return config.tokens.find((token) => timingSafeEqual(Buffer.from(token.sha256, 'hex'), presented)) ?? null;
  };
  const readJson = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        resolve({ error: 'invalid_json' });
      }
    });
  });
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
  const withJson = (fn) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: 400, body: { error } };
    return fn(ctx, value ?? {});
  };
  return { scoped, withJson };
}

/**
 * Start the app on an ephemeral port with the manual-order routes mounted and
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
  const { scoped, withJson } = mirrorEdge(config);
  registerManualOrderRoutes({ add: (method, routePath, handler) => app.router.add(method, routePath, handler), scoped, withJson, db: app.db, claims });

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
