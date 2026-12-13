// HTTP surface of the G3 approve / reject / regenerate flow (M2, sixth
// bullet).
//
// docs/contracts/GENERATION-APPROVAL.md defines the decisions and
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §3.3/§5 defines the bytes
// they act on. This module is the one seam the wiring stream registers inside
// `createApp`:
//
//   registerG3ApproveRoutes({ router, config, now });
//
// It installs:
//
//   GET  /v1/artifacts                          list the token workspace's versions
//   GET  /v1/artifacts/{artifact_id}            one version + derived eligibility
//   GET  /v1/artifacts/{artifact_id}/decisions  the append-only decision log
//   POST /v1/artifacts/{artifact_id}/decisions  approve | reject | regenerate | revoke
//   GET  /v1/artifacts/{artifact_id}/files/{p}  operator preview of one stored file
//   GET  /v1/artifacts/{artifact_id}/bundle.zip the exact ZIP, eligible versions only
//
// The workspace and actor always come from the admin bearer token. There is
// no explicit `scoped` argument because two of the routes answer raw bytes,
// not the scaffold's JSON envelope; authentication mirrors the scaffold edge
// (the same pattern `implement-direct` uses) so the behavior is identical
// before and after wiring. The workspace is never read from the path, query
// or body, and another workspace's artifact answers 404 — never a state or
// byte leak.
//
// The scaffold router matches exact paths only. This registration installs a
// narrow matcher for its own five patterns and leaves every exact route
// untouched.

import { createHash, timingSafeEqual } from 'node:crypto';

import { createApprovalService } from './service.mjs';
import { isArtifactId } from './artifact-reader.mjs';

export const G3_APPROVE_PATHS = Object.freeze({
  artifacts: '/v1/artifacts',
  artifact: '/v1/artifacts/:artifact_id',
  decisions: '/v1/artifacts/:artifact_id/decisions',
  file: '/v1/artifacts/:artifact_id/files/:path',
  bundle: '/v1/artifacts/:artifact_id/bundle.zip',
});

export const G3_APPROVE_ROUTES = Object.freeze([
  Object.freeze({ method: 'GET', path: G3_APPROVE_PATHS.artifacts, scope: 'admin', response: 'application/json' }),
  Object.freeze({ method: 'GET', path: G3_APPROVE_PATHS.artifact, scope: 'admin', response: 'application/json' }),
  Object.freeze({ method: 'GET', path: G3_APPROVE_PATHS.decisions, scope: 'admin', response: 'application/json' }),
  Object.freeze({ method: 'POST', path: G3_APPROVE_PATHS.decisions, scope: 'admin', response: 'application/json' }),
  Object.freeze({ method: 'GET', path: G3_APPROVE_PATHS.file, scope: 'admin', response: 'artifact-bytes' }),
  Object.freeze({ method: 'GET', path: G3_APPROVE_PATHS.bundle, scope: 'admin', response: 'application/zip' }),
]);

const REFUSAL_STATUS = Object.freeze({
  artifacts_unconfigured: 503,
  version_not_previewable: 409,
  version_not_eligible: 409,
  file_not_found: 404,
  bundle_unavailable: 409,
  bundle_mismatch: 409,
  decision_log_unavailable: 500,
  already_decided: 409,
  hash_mismatch: 409,
  approve_requires_qa_pass: 409,
  decision_requires_human: 409,
  reason_required: 409,
  decided_at_required: 409,
  unknown_decision: 409,
  unknown_state: 409,
  revoke_requires_approved: 409,
  revoked_is_terminal: 409,
  cap_exhausted: 409,
  budget_exhausted: 409,
  invalid_lineage: 409,
  decision_log_invalid: 409,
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

function refuse(res, refusal) {
  sendJson(res, REFUSAL_STATUS[refusal] ?? 422, { error: refusal, refusal });
}

function sendBytes(res, bytes, { contentType, sha256: digest, filename }) {
  res.writeHead(200, {
    'content-type': contentType,
    'content-length': bytes.byteLength,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
    ...(filename ? { 'content-disposition': `inline; filename="${filename}"` } : {}),
    ...(digest ? { 'x-artifact-sha256': digest } : {}),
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

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        finish({ error: 'body_too_large' });
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (settled) return;
      try {
        finish({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        finish({ error: 'invalid_json' });
      }
    });
    req.on('error', () => finish({ error: 'invalid_json' }));
  });
}

// --- request path parsing -------------------------------------------------

const PATTERNS = Object.freeze([
  { kind: 'decisions', pattern: /^\/v1\/artifacts\/([^/]+)\/decisions$/ },
  { kind: 'bundle', pattern: /^\/v1\/artifacts\/([^/]+)\/bundle\.zip$/ },
  { kind: 'file', pattern: /^\/v1\/artifacts\/([^/]+)\/files\/(.+)$/ },
  { kind: 'artifact', pattern: /^\/v1\/artifacts\/([^/]+)$/ },
]);

function parseArtifactPath(pathname) {
  for (const { kind, pattern } of PATTERNS) {
    const match = pattern.exec(pathname);
    if (!match) continue;
    let artifactId;
    try {
      artifactId = decodeURIComponent(match[1]);
    } catch {
      return null;
    }
    if (!isArtifactId(artifactId)) return null;
    return { kind, artifactId, filePath: match[2] };
  }
  return null;
}

// --- dynamic route matching ----------------------------------------------

const installed = new WeakSet();
const PATTERN_PATHS = new Set(G3_APPROVE_ROUTES.map((route) => route.path));

function matchPattern(pattern, pathname) {
  const patternParts = pattern.split('/');
  const pathParts = pathname.split('/');
  for (let index = 0; index < patternParts.length; index += 1) {
    const part = patternParts[index];
    if (part === ':path') return pathParts.length > index;
    if (index >= pathParts.length) return false;
    if (part.startsWith(':')) {
      if (pathParts[index] === '') return false;
    } else if (part !== pathParts[index]) {
      return false;
    }
  }
  return pathParts.length === patternParts.length;
}

function installG3Matcher(router) {
  if (installed.has(router) || typeof router.find !== 'function') return;
  const originalFind = router.find.bind(router);
  router.find = (method, pathname) => {
    for (const route of router.routes) {
      if (route.method !== method || !PATTERN_PATHS.has(route.path)) continue;
      if (matchPattern(route.path, pathname)) return route;
    }
    return originalFind(method, pathname);
  };
  installed.add(router);
}

// --- handler --------------------------------------------------------------

export function createG3ApproveHandler({ service, config = {} } = {}) {
  if (!service) throw new Error('createG3ApproveHandler needs the approval service');

  return async (req, res, url) => {
    const token = authenticate(config.tokens, req);
    if (!token) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    if (token.scope !== 'admin') {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }
    const workspaceId = token.workspace_id;

    if (url.pathname === G3_APPROVE_PATHS.artifacts) {
      const listed = service.listArtifacts(workspaceId);
      if (!listed.ok) return refuse(res, listed.refusal);
      sendJson(res, 200, { artifacts: listed.artifacts });
      return;
    }

    const parsed = parseArtifactPath(url.pathname);
    if (!parsed) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const { kind, artifactId, filePath } = parsed;

    if (kind === 'artifact') {
      const read = service.getArtifact(workspaceId, artifactId);
      if (!read.ok) return read.notFound ? sendJson(res, 404, { error: 'not_found' }) : refuse(res, read.refusal);
      sendJson(res, 200, read.artifact);
      return;
    }

    if (kind === 'decisions') {
      if (req.method === 'GET') {
        const listed = service.listDecisions(workspaceId, artifactId);
        if (!listed.ok) return listed.notFound ? sendJson(res, 404, { error: 'not_found' }) : refuse(res, listed.refusal);
        sendJson(res, 200, { decisions: listed.decisions });
        return;
      }
      const { value, error } = await readJson(req);
      if (error) return sendJson(res, error === 'body_too_large' ? 413 : 400, { error });
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return sendJson(res, 400, { error: 'invalid_json' });
      }
      const decided = await service.decide(workspaceId, artifactId, value);
      if (!decided.ok) {
        return decided.notFound ? sendJson(res, 404, { error: 'not_found' }) : refuse(res, decided.refusal);
      }
      sendJson(res, 200, { ok: true, ...decided.result });
      return;
    }

    if (kind === 'file') {
      const read = service.readFile(workspaceId, artifactId, filePath ?? '');
      if (!read.ok) return read.notFound ? sendJson(res, 404, { error: 'not_found' }) : refuse(res, read.refusal);
      sendBytes(res, read.bytes, { contentType: read.contentType, sha256: read.sha256, filename: 'preview' });
      return;
    }

    if (kind === 'bundle') {
      const read = service.readBundle(workspaceId, artifactId);
      if (!read.ok) return read.notFound ? sendJson(res, 404, { error: 'not_found' }) : refuse(res, read.refusal);
      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-length': read.bytes.byteLength,
        'content-disposition': `attachment; filename="${artifactId}.zip"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-artifact-bundle-sha256': read.sha256,
      });
      res.end(read.bytes);
      return;
    }

    sendJson(res, 404, { error: 'not_found' });
  };
}

/**
 * Register the G3 surface on the scaffold router.
 *
 * `router` is the live router from `createApp`; `config` carries the bearer
 * tokens and `artifactsDir` (the private artifact root). `store` may inject
 * the renderer's artifact store (same four-method shape) and `service` a
 * prebuilt service. `now` is accepted for symmetry with the other slices; a
 * decision's durable instant comes from the human's record, never the server.
 */
export function registerG3ApproveRoutes({
  router,
  add,
  config = {},
  store,
  service,
  db: _db,
  now: _now,
} = {}) {
  if (!router || typeof router.add !== 'function' || typeof router.find !== 'function') {
    throw new Error('registerG3ApproveRoutes needs the scaffold router');
  }
  const approval = service ?? createApprovalService({
    store,
    artifactsDir: config.artifactsDir ?? config.artifactRoot,
  });
  const handler = createG3ApproveHandler({ service: approval, config });
  const register = typeof add === 'function' ? add : (method, path, routeHandler) => router.add(method, path, routeHandler);

  for (const route of G3_APPROVE_ROUTES) register(route.method, route.path, handler);
  installG3Matcher(router);

  return { service: approval, paths: G3_APPROVE_PATHS, routes: G3_APPROVE_ROUTES };
}

export { matchPattern };
export default { registerG3ApproveRoutes, createG3ApproveHandler };
