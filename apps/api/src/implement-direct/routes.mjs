// HTTP surface of the direct authorized ZIP download (M4, third bullet).
//
// docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md §1–§5:
//
//   GET /v1/claims/{claim_id}/download   the rights/license notice + optional
//                                        Launch & Own offer (JSON)
//   GET /v1/claims/{claim_id}/zip        the exact bound `bundle.zip` bytes
//
// Both routes are authenticated operator/claim-origin reads: the bearer
// token's workspace is the only tenancy input, and the workspace is never
// taken from the path, query or body. The download request is binding only —
// `owner_ref`, `artifact_id`, `bundle_sha256` in the query, with the claim id
// in the path and the workspace from the token. An invented query field (a
// URL, a session id, an account hint, a price) refuses by shape before it can
// imply authorization.
//
// The byte response is written here rather than through the scaffold's JSON
// `scoped` helper, because the artifact is a plain `application/zip` and never
// a JSON envelope. Registration needs only the live router and store; the
// wiring stream adds one call in `createApp`. Authentication mirrors the
// scaffold edge's bearer contract (the same one the funnel view uses) so the
// route behaves identically before and after the wiring lands.
//
// The route paths are the M4 acceptance surface's declared shape. The
// scaffold router matches exact paths only, so registration installs a narrow
// parameter matcher for these two patterns; exact routes elsewhere keep their
// existing behavior.

import { createHash, timingSafeEqual } from 'node:crypto';

import { authorizeDownload } from '../../../../src/claim/direct-download-rules.mjs';
import { createClaimReader } from './claims.mjs';
import { DEFAULT_RIGHTS_STATEMENT, projectDownloadStep, resolveHandoffMode } from './notice.mjs';
import { readBoundArtifact } from './storage.mjs';

export const DIRECT_DOWNLOAD_PATHS = Object.freeze({
  notice: '/v1/claims/:claim_id/download',
  zip: '/v1/claims/:claim_id/zip',
});

export const DIRECT_DOWNLOAD_ROUTES = Object.freeze([
  Object.freeze({ method: 'GET', path: DIRECT_DOWNLOAD_PATHS.notice, scope: 'admin', response: 'application/json' }),
  Object.freeze({ method: 'GET', path: DIRECT_DOWNLOAD_PATHS.zip, scope: 'admin', response: 'application/zip' }),
]);

const CLAIM_PATH = /^\/v1\/claims\/([^/]+)\/(download|zip)$/;
const CLAIM_ID_PATTERN = /^claim_[0-9a-f]{20}$/;
const QUERY_FIELDS = Object.freeze(['owner_ref', 'artifact_id', 'bundle_sha256']);

const REFUSAL_STATUS = Object.freeze({
  download_request_malformed: 422,
  claim_unauthorized: 403,
  claim_revoked: 410,
  claim_expired: 410,
  artifact_version_mismatch: 409,
  bundle_unavailable: 404,
  bundle_mismatch: 409,
  rights_notice_malformed: 422,
  rights_notice_overprivileged: 422,
  rights_undisclosed: 422,
  license_undisclosed: 422,
  lock_in_undisclosed: 422,
  handoff_offer_malformed: 422,
  handoff_offer_required: 409,
  handoff_fallback_missing: 500,
});

const sha256 = (value) => createHash('sha256').update(value).digest();

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function sendZip(res, bytes, claim, bundleZipSha256) {
  res.writeHead(200, {
    'content-type': 'application/zip',
    'content-length': bytes.byteLength,
    'content-disposition': `attachment; filename="${claim.claim_id}.zip"`,
    'cache-control': 'no-store',
    'x-claim-artifact-id': claim.artifact_id,
    'x-claim-bundle-sha256': claim.bundle_sha256,
    'x-claim-bundle-zip-sha256': bundleZipSha256,
  });
  res.end(bytes);
}

function authenticate(tokens, req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match) return null;
  const presented = sha256(match[1]);
  for (const token of Array.isArray(tokens) ? tokens : []) {
    if (typeof token?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(token.sha256)) continue;
    const configured = Buffer.from(token.sha256, 'hex');
    if (configured.length === presented.length && timingSafeEqual(configured, presented)) return token;
  }
  return null;
}

function refuse(res, refusal) {
  sendJson(res, REFUSAL_STATUS[refusal] ?? 422, { error: refusal, refusal });
}

function strictQuery(url, allowed) {
  for (const key of url.searchParams.keys()) {
    if (!allowed.includes(key)) return null;
  }
  const out = {};
  for (const key of allowed) {
    const values = url.searchParams.getAll(key);
    if (values.length !== 1) return null;
    out[key] = values[0];
  }
  return out;
}

function claimIdFromPath(pathname) {
  const match = CLAIM_PATH.exec(pathname);
  if (!match) return null;
  try {
    const claimId = decodeURIComponent(match[1]);
    return CLAIM_ID_PATTERN.test(claimId) ? { claimId, operation: match[2] } : null;
  } catch {
    return null;
  }
}

// Handoff §5 / direct-download open point 3: the pre-exchange live states
// carry their own clock. A record still `minted` or `presented` whose `exp`
// (integer epoch seconds, exclusive) is not an integer greater than now is
// expired whatever its state row says — the same rule as
// src/claim/claim-exchange-rules.mjs. A lifetime that cannot be read, or a
// clock that cannot be read, is not a live one. The later states already
// crossed before their lifetime could pass and stay downloadable.
export const CLOCKED_CLAIM_STATES = Object.freeze(['minted', 'presented']);

function nowSeconds(now) {
  const value = now();
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function claimLifetimePassed(claim, nowSec) {
  if (!CLOCKED_CLAIM_STATES.includes(claim?.state)) return false;
  if (!Number.isInteger(nowSec)) return true;
  return !Number.isInteger(claim.exp) || claim.exp <= nowSec;
}

function findClaim(claims, workspaceId, claimId) {
  const records = claims(workspaceId, claimId);
  if (!Array.isArray(records)) return null;
  return records.find((claim) => claim
    && claim.claim_id === claimId
    && claim.workspace_id === workspaceId) ?? null;
}

/**
 * The route handler. Kept exported so the wiring stream can mount the same
 * behavior behind whatever edge adapter it lands, without re-implementing the
 * gate. `claims(workspaceId, claimId)` defaults to the workspace's own claim
 * log; a claim store with a different shape may inject its resolver.
 * `now` is the same clock `createApp` takes (ISO string or epoch ms); it
 * decides whether a minted/presented claim's `exp` has passed.
 */
export function createDirectDownloadHandler({ db, config = {}, claims, now = () => new Date().toISOString() } = {}) {
  if (typeof now !== 'function') throw new Error('createDirectDownloadHandler needs a now() clock');
  if (!db && typeof claims !== 'function') {
    throw new Error('createDirectDownloadHandler needs the live SQLite store or a claims resolver');
  }
  const claimSource = typeof claims === 'function' ? claims : createClaimReader(db);
  const tokens = config.tokens ?? [];
  const artifactRoot = config.artifactsDir ?? config.artifactRoot ?? null;
  const statement = config.rightsNoticeStatement ?? DEFAULT_RIGHTS_STATEMENT;
  const handoffMode = resolveHandoffMode(config);

  return async (req, res, url) => {
    const token = authenticate(tokens, req);
    if (!token) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    // The operator reaches both steps; the claim origin's `claim` service
    // identity reaches only the claim-bound ZIP, which re-checks the owner_ref
    // binding below, so it can hand the owner their files and nothing else.
    if (token.scope !== 'admin' && token.scope !== 'claim') {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }

    const parsed = claimIdFromPath(url.pathname);
    if (!parsed) {
      refuse(res, 'download_request_malformed');
      return;
    }
    if (token.scope === 'claim' && parsed.operation !== 'zip') {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }
    if (parsed.operation === 'download') {
      const query = strictQuery(url, []);
      if (query === null) {
        refuse(res, 'download_request_malformed');
        return;
      }
      const claim = findClaim(claimSource, token.workspace_id, parsed.claimId);
      if (!claim) {
        refuse(res, 'claim_unauthorized');
        return;
      }
      if (claimLifetimePassed(claim, nowSeconds(now))) {
        refuse(res, 'claim_expired');
        return;
      }
      const projected = projectDownloadStep(claim, { statement, mode: handoffMode });
      if (!projected.ok) {
        refuse(res, projected.refusal);
        return;
      }
      sendJson(res, 200, { notice: projected.notice, offer: projected.offer });
      return;
    }

    const query = strictQuery(url, QUERY_FIELDS);
    if (query === null) {
      refuse(res, 'download_request_malformed');
      return;
    }
    const request = {
      workspace_id: token.workspace_id,
      owner_ref: query.owner_ref,
      claim_id: parsed.claimId,
      artifact_id: query.artifact_id,
      bundle_sha256: query.bundle_sha256,
    };
    const records = claimSource(token.workspace_id, parsed.claimId);
    const verdict = authorizeDownload({ request, claims: Array.isArray(records) ? records : [] });
    if (!verdict.ok) {
      refuse(res, verdict.refusal);
      return;
    }
    // The binding gate passed; now the bound record's own lifetime, checked
    // before any artifact read so an expired claim never touches storage.
    const bound = findClaim(() => records, token.workspace_id, parsed.claimId);
    if (!bound || claimLifetimePassed(bound, nowSeconds(now))) {
      refuse(res, 'claim_expired');
      return;
    }

    const artifact = readBoundArtifact({
      artifactsDir: artifactRoot,
      workspaceId: token.workspace_id,
      claim: verdict.delivery,
    });
    if (!artifact.ok) {
      refuse(res, artifact.refusal);
      return;
    }
    sendZip(res, artifact.bytes, verdict.delivery, artifact.bundleZipSha256);
  };
}

const installed = new WeakSet();

function matchPattern(pattern, pathname) {
  if (!pattern.includes(':')) return pattern === pathname;
  const patternParts = pattern.split('/');
  const pathParts = pathname.split('/');
  if (patternParts.length !== pathParts.length) return false;
  return patternParts.every((part, index) => (
    part.startsWith(':') ? pathParts[index] !== undefined && pathParts[index] !== '' : part === pathParts[index]
  ));
}

/**
 * The scaffold router matches exact paths only. Add the two parameterized M4
 * claim routes by extending this router's own finder: exact routes keep their
 * existing order and behavior, and only the registered `:claim_id` patterns
 * gain parameter matching. No shared router file changes.
 */
function installClaimRouteMatcher(router) {
  if (installed.has(router) || typeof router.find !== 'function') return;
  const originalFind = router.find.bind(router);
  router.find = (method, pathname) => {
    for (const route of router.routes) {
      if (route.method !== method) continue;
      if (!matchPattern(route.path, pathname)) continue;
      return route;
    }
    return originalFind(method, pathname);
  };
  installed.add(router);
}

/**
 * Register the two direct-download routes on the live router.
 * `db` is the API's SQLite store; `config` carries `tokens`, the private
 * artifact root and the optional handoff-mode/statement knobs. `claims` may
 * inject the claim log reader the wiring stream owns. `now` should be the
 * same clock passed to `createApp`.
 */
export function registerDirectDownloadRoutes({ router, db, config = {}, claims, now } = {}) {
  if (!router || typeof router.add !== 'function' || typeof router.find !== 'function') {
    throw new Error('registerDirectDownloadRoutes needs the scaffold router');
  }
  if (!db && typeof claims !== 'function') {
    throw new Error('registerDirectDownloadRoutes needs the live SQLite store or a claims resolver');
  }

  const handler = createDirectDownloadHandler({ db, config, claims, ...(now ? { now } : {}) });
  router.add('GET', DIRECT_DOWNLOAD_PATHS.notice, handler);
  router.add('GET', DIRECT_DOWNLOAD_PATHS.zip, handler);
  installClaimRouteMatcher(router);

  return { paths: DIRECT_DOWNLOAD_PATHS, routes: DIRECT_DOWNLOAD_ROUTES };
}
