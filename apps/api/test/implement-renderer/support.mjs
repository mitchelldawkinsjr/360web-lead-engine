// Test harness for the renderer runtime slice.
//
// The real `apps/api` app is started through `createApp` (real file-backed
// SQLite store in memory, real bearer tokens, real HTTP server) and the slice
// is mounted on its live router with the one registration call the wiring
// stream will add to `src/server.mjs`. `src/server.mjs` is a shared scaffold
// file owned by the wiring stream, so the repository's authenticated edge
// (`scoped` / `withJson`) is mirrored here, line for line, rather than
// duplicated in production code: the handlers under test are the real ones,
// and the auth/scoping behavior they see is the edge's.
//
// Everything is fictional: tokens and workspace ids come from the shared
// `apps/api/test/helpers.mjs` fixtures, and artifact roots are throwaway
// temporary directories.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';

import { createApp } from '../../src/server.mjs';
import { registerRendererRoutes } from '../../src/implement-renderer/routes.mjs';
import { createArtifactStore } from '../../src/implement-renderer/artifact-store.mjs';
import { FIXTURE, frozenRules, testConfig } from '../helpers.mjs';

const MAX_BODY_BYTES = 1024 * 1024;

const sha256 = (value) => createHash('sha256').update(value).digest();

// --- mirror of the scaffold's authenticated edge (src/server.mjs) ----------

function authenticate(tokens, req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match) return null;
  const presented = sha256(match[1]);
  return tokens.find((token) => timingSafeEqual(Buffer.from(token.sha256, 'hex'), presented)) ?? null;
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

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        resolve({ error: 'body_too_large' });
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        resolve({ error: 'invalid_json' });
      }
    });
  });
}

function createEdge(config, now) {
  const scoped = (scope, handler) => async (req, res, url) => {
    const token = authenticate(config.tokens, req);
    if (!token) return sendJson(res, 401, { error: 'unauthorized' });
    if (token.scope !== scope) return sendJson(res, 403, { error: 'forbidden' });
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now };
    const { status, body } = await handler(ctx, req, url);
    return sendJson(res, status, body);
  };
  const withJson = (fn) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: error === 'body_too_large' ? 413 : 400, body: { error } };
    return fn(ctx, value ?? {});
  };
  return { scoped, withJson };
}

// --- harness ---------------------------------------------------------------

const frozenAt = Date.parse(FIXTURE.frozen_at);

/**
 * Start the API with a throwaway artifact directory and mount the generation
 * route on its live router. Passes the same clock `createApp` got to the slice.
 */
export async function withRendererApi(run, { config = {}, artifactsDir, dir } = {}) {
  const artifactDir = artifactsDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'm2-renderer-'));
  const scratch = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'm2-renderer-db-'));
  let tick = 0;
  const now = () => new Date(frozenAt + tick++).toISOString();
  const merged = testConfig({
    databasePath: path.join(scratch, 'store.sqlite'),
    ...(artifactsDir === null ? {} : { artifactsDir: artifactDir }),
    ...config,
  });

  const app = createApp(merged, { now, rules: frozenRules });
  const edge = createEdge(merged, now);
  const mounted = registerRendererRoutes({
    add: (method, pathname, handler) => app.router.add(method, pathname, handler),
    ...edge,
    config: merged,
    now,
  });

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  const call = async (method, pathname, { token, body, rawBody, headers = {} } = {}) => {
    const response = await fetch(base + pathname, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined || rawBody !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return { status: response.status, headers: response.headers, body: parsed, text };
  };

  try {
    return await run({
      app,
      base,
      call,
      db: app.db,
      now,
      artifactsDir: artifactDir,
      store: mounted.store,
      service: mounted.generation,
      mounted,
    });
  } finally {
    await app.close();
    if (!dir) fs.rmSync(scratch, { recursive: true, force: true });
    if (!artifactsDir) fs.rmSync(artifactDir, { recursive: true, force: true });
  }
}

/** Every stored version directory under one workspace, as `{ artifactId, dir }`. */
export function storedVersions(artifactsDir, workspaceId) {
  const directory = path.join(artifactsDir, workspaceId);
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ artifactId: entry.name, dir: path.join(directory, entry.name) }))
    .sort((a, b) => (a.artifactId < b.artifactId ? -1 : 1));
}

export function readStoredJson(artifactsDir, workspaceId, artifactId, name) {
  return JSON.parse(fs.readFileSync(path.join(artifactsDir, workspaceId, artifactId, name), 'utf8'));
}

export { createArtifactStore };
