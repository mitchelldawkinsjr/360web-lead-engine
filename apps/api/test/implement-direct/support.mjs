// Test harness for the direct authorized ZIP download slice (M4, workstream C).
//
// The real apps/api server and the real file-backed SQLite store are started
// through `createApp`, exactly as the wiring stream will; the slice is mounted
// with its one registration call on the returned router. The harness's only
// additions are the HTTP client and a temporary artifact directory. Fixture
// data is the frozen M4 claim-bundle's own — a fictional workspace, claimant,
// artifact and site, never a real contact or credential.
//
// The artifact and claim seeds are the M4 acceptance suite's shared helpers
// (`apps/api/test/m4/m4-api.mjs`), so the served layout and the adversarial
// claim-store rows are the same ones the milestone gate will use.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerDirectDownloadRoutes } from '../../src/implement-direct/routes.mjs';
import { frozenRules, testConfig } from '../helpers.mjs';
import { createClock, seedArtifact, seedClaimStore } from '../m4/m4-api.mjs';
import { DOWNLOAD_NOW_MS } from '../../../../tests/helpers/m4-fixture.mjs';

/**
 * Start the API on an ephemeral port with the direct-download routes mounted.
 * Pass `databasePath`/`artifactsDir` (and `keepDir`) to reopen the same store
 * and version across a restart.
 */
export async function withDirectDownloadApi(run, {
  config = {},
  databasePath,
  artifactsDir,
  keepDir = false,
  nowMs = DOWNLOAD_NOW_MS,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-direct-download-'));
  const database = databasePath ?? path.join(dir, 'store.sqlite');
  const artifacts = artifactsDir ?? path.join(dir, 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });

  const effective = testConfig({
    databasePath: database,
    artifactsDir: artifacts,
    ...config,
  });
  // The clock is pinned inside the fixture claim's live [iat, exp) window and
  // shared with createApp, exactly as the README wiring passes it.
  const clock = createClock(nowMs);
  const app = createApp(effective, { now: clock.now, rules: frozenRules });
  registerDirectDownloadRoutes({ router: app.router, db: app.db, config: effective, now: clock.now });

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

  const call = async (method, pathname, { token, body } = {}) => {
    const response = await request(method, pathname, { token, body });
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { status: response.status, headers: response.headers, text, body: json };
  };

  const raw = async (method, pathname, { token, body } = {}) => {
    const response = await request(method, pathname, { token, body });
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
    };
  };

  try {
    return await run({ app, base, call, raw, clock, db: app.db, dir, databasePath: database, artifactsDir: artifacts });
  } finally {
    await app.close();
    if (!keepDir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Seed one claim record and the frozen artifact version it binds. */
export function seedDirectWorld({ db, artifactsDir, claim }) {
  const seededClaim = seedClaimStore(db, claim);
  const artifact = seedArtifact(artifactsDir);
  return { claim: seededClaim, artifact };
}
