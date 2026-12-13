// Test harness for the owner-verification and claim-binding slice.
//
// The store is the real SQLite database the app opens (ADR 0006), never an
// in-memory imitation. The HTTP edge is mounted the way the wiring stream will
// mount it: `registerOwnerClaimRoutes` on the scaffold router. The scaffold's
// own `scoped`/`withJson` live inside `createApp` and are not exported, so the
// small mirror below reproduces the bearer/scope edge exactly (the M1 server
// tests own the edge's own behavior).
//
// The lead and the claim/verification records come from the shared M4
// acceptance fixture (tests/helpers/m4-fixture.mjs), so this slice is tested
// against the same fictional data the milestone acceptance suite declares.

import assert from 'node:assert/strict';
import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerOwnerClaimRoutes } from '../../src/implement-owner/routes.mjs';
import { frozenRules, testConfig, TOKENS } from '../helpers.mjs';
import {
  buildClaimAttempt,
  buildClaimRecord,
  buildLeadItem,
  buildLinkVisitVerification,
  buildManualReview,
  buildNextArtifactVersion,
  buildVerification,
  CLAIM_MANIFEST,
} from '../../../../tests/helpers/m4-fixture.mjs';

export { TOKENS };
export {
  buildClaimAttempt,
  buildClaimRecord,
  buildLeadItem,
  buildLinkVisitVerification,
  buildManualReview,
  buildNextArtifactVersion,
  buildVerification,
};

export const FROZEN_AT = Date.parse('2026-12-02T12:00:00.000Z');

const sha256 = (value) => createHash('sha256').update(value).digest();

function mirrorEdge(config, clock) {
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
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now: clock.now };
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

export function createClock(nowMs = FROZEN_AT) {
  let current = nowMs;
  return {
    now: () => new Date(current).toISOString(),
    nowMs: () => current,
    advanceSeconds(seconds) {
      current += seconds * 1000;
      return current;
    },
  };
}

/**
 * Start the API on an ephemeral port with the owner-claim routes mounted and a
 * JSON client. Pass `{ databasePath }` to reopen the same file (restart proof).
 */
export async function withOwnerApi(run, {
  nowMs = FROZEN_AT, databasePath, artifactsDir, seedManifest = true, config: overrides = {}, tierChoice,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-claim-'));
  const file = databasePath ?? path.join(dir, 'store.sqlite');
  // The private artifact root the claim binding resolves versions from
  // (config.artifactsDir, `<artifact_id>/manifest.json`). By default it holds
  // the frozen claim-bundle version; `seedManifest: false` starts it empty.
  const artifacts = artifactsDir ?? path.join(dir, 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });
  if (seedManifest) seedArtifactManifest(artifacts);
  const clock = createClock(nowMs);
  const config = testConfig({
    databasePath: file,
    artifactsDir: artifacts,
    ...(tierChoice ? { claimTierChoice: tierChoice } : {}),
    ...overrides,
  });
  const app = createApp(config, { now: clock.now, rules: frozenRules });
  const { scoped, withJson } = mirrorEdge(config, clock);
  registerOwnerClaimRoutes({
    add: (method, pathname, handler) => app.router.add(method, pathname, handler),
    scoped,
    withJson,
    db: app.db,
    config,
    tierChoice,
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
    await run({ app, base, call, db: app.db, clock, config, dir, databasePath: file, artifactsDir: artifacts });
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Write one immutable artifact version's out-of-band manifest into the
 * artifact root. Defaults to the frozen claim-bundle manifest; overrides name
 * another version, lead or workspace.
 */
export function seedArtifactManifest(artifactsDir, overrides = {}) {
  const manifest = { ...CLAIM_MANIFEST, ...overrides };
  const versionDir = path.join(artifactsDir, manifest.artifact_id);
  fs.mkdirSync(versionDir, { recursive: true });
  fs.writeFileSync(path.join(versionDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

/**
 * The only email_challenge path: issue the challenge, complete it with the
 * prepared code. Returns the stored verification; its generated owner_ref is
 * the claimant every later attempt must name.
 */
export async function verifyByChallenge(call, leadRef, token = TOKENS.admin) {
  const issued = await issueChallenge(call, leadRef, token);
  assert.equal(issued.status, 201, `challenge issued: ${JSON.stringify(issued.body)}`);
  const completed = await completeChallenge(call, {
    challenge_id: issued.body.challenge.challenge_id,
    code: codeOf(issued.body.prepared_message),
  }, token);
  assert.equal(completed.status, 201, `challenge completed: ${JSON.stringify(completed.body)}`);
  return completed.body.verification;
}

/** The authenticated operator the fixture admin token names: the reviewer. */
export const ADMIN_ACTOR = 'operator:fixture';

export async function seedLead(call, item = buildLeadItem(), token = TOKENS.ingest) {
  const response = await call('POST', '/v1/ingest/leads', {
    token,
    body: { schema_version: 1, items: [item] },
  });
  assert.equal(response.status, 200, `the fictional lead seeds through ingestion: ${JSON.stringify(response.body)}`);
  assert.equal(response.body.summary.created, 1, `seed created: ${JSON.stringify(response.body.results)}`);
  return response.body.results[0].lead_id;
}

export function issueChallenge(call, leadRef, token = TOKENS.admin) {
  return call('POST', '/v1/claims/challenges', { token, body: { challenge: { lead_ref: leadRef } } });
}

export function completeChallenge(call, completion, token = TOKENS.admin) {
  return call('POST', '/v1/claims/challenges/complete', { token, body: { completion } });
}

export function recordVerification(call, verification, token = TOKENS.admin) {
  return call('POST', '/v1/claims/verifications', { token, body: { verification } });
}

export function authorizeClaim(call, attempt, token = TOKENS.admin) {
  return call('POST', '/v1/claims/authorize', { token, body: { attempt } });
}

export const codeOf = (preparedMessage) => {
  const match = /verification code is (\d{6})/.exec(String(preparedMessage?.body ?? ''));
  assert.ok(match, `the prepared message carries the single-use code: ${preparedMessage?.body}`);
  return match[1];
};

export const countRows = (db, table, where = '', ...params) =>
  db.prepare(`SELECT count(*) AS n FROM ${table}${where ? ` WHERE ${where}` : ''}`).get(...params).n;
