// Test harness for the portable site export slice (M2, workstream C).
//
// The real apps/api server and the real file-backed SQLite store are started
// through `createApp`, exactly as the wiring stream will; the slice is mounted
// with its one registration call on the returned router. The scaffold edge
// helpers (`scoped`, `withJson`) are mirrored here because `createApp` keeps
// them private: the same bearer-token check (SHA-256 + timing-safe compare,
// scope, workspace from the token) and the same JSON body reader are used, so
// the route is exercised over the real HTTP edge, not a test hook.
//
// Every fixture is fictional. The portable export fixture is the frozen
// `tests/fixtures/export/site/` set (Maple Ridge Landscaping): `.invalid`
// emails, 555-01xx phones, never a real contact.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';

import { createApp } from '../../src/server.mjs';
import { registerPortableExportRoutes } from '../../src/implement-portable/routes.mjs';
import { frozenRules, testConfig } from '../helpers.mjs';
import { REPO_ROOT } from '../../../../tests/helpers/m2-fixture.mjs';

export const FIXTURE_SITE = path.join(REPO_ROOT, 'tests', 'fixtures', 'export', 'site');

const MAX_BODY_BYTES = 1024 * 1024;

const sha256 = (value) => createHash('sha256').update(value).digest();

function authenticate(tokens, req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match) return null;
  const presented = sha256(match[1]);
  return tokens.find((token) => {
    const configured = Buffer.from(token.sha256, 'hex');
    return configured.length === presented.length && timingSafeEqual(configured, presented);
  }) ?? null;
}

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        finish({ error: 'body_too_large' });
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (settled) return;
      try {
        finish({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        finish({ error: 'invalid_json' });
      }
    });
    req.on('error', () => finish({ error: 'invalid_json' }));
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

function scaffoldEdge(config, now) {
  const scoped = (scope, handler) => async (req, res, url) => {
    const token = authenticate(config.tokens, req);
    if (!token) return sendJson(res, 401, { error: 'unauthorized' });
    if (token.scope !== scope) return sendJson(res, 403, { error: 'forbidden' });
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now };
    const { status, body } = await handler(ctx, req, url);
    sendJson(res, status, body);
  };
  const withJson = (fn) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: error === 'body_too_large' ? 413 : 400, body: { error } };
    return fn(ctx, value ?? {});
  };
  return { scoped, withJson };
}

export function readFixtureFiles(dir = FIXTURE_SITE) {
  const walk = (current, base = '') => {
    const found = [];
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const relative = base ? base + '/' + entry.name : entry.name;
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) found.push(...walk(absolute, relative));
      else found.push({ path: relative, text: fs.readFileSync(absolute, 'utf8') });
    }
    return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  };
  return walk(dir);
}

export const exportBody = (files) => ({
  schema_version: 1,
  kind: 'site-export-request',
  files,
});

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Start the API with the portable export routes mounted. Returns a client that
 * exposes the response status, headers, JSON body, text and raw bytes.
 */
export async function withPortableExportApi(run, { config = {}, keepDir = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm2-portable-export-'));
  const exportsDir = path.join(dir, 'portable-exports');
  fs.mkdirSync(exportsDir, { recursive: true });

  const effective = testConfig({
    portableExportsDir: exportsDir,
    ...config,
  });
  const app = createApp(effective, { rules: frozenRules });
  const edge = scaffoldEdge(effective, () => new Date().toISOString());
  const slice = registerPortableExportRoutes({
    add: (method, route, handler) => app.router.add(method, route, handler),
    scoped: edge.scoped,
    withJson: edge.withJson,
    config: effective,
  });

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;

  const request = (method, pathname, { token, body, rawBody, headers = {} } = {}) => fetch(base + pathname, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...((body !== undefined || rawBody !== undefined) ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body),
  });

  const raw = async (method, pathname, options = {}) => {
    const response = await request(method, pathname, options);
    const bytes = Buffer.from(await response.arrayBuffer());
    let json = null;
    if (bytes.byteLength && /json/i.test(response.headers.get('content-type') ?? '')) {
      try {
        json = JSON.parse(bytes.toString('utf8'));
      } catch {
        json = null;
      }
    }
    return {
      status: response.status,
      headers: response.headers,
      contentType: response.headers.get('content-type') ?? '',
      bytes,
      text: bytes.toString('utf8'),
      body: json,
    };
  };

  const call = async (method, pathname, options = {}) => {
    const response = await raw(method, pathname, options);
    return {
      status: response.status,
      headers: response.headers,
      contentType: response.contentType,
      text: response.text,
      body: response.body,
    };
  };

  return (async () => {
    try {
      return await run({
        app,
        base,
        call,
        raw,
        db: app.db,
        dir,
        exportsDir,
        slice,
        config: effective,
      });
    } finally {
      await app.close();
      if (!keepDir) fs.rmSync(dir, { recursive: true, force: true });
    }
  })();
}
