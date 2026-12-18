// Store-backed owner verification and idempotent claim binding (M4).
//
// The contract's verdicts are not re-implemented here. The pure rules in
// src/claim/owner-verification-rules.mjs own record validation and the
// authorize decision table (shape -> no-link -> binding -> idempotent replay ->
// fresh); this module loads the workspace logs, hands them to those rules and
// stores the verdict. tests/owner-verification-check.mjs keeps the rules and
// their fixture in step.
//
// Trust boundary: every route that calls this module is admin-scoped. The
// workspace comes from the bearer token (`ctx.workspaceId`), never the body:
// a record or attempt naming another workspace is refused before any read or
// write, and every query filters by the token's workspace (AGENTS.md).
//
// No link alone grants ownership: a verification record verifies an owner only
// when its method is one of the frozen two. A preview link, visit, session or
// portal is not on that list; the pure rules refuse it and authorizeClaim
// refuses whoever arrives holding one.
//
// No send path exists here. The email challenge is prepared as data for an
// operator's manual send (ADR 0004); the clear code is never stored, only its
// per-challenge digest. Nothing in this module can send, charge or publish.

import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  OWNER_REF_PATTERN,
  authorizeClaim,
  recordOwnerVerification as validateOwnerVerification,
} from '../../../../src/claim/owner-verification-rules.mjs';
import { transaction } from '../store/db.mjs';
import { ensureOwnerClaimSchema } from './schema.mjs';
import {
  CHALLENGE_TABLE,
  CLAIM_TABLE,
  VERIFICATION_TABLE,
} from './tables.mjs';

export { CHALLENGE_TABLE, CLAIM_TABLE, VERIFICATION_TABLE };

// The platform mechanics of the email challenge (contract open point 1). These
// are rehearsal/runtime choices, deliberately documented rather than invented
// silently: a 15-minute single-use code, six decimal digits, five attempts.
// The clear code exists only in the prepared message; at rest only the digest.
export const CHALLENGE_TTL_SECONDS = 15 * 60;
export const CHALLENGE_MAX_ATTEMPTS = 5;
export const CHALLENGE_CODE_PATTERN = /^\d{6}$/;
export const CHALLENGE_ID_PATTERN = /^chl_[0-9a-f]{20}$/;

// The claim record's owner-facing lifetime is at most 24 h (records §3); a
// fresh authorization starts at the handoff lifecycle's `minted` state.
export const CLAIM_LIFETIME_SECONDS = 24 * 60 * 60;
export const CLAIM_TIERS = Object.freeze(['free', 'guided', 'done_for_you']);
export const CLAIM_DEFAULT_TIER = 'free';
export const CLAIM_ID_PATTERN = /^claim_[0-9a-f]{20}$/;
export const BUNDLE_SHA256_PATTERN = /^[0-9a-f]{64}$/;

// The pure rules' stable refusal vocabulary mapped onto the declared HTTP
// refusal set. A contract change re-freezes the rules and this table together.
const VERIFICATION_STATUS = Object.freeze({
  verification_record_malformed: 422,
  verification_record_overprivileged: 422,
  verification_method_unknown: 422,
  verification_channel_unknown: 422,
  manual_review_without_reviewer: 422,
});

const CLAIM_STATUS = Object.freeze({
  claim_attempt_malformed: 400,
  owner_unverified: 403,
  claim_binding_mismatch: 409,
});

const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

const refused = (status, refusal, extra = {}) => ({ ok: false, status, refusal, ...extra });
const accepted = (status, body) => ({ ok: true, status, body });

function nowIso(ctx) {
  return typeof ctx?.now === 'function' ? ctx.now() : new Date().toISOString();
}

function exactlyOne(body, field, refusal, status) {
  if (!isPlainObject(body)) return refused(status, refusal);
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== field) return refused(status, refusal);
  return { ok: true, value: body[field] };
}

function allowOnly(value, fields, refusal, status) {
  if (!isPlainObject(value)) return refused(status, refusal);
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) return refused(status, refusal);
  }
  return { ok: true };
}

// A lead's authorized public business channel: the public contact contract
// says public_email is usable only when contact_verified is a recorded human
// judgment. No verified email means no authorized channel to verify control
// of — fail closed, exactly as the boundary intends.
function leadChannel(db, workspaceId, leadRef) {
  if (!isNonEmptyString(leadRef)) return refused(422, 'verification_record_malformed');
  const lead = db.prepare(
    'SELECT business_name, public_email, contact_verified FROM lead WHERE workspace_id = ? AND lead_id = ?',
  ).get(workspaceId, leadRef);
  if (!lead) return refused(422, 'verification_record_malformed');
  if (!isNonEmptyString(lead.public_email) || lead.contact_verified !== 'yes') {
    return refused(422, 'verification_channel_unknown');
  }
  return {
    ok: true,
    channel: {
      businessName: lead.business_name,
      publicEmail: lead.public_email,
      channelKind: 'public_email',
    },
  };
}

function verificationRow(db, workspaceId, ownerRef, leadRef) {
  return db.prepare(
    `SELECT * FROM ${VERIFICATION_TABLE} WHERE workspace_id = ? AND owner_ref = ? AND lead_ref = ?`,
  ).get(workspaceId, ownerRef, leadRef);
}

function projectVerification(row) {
  if (!row) return null;
  return {
    schema_version: 1,
    kind: 'owner-verification-record',
    owner_ref: row.owner_ref,
    workspace_id: row.workspace_id,
    lead_ref: row.lead_ref,
    method: row.method,
    channel_kind: row.channel_kind,
    completed_at: row.completed_at,
    ...(row.reviewed_by ? { reviewed_by: row.reviewed_by } : {}),
  };
}

function claimRow(db, workspaceId, claimId) {
  return db.prepare(
    `SELECT * FROM ${CLAIM_TABLE} WHERE workspace_id = ? AND claim_id = ?`,
  ).get(workspaceId, claimId);
}

function projectClaim(row) {
  if (!row) return null;
  return {
    v: 1,
    claim_id: row.claim_id,
    workspace_id: row.workspace_id,
    lead_ref: row.lead_ref,
    owner_ref: row.owner_ref,
    tier: row.tier,
    artifact_id: row.artifact_id,
    bundle_sha256: row.bundle_sha256,
    iat: row.iat,
    exp: row.exp,
    state: row.state,
  };
}

function projectChallenge(row, nowMs) {
  return {
    challenge_id: row.challenge_id,
    owner_ref: row.owner_ref,
    lead_ref: row.lead_ref,
    channel_kind: row.channel_kind,
    state: row.state,
    issued_at: row.issued_at,
    expires_at: new Date(row.expires_at_ms).toISOString(),
    attempts_allowed: row.attempts_allowed,
    attempts_remaining: Math.max(0, row.attempts_allowed - row.attempts_used),
    expired: nowMs >= row.expires_at_ms,
  };
}

/** The verification log reader (other M4 slices may reuse it). */
export function listVerificationRecords(db, workspaceId, leadRef = null) {
  const rows = leadRef
    ? db.prepare(`SELECT * FROM ${VERIFICATION_TABLE} WHERE workspace_id = ? AND lead_ref = ? ORDER BY rowid`).all(workspaceId, leadRef)
    : db.prepare(`SELECT * FROM ${VERIFICATION_TABLE} WHERE workspace_id = ? ORDER BY rowid`).all(workspaceId);
  return rows.map(projectVerification);
}

/** The claim log reader the order and lifecycle slices consume. */
export function listClaimRecords(db, workspaceId, { claimId = null } = {}) {
  const rows = claimId
    ? db.prepare(`SELECT * FROM ${CLAIM_TABLE} WHERE workspace_id = ? AND claim_id = ?`).all(workspaceId, claimId)
    : db.prepare(`SELECT * FROM ${CLAIM_TABLE} WHERE workspace_id = ? ORDER BY rowid`).all(workspaceId);
  return rows.map(projectClaim);
}

export function getClaimRecord(db, workspaceId, claimId) {
  return projectClaim(claimRow(db, workspaceId, claimId));
}

/** One claim's challenges, for operator display and the feature tests. */
export function listChallenges(db, workspaceId, ownerRef = null) {
  const rows = ownerRef
    ? db.prepare(`SELECT * FROM ${CHALLENGE_TABLE} WHERE workspace_id = ? AND owner_ref = ? ORDER BY rowid`).all(workspaceId, ownerRef)
    : db.prepare(`SELECT * FROM ${CHALLENGE_TABLE} WHERE workspace_id = ? ORDER BY rowid`).all(workspaceId);
  const at = Date.now();
  return rows.map((row) => projectChallenge(row, at));
}

// --- email challenge -------------------------------------------------------

/**
 * Prepare one single-use email challenge for the lead's verified public
 * business email. Returns the challenge record and the message an operator
 * sends manually; the clear code is never stored and never sent by the system.
 *
 * Body: `{ challenge: { lead_ref } }`. The claimant's durable `owner_ref` is
 * generated here — a link, session or body may never choose it.
 */
export function prepareOwnerChallenge(db, ctx, body, { ttlSeconds = CHALLENGE_TTL_SECONDS, maxAttempts = CHALLENGE_MAX_ATTEMPTS } = {}) {
  const top = exactlyOne(body, 'challenge', 'challenge_malformed', 400);
  if (!top.ok) return top;
  const shape = allowOnly(top.value, ['lead_ref'], 'challenge_malformed', 400);
  if (!shape.ok) return shape;
  const leadRef = top.value.lead_ref;
  if (!isNonEmptyString(leadRef)) return refused(400, 'challenge_malformed');

  const issued = issueOwnerChallenge(db, ctx, leadRef, { ttlSeconds, maxAttempts });
  if (!issued.ok) return issued;
  const { challenge, code, channel, expiresAt } = issued;

  return accepted(201, {
    challenge,
    // Prepared, not sent: ADR 0004's manual-send discipline. The code lives
    // only in this operator response; the database holds its digest.
    prepared_message: {
      schema_version: 1,
      kind: 'owner-verification-challenge-message',
      channel_kind: 'public_email',
      to: channel.publicEmail,
      subject: `Verification code for ${channel.businessName}`,
      body: `Your single-use verification code is ${code}. It expires at ${expiresAt}. `
        + 'Enter it in the claim window to verify control of this business email. '
        + 'If you did not request it, ignore this message. No link or attachment is required.',
      expires_at: expiresAt,
    },
  });
}

/**
 * Issue one single-use challenge for `leadRef` and return the clear code with
 * it, for a caller that composes its own operator message (the claim invite).
 * Shared by `prepareOwnerChallenge`; the store keeps only the code's digest,
 * and nothing here sends.
 */
export function issueOwnerChallenge(db, ctx, leadRef, { ttlSeconds = CHALLENGE_TTL_SECONDS, maxAttempts = CHALLENGE_MAX_ATTEMPTS } = {}) {
  const channel = leadChannel(db, ctx.workspaceId, leadRef);
  if (!channel.ok) return channel;

  const ownerRef = `ovr_${randomBytes(10).toString('hex')}`;
  const challengeId = `chl_${randomBytes(10).toString('hex')}`;
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const issuedAt = nowIso(ctx);
  const issuedAtMs = Date.parse(issuedAt);
  if (!Number.isFinite(issuedAtMs)) return refused(500, 'challenge_clock_invalid');
  const expiresAtMs = issuedAtMs + ttlSeconds * 1000;
  const codeSha256 = sha256Hex(`${ctx.workspaceId}\u0000${challengeId}\u0000${code}`);

  db.prepare(`
    INSERT INTO ${CHALLENGE_TABLE}
      (workspace_id, challenge_id, owner_ref, lead_ref, channel_kind, code_sha256,
       issued_at, issued_at_ms, expires_at_ms, attempts_allowed, attempts_used,
       state, completed_at, actor)
    VALUES (?, ?, ?, ?, 'public_email', ?, ?, ?, ?, ?, 0, 'issued', NULL, ?)
  `).run(
    ctx.workspaceId, challengeId, ownerRef, leadRef, codeSha256,
    issuedAt, issuedAtMs, expiresAtMs, maxAttempts, ctx.actor ?? '',
  );

  const row = db.prepare(
    `SELECT * FROM ${CHALLENGE_TABLE} WHERE workspace_id = ? AND challenge_id = ?`,
  ).get(ctx.workspaceId, challengeId);

  return {
    ok: true,
    challenge: projectChallenge(row, issuedAtMs),
    code,
    channel: channel.channel,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

/**
 * Complete a challenge with the code from the business's own email. A wrong
 * code spends one attempt; five wrong codes lock the challenge; an expired,
 * used or foreign challenge refuses. Success records the contract's
 * `email_challenge` verification and marks the challenge completed exactly
 * once, in one transaction.
 *
 * Body: `{ completion: { challenge_id, code } }`.
 */
export function completeOwnerChallenge(db, ctx, body) {
  const top = exactlyOne(body, 'completion', 'challenge_malformed', 400);
  if (!top.ok) return top;
  const shape = allowOnly(top.value, ['challenge_id', 'code'], 'challenge_malformed', 400);
  if (!shape.ok) return shape;
  const challengeId = top.value.challenge_id;
  const code = top.value.code;
  if (!isNonEmptyString(challengeId) || !CHALLENGE_ID_PATTERN.test(challengeId) || typeof code !== 'string') {
    return refused(404, 'challenge_not_found');
  }
  const at = nowIso(ctx);
  const nowMs = Date.parse(at);
  if (!Number.isFinite(nowMs)) return refused(500, 'challenge_clock_invalid');

  return transaction(db, () => {
    const row = db.prepare(
      `SELECT * FROM ${CHALLENGE_TABLE} WHERE workspace_id = ? AND challenge_id = ?`,
    ).get(ctx.workspaceId, challengeId);
    if (!row) return refused(404, 'challenge_not_found');
    if (row.state === 'completed') return refused(409, 'challenge_already_used');
    if (row.state === 'locked') return refused(409, 'challenge_locked');
    if (row.state === 'expired' || nowMs >= row.expires_at_ms) {
      db.prepare(
        `UPDATE ${CHALLENGE_TABLE} SET state = 'expired' WHERE workspace_id = ? AND challenge_id = ?`,
      ).run(ctx.workspaceId, challengeId);
      return refused(410, 'challenge_expired');
    }

    // The authorized channel is re-read at completion, not trusted from
    // issuance: a withdrawn contact_verified judgment closes the path too.
    const channel = leadChannel(db, ctx.workspaceId, row.lead_ref);
    if (!channel.ok) return channel;

    const presented = sha256Hex(`${ctx.workspaceId}\u0000${challengeId}\u0000${code}`);
    const expected = Buffer.from(row.code_sha256, 'hex');
    const actual = Buffer.from(presented, 'hex');
    const matches = expected.byteLength === actual.byteLength && timingSafeEqual(expected, actual);
    if (!matches) {
      const used = row.attempts_used + 1;
      const locked = used >= row.attempts_allowed;
      db.prepare(
        `UPDATE ${CHALLENGE_TABLE} SET attempts_used = ?, state = ? WHERE workspace_id = ? AND challenge_id = ?`,
      ).run(used, locked ? 'locked' : 'issued', ctx.workspaceId, challengeId);
      return refused(
        locked ? 409 : 403,
        locked ? 'challenge_locked' : 'challenge_code_invalid',
        { attempts_remaining: Math.max(0, row.attempts_allowed - used) },
      );
    }

    const record = {
      schema_version: 1,
      kind: 'owner-verification-record',
      owner_ref: row.owner_ref,
      workspace_id: row.workspace_id,
      lead_ref: row.lead_ref,
      method: 'email_challenge',
      channel_kind: 'public_email',
      completed_at: at,
    };
    const verdict = validateOwnerVerification(record);
    if (!verdict.ok) {
      return refused(VERIFICATION_STATUS[verdict.refusal] ?? 422, verdict.refusal);
    }

    const existing = verificationRow(db, ctx.workspaceId, row.owner_ref, row.lead_ref);
    if (!existing) {
      db.prepare(`
        INSERT INTO ${VERIFICATION_TABLE}
          (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at,
           reviewed_by, actor, created_at)
        VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
      `).run(
        ctx.workspaceId, row.owner_ref, row.lead_ref, 'email_challenge',
        'public_email', at, ctx.actor ?? '', at,
      );
    }
    db.prepare(
      `UPDATE ${CHALLENGE_TABLE} SET state = 'completed', completed_at = ? WHERE workspace_id = ? AND challenge_id = ?`,
    ).run(at, ctx.workspaceId, challengeId);
    return accepted(existing ? 200 : 201, {
      verification: projectVerification(existing ?? verificationRow(db, ctx.workspaceId, row.owner_ref, row.lead_ref)),
      idempotent: Boolean(existing),
    });
  });
}

// --- the verification record ----------------------------------------------

/**
 * Record a named manual review — the ambiguous-case path. This is the only
 * method the direct route accepts. An `email_challenge` record is written
 * solely by `completeOwnerChallenge`, after the code, expiry and attempt cap
 * have been checked; a body claiming that method is refused here and writes
 * nothing, so the append-only G5 log can never say the owner proved control
 * of the email when no challenge ran. The review names its human, and that
 * human is the authenticated operator (`reviewed_by === ctx.actor`), never a
 * name typed in on someone else's behalf.
 *
 * The record is append-only and workspace-scoped; a replay of the same
 * (workspace, owner_ref, lead_ref) returns the stored record unchanged.
 *
 * Body: `{ verification }` — exactly the contract record, never the address,
 * code, link, session or message body.
 */
export function recordOwnerVerificationRecord(db, ctx, body) {
  const top = exactlyOne(body, 'verification', 'verification_record_malformed', 422);
  if (!top.ok) return top;
  const verdict = validateOwnerVerification(top.value);
  if (!verdict.ok) return refused(VERIFICATION_STATUS[verdict.refusal] ?? 422, verdict.refusal);
  const record = verdict.record;
  if (record.workspace_id !== ctx.workspaceId) return refused(403, 'workspace_mismatch');
  if (record.method !== 'manual_review') return refused(403, 'verification_requires_challenge');
  if (!isNonEmptyString(ctx.actor) || record.reviewed_by !== ctx.actor) {
    return refused(403, 'reviewer_not_actor');
  }

  // The durable record replays unchanged; a later withdrawal is a claim
  // lifecycle act (open point 2), not a reason to fail an idempotent record
  // read. Only a new record needs a live authorized channel.
  const existing = verificationRow(db, ctx.workspaceId, record.owner_ref, record.lead_ref);
  if (existing) {
    return accepted(200, { verification: projectVerification(existing), idempotent: true });
  }

  const channel = leadChannel(db, ctx.workspaceId, record.lead_ref);
  if (!channel.ok) return channel;

  db.prepare(`
    INSERT OR IGNORE INTO ${VERIFICATION_TABLE}
      (workspace_id, owner_ref, lead_ref, method, channel_kind, completed_at,
       reviewed_by, actor, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.workspace_id, record.owner_ref, record.lead_ref, record.method,
    record.channel_kind, record.completed_at, record.reviewed_by ?? null,
    ctx.actor ?? '', nowIso(ctx),
  );
  return accepted(201, {
    verification: projectVerification(verificationRow(db, ctx.workspaceId, record.owner_ref, record.lead_ref)),
    idempotent: false,
  });
}

// --- idempotent claim binding ---------------------------------------------

function deterministicClaimId(attempt) {
  const seed = [
    attempt.workspace_id,
    attempt.owner_ref,
    attempt.artifact_id,
    attempt.bundle_sha256,
    attempt.lead_ref,
  ].join('\u0000');
  return `claim_${sha256Hex(seed).slice(0, 20)}`;
}

// The artifact store's own address shape (one path segment, never a path).
export const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * Resolve the immutable artifact version server-side from the private
 * artifact root (`<artifactsDir>/<artifact_id>/manifest.json`). The client's
 * artifact id is only a lookup key: the version binds only when the stored
 * manifest names this workspace, this lead and exactly this digest.
 *
 * Refusals: `artifact_not_found` (404) when no root is configured, the id is
 * not a single segment, the manifest is absent or unreadable, or it belongs
 * to another workspace — another tenant's artifact is not disclosed; and
 * `claim_binding_mismatch` (409) when this workspace's manifest names another
 * lead or another digest.
 */
export function resolveArtifactVersion(artifactsDir, workspaceId, attempt) {
  const artifactId = attempt.artifact_id;
  if (!isNonEmptyString(artifactsDir) || typeof artifactId !== 'string' || !ARTIFACT_ID_PATTERN.test(artifactId)) {
    return refused(404, 'artifact_not_found');
  }
  const root = path.resolve(artifactsDir);
  const manifestPath = path.resolve(root, artifactId, 'manifest.json');
  if (!manifestPath.startsWith(`${root}${path.sep}`)) return refused(404, 'artifact_not_found');

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return refused(404, 'artifact_not_found');
  }
  if (!isPlainObject(manifest)
    || manifest.schema_version !== 1
    || manifest.kind !== 'site-bundle-manifest'
    || manifest.artifact_id !== artifactId
    || !BUNDLE_SHA256_PATTERN.test(manifest.bundle_sha256 ?? '')) {
    return refused(404, 'artifact_not_found');
  }
  if (manifest.workspace_id !== workspaceId) return refused(404, 'artifact_not_found');
  if (manifest.lead_ref !== attempt.lead_ref || manifest.bundle_sha256 !== attempt.bundle_sha256) {
    return refused(409, 'claim_binding_mismatch');
  }
  return { ok: true, manifest };
}

function resolveTier(attempt, hooks) {
  if (typeof hooks?.tierChoice !== 'function') return CLAIM_DEFAULT_TIER;
  const value = hooks.tierChoice({
    workspaceId: attempt.workspace_id,
    leadRef: attempt.lead_ref,
    artifactId: attempt.artifact_id,
    bundleSha256: attempt.bundle_sha256,
    ownerRef: attempt.owner_ref,
  });
  if (value === undefined || value === null) return CLAIM_DEFAULT_TIER;
  if (!CLAIM_TIERS.includes(value)) {
    throw new Error(`tierChoice returned an unknown tier: ${String(value)}`);
  }
  return value;
}

/**
 * Decide one claim attempt against this workspace's own verification log and
 * claim log, exactly in the contract's §4 order:
 *
 *   1. shape (five frozen fields, never evidence);
 *   2. `owner_unverified` without a passing record in this workspace;
 *   3. `claim_binding_mismatch` when the record names another lead;
 *   4. `claim_binding_mismatch` when this artifact id already carries a
 *      different immutable digest (tampering, not a version);
 *   5. idempotent replay of the same workspace + claimant + version triple;
 *   6. fresh authorization, recorded at the handoff lifecycle's `minted`.
 *
 * The returned `claim_id` is deterministic on the binding triple, so a replay
 * and every concurrent retry converge on one row even before the claim log is
 * read back. A different immutable version is a different claim; the older one
 * stays addressable for audit.
 *
 * Body: `{ attempt }`. The workspace in the attempt must be the bearer token's
 * workspace; a cross-tenant attempt refuses before any lookup.
 *
 * `hooks.tierChoice({...})` optionally supplies the recorded claim tier from
 * the CTA slice; omitted, the free claim (`free`) is the default.
 * `hooks.artifactsDir` is the private artifact root (`config.artifactsDir`);
 * absent, every attempt refuses `artifact_not_found` — fail closed.
 */
export function authorizeOwnerClaim(db, ctx, body, hooks = {}) {
  const top = exactlyOne(body, 'attempt', 'claim_attempt_malformed', 400);
  if (!top.ok) return top;
  if (!isPlainObject(top.value)) return refused(400, 'claim_attempt_malformed');
  if (isNonEmptyString(top.value.workspace_id) && top.value.workspace_id !== ctx.workspaceId) {
    return refused(403, 'workspace_mismatch');
  }
  // The token's workspace is authoritative; the attempt can never name
  // another tenant, whether it repeats the token's workspace or omits it.
  const attempt = { ...top.value, workspace_id: ctx.workspaceId };

  const ownerRef = isNonEmptyString(attempt.owner_ref) ? attempt.owner_ref : null;
  const artifactId = isNonEmptyString(attempt.artifact_id) ? attempt.artifact_id : null;
  const verifications = ownerRef && OWNER_REF_PATTERN.test(ownerRef)
    ? db.prepare(`SELECT * FROM ${VERIFICATION_TABLE} WHERE workspace_id = ? AND owner_ref = ? ORDER BY rowid`)
      .all(ctx.workspaceId, ownerRef)
      .map(projectVerification)
    : [];
  const claims = artifactId
    ? db.prepare(`SELECT * FROM ${CLAIM_TABLE} WHERE workspace_id = ? AND artifact_id = ? ORDER BY rowid`)
      .all(ctx.workspaceId, artifactId)
      .map(projectClaim)
    : [];

  const verdict = authorizeClaim({ attempt, verifications, claims });
  if (!verdict.ok) {
    return refused(CLAIM_STATUS[verdict.refusal] ?? 422, verdict.refusal);
  }
  // The version is the store's, not the caller's: an unknown artifact,
  // another lead's or tenant's artifact, or a digest the stored manifest does
  // not carry refuses here, before any write. A mistyped digest therefore
  // never reaches the claim log and can never pin the artifact.
  const version = resolveArtifactVersion(hooks?.artifactsDir, ctx.workspaceId, attempt);
  if (!version.ok) return version;
  // §4 step 4 across claimants: the artifact version is immutable for the
  // whole workspace, not only for the caller. The pure rules see the claims
  // they are handed per claimant; a second verified claimant presenting a
  // different digest under the same artifact_id is the same tampering and must
  // not mint a second, contradictory version. `claims` is this workspace's own
  // claim log for this artifact, so the comparison never crosses tenants.
  if (claims.some((claim) => claim.bundle_sha256 !== attempt.bundle_sha256)) {
    return refused(409, 'claim_binding_mismatch');
  }
  if (verdict.idempotent) {
    const claim = claimRow(db, ctx.workspaceId, verdict.claim_id);
    return accepted(200, {
      claim_id: verdict.claim_id,
      idempotent: true,
      claim: projectClaim(claim),
      binding: { ...verdict.binding, idempotent: true, claim_id: verdict.claim_id },
    });
  }

  const claimId = deterministicClaimId(attempt);
  const at = nowIso(ctx);
  const iat = Math.floor(Date.parse(at) / 1000);
  if (!Number.isFinite(iat)) return refused(500, 'claim_clock_invalid');
  const tier = resolveTier(attempt, hooks);

  const inserted = transaction(db, () => db.prepare(`
    INSERT OR IGNORE INTO ${CLAIM_TABLE}
      (workspace_id, claim_id, lead_ref, owner_ref, tier, artifact_id,
       bundle_sha256, iat, exp, state, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'minted', ?)
  `).run(
    attempt.workspace_id, claimId, attempt.lead_ref, attempt.owner_ref, tier,
    attempt.artifact_id, attempt.bundle_sha256, iat, iat + CLAIM_LIFETIME_SECONDS,
    at,
  ).changes);

  const row = claimRow(db, ctx.workspaceId, claimId);
  if (!row) return refused(409, 'claim_binding_mismatch');
  if (row.owner_ref !== attempt.owner_ref
    || row.lead_ref !== attempt.lead_ref
    || row.artifact_id !== attempt.artifact_id
    || row.bundle_sha256 !== attempt.bundle_sha256) {
    return refused(409, 'claim_binding_mismatch');
  }

  const idempotent = Number(inserted) === 0;
  return accepted(idempotent ? 200 : 201, {
    claim_id: claimId,
    idempotent,
    claim: projectClaim(row),
    binding: { ...verdict.binding, idempotent, claim_id: claimId },
  });
}

export { ensureOwnerClaimSchema };
