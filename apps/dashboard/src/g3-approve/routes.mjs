// Dashboard routes for the G3 approve / reject / regenerate flow (M2, sixth
// bullet).
//
// The operator's surfaces:
//
//   GET  /artifacts?queue=pending             open versions waiting for G3
//   GET  /artifact?artifact_id=               one version, its QA evidence and controls
//   POST /artifact/decision                   relay exactly one human decision
//   GET  /artifact/preview?artifact_id=&path= proxy the preview bytes from the API
//
// The dashboard never imports API code. It calls its configured API origin
// with the admin bearer token, and the session's signed-in operator is the
// reviewer. A form-supplied reviewer is ignored. Every POST must come from
// this origin (Basic auth rides along on cross-site form posts, so the origin
// check is the CSRF guard), and a refusal is shown once — never retried.
//
// Wiring: stream I adds one call inside apps/dashboard/src/server.mjs:
//
//   registerG3ApproveRoutes({
//     add: (method, path, handler) => router.add(method, path, handler),
//     api, config, now,
//   });
//
// `api(method, path, body)` is the dashboard's existing HTTP client over the
// API origin.

import { esc, page } from '../leads/views.mjs';
import { artifactQueueView, artifactView, stateOf } from './views.mjs';

export const G3_APPROVE_QUEUE_PATH = '/artifacts';
export const G3_APPROVE_DETAIL_PATH = '/artifact';
export const G3_APPROVE_DECISION_PATH = '/artifact/decision';
export const G3_APPROVE_PREVIEW_PATH = '/artifact/preview';

export const G3_APPROVE_DASHBOARD_ROUTES = Object.freeze([
  Object.freeze({ method: 'GET', path: G3_APPROVE_QUEUE_PATH }),
  Object.freeze({ method: 'GET', path: G3_APPROVE_DETAIL_PATH }),
  Object.freeze({ method: 'POST', path: G3_APPROVE_DECISION_PATH }),
  Object.freeze({ method: 'GET', path: G3_APPROVE_PREVIEW_PATH }),
]);

const MAX_FORM_BYTES = 64 * 1024;
const DECISIONS = Object.freeze(['approve', 'reject', 'regenerate', 'revoke']);
const REASON_REQUIRED = Object.freeze(['reject', 'regenerate', 'revoke']);
const SECURITY_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
});

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(html),
    ...SECURITY_HEADERS,
  });
  res.end(html);
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function sameOrigin(req) {
  const source = req.headers.origin ?? req.headers.referer;
  if (!source) return false;
  try {
    return new URL(source).host === req.headers.host;
  } catch {
    return false;
  }
}

function readForm(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_FORM_BYTES) {
        req.destroy();
        reject(new Error('form too large'));
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')))));
    req.on('error', reject);
  });
}

const noticeOf = (result) => (result.status === 200 ? '' : `Refused: ${result.body?.error ?? 'refused'}`);

const detailHref = (artifactId, notice = '') =>
  `/artifact?artifact_id=${encodeURIComponent(artifactId)}${notice ? `&notice=${encodeURIComponent(notice)}` : ''}`;

const apiErrorPage = (res, result) => sendHtml(
  res,
  result.status === 404 ? 404 : 502,
  page('Error', `<p class="flag">API answered ${esc(result.status)}: ${esc(result.body?.error)}</p>`),
);

/**
 * Register the operator-facing G3 routes on the dashboard's router.
 */
export function registerG3ApproveRoutes({
  add,
  api,
  config = {},
  now = () => new Date().toISOString(),
  apiBytes,
} = {}) {
  if (typeof add !== 'function' || typeof api !== 'function') {
    throw new Error('registerG3ApproveRoutes needs the dashboard edge: add, api');
  }

  const fetchBytes = apiBytes ?? (async (path) => {
    const response = await fetch(new URL(path, config.apiOrigin), {
      headers: { authorization: `Bearer ${config.apiToken}` },
    });
    return {
      status: response.status,
      headers: response.headers,
      bytes: Buffer.from(await response.arrayBuffer()),
    };
  });

  add('GET', G3_APPROVE_QUEUE_PATH, async (_req, res, url) => {
    const queue = url.searchParams.get('queue') ?? 'pending';
    if (queue !== 'pending') return sendHtml(res, 400, page('Error', '<p>Unknown artifact queue.</p>'));
    const result = await api('GET', '/v1/artifacts?queue=pending');
    if (result.status !== 200) return apiErrorPage(res, result);
    const artifacts = result.body?.artifacts ?? result.body?.results ?? result.body?.rows ?? [];
    sendHtml(res, 200, artifactQueueView(Array.isArray(artifacts) ? artifacts : [], url.searchParams.get('notice') ?? ''));
  });

  add('GET', G3_APPROVE_DETAIL_PATH, async (_req, res, url) => {
    const artifactId = url.searchParams.get('artifact_id') ?? '';
    const result = await api('GET', `/v1/artifacts/${encodeURIComponent(artifactId)}`);
    if (result.status !== 200) return apiErrorPage(res, result);
    sendHtml(res, 200, artifactView(result.body, url.searchParams.get('notice') ?? ''));
  });

  add('POST', G3_APPROVE_DECISION_PATH, async (req, res) => {
    // A cross-origin or origin-less post is refused before the API is called.
    if (!sameOrigin(req)) {
      return sendHtml(res, 403, page('Forbidden', '<p>Cross-origin form posts are refused.</p>'));
    }
    const form = await readForm(req);
    const artifactId = String(form.artifact_id ?? '');
    const decision = String(form.decision ?? '');
    if (!artifactId || !DECISIONS.includes(decision)) {
      return sendHtml(res, 400, page('Error', '<p>Unknown artifact or decision.</p>'));
    }
    const reason = typeof form.reason === 'string' ? form.reason : '';
    if (REASON_REQUIRED.includes(decision) && reason.trim() === '') {
      res.writeHead(303, { location: detailHref(artifactId, 'Refused: reason_required'), 'cache-control': 'no-store' });
      return res.end();
    }

    // The session operator is the recorded reviewer; a form-supplied reviewer
    // (e.g. `reviewer=automation`) is ignored.
    const body = {
      decision,
      reviewer: config.user ?? '',
      decided_at: now(),
      ...(reason === '' ? {} : { reason }),
      ...(typeof form.bundle_zip_sha256 === 'string' && form.bundle_zip_sha256 !== ''
        ? { bundle_zip_sha256: form.bundle_zip_sha256 }
        : {}),
    };
    const result = await api('POST', `/v1/artifacts/${encodeURIComponent(artifactId)}/decisions`, body);
    res.writeHead(303, { location: detailHref(artifactId, noticeOf(result)), 'cache-control': 'no-store' });
    res.end();
  });

  add('GET', G3_APPROVE_PREVIEW_PATH, async (_req, res, url) => {
    const artifactId = url.searchParams.get('artifact_id') ?? '';
    const filePath = url.searchParams.get('path') ?? 'index.html';
    const encoded = filePath.split('/').map(encodeURIComponent).join('/');
    const result = await fetchBytes(`/v1/artifacts/${encodeURIComponent(artifactId)}/files/${encoded}`);
    if (result.status !== 200) {
      return sendHtml(res, result.status === 404 ? 404 : 409, page('Error', '<p class="flag">The preview is not available for this version.</p>'));
    }
    res.writeHead(200, {
      'content-type': result.headers.get('content-type') ?? 'application/octet-stream',
      'content-length': result.bytes.byteLength,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    });
    res.end(result.bytes);
  });

  return { paths: { queue: G3_APPROVE_QUEUE_PATH, detail: G3_APPROVE_DETAIL_PATH, decision: G3_APPROVE_DECISION_PATH, preview: G3_APPROVE_PREVIEW_PATH } };
}

export { sendJson, stateOf };
export default { registerG3ApproveRoutes };
