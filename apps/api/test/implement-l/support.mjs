// Test harness for the L&O import/publication rehearsal and adapter port.
//
// The store is the real SQLite database the app opens (ADR 0006), never an
// in-memory imitation of the production shape. The HTTP edge is mounted the
// way the wiring stream will mount it: `registerLaunchAndOwnRoutes` on the
// scaffold router via `createApp`. The scaffold's `scoped`/`withJson` live
// inside `createApp` and are not exported, so the small mirror below
// reproduces the bearer/scope edge exactly (the M1 server tests own the
// edge's own behavior).
//
// The attempts, previews, connections and approvals come from the shared M4
// acceptance fixture (tests/helpers/m4-fixture.mjs), so this slice is tested
// against the same fictional records the milestone acceptance suite declares.
// The handoff key is the frozen fixture-only mock-adapter key — never an
// environment key.

import assert from 'node:assert/strict';
import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerLaunchAndOwnRoutes } from '../../src/implement-l/routes.mjs';
import { frozenRules, testConfig, TOKENS } from '../helpers.mjs';
import {
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  TICKET,
  buildApproval,
  buildBoundZip,
  buildConnections,
  buildExchangeImportAttempt,
  buildManualImportAttempt,
  buildPrivatePreview,
  buildPublicationAttempt,
  describeZip,
  fixtureFiles,
  purchaseShapedKeys,
} from '../../../../tests/helpers/m4-fixture.mjs';

export { TOKENS };
export {
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  TICKET,
  buildApproval,
  buildBoundZip,
  buildConnections,
  buildExchangeImportAttempt,
  buildManualImportAttempt,
  buildPrivatePreview,
  buildPublicationAttempt,
  describeZip,
  fixtureFiles,
  purchaseShapedKeys,
};

const MOCK_ADAPTER_FIXTURE = JSON.parse(fs.readFileSync(
  new URL('../../../../tests/fixtures/claim-bundle/mock-adapter.json', import.meta.url),
  'utf8',
));

// The fixture-only rehearsal key from tests/fixtures/claim-bundle/mock-adapter.json.
export const MOCK_HANDOFF_KEY_HEX = MOCK_ADAPTER_FIXTURE.handoff_key_hex;
export const MOCK_HANDOFF_AAD = MOCK_ADAPTER_FIXTURE.aad;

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
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload),
      'cache-control': 'no-store',
    });
    res.end(payload);
  };
  const withJson = (handler) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: 400, body: { error } };
    return handler(ctx, value ?? {});
  };
  return { scoped, withJson };
}

/**
 * Start the API with the L&O routes mounted and a JSON client. The default
 * config is the rehearsal contract's `launchAdapterMode: 'mock'` plus the
 * fixture-only handoff key; pass `config` to prove the unavailable fallback.
 */
export async function withLaunchApi(run, { config = {}, keepDir = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-adapter-'));
  const databasePath = path.join(dir, 'store.sqlite');
  const appConfig = testConfig({
    databasePath,
    launchAdapterMode: 'mock',
    launchAdapter: { handoffKeyHex: MOCK_HANDOFF_KEY_HEX },
    ...config,
  });
  const app = createApp(appConfig, { now: () => new Date().toISOString(), rules: frozenRules });
  const { scoped, withJson } = mirrorEdge(appConfig);
  const service = registerLaunchAndOwnRoutes({
    add: (method, pathname, handler) => app.router.add(method, pathname, handler),
    scoped,
    withJson,
    db: app.db,
    config: appConfig,
  });

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;

  const call = async (method, pathname, { token, body } = {}) => {
    const response = await fetch(base + pathname, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { status: response.status, body: json, text, headers: response.headers };
  };

  try {
    await run({ app, base, call, db: app.db, config: appConfig, service, dir, databasePath });
  } finally {
    await app.close();
    if (!keepDir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function postImport(call, attempt, token = TOKENS.admin) {
  return call('POST', '/v1/launch-and-own/imports', { token, body: { attempt } });
}

export function postPublication(call, attempt, token = TOKENS.admin) {
  return call('POST', '/v1/launch-and-own/publications', { token, body: { attempt } });
}

export function readAdapterStatus(call, token = TOKENS.admin) {
  return call('GET', '/v1/launch-and-own/adapter', { token });
}

/** The file entries of the frozen downloaded ZIP, for the manual door. */
export function zipFiles() {
  return describeZip(buildBoundZip()).files;
}

/** A canonical manual attempt whose bytes are the owner's downloaded ZIP. */
export function manualAttempt(overrides = {}) {
  return buildManualImportAttempt({
    files: zipFiles(),
    bundle_sha256: BUNDLE_SHA256,
    delivered_manifest: null,
    ...overrides,
  });
}

/** A canonical exchange-door attempt whose bytes are the same frozen ZIP. */
export function exchangeAttempt(overrides = {}) {
  return buildExchangeImportAttempt({
    files: zipFiles(),
    bundle_sha256: BUNDLE_SHA256,
    ...overrides,
  });
}

export function okStatus(status) {
  return status === 200 || status === 201;
}

export function assertRefused(response, code, label) {
  assert.ok([400, 401, 403, 404, 409, 410, 422].includes(response.status),
    `${label}: expected a refusal, got ${response.status}: ${JSON.stringify(response.body)}`);
  if (code) {
    assert.match(JSON.stringify(response.body ?? {}), new RegExp(code), `${label}: ${code}`);
  }
}

export function publicationAttempt(staged, overrides = {}) {
  return buildPublicationAttempt({
    staged,
    preview: buildPrivatePreview('approved', { bundle_sha256: staged.bundle_sha256 }),
    connections: buildConnections(),
    approval: buildApproval({ bundle_sha256: staged.bundle_sha256 }),
    ...overrides,
  });
}
