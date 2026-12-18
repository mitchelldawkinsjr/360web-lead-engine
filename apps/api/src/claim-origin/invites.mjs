// Claim invites and the claim origin's server-to-server calls (M4 wiring).
//
// The owner-claim journey the origin-separation contract (§1, §5, §6) leaves
// to the platform, built over the existing M4 slices without restating them:
//
//   1. An operator creates an invite for one lead and one approved artifact
//      version (`POST /v1/claims/invites`, admin). The API issues the owner
//      challenge for the lead's verified public email and an opaque entry
//      token, and returns ONE prepared email with the claim link and the code.
//      Nothing is sent: the operator sends it by hand (ADR 0004).
//   2. The owner opens the link on the claim origin. The claim origin, under
//      its own `claim` service token, resolves the entry and completes the
//      challenge with the code the owner types. Success records the
//      `email_challenge` verification and authorizes the claim (idempotent
//      binding) in the existing owner slice; the claim origin receives the
//      binding it needs to open an owner-claim session, and nothing else.
//   3. Every later call names the claim and its `owner_ref`. The API derives
//      the lead and artifact from the stored claim, never from the caller.
//
// The link alone grants nothing (owner verification §3): the code proves
// control of the business inbox, and the claim exists only after the
// verification record does. The workspace comes from the bearer token.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  authorizeOwnerClaim,
  completeOwnerChallenge,
  getClaimRecord,
  issueOwnerChallenge,
  resolveArtifactVersion,
  CHALLENGE_MAX_ATTEMPTS,
} from '../implement-owner/owner-verification.mjs';
import { claimLifetimePassed } from '../implement-direct/routes.mjs';
import { CLAIM_INVITE_TABLE, ensureClaimInviteSchema } from './schema.mjs';

export const INVITE_TTL_SECONDS = 7 * 24 * 60 * 60;
export const ENTRY_TOKEN_PATTERN = /^cle_[A-Za-z0-9_-]{43}$/;
export const ENTRY_PATH_PREFIX = '/c/';
const OWNER_REF_PATTERN = /^ovr_[0-9a-f]{20}$/;
const CLAIM_ID_PATTERN = /^claim_[0-9a-f]{20}$/;
const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');
const refuse = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
const fromResult = (result) => (result.ok
  ? { status: result.status, body: result.body }
  : (() => {
    const { ok: _ok, status, refusal, ...extra } = result;
    return { status, body: { error: refusal, ...extra } };
  })());

function nowIso(ctx) {
  return typeof ctx?.now === 'function' ? ctx.now() : new Date().toISOString();
}

function onlyFields(value, fields) {
  return isPlainObject(value) && Object.keys(value).every((key) => fields.includes(key));
}

function sameString(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

// The stored manifest's digest for this workspace's artifact, read the same
// way the claim binding reads it; the binding check then runs through
// resolveArtifactVersion so there is one manifest gate, not two.
function readBundleDigest(artifactsDir, workspaceId, leadRef, artifactId) {
  if (!isNonEmptyString(artifactsDir) || !ARTIFACT_ID_PATTERN.test(artifactId)) return null;
  const root = path.resolve(artifactsDir);
  const file = path.resolve(root, artifactId, 'manifest.json');
  if (!file.startsWith(`${root}${path.sep}`)) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  const verdict = resolveArtifactVersion(artifactsDir, workspaceId, {
    artifact_id: artifactId,
    lead_ref: leadRef,
    bundle_sha256: manifest?.bundle_sha256,
  });
  return verdict.ok ? verdict.manifest.bundle_sha256 : null;
}

function businessName(db, workspaceId, leadRef) {
  const row = db.prepare('SELECT business_name FROM lead WHERE workspace_id = ? AND lead_id = ?')
    .get(workspaceId, leadRef);
  return row?.business_name ?? '';
}

function inviteByToken(db, workspaceId, token) {
  if (typeof token !== 'string' || !ENTRY_TOKEN_PATTERN.test(token)) return null;
  return db.prepare(`SELECT * FROM ${CLAIM_INVITE_TABLE} WHERE workspace_id = ? AND token_sha256 = ?`)
    .get(workspaceId, sha256Hex(token)) ?? null;
}

function liveInvite(row, ctx) {
  if (!row) return refuse(404, 'entry_not_found');
  if (row.state === 'used') return refuse(409, 'entry_already_used');
  const nowMs = Date.parse(nowIso(ctx));
  if (!Number.isFinite(nowMs) || nowMs >= row.expires_at_ms) return refuse(410, 'entry_expired');
  return null;
}

/**
 * Build the invite and claim-origin service. `ctaService` is the CTA slice's
 * own service (shared, so the claim origin records choices in the same log);
 * `artifactEligible(workspaceId, leadRef, artifactId)` answers whether G3
 * left this version outreach-eligible (approved and QA-passed).
 */
export function createClaimOriginService({ db, config = {}, ctaService, artifactEligible, tierChoice, now = () => new Date().toISOString() } = {}) {
  if (!db) throw new Error('createClaimOriginService needs the live SQLite store');
  if (!ctaService) throw new Error('createClaimOriginService needs the claim CTA service');
  ensureClaimInviteSchema(db);
  const artifactsDir = config.artifactsDir ?? config.artifactRoot ?? null;
  const claimOrigin = config.claimOrigin ?? null;
  const inviteTtl = config.claimInviteTtlSeconds ?? INVITE_TTL_SECONDS;
  const maxAttempts = config.ownerVerification?.maxAttempts ?? CHALLENGE_MAX_ATTEMPTS;
  const hooks = { tierChoice, artifactsDir };

  /** POST /v1/claims/invites — admin. Body `{ invite: { lead_ref, artifact_id } }`. */
  function createInvite(ctx, body) {
    if (!onlyFields(body, ['invite']) || !onlyFields(body.invite, ['lead_ref', 'artifact_id'])) {
      return refuse(400, 'invite_malformed');
    }
    const { lead_ref: leadRef, artifact_id: artifactId } = body.invite;
    if (!isNonEmptyString(leadRef) || !isNonEmptyString(artifactId)) return refuse(400, 'invite_malformed');
    if (!claimOrigin) return refuse(503, 'claim_origin_unconfigured');
    const digest = readBundleDigest(artifactsDir, ctx.workspaceId, leadRef, artifactId);
    if (!digest) return refuse(404, 'artifact_not_found');
    if (typeof artifactEligible === 'function' && artifactEligible(ctx.workspaceId, leadRef, artifactId) !== true) {
      return refuse(409, 'artifact_not_approved');
    }

    const issued = issueOwnerChallenge(db, ctx, leadRef, { ttlSeconds: inviteTtl, maxAttempts });
    if (!issued.ok) return fromResult(issued);

    const token = `cle_${randomBytes(32).toString('base64url')}`;
    const inviteId = `inv_${randomBytes(10).toString('hex')}`;
    const issuedAt = nowIso(ctx);
    db.prepare(`
      INSERT INTO ${CLAIM_INVITE_TABLE}
        (workspace_id, invite_id, token_sha256, lead_ref, artifact_id, bundle_sha256,
         challenge_id, issued_at, expires_at_ms, state, claim_id, used_at, actor)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', NULL, NULL, ?)
    `).run(
      ctx.workspaceId, inviteId, sha256Hex(token), leadRef, artifactId, digest,
      issued.challenge.challenge_id, issuedAt, Date.parse(issued.expiresAt), ctx.actor ?? '',
    );

    const link = new URL(`${ENTRY_PATH_PREFIX}${token}`, claimOrigin).href;
    const name = issued.channel.businessName;
    const until = issued.expiresAt.slice(0, 10);
    return {
      status: 201,
      body: {
        invite: {
          invite_id: inviteId,
          lead_ref: leadRef,
          artifact_id: artifactId,
          bundle_sha256: digest,
          challenge_id: issued.challenge.challenge_id,
          expires_at: issued.expiresAt,
        },
        // Prepared, not sent (ADR 0004): the operator reviews and sends it from
        // the business mailbox by hand. The link and the code exist only here.
        prepared_message: {
          schema_version: 1,
          kind: 'claim-invite-message',
          channel_kind: 'public_email',
          to: issued.channel.publicEmail,
          subject: `Your website for ${name} is ready to claim`,
          body: [
            'Hi,',
            '',
            `The website we made for ${name} is ready for you to claim. Open this link:`,
            link,
            '',
            `When the page asks for a code, enter ${issued.code}.`,
            `The link and the code work until ${until}. The free claim costs nothing and needs no call.`,
            '',
            'If you did not expect this email, you can ignore it.',
          ].join('\n'),
          expires_at: issued.expiresAt,
        },
      },
    };
  }

  /** POST /v1/claim-origin/entries/resolve — claim. Body `{ entry_token }`. */
  function resolveEntry(ctx, body) {
    if (!onlyFields(body, ['entry_token'])) return refuse(400, 'entry_request_malformed');
    const row = inviteByToken(db, ctx.workspaceId, body.entry_token);
    const dead = liveInvite(row, ctx);
    if (dead) return dead;
    return {
      status: 200,
      body: {
        entry: {
          business_name: businessName(db, ctx.workspaceId, row.lead_ref),
          expires_at: new Date(row.expires_at_ms).toISOString(),
        },
      },
    };
  }

  /**
   * POST /v1/claim-origin/entries/complete — claim. Body `{ entry_token, code }`.
   * A wrong code spends one challenge attempt; the right one records the
   * verification, authorizes the claim and closes the invite.
   */
  function completeEntry(ctx, body) {
    if (!onlyFields(body, ['entry_token', 'code']) || typeof body.code !== 'string') {
      return refuse(400, 'entry_request_malformed');
    }
    const row = inviteByToken(db, ctx.workspaceId, body.entry_token);
    const dead = liveInvite(row, ctx);
    if (dead) return dead;

    const completed = completeOwnerChallenge(db, ctx, {
      completion: { challenge_id: row.challenge_id, code: body.code.trim() },
    });
    if (!completed.ok) return fromResult(completed);
    const ownerRef = completed.body.verification.owner_ref;

    const authorized = authorizeOwnerClaim(db, ctx, {
      attempt: {
        lead_ref: row.lead_ref,
        artifact_id: row.artifact_id,
        bundle_sha256: row.bundle_sha256,
        owner_ref: ownerRef,
      },
    }, hooks);
    if (!authorized.ok) return fromResult(authorized);
    const claim = authorized.body.claim;

    db.prepare(`
      UPDATE ${CLAIM_INVITE_TABLE} SET state = 'used', claim_id = ?, used_at = ?
      WHERE workspace_id = ? AND invite_id = ?
    `).run(claim.claim_id, nowIso(ctx), ctx.workspaceId, row.invite_id);

    return {
      status: 200,
      body: {
        grant: {
          workspace_id: ctx.workspaceId,
          claim_id: claim.claim_id,
          owner_ref: claim.owner_ref,
          lead_ref: claim.lead_ref,
          artifact_id: claim.artifact_id,
          bundle_sha256: claim.bundle_sha256,
          exp: claim.exp,
          business_name: businessName(db, ctx.workspaceId, claim.lead_ref),
        },
      },
    };
  }

  // The claim a claim-origin call names, held by its owner_ref and still live.
  function heldClaim(ctx, claimId, ownerRef) {
    if (typeof claimId !== 'string' || !CLAIM_ID_PATTERN.test(claimId)
      || typeof ownerRef !== 'string' || !OWNER_REF_PATTERN.test(ownerRef)) {
      return { refusal: refuse(403, 'claim_unauthorized') };
    }
    const claim = getClaimRecord(db, ctx.workspaceId, claimId);
    if (!claim || !sameString(claim.owner_ref, ownerRef)) return { refusal: refuse(403, 'claim_unauthorized') };
    if (claim.state === 'revoked') return { refusal: refuse(410, 'claim_revoked') };
    const nowSec = Math.floor(Date.parse(nowIso(ctx)) / 1000);
    if (claimLifetimePassed(claim, nowSec)) return { refusal: refuse(410, 'claim_expired') };
    return { claim };
  }

  /** GET /v1/claim-origin/cta?claim_id=&owner_ref= — claim. */
  function readCta(ctx, params) {
    const keys = [...params.keys()];
    if (keys.length !== 2 || !keys.includes('claim_id') || !keys.includes('owner_ref')) {
      return refuse(400, 'cta_request_malformed');
    }
    const held = heldClaim(ctx, params.get('claim_id'), params.get('owner_ref'));
    if (held.refusal) return held.refusal;
    const result = ctaService.readCta(ctx, new URLSearchParams({
      lead_ref: held.claim.lead_ref,
      artifact_id: held.claim.artifact_id,
    }));
    if (result.status === 200 && result.body.cta.bundle_sha256 !== held.claim.bundle_sha256) {
      return refuse(409, 'artifact_version_mismatch');
    }
    return result;
  }

  /** POST /v1/claim-origin/tier-choice — claim. Body `{ claim_id, owner_ref, choice }`. */
  function recordTierChoice(ctx, body) {
    if (!onlyFields(body, ['claim_id', 'owner_ref', 'choice']) || !isPlainObject(body.choice)) {
      return refuse(400, 'tier_choice_malformed');
    }
    const held = heldClaim(ctx, body.claim_id, body.owner_ref);
    if (held.refusal) return held.refusal;
    if (body.choice.lead_ref !== held.claim.lead_ref) return refuse(403, 'claim_unauthorized');
    return ctaService.recordTierChoice(ctx, { choice: body.choice });
  }

  /** POST /v1/claim-origin/assistance — claim. Body `{ claim_id, owner_ref, assistance }`. */
  function recordAssistance(ctx, body) {
    if (!onlyFields(body, ['claim_id', 'owner_ref', 'assistance']) || !isPlainObject(body.assistance)) {
      return refuse(400, 'assistance_request_malformed');
    }
    const held = heldClaim(ctx, body.claim_id, body.owner_ref);
    if (held.refusal) return held.refusal;
    if (body.assistance.lead_ref !== held.claim.lead_ref || body.assistance.claim_ref !== held.claim.claim_id) {
      return refuse(403, 'claim_unauthorized');
    }
    return ctaService.recordAssistance(ctx, { assistance: body.assistance });
  }

  return { createInvite, resolveEntry, completeEntry, readCta, recordTierChoice, recordAssistance };
}
