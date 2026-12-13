// Shared HTTP seam for the M4 API acceptance suites (not a test file).
//
// Every declared M4 route and config knob the suites rely on is named once in
// `tests/helpers/m4-fixture.mjs`; this module starts the shipped API through
// its exported `createApp` entry point on an ephemeral port, over a real
// file-backed SQLite store and a temporary artifact directory (ADR 0006), and
// gives the tests a JSON client, a raw-bytes client and a controllable clock.
//
// The invariants the suites prove do not move when the landed surface differs:
//
//   - the claim binds the token's workspace, the verified claimant and the
//     immutable artifact version; a client-supplied id is never an address;
//   - the direct download serves the stored `bundle.zip` bytes verbatim and
//     never consumes the claim;
//   - the exchange re-reads the claim at the counter, verifies the store before
//     consuming, and a retry inside the live window returns the identical
//     delivery while a replay after it refuses.
//
// If a feature stream's storage or route names differ, adjust this file and
// `apps/api/test/m4/README.md`, not the contract assertions.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { frozenRules, testConfig, TOKENS } from '../helpers.mjs';
import {
  ARTIFACT_ID,
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  EXCHANGE_KEY_HEX,
  EXCHANGE_NOW_MS,
  EXCHANGE_REQUEST_AAD,
  OFFER_SET,
  PRICING_CONFIG_VERSION,
  ROUTES,
  buildClaimAttempt,
  buildClaimRecord,
  buildDownloadRequest,
  buildExchangeToken,
  buildLeadItem,
  buildMintRequest,
  buildVerification,
  buildBoundZip,
  fixtureFiles,
  sealRecord,
  sha256Hex,
} from '../../../../tests/helpers/m4-fixture.mjs';

export { TOKENS };
export { ROUTES, EXCHANGE_KEY_HEX, EXCHANGE_REQUEST_AAD } from '../../../../tests/helpers/m4-fixture.mjs';

const okStatus = (status) => status === 200 || status === 201;

/**
 * The acceptance harness's configured prices. They are the frozen claim-CTA
 * fixture's own offer values (ADR 0003's example pricing configuration), so
 * the suite proves the route reads configuration rather than a hardcoded
 * price. A deployment supplies the same record through
 * `CLAIM_CTA_PRICING_CONFIG` / `CLAIM_CTA_PRICING_FILE`.
 */
export const M4_PRICING_CONFIG = Object.freeze({
  schema_version: 1,
  kind: 'claim-pricing-config',
  workspaces: [{
    workspace_id: CLAIM_MANIFEST.workspace_id,
    pricing_config_version: PRICING_CONFIG_VERSION,
    guided: {
      price_usd: OFFER_SET.offers.find((offer) => offer.tier === 'guided').price_usd,
      statement: OFFER_SET.offers.find((offer) => offer.tier === 'guided').statement,
    },
    done_for_you: {
      price_usd: OFFER_SET.offers.find((offer) => offer.tier === 'done_for_you').price_usd,
      introductory: OFFER_SET.offers.find((offer) => offer.tier === 'done_for_you').introductory,
      standard_price_usd: OFFER_SET.offers.find((offer) => offer.tier === 'done_for_you').standard_price_usd,
      statement: OFFER_SET.offers.find((offer) => offer.tier === 'done_for_you').statement,
    },
  }],
});

/** A controllable clock for expiry-between-awaits and replay-window cases. */
export function createClock(nowMs = EXCHANGE_NOW_MS) {
  let current = nowMs;
  return {
    now: () => new Date(current).toISOString(),
    nowMs: () => current,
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
 * Start the API with the M4 config knobs, a temporary store and artifact
 * directory, and pass `{ app, base, call, raw, clock, db, dir, artifactsDir }`
 * to `run`.
 */
export async function withM4Api(run, { nowMs = EXCHANGE_NOW_MS, config = {}, keepDir = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-api-'));
  const artifactsDir = path.join(dir, 'artifacts');
  fs.mkdirSync(artifactsDir, { recursive: true });
  const databasePath = path.join(dir, 'store.sqlite');
  const clock = createClock(nowMs);
  const app = createApp(testConfig({
    databasePath,
    artifactsDir,
    claimCtaPricing: M4_PRICING_CONFIG,
    claimExchangeKeyHex: EXCHANGE_KEY_HEX,
    launchAdapterMode: 'mock',
    ...config,
  }), { now: clock.now, rules: frozenRules });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;

  const call = async (method, pathname, { token, body, headers = {} } = {}) => {
    const response = await fetch(base + pathname, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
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
    return { status: response.status, headers: response.headers, text, body: json };
  };

  // Raw bytes, for the ZIP delivery routes. A JSON refusal is still parsed so
  // a test can assert the frozen refusal code.
  const raw = async (method, pathname, { token, body, headers = {} } = {}) => {
    const response = await fetch(base + pathname, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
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
    return await run({ app, base, call, raw, clock, db: app.db, dir, artifactsDir, databasePath });
  } finally {
    await app.close();
    if (!keepDir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Write the frozen artifact version into the private artifact directory:
 * `<root>/<artifact_id>/files/<path>` plus the out-of-band manifest and the
 * deterministic `bundle.zip`. This is fixture setup, not an app hook; the
 * routes still read the store and artifact directory through config.
 */
export function seedArtifact(artifactsDir, { files = fixtureFiles(), manifest = CLAIM_MANIFEST } = {}) {
  const versionDir = path.join(artifactsDir, manifest.artifact_id);
  for (const file of files) {
    const target = path.join(versionDir, 'files', file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.bytes);
  }
  const zip = buildBoundZip(files);
  fs.writeFileSync(path.join(versionDir, 'bundle.zip'), zip);
  fs.writeFileSync(path.join(versionDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return {
    artifactId: manifest.artifact_id,
    bundleSha256: manifest.bundle_sha256,
    bundleZipSha256: sha256Hex(zip),
    zip,
    files,
  };
}

// buildBoundZip is imported above so seedArtifact keeps one ZIP implementation.

/**
 * Declared persistence helpers for the adversarial states a public route must
 * never mint (expired, revoked, out-of-vocabulary). The feature stream may use
 * a different table; adjust this helper and the README together, then enable
 * the tests. The access attempt itself always goes through HTTP.
 */
export function seedClaimStore(db, claim) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS claim_record (
      workspace_id TEXT NOT NULL,
      claim_id TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      owner_ref TEXT NOT NULL,
      tier TEXT NOT NULL,
      artifact_id TEXT NOT NULL,
      bundle_sha256 TEXT NOT NULL,
      iat INTEGER NOT NULL,
      exp INTEGER NOT NULL,
      state TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, claim_id)
    );
  `);
  db.prepare(`
    INSERT OR REPLACE INTO claim_record
      (workspace_id, claim_id, lead_ref, owner_ref, tier, artifact_id,
       bundle_sha256, iat, exp, state, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    claim.workspace_id, claim.claim_id, claim.lead_ref, claim.owner_ref,
    claim.tier, claim.artifact_id, claim.bundle_sha256, claim.iat, claim.exp,
    claim.state, claim.created_at ?? new Date(claim.iat * 1000).toISOString(),
  );
  return claim;
}

export function seedVerificationStore(db, verification) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner_verification_record (
      workspace_id TEXT NOT NULL,
      owner_ref TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      method TEXT NOT NULL,
      channel_kind TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      reviewed_by TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, owner_ref, lead_ref)
    );
  `);
  db.prepare(`
    INSERT OR REPLACE INTO owner_verification_record
      (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at,
       reviewed_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    verification.workspace_id, verification.owner_ref, verification.lead_ref,
    verification.method, verification.channel_kind, verification.completed_at,
    verification.reviewed_by ?? null, verification.completed_at,
  );
  return verification;
}

// --- public-surface helpers ----------------------------------------------

export async function seedLead(call, item = buildLeadItem(), token = TOKENS.ingest) {
  const response = await call('POST', '/v1/ingest/leads', {
    token,
    body: { schema_version: 1, items: [item] },
  });
  assert.equal(response.status, 200, `the fictional lead seeds through ingestion: ${JSON.stringify(response.body)}`);
  assert.equal(response.body.summary.created, 1, `seed created: ${JSON.stringify(response.body.results)}`);
  return response.body.results[0].lead_id;
}

/**
 * The direct verification route takes a named `manual_review` only (its
 * `reviewed_by` is the token's actor). An `email_challenge` record is written
 * solely by completing a challenge, so posting one here is a refusal case.
 */
export async function recordVerification(call, verification = buildVerification(), token = TOKENS.admin) {
  return call('POST', ROUTES.verifications, { token, body: { verification } });
}

// The email challenge surface of the verification slice (not in the shared
// fixture's ROUTES, which predates it).
export const CHALLENGE_ROUTES = Object.freeze({
  challenges: '/v1/claims/challenges',
  completeChallenge: '/v1/claims/challenges/complete',
});

/**
 * Verify the lead's owner the only way the email method exists: issue the
 * challenge, read the single-use code from the prepared manual-send message,
 * complete it. Returns the stored verification; its generated `owner_ref` is
 * the claimant every attempt must name.
 */
export async function verifyOwner(call, leadRef, token = TOKENS.admin) {
  const issued = await call('POST', CHALLENGE_ROUTES.challenges, { token, body: { challenge: { lead_ref: leadRef } } });
  assert.equal(issued.status, 201, `challenge issued: ${JSON.stringify(issued.body)}`);
  const code = /verification code is (\d{6})/.exec(String(issued.body?.prepared_message?.body ?? ''))?.[1];
  assert.ok(code, 'the prepared message carries the single-use code');
  const completed = await call('POST', CHALLENGE_ROUTES.completeChallenge, {
    token,
    body: { completion: { challenge_id: issued.body.challenge.challenge_id, code } },
  });
  assert.ok(okStatus(completed.status), `challenge completed: ${JSON.stringify(completed.body)}`);
  return completed.body.verification;
}

export async function authorizeClaim(call, attempt = buildClaimAttempt(), token = TOKENS.admin) {
  return call('POST', ROUTES.authorizeClaim, { token, body: { attempt } });
}

const claimIdOf = (body) => body?.claim_id ?? body?.claim?.claim_id ?? body?.binding?.claim_id;

export async function seedClaimWorld({
  call,
  artifactsDir,
  lead = buildLeadItem(),
  attempt,
  token = TOKENS.admin,
} = {}) {
  // The binding resolves the version from the artifact store, so the stored
  // version exists before the claim names it.
  const artifact = seedArtifact(artifactsDir);
  const leadId = await seedLead(call, lead);
  const verification = await verifyOwner(call, leadId, token);

  const attemptRecord = attempt ?? buildClaimAttempt({ lead_ref: leadId, owner_ref: verification.owner_ref });
  const claimResponse = await authorizeClaim(call, attemptRecord, token);
  assert.ok(okStatus(claimResponse.status), `claim authorization failed: ${JSON.stringify(claimResponse.body)}`);
  const claimId = claimIdOf(claimResponse.body);
  assert.ok(claimId, `claim authorization returns a claim id: ${JSON.stringify(claimResponse.body)}`);

  return { leadId, ownerRef: verification.owner_ref, claimId, attempt: attemptRecord, verification, artifact, claimResponse };
}

export async function readNotice(call, claimId, token = TOKENS.admin) {
  return call('GET', ROUTES.claimNotice(claimId), { token });
}

export async function downloadZip(raw, claimId, request = buildDownloadRequest(), token = TOKENS.admin) {
  return raw('GET', ROUTES.claimZip(claimId, request), { token });
}

/**
 * The bridge mint. The body carries the sealed request under the contract's
 * request AAD; the API unseals and answers an opaque token. The test never
 * chooses the token, exit for foreign-purpose cases which seal it directly.
 */
/**
 * The mint request for the claim the public verification/binding routes just
 * created. The frozen exchange fixture's canonical request names its own
 * frozen claim id; the live story's claim id is deterministic on the
 * workspace + generated claimant + version, so the suite projects the world's
 * own identity while keeping the fixture's window and audience.
 */
export function worldMintRequest(world, overrides = {}) {
  return buildMintRequest({
    claim_id: world.claimId,
    workspace_id: CLAIM_MANIFEST.workspace_id,
    owner_ref: world.ownerRef,
    artifact_id: ARTIFACT_ID,
    bundle_sha256: BUNDLE_SHA256,
    ...overrides,
  });
}

/** The exchange token for the live story's claim, for adversarial cases. */
export function worldExchangeToken(world, overrides = {}) {
  return buildExchangeToken({
    claim_id: world.claimId,
    workspace_id: CLAIM_MANIFEST.workspace_id,
    artifact_id: ARTIFACT_ID,
    bundle_sha256: BUNDLE_SHA256,
    ...overrides,
  });
}

/** A claim record bound to the live story's generated claimant and lead. */
export function worldClaimRecord(world, overrides = {}) {
  return buildClaimRecord({
    claim_id: world.claimId,
    workspace_id: CLAIM_MANIFEST.workspace_id,
    lead_ref: world.leadId,
    owner_ref: world.ownerRef,
    artifact_id: ARTIFACT_ID,
    bundle_sha256: BUNDLE_SHA256,
    ...overrides,
  });
}

export async function mint(raw, request = buildMintRequest(), { keyHex = EXCHANGE_KEY_HEX } = {}) {
  const sealed = sealRecord(request, EXCHANGE_REQUEST_AAD, keyHex);
  return raw('POST', ROUTES.mint, { body: { request: sealed } });
}

export async function redeem(raw, token) {
  return unwrapDelivery(await raw('POST', ROUTES.redeem, { body: { token } }));
}

/**
 * A delivered redemption is JSON; expose the decoded archive as `bytes` and the
 * envelope (plus `first`) as `envelope`. Refusals pass through unchanged.
 */
export function unwrapDelivery(response) {
  const body = response.json;
  if (response.status !== 200 || typeof body?.bundle_zip_base64 !== 'string') return response;
  return {
    ...response,
    bytes: Buffer.from(body.bundle_zip_base64, 'base64'),
    envelope: { ...body.delivery, first: body.first },
  };
}

export async function postImport(call, attempt, token = TOKENS.admin) {
  return call('POST', ROUTES.loImports, { token, body: { attempt } });
}

export async function postPublication(call, attempt, token = TOKENS.admin) {
  return call('POST', ROUTES.loPublications, { token, body: { attempt } });
}

export async function readClaimCta(call, { leadRef, artifactId = ARTIFACT_ID } = {}, token = TOKENS.admin) {
  const query = new URLSearchParams({ lead_ref: leadRef, artifact_id: artifactId });
  return call('GET', `${ROUTES.claimCta}?${query.toString()}`, { token });
}

export async function recordTierChoice(call, choice, token = TOKENS.admin) {
  return call('POST', ROUTES.claimTierChoice, { token, body: { choice } });
}

export async function recordAssistance(call, assistance, token = TOKENS.admin) {
  return call('POST', ROUTES.claimAssistance, { token, body: { assistance } });
}

export async function readLifecycleEvents(call, claimId, token = TOKENS.admin) {
  return call('GET', ROUTES.lifecycleEvents(claimId), { token });
}

/** The delivery envelope of an unwrapped redemption, or null for a refusal. */
export function deliveryEnvelopeOf(response) {
  return response.envelope ?? null;
}

export const REFUSAL_STATUS = Object.freeze([400, 401, 403, 404, 409, 410, 422]);

export function assertRefused(response, code, message) {
  assert.ok(REFUSAL_STATUS.includes(response.status), `${message}: expected a refusal, got ${response.status}`);
  if (code) {
    assert.match(JSON.stringify(response.json ?? response.body ?? {}), new RegExp(code), message);
  }
}

export const fixtureIdentity = Object.freeze({
  workspace_id: CLAIM_MANIFEST.workspace_id,
  artifact_id: ARTIFACT_ID,
  bundle_sha256: BUNDLE_SHA256,
});

export const MINT_NOW = EXCHANGE_NOW_MS;
