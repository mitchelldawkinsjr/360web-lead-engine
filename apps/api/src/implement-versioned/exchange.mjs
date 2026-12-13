// Runtime half of the versioned claim exchange (M4, fourth bullet).
//
// docs/contracts/VERSIONED-CLAIM-EXCHANGE.md §2–§6. The pure decision tables
// live in src/claim/claim-exchange-rules.mjs and are imported here, never
// restated: this module unseals, reads the workspace's own claim log and the
// private artifact, records consumption exactly once, and projects the
// delivery. It never fetches, sends, provisions or deploys anything.
//
// Load-bearing invariants:
//
// - Both routes are POST-only frozen literals. No query string, no redirect,
//   no browser: the sealed blobs ride request bodies.
// - The token is projected from the claim record, never echoed from the
//   request. A client-supplied artifact id is cross-checked by the pure gate
//   and can only fail; it never addresses storage.
// - Redemption re-reads the claim at the counter, so revocation/expiry between
//   mint and redemption refuses before any byte moves. The mint is repeatable;
//   single use is enforced at the counter.
// - The store is verified (manifest identity, per-file SHA-256, recomputed
//   bundle digest, deterministic archive rebuild) before consumption. A failed
//   read consumes nothing, so the same token can deliver first after restore.
// - Consumption is one row under `(workspace_id, exchange_id)`, written in a
//   transaction before the bytes are returned. An in-window presentation of a
//   consumed token is the identical delivery marked `first: false`; at or past
//   `exp` it is `exchange_replay_denied`.
// - The delivery envelope is delivery-only. It carries the frozen manifest and
//   archive digest, never a URL, account grant, repository, deploy or publish
//   authorization.

import { randomBytes } from 'node:crypto';

import {
  authorizeMint,
  authorizeRedemption,
  checkDeliveryEnvelope,
  checkExchangeToken,
  EXCHANGE_REQUEST_AAD,
  EXCHANGE_TOKEN_AAD,
  EXCHANGE_TOKEN_AUDIENCE,
  EXCHANGE_TOKEN_LIFETIME_SECONDS,
  EXCHANGE_ROUTES,
} from '../../../../src/claim/claim-exchange-rules.mjs';
import { transaction } from '../store/db.mjs';
import { createClaimReader } from './claims.mjs';
import { ensureVersionedExchangeSchema } from './schema.mjs';
import { createSealer } from './seal.mjs';
import { readBoundArtifact } from './storage.mjs';

const REFUSALS_AT_STORE = new Set(['bundle_unavailable', 'bundle_mismatch']);

/** Convert a clock callback's answer into integer epoch seconds. */
export function instantSeconds(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  }
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : NaN;
  }
  return NaN;
}

function newExchangeId() {
  return `xch_${randomBytes(10).toString('hex')}`;
}

export function createVersionedClaimExchange({ db, config = {}, claims, now = () => new Date().toISOString() } = {}) {
  if (!db) throw new Error('createVersionedClaimExchange needs the live SQLite store');
  ensureVersionedExchangeSchema(db);

  const claimSource = typeof claims === 'function' ? claims : createClaimReader(db);
  const sealer = createSealer(config.claimExchangeKeyHex);
  const artifactsDir = config.artifactsDir ?? config.artifactRoot ?? null;
  const clock = typeof now === 'function' ? now : () => now;

  const nowSeconds = () => instantSeconds(clock());

  // A resolver may return all of a workspace's claims (a one-arg reader) or
  // just the requested claim. Either way only the exact pair is used.
  const claimsFor = (workspaceId, claimId) => {
    if (typeof workspaceId !== 'string' || typeof claimId !== 'string') return [];
    let records;
    try {
      records = claimSource(workspaceId, claimId);
    } catch {
      return [];
    }
    if (!Array.isArray(records)) return [];
    return records.filter((record) => record
      && typeof record === 'object'
      && !Array.isArray(record)
      && record.workspace_id === workspaceId
      && record.claim_id === claimId);
  };

  const exchangeRow = (row) => ({
    v: 1,
    kind: 'claim-exchange-record',
    workspace_id: row.workspace_id,
    exchange_id: row.exchange_id,
    claim_id: row.claim_id,
    artifact_id: row.artifact_id,
    bundle_sha256: row.bundle_sha256,
    iat: row.iat,
    exp: row.exp,
    redeemed_at: row.redeemed_at,
  });

  const exchangesFor = (workspaceId, exchangeId) => {
    if (typeof workspaceId !== 'string' || typeof exchangeId !== 'string') return [];
    return db.prepare(`SELECT * FROM claim_exchange
      WHERE workspace_id = ? AND exchange_id = ?`).all(workspaceId, exchangeId).map(exchangeRow);
  };

  const recordConsumption = (token, at) => {
    db.prepare(`INSERT INTO claim_exchange
      (workspace_id, exchange_id, claim_id, artifact_id, bundle_sha256, iat, exp, redeemed_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      token.workspace_id,
      token.exchange_id,
      token.claim_id,
      token.artifact_id,
      token.bundle_sha256,
      token.iat,
      token.exp,
      at,
      new Date(at * 1000).toISOString(),
    );
  };

  /** Mint: one bridge request in, one opaque short-lived token out. */
  function mint({ requestBlob, at = nowSeconds() } = {}) {
    let presented;
    try {
      presented = sealer.open(requestBlob, EXCHANGE_REQUEST_AAD);
    } catch {
      return { ok: false, refusal: 'exchange_request_invalid' };
    }

    const claims = claimsFor(presented?.workspace_id, presented?.claim_id);
    const verdict = authorizeMint({
      method: 'POST',
      route: EXCHANGE_ROUTES.mint,
      now: at,
      presented,
      claims,
    });
    if (!verdict.ok) return verdict;

    const token = {
      aad: EXCHANGE_TOKEN_AAD,
      v: 1,
      kind: 'claim-exchange-token',
      aud: EXCHANGE_TOKEN_AUDIENCE,
      exchange_id: newExchangeId(),
      claim_id: verdict.mint.claim_id,
      workspace_id: verdict.mint.workspace_id,
      artifact_id: verdict.mint.artifact_id,
      bundle_sha256: verdict.mint.bundle_sha256,
      iat: at,
      exp: at + EXCHANGE_TOKEN_LIFETIME_SECONDS,
    };
    // Belt and braces: the runtime cannot mint a token its own validator
    // would refuse. The pure mint already projected every field.
    if (!checkExchangeToken(token).ok) {
      return { ok: false, refusal: 'exchange_request_invalid' };
    }
    let sealed;
    try {
      sealed = sealer.seal(token, EXCHANGE_TOKEN_AAD);
    } catch {
      return { ok: false, refusal: 'exchange_request_invalid' };
    }
    return { ok: true, token: sealed, record: token };
  }

  /** Redemption: one opaque token in, the exact stored ZIP out. */
  function redeem({ tokenBlob, at = nowSeconds() } = {}) {
    let token;
    try {
      token = sealer.open(tokenBlob, EXCHANGE_TOKEN_AAD);
    } catch {
      return { ok: false, refusal: 'exchange_token_invalid' };
    }

    const claims = claimsFor(token?.workspace_id, token?.claim_id);
    const input = {
      method: 'POST',
      route: EXCHANGE_ROUTES.redeem,
      body: { token: tokenBlob },
      token,
      claims,
      exchanges: [],
      now: at,
    };

    // First pass without a store read: every token/claim/revocation/expiry
    // refusal must win over the store, exactly as the contract orders them.
    const pre = authorizeRedemption({ ...input, artifact: undefined });
    if (!pre.ok && !REFUSALS_AT_STORE.has(pre.refusal)) return pre;

    const read = readBoundArtifact({
      artifactsDir,
      workspaceId: token?.workspace_id,
      claim: token,
    });
    if (!read.ok) return read;

    // Consumption and the counter re-read share one immediate transaction:
    // the row exists before the response leaves, and a concurrent retry sees
    // it and is marked `first: false` rather than consuming twice.
    const verdict = transaction(db, () => {
      const exchanges = exchangesFor(token.workspace_id, token.exchange_id);
      const result = authorizeRedemption({ ...input, artifact: read.artifact, exchanges });
      if (result.ok && result.first) recordConsumption(token, at);
      return result;
    });
    if (!verdict.ok) return verdict;

    const envelope = checkDeliveryEnvelope(verdict.delivery);
    if (!envelope.ok) return envelope;

    return {
      ok: true,
      first: verdict.first,
      delivery: verdict.delivery,
      bytes: read.bytes,
    };
  }

  return { mint, redeem, exchangesFor, nowSeconds };
}
