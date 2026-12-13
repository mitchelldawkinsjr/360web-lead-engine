import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createApp } from '../../src/server.mjs';
import { testConfig } from '../helpers.mjs';
import { registerGuidedRoutes } from '../../src/implement-guided/guided.mjs';
import { registerManualOrderRoutes } from '../../src/implement-manual/routes.mjs';

// HTTP harness for the guided-service slice. The app, router, SQLite store,
// migrations and request handlers are the real ones (src/server.mjs,
// src/implement-guided/guided.mjs, migrations/0003). The bearer-auth wrappers
// are private to src/server.mjs, which this slice does not own; the wiring
// stream passes the real `scoped`/`withJson` to registerGuidedRoutes. The
// mirror below keeps the tests on the same contract without editing the
// shared entry point: token -> workspace + actor, scope check, JSON body.
// A green run still says nothing about a live operator or a sale — recording
// an intent here moves no money and books no revenue.

const sha256 = (value) => createHash('sha256').update(value).digest();

function authenticate(tokens, req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match) return null;
  const presented = sha256(match[1]);
  return tokens.find((token) => timingSafeEqual(Buffer.from(token.sha256, 'hex'), presented)) ?? null;
}

function readJson(req) {
  return new Promise((resolve) => {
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
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

// The scaffold's private `scoped`/`withJson` closures, mirrored exactly: token
// -> workspace + actor, scope check, JSON body. The wiring stream passes the
// real closures from src/server.mjs.
function edge(config) {
  const scoped = (scope, handler) => async (req, res, url) => {
    const token = authenticate(config.tokens, req);
    if (!token) return sendJson(res, 401, { error: 'unauthorized' });
    if (token.scope !== scope) return sendJson(res, 403, { error: 'forbidden' });
    const ctx = { workspaceId: token.workspace_id, actor: token.actor };
    const { status, body } = await handler(ctx, req, url);
    return sendJson(res, status, body);
  };
  const withJson = (fn) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: 400, body: { error } };
    return fn(ctx, value ?? {});
  };
  return { scoped, withJson };
}

export function mountGuided(app, config) {
  const { scoped, withJson } = edge(config);
  return registerGuidedRoutes(app.router, { scoped, withJson, db: app.db });
}

// Register the manual-order routes on the same router, the way the wiring
// stream will. The intent tables are shared, so this proves the seam rather
// than a second log.
export function mountManual(app, config, claims) {
  const { scoped, withJson } = edge(config);
  return registerManualOrderRoutes({
    add: (method, path, handler) => app.router.add(method, path, handler),
    scoped,
    withJson,
    db: app.db,
    claims,
  });
}

// Starts the real API on an ephemeral port over a real file-backed SQLite
// database, with both slices registered on the app's own router, as the wiring
// stream will mount them; `manualFirst` flips the registration order.
export async function withGuidedApi(run, overrides = {}, { manualFirst = false, claims } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-guided-'));
  const databasePath = path.join(dir, 'store.sqlite');
  const config = testConfig({ databasePath, ...overrides });
  const app = createApp(config);
  const mounts = [() => mountGuided(app, config), () => mountManual(app, config, claims)];
  if (manualFirst) mounts.reverse();
  for (const mount of mounts) mount();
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
