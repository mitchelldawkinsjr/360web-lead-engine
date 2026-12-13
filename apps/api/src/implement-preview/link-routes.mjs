// Preview link issuance over the authenticated API edge (M3, first bullet;
// docs/contracts/PREVIEW-LINKS-AND-SAFETY.md §1/§3).
//
// The preview-links rules own token shape, opacity, expiry, the one-live-link
// guard and the eligible-version gate. This module supplies the two runtime
// inputs the pure rules cannot: a CSPRNG token and the pinned version's
// current approval/QA state. It then records the durable link record, the
// attribution row the activity stream resolves, and — on an explicit
// supersession — an append-only revocation of the link it replaces.
//
// The cleartext token exists only in the response URL. The store receives its
// SHA-256; nothing here ever logs or returns it twice.
//
//   POST /v1/preview-links   admin   { lead_id, artifact_id, supersedes? }
//
// `supersedes` is the live link's token_sha256, exactly the contract §3
// reissue shape. The route never chooses a token a caller names and never
// accepts a caller-supplied version judgment: `config.previewLinkVersion` (a
// deployment/per-test seam) or the configured artifact directory supplies the
// stored version state.

import { randomBytes } from 'node:crypto';

import { DEFAULT_TTL_DAYS, TOKEN_PATTERN, issueLink } from '../../../../src/preview/preview-link-rules.mjs';
import { createArtifactReader } from '../g3-approve/artifact-reader.mjs';
import { createDecisionLog } from '../g3-approve/decision-log.mjs';
import { deriveApproval } from '../g3-approve/service.mjs';
import { createPreviewActivityStore } from './store.mjs';

export const PREVIEW_LINKS_PATH = '/v1/preview-links';
export const PREVIEW_LINK_PREFIX = '/p/';
export const PREVIEW_LINK_TTL_DAYS = DEFAULT_TTL_DAYS;

const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const str = (value) => String(value ?? '').trim();
const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

function defaultVersion({ config = {}, workspaceId, leadId, artifactId }) {
  if (typeof config.artifactsDir !== 'string' || config.artifactsDir.trim() === '') return null;
  const reader = createArtifactReader({ artifactsDir: config.artifactsDir });
  const version = reader?.readVersion(workspaceId, artifactId) ?? null;
  if (!version) return null;
  if (version.generation?.lead_ref && version.generation.lead_ref !== leadId) return null;
  const log = createDecisionLog({ artifactsDir: config.artifactsDir });
  const decisions = log ? log.read(workspaceId, artifactId) : { decisions: [], valid: true };
  const derived = deriveApproval(version, decisions);
  return { approval_state: derived.approval_state, qa_result: derived.qa_result };
}

function versionFor({ config = {}, workspaceId, leadId, artifactId }) {
  if (typeof config.previewLinkVersion === 'function') {
    return config.previewLinkVersion({ workspaceId, leadId, artifactId }) ?? null;
  }
  return defaultVersion({ config, workspaceId, leadId, artifactId });
}

function newToken() {
  return randomBytes(24).toString('base64url');
}

/**
 * Register the issuance route. `add`, `scoped` and `withJson` are the
 * scaffold edge's own helpers, so workspace and actor identity come from the
 * bearer token and never from this body.
 */
export function registerPreviewLinkRoutes({ add, scoped, withJson, db, config = {} } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerPreviewLinkRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerPreviewLinkRoutes needs the live SQLite store');

  const store = createPreviewActivityStore(db);
  const leadInWorkspace = db.prepare(
    'SELECT lead_id, business_name, city FROM lead WHERE workspace_id = ? AND lead_id = ?',
  );

  add('POST', PREVIEW_LINKS_PATH, scoped('admin', withJson((ctx, body) => {
    const leadId = str(body?.lead_id);
    const artifactId = str(body?.artifact_id);
    const supersedes = body?.supersedes === undefined ? null : str(body.supersedes) || null;

    if (!leadId) return fail(422, 'not_found');
    if (!UUID.test(artifactId)) return fail(422, 'invalid_artifact_id');

    const lead = leadInWorkspace.get(ctx.workspaceId, leadId);
    if (!lead) return fail(404, 'not_found');

    const issuedAt = ctx.now();
    const expiresAt = new Date(Date.parse(issuedAt) + PREVIEW_LINK_TTL_DAYS * DAY_MS).toISOString();
    const live = store.liveLink({ workspaceId: ctx.workspaceId, leadId, at: issuedAt });
    const version = versionFor({ config, workspaceId: ctx.workspaceId, leadId, artifactId });

    let issued = null;
    let refusal = 'derived_token';
    // A generated token can only be refused for opacity here. Re-roll rather
    // than weaken the guard; the CSPRNG makes exhaustion vanishingly rare.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const token = newToken();
      if (!TOKEN_PATTERN.test(token)) continue;
      const result = issueLink({
        token,
        identifiers: {
          workspace_id: ctx.workspaceId,
          lead_ref: leadId,
          artifact_id: artifactId,
          business_name: lead.business_name,
          city: lead.city,
        },
        version,
        issued_at: issuedAt,
        expires_at: expiresAt,
        supersedes,
        live_link: live?.token_sha256 ?? null,
      });
      if (result.ok) {
        issued = { token, record: result.record };
        break;
      }
      refusal = result.refusal;
      if (!['derived_token', 'malformed_token'].includes(result.refusal)) break;
    }
    if (!issued) {
      const status = ['live_link_exists', 'unknown_supersedes', 'version_not_eligible'].includes(refusal) ? 409 : 422;
      return fail(status, refusal);
    }

    // The supersession and the new record are one append-only act: the old
    // link dies at the new link's issued_at, and every word of both records
    // survives.
    if (live) {
      store.revokeLinkRecord({
        workspaceId: ctx.workspaceId,
        tokenSha256: live.token_sha256,
        revokedAt: issuedAt,
        revokedBy: 'preview-link-issuance',
        revokeReason: `superseded by ${issued.record.token_sha256}`,
      });
    }
    store.insertLinkRecord(issued.record);
    store.bindLink({ workspaceId: ctx.workspaceId, leadId, token: issued.token, boundAt: issuedAt });

    return {
      status: 200,
      body: {
        url: `${PREVIEW_LINK_PREFIX}${issued.token}`,
        link: issued.record,
        expires_at: issued.record.expires_at,
      },
    };
  })));
}

