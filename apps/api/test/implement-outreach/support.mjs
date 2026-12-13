// Test harness for outreach and follow-up drafts.
//
// The store is the real SQLite database the app opens (ADR 0006). The HTTP
// edge is mounted the way the wiring stream will mount it:
// `registerOutreachRoutes` on the scaffold router. The scaffold's own
// `scoped`/`withJson`/body-reader live inside `createApp` and are not exported,
// so the small mirror below reproduces them exactly (bearer hash lookup, admin
// scope, JSON body). The production registration passes the scaffold's
// closures instead — see apps/api/src/implement-outreach/routes.mjs.

import { createHash, timingSafeEqual } from 'node:crypto';

import { createApp } from '../../src/server.mjs';
import { registerOutreachRoutes } from '../../src/implement-outreach/routes.mjs';
import { FIXTURE, frozenRules, testConfig } from '../helpers.mjs';
import { M3_API_CONFIG } from '../m3/m3-api.mjs';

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
 * Start the app on an ephemeral port with the outreach routes mounted and a
 * client that speaks HTTP. The clock is the frozen ingestion clock, advancing
 * one millisecond per write so preparation and G4 order deterministically.
 */
export async function withOutreachApi(run, configOverrides = M3_API_CONFIG) {
  const frozenAt = Date.parse(FIXTURE.frozen_at);
  let tick = 0;
  const now = () => new Date(frozenAt + tick++).toISOString();
  const config = testConfig(configOverrides);
  const app = createApp(config, { now, rules: frozenRules });
  const { scoped, withJson } = mirrorEdge(config);
  const store = registerOutreachRoutes({
    add: (method, routePath, handler) => app.router.add(method, routePath, handler),
    scoped,
    withJson,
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
    await run({ app, base, call, db: app.db, store });
  } finally {
    await app.close();
  }
}
