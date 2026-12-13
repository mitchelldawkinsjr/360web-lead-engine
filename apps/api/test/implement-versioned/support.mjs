// Test harness for the versioned claim exchange slice.
//
// The real apps/api server and the real file-backed SQLite store are started
// through `createApp`, exactly as the wiring stream will; the slice is mounted
// with its one registration call on the returned router. The harness adds an
// HTTP/raw-bytes client and a controllable clock, so the 60-second windows are
// proved by advancing time rather than sleeping.
//
// The claim and artifact seeds are the M4 acceptance suite's shared helpers
// (`apps/api/test/m4/m4-api.mjs`), so the same `claim_record` rows and the same
// private artifact layout the milestone gate uses are exercised here. The
// exchange key is the frozen rehearsal key, never an environment key.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerVersionedClaimExchangeRoutes } from '../../src/implement-versioned/routes.mjs';
import { frozenRules, testConfig } from '../helpers.mjs';
import { seedArtifact, seedClaimStore } from '../m4/m4-api.mjs';
import {
  EXCHANGE_KEY_HEX,
  EXCHANGE_NOW_MS,
  buildExchangeClaim,
  sealRecord,
} from '../../../../tests/helpers/m4-fixture.mjs';

export { EXCHANGE_KEY_HEX, EXCHANGE_NOW_MS };

export function createClock(nowMs = EXCHANGE_NOW_MS) {
  let current = nowMs;
  return {
    now: () => new Date(current).toISOString(),
    nowMs: () => current,
    seconds: () => Math.floor(current / 1000),
    advanceSeconds(seconds) {
      current += seconds * 1000;
      return current;
    },
    set(instant) {
      current = typeof instant === 'number' ? instant : Date.parse(instant);
      return current;
    },
  };
}

/**
 * Start the API with a temporary store and artifact directory and pass
 * `{ app, base, call, raw, clock, db, dir, artifactsDir, databasePath }` to run.
 */
export async function withVersionedApi(run, {
  nowMs = EXCHANGE_NOW_MS,
  config = {},
  databasePath,
  artifactsDir,
  keepDir = false,
} = {}) {
  const dir = (!databasePath || !artifactsDir)
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'm4-versioned-'))
    : null;
  const database = databasePath ?? path.join(dir, 'store.sqlite');
  const artifacts = artifactsDir ?? path.join(dir, 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });

  const clock = createClock(nowMs);
  const effective = testConfig({
    databasePath: database,
    artifactsDir: artifacts,
    claimExchangeKeyHex: EXCHANGE_KEY_HEX,
    ...config,
  });
  const app = createApp(effective, { now: clock.now, rules: frozenRules });
  registerVersionedClaimExchangeRoutes({
    add: app.router.add.bind(app.router),
    db: app.db,
    config: effective,
    now: clock.now,
  });

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;

  const request = (method, pathname, { token, body, headers = {} } = {}) => fetch(base + pathname, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });

  const call = async (method, pathname, options = {}) => {
    const response = await request(method, pathname, options);
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { status: response.status, headers: response.headers, text, body: json, json };
  };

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
      json,
      body: json,
    };
  };

  try {
    return await run({ app, base, call, raw, clock, db: app.db, dir, artifactsDir: artifacts, databasePath: database });
  } finally {
    await app.close();
    if (!keepDir && dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Seed the frozen claim record and the private artifact version it binds. */
export function seedExchangeWorld({ db, artifactsDir, claim = buildExchangeClaim(), files } = {}) {
  const seededClaim = seedClaimStore(db, claim);
  const artifact = seedArtifact(artifactsDir, files ? { files } : {});
  return { claim: seededClaim, artifact };
}

export const mintPath = '/v1/claim-exchange/mint';
export const redeemPath = '/v1/claim-exchange/redeem';

export function sealedRequest(request, keyHex = EXCHANGE_KEY_HEX) {
  return sealRecord(request, 'lead-engine-claim-exchange-request:v1', keyHex);
}

export function sealedToken(token, keyHex = EXCHANGE_KEY_HEX) {
  return sealRecord(token, 'lead-engine-claim-exchange-token:v1', keyHex);
}

export function deliveryEnvelopeOf(response) {
  const header = response.headers.get('x-claim-exchange-delivery');
  if (!header) return null;
  try {
    return JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export const REFUSAL_STATUS = Object.freeze([400, 401, 403, 404, 409, 410, 422]);
