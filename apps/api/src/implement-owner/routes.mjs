// HTTP surface of owner verification and idempotent claim binding (M4).
//
// The scaffold owns the HTTP edge (src/server.mjs): bearer authentication,
// token scope and workspace scoping happen once there. This module exposes
// exactly one seam — `registerOwnerClaimRoutes({ add, scoped, withJson, db,
// config, tierChoice })` — so the wiring stream adds a single call and no
// verification or claim route exists outside the admin scope.
//
//   POST /v1/claims/verifications        record a completed verification
//   POST /v1/claims/authorize            idempotent claim binding
//   POST /v1/claims/challenges           prepare a single-use email challenge
//   POST /v1/claims/challenges/complete  complete it with the emailed code
//
// The workspace and actor come from the bearer token, never the body. Nothing
// here sends the challenge: it is prepared as data for an operator's manual
// send (ADR 0004), and the clear code is never stored. No route carries a
// price, tier purchase, payment, checkout, provider credential or deploy
// capability; the claim tier is the claim record's choice field, not money.

import {
  CHALLENGE_MAX_ATTEMPTS,
  CHALLENGE_TTL_SECONDS,
  authorizeOwnerClaim,
  completeOwnerChallenge,
  prepareOwnerChallenge,
  recordOwnerVerificationRecord,
} from './owner-verification.mjs';
import { ensureOwnerClaimSchema } from './schema.mjs';

export const OWNER_CLAIM_PATHS = Object.freeze({
  verifications: '/v1/claims/verifications',
  authorizeClaim: '/v1/claims/authorize',
  challenges: '/v1/claims/challenges',
  completeChallenge: '/v1/claims/challenges/complete',
});

// The declared surface, for the wiring stream and the scope probe in
// test/implement-owner: every entry is one admin-scope route.
export const OWNER_CLAIM_ROUTES = Object.freeze([
  { method: 'POST', path: OWNER_CLAIM_PATHS.verifications, body: true },
  { method: 'POST', path: OWNER_CLAIM_PATHS.authorizeClaim, body: true },
  { method: 'POST', path: OWNER_CLAIM_PATHS.challenges, body: true },
  { method: 'POST', path: OWNER_CLAIM_PATHS.completeChallenge, body: true },
]);

function positiveInteger(value, fallback, label) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`ownerVerification.${label} must be a positive integer`);
  }
  return value;
}

/**
 * Register the area's routes on the scaffold router.
 *
 * `add(method, path, handler)`, `scoped(scope, handler)` and
 * `withJson(handler)` are the scaffold edge's own helpers, passed in by
 * src/server.mjs. `config.ownerVerification` may override the challenge
 * lifetime and attempt cap (both positive integers; the documented defaults
 * are the contract's open-point-1 mechanics). `tierChoice` optionally resolves
 * the CTA slice's recorded tier; omitted, a fresh claim is the free claim.
 */
export function registerOwnerClaimRoutes({ add, scoped, withJson, db, config = {}, tierChoice } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerOwnerClaimRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerOwnerClaimRoutes needs the live SQLite store');

  ensureOwnerClaimSchema(db);
  const settings = config.ownerVerification ?? {};
  const challengeOptions = {
    ttlSeconds: positiveInteger(settings.challengeTtlSeconds, CHALLENGE_TTL_SECONDS, 'challengeTtlSeconds'),
    maxAttempts: positiveInteger(settings.maxAttempts, CHALLENGE_MAX_ATTEMPTS, 'maxAttempts'),
  };
  // The claim binding resolves the artifact version from the same private
  // artifact root the CTA and download slices read (config.artifactsDir).
  const hooks = { tierChoice, artifactsDir: config.artifactsDir ?? null };

  const adminJson = (handler) => scoped('admin', withJson((ctx, body) => handler(ctx, body)));
  const reply = (result) => {
    if (result.ok) return { status: result.status, body: result.body };
    const { ok: _ok, status, refusal, ...extra } = result;
    return { status, body: { error: refusal, ...extra } };
  };

  add('POST', OWNER_CLAIM_PATHS.verifications,
    adminJson((ctx, body) => reply(recordOwnerVerificationRecord(db, ctx, body))));
  add('POST', OWNER_CLAIM_PATHS.authorizeClaim,
    adminJson((ctx, body) => reply(authorizeOwnerClaim(db, ctx, body, hooks))));
  add('POST', OWNER_CLAIM_PATHS.challenges,
    adminJson((ctx, body) => reply(prepareOwnerChallenge(db, ctx, body, challengeOptions))));
  add('POST', OWNER_CLAIM_PATHS.completeChallenge,
    adminJson((ctx, body) => reply(completeOwnerChallenge(db, ctx, body))));

  return { paths: OWNER_CLAIM_PATHS, routes: OWNER_CLAIM_ROUTES, challengeOptions };
}
