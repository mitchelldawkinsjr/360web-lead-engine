import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { createRouter } from './router.mjs';
import { QUEUES, page, esc, queueView, leadView } from './leads/views.mjs';
import { registerG3ApproveRoutes } from './g3-approve/routes.mjs';
import { followUpQueueView, registerFollowUpQueueRoutes } from './implement-notifications/follow-up-queue.mjs';
import { registerFunnelViews } from './funnel-views/funnel-views.mjs';
import { createEconomicsRoute } from './implement-cost/report-view.mjs';

// Entry point of the operator dashboard (ADR 0006: a plain Node process on
// the VPS, on its own admin subdomain). It renders server-side HTML over the
// API's lead routes, reached over HTTP with an admin-scoped token. Operator
// sign-in is HTTP Basic; with no credentials configured it fails closed.

const SERVICE = 'dashboard';
const MAX_FORM_BYTES = 64 * 1024;
const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(html), ...SECURITY_HEADERS });
  res.end(html);
}

const digest = (v) => createHash('sha256').update(String(v)).digest();

function signedIn(config, req) {
  if (!config.user || !config.password) return false;
  const match = /^Basic (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match) return false;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const split = decoded.indexOf(':');
  if (split < 0) return false;
  // Compare digests so the comparison is constant-time whatever the lengths.
  return Boolean(timingSafeEqual(digest(decoded.slice(0, split)), digest(config.user))
    & timingSafeEqual(digest(decoded.slice(split + 1)), digest(config.password)));
}

// Basic auth rides along on cross-site form posts, so every POST must come
// from this origin (CSRF guard).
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
      } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')))));
    req.on('error', reject);
  });
}

export function createApp(config = loadConfig(), { now = () => new Date().toISOString() } = {}) {
  const router = createRouter();

  const api = async (method, path, body) => {
    const res = await fetch(new URL(path, config.apiOrigin), {
      method,
      headers: { authorization: `Bearer ${config.apiToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  const apiError = (res, result) =>
    sendHtml(res, result.status === 404 ? 404 : 502, page('Error', `<p class="flag">API answered ${esc(result.status)}: ${esc(result.body.error)}</p>`));

  router.add('GET', '/healthz', (_req, res) => {
    sendJson(res, 200, { ok: true, service: SERVICE });
  });

  router.add('GET', '/', async (_req, res, url) => {
    const queue = url.searchParams.get('queue') ?? 'needs_review';
    if (!QUEUES.includes(queue)) return sendHtml(res, 400, page('Error', '<p>Unknown queue.</p>'));
    const result = await api('GET', `/v1/leads?state=${queue}&page_size=200`);
    if (result.status !== 200) return apiError(res, result);
    // The M3 follow-up queue renders the API's own priority read (tier and
    // engagement score); the dashboard never reorders or recomputes it.
    if (queue === 'follow_up') return sendHtml(res, 200, followUpQueueView(result.body.leads ?? []));
    sendHtml(res, 200, queueView(queue, result.body.leads));
  });

  router.add('GET', '/lead', async (_req, res, url) => {
    const result = await api('GET', `/v1/lead?lead_id=${encodeURIComponent(url.searchParams.get('lead_id') ?? '')}`);
    if (result.status !== 200) return apiError(res, result);
    sendHtml(res, 200, leadView(result.body, url.searchParams.get('notice') ?? ''));
  });

  // Both actions post to the API, then redirect back to the lead with the
  // API's own outcome or error as a notice.
  const action = (apiPath, fields) => async (req, res) => {
    if (!sameOrigin(req)) return sendHtml(res, 403, page('Forbidden', '<p>Cross-origin form posts are refused.</p>'));
    const form = await readForm(req);
    const body = Object.fromEntries(fields.map((f) => [f, form[f] ?? '']));
    const result = await api('POST', apiPath, body);
    const notice = result.status === 200 ? '' : `Refused: ${result.body.error}${result.body.from_state ? ` (${result.body.from_state} → ${result.body.to_state})` : ''}`;
    res.writeHead(303, { location: `/lead?lead_id=${encodeURIComponent(body.lead_id)}${notice ? `&notice=${encodeURIComponent(notice)}` : ''}`, 'cache-control': 'no-store' });
    res.end();
  };
  router.add('POST', '/lead/transition', action('/v1/lead/transitions', ['lead_id', 'to_state', 'reason']));
  router.add('POST', '/lead/suppress', action('/v1/suppression', ['lead_id', 'reason', 'note']));

  // The M3 deep link's declared shape is /follow-up; the shared queue route
  // above carries the same view at /?queue=follow_up. Both ask the API for
  // its priority read with the dashboard's admin token over HTTP.
  registerFollowUpQueueRoutes({ add: (method, path, handler) => router.add(method, path, handler), api });
  // M2 G3 operator flow: the human approve/reject/regenerate surface over the
  // API's immutable artifact versions. The slice uses the same HTTP client
  // above; the signed-in operator is the recorded reviewer.
  registerG3ApproveRoutes({
    add: (method, path, handler) => router.add(method, path, handler),
    api,
    config,
    now,
  });
  // M5 funnel and unit-economics views. Both read the API over the existing
  // authenticated HTTP client and render the API's projection verbatim.
  registerFunnelViews({ router, config });
  router.add('GET', '/reports/economics', createEconomicsRoute(api));

  const server = http.createServer((req, res) => {
    // An unparseable target (e.g. `//[`) must 404 like any unmatched path, not throw.
    const url = URL.canParse(req.url, 'http://localhost') && new URL(req.url, 'http://localhost');
    const route = url && router.find(req.method, url.pathname);
    if (!route) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    if (url.pathname !== '/healthz' && !signedIn(config, req)) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="lead-engine", charset="UTF-8"', 'cache-control': 'no-store' });
      res.end();
      return;
    }
    Promise.resolve(route.handler(req, res, url)).catch((error) => {
      console.error('request failed:', error.message);
      if (!res.headersSent) sendHtml(res, 502, page('Error', '<p class="flag">The API could not be reached.</p>'));
    });
  });

  return {
    router,
    server,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => resolve(server.address()));
      });
    },
    close() {
      return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

export function main() {
  const app = createApp();
  app.listen().then(
    (address) => {
      console.log(`dashboard listening on http://${address.address}:${address.port} (service: ${SERVICE})`);
    },
    (error) => {
      console.error('dashboard failed to start:', error.message);
      process.exitCode = 1;
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
