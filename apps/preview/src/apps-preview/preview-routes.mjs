// The preview origin's link surface (M3 workstream A).
//
// docs/contracts/PREVIEW-LINKS-AND-SAFETY.md §1/§4/§5: exactly `/robots.txt`
// (disallow-all), `GET|HEAD /p/{token}` (a 308 to `/p/{token}/`, which serves
// the pinned version's entry document wrapped in the serve-time chrome; every
// manifest HTML page under it is wrapped the same way) and **one indistinguishable safe
// failure** for every other request in that family. No directory, listing,
// search, feed, form, checkout, payment or session route is registered here,
// and serving performs no outbound call.
//
// The verdicts are the rules modules' own: src/preview/preview-link-rules.mjs
// decides resolution and owns the chrome/header/safe-failure bytes,
// src/origin/origin-separation-rules.mjs owns the composed header set and the
// projection allowlist, and src/events/preview-activity-rules.mjs owns the
// activity notice. This module is the HTTP edge plus the two reads the rules
// cannot do offline: the projection (hash-only, re-read per request so
// expiry/revocation/suppression are current) and the artifact's entry bytes
// (hashed before serving, per the storage contract's serve-time check).
//
// Wiring: registerPreviewRoutes({ router, config }) is the one seam, called
// from apps/preview/src/server.mjs by the wiring stream (see README.md).

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import {
  ROBOTS_TXT,
  checkServedPage,
  resolveLink,
  safeFailureResponse,
  tokenSha256,
  wrapServedPage,
} from '../../../../src/preview/preview-link-rules.mjs';
import {
  FULL_PREVIEW_HEADERS,
  checkUntrustedResponse,
  servableAssetPath,
} from '../../../../src/origin/origin-separation-rules.mjs';
import {
  checkActivityNotice,
  wrapWithActivityNotice,
} from '../../../../src/events/preview-activity-rules.mjs';
import { appendActivityLog } from '../implement-preview/activity.mjs';
import { readResolutionProjection } from './projection.mjs';

export const PREVIEW_ROBOTS_PATH = '/robots.txt';
export const PREVIEW_LINK_PREFIX = '/p/';
// The served entry document. The QA gate's `root-index-html` check guarantees
// this path exists in every served bundle (src/render/qa rules); the
// projection's manifest entry for it is the hash this origin verifies.
export const PREVIEW_ENTRY_PATH = 'index.html';

// The banner's {business_name} slot: the resolution projection allowlist
// carries no display name (see README, "A contract point this slice cannot
// close"), so the serve substitutes this neutral, true phrase rather than
// inventing one from the page or from the provisional lead_ref key. Every
// frozen wording marker ("unofficial", "unsolicited", "not affiliated") is
// still present.
const NEUTRAL_PREVIEW_SUBJECT = 'this business';
const SINGLE_SEGMENT = /^[A-Za-z0-9._-]+$/;
// Preview §1's URL-safe token charset; length and entropy stay resolveLink's.
const TOKEN_CHARSET = /^[A-Za-z0-9_-]+$/;

const CONTENT_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
});

function contentTypeFor(filePath) {
  const dot = filePath.lastIndexOf('.');
  return (dot >= 0 ? CONTENT_TYPES[filePath.slice(dot).toLowerCase()] : undefined)
    ?? 'application/octet-stream';
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function sendHtml(res, status, html) {
  sendBytes(res, status, 'text/html; charset=utf-8', Buffer.from(html, 'utf8'));
}

function sendBytes(res, status, contentType, body) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    ...FULL_PREVIEW_HEADERS,
  });
  // Node suppresses the body for a HEAD request while keeping the headers,
  // so one path serves GET and HEAD with the same status and header set.
  res.end(body);
}

/**
 * The one safe failure (preview §4/§5): 404, the frozen page, the composed
 * headers, no cookie, no banner, no business name, no reason, no token echo.
 * Exported so the wiring stream can answer it for the whole frozen route
 * inventory at the server edge.
 */
export function sendSafeFailure(_req, res) {
  const failure = safeFailureResponse();
  sendHtml(res, failure.status, failure.html);
}

// The caller has checked the token against the URL-safe charset, so the
// Location is origin-relative and adds only the trailing slash.
function sendEntryRedirect(res, token) {
  res.writeHead(308, {
    Location: `${PREVIEW_LINK_PREFIX}${token}/`,
    'Content-Length': 0,
    ...FULL_PREVIEW_HEADERS,
  });
  res.end();
}

function sendRobots(_req, res) {
  const body = Buffer.from(ROBOTS_TXT, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    ...FULL_PREVIEW_HEADERS,
  });
  res.end(body);
}

// Compose the served page from the verified artifact bytes: the delivered
// page is untouched except for the serve-time chrome (robots meta, unofficial
// banner, activity notice), and the composed result must pass the contracts'
// own content checks before a byte is sent.
function composeServedPage(bytes) {
  const delivered = bytes.toString('utf8');
  const wrapped = wrapServedPage(delivered, { business_name: NEUTRAL_PREVIEW_SUBJECT });
  if (!wrapped.ok) return wrapped;
  const noticed = wrapWithActivityNotice(wrapped.html);
  if (!noticed.ok) return noticed;
  const page = checkServedPage(noticed.html);
  if (!page.ok) return page;
  const notice = checkActivityNotice(noticed.html);
  if (!notice.ok) return notice;
  return { ok: true, html: noticed.html };
}

// Read one manifest-gated file from the artifact store, one read and one
// hash: the path never leaves `<artifact_root>/<artifact_id>/files/<path>`,
// and the artifact id is a single safe segment before it is resolved at all.
// The caller has already checked the path byte-equal against the manifest.
async function readArtifactFile(root, artifactId, filePath) {
  if (typeof root !== 'string' || root === '') return { ok: false };
  if (typeof artifactId !== 'string' || !SINGLE_SEGMENT.test(artifactId)
    || artifactId === '.' || artifactId === '..') return { ok: false };
  if (typeof filePath !== 'string' || filePath === '' || filePath.includes('\0')) return { ok: false };
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, artifactId, 'files', filePath);
  if (!target.startsWith(`${resolvedRoot}${path.sep}`)) return { ok: false };
  try {
    const bytes = await fs.promises.readFile(target);
    if (bytes.length === 0) return { ok: false };
    return { ok: true, bytes, sha256: sha256(bytes) };
  } catch {
    return { ok: false };
  }
}

function readPreviewSettings(config, explicitNow) {
  const source = config && typeof config === 'object'
    && config.preview !== null && typeof config.preview === 'object'
    ? config.preview
    : (config && typeof config === 'object' ? config : {});
  const projectionFile = source.projectionFile ?? source.previewProjectionFile ?? null;
  const artifactRoot = source.artifactRoot ?? source.previewArtifactRoot ?? null;
  const activityLogDir = source.activityLogDir ?? source.previewActivityLogDir ?? null;
  const clockValue = explicitNow ?? source.now ?? null;
  const clock = typeof clockValue === 'function'
    ? clockValue
    : typeof clockValue === 'string' && clockValue !== ''
      ? () => clockValue
      : () => new Date().toISOString();
  return { projectionFile, artifactRoot, activityLogDir, clock };
}

/**
 * Build the preview link surface.
 *
 * Reads only from `config` (never `process.env`): `config.preview.
 * projectionFile`, `config.preview.artifactRoot` and the optional
 * `config.preview.now` (an ISO instant or a `() => ISO instant` clock).
 * Throws when either required knob is absent — misconfiguration fails loud
 * at startup; missing or invalid projection data afterwards fails closed at
 * request time.
 */
export function createPreviewHost({ config, log = console.error, now } = {}) {
  const settings = readPreviewSettings(config, now);
  if (typeof settings.projectionFile !== 'string' || settings.projectionFile === '') {
    throw new Error('createPreviewHost needs config.preview.projectionFile (the PREVIEW_PROJECTION_FILE knob)');
  }
  if (typeof settings.artifactRoot !== 'string' || settings.artifactRoot === '') {
    throw new Error('createPreviewHost needs config.preview.artifactRoot (the PREVIEW_ARTIFACT_ROOT knob)');
  }
  const note = (code) => log(`preview refusal: ${code}`);

  const refuse = (res, code) => {
    note(code);
    sendSafeFailure(null, res);
  };

  // The origin's only visit signal: one minimized local line per request that
  // carries a token, written on response finish so the status is the one the
  // client received. The control-plane collector ships the bounded window
  // out-of-band; this process never calls the API (origin separation §2).
  const recordRequest = (req, res, token, path) => {
    if (!settings.activityLogDir || typeof token !== 'string' || token === '') return;
    res.once('finish', () => {
      try {
        appendActivityLog({
          at: settings.clock(),
          method: req.method,
          token,
          path,
          status: res.statusCode,
          user_agent: req.headers['user-agent'] ?? '',
        }, { dir: settings.activityLogDir });
      } catch {
        // The log is evidence, not a gate: a full disk must not turn a served
        // preview into a refusal. The deployment's own monitoring owns it.
      }
    });
  };

  async function serveLink(req, res, token, assetPath = null) {
    // 1. The origin serves static pages only: no form handler, no checkout,
    //    no payment path, no claim control exists to probe.
    if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(res, 'method_not_handled');

    // 2. The projection is current at read time; anything unreadable,
    //    over-privileged or malformed refuses every link closed.
    const projection = readResolutionProjection(settings.projectionFile);
    if (!projection.ok) return refuse(res, projection.refusal);

    const entry = projection.links.get(tokenSha256(token)) ?? null;
    const manifestPaths = Array.isArray(entry?.files) ? entry.files.map((file) => file.path) : [];
    // The entry document is the default; an explicit path must be one of the
    // pinned version's manifest entries (origin separation §3). An unlisted
    // path is the same safe failure as a dead token, never a directory probe.
    const requested = assetPath === null
      ? (manifestPaths.includes(PREVIEW_ENTRY_PATH)
        ? { ok: true, path: PREVIEW_ENTRY_PATH }
        : { ok: false, refusal: 'path_not_in_manifest' })
      : servableAssetPath(assetPath, manifestPaths);
    if (!requested.ok) return refuse(res, requested.refusal);

    const manifestFile = entry?.files.find((file) => file.path === requested.path) ?? null;
    const document = await readArtifactFile(settings.artifactRoot, entry?.link?.artifact_id, requested.path);

    // 3. The rules module owns every resolution guard and its order:
    //    method, token shape, lookup, revocation, expiry, eligibility,
    //    suppression, then serve-time byte verification.
    const verdict = resolveLink({
      method: req.method,
      token,
      link: entry?.link ?? null,
      version: entry?.version ?? null,
      suppressed: entry?.lead?.suppressed === true,
      file_sha256: document.ok ? document.sha256 : null,
      manifest_sha256: manifestFile ? manifestFile.sha256 : null,
    }, settings.clock());
    if (!verdict.ok) return refuse(res, verdict.refusal);

    // 4. Every served HTML document (preview §5, "every served HTML page")
    //    gets the serve-time chrome and the page checks; only non-HTML
    //    assets are delivered unchanged with their own content type.
    const isHtml = /\.html?$/i.test(requested.path);
    const composed = isHtml ? composeServedPage(document.bytes) : null;
    if (isHtml && !composed.ok) return refuse(res, composed.refusal);

    // 5. The origin-separation contract's response policy over the exact
    //    headers and bytes about to be sent: no cookie, no active control,
    //    the byte-frozen CSP, no tracking token.
    const content = isHtml ? composed.html : document.bytes.toString('utf8');
    const policy = checkUntrustedResponse({
      method: req.method,
      headers: FULL_PREVIEW_HEADERS,
      set_cookies: [],
      content,
    });
    if (!policy.ok) return refuse(res, policy.refusal);

    if (isHtml) return sendHtml(res, 200, composed.html);
    return sendBytes(res, 200, contentTypeFor(requested.path), document.bytes);
  }

  async function handleLink(req, res, url) {
    // §1's entry shape is `/p/{token}`; origin separation §3 adds exactly the
    // manifest-gated `/p/{token}/<path>` asset paths. No query string, and a
    // token never contains `/`, so any other shape is the one safe failure.
    if (url.search !== '') return refuse(res, 'query_string');
    const rest = url.pathname.startsWith(PREVIEW_LINK_PREFIX)
      ? url.pathname.slice(PREVIEW_LINK_PREFIX.length)
      : '';
    const slash = rest.indexOf('/');
    const token = slash === -1 ? rest : rest.slice(0, slash);
    const assetPath = slash === -1 ? null : rest.slice(slash + 1);
    recordRequest(req, res, token, assetPath === null || assetPath === '' ? PREVIEW_ENTRY_PATH : assetPath);
    if (token === '' || token.includes('/')) return refuse(res, 'malformed_path');
    // The issued `/p/{token}` redirects to `/p/{token}/`, where the entry is
    // served, so the page's relative css/js/img/page references resolve under
    // the token (a <base> is impossible: the CSP sets base-uri 'none'). The
    // redirect is decided before any lookup, so live, dead and unknown tokens
    // answer it identically; only GET/HEAD redirect (308 keeps the method).
    if (assetPath === null) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(res, 'method_not_handled');
      if (!TOKEN_CHARSET.test(token)) return refuse(res, 'malformed_token');
      return sendEntryRedirect(res, token);
    }
    return serveLink(req, res, token, assetPath === '' ? null : assetPath);
  }

  return {
    robots: sendRobots,
    handleLink,
    /** The one safe failure, for the server edge's unmatched branch. */
    safeFailure: sendSafeFailure,
    /** Does this surface own the pathname? (`/p`, `/p/…`) */
    matches(pathname) {
      return pathname === '/p' || String(pathname).startsWith(PREVIEW_LINK_PREFIX);
    },
  };
}

const REGISTERED = new WeakMap();

/**
 * Mount the preview link surface on the app router — the one wiring seam.
 *
 * Registers `/robots.txt` as exact routes and installs a lookup fallback for
 * the `/p` family, because the scaffold router matches exact paths only.
 * Idempotent per router: a second call returns the same host.
 */
export function registerPreviewRoutes({ router, config, log = console.error, now } = {}) {
  if (!router || typeof router.add !== 'function' || typeof router.find !== 'function') {
    throw new Error('registerPreviewRoutes needs the preview app router (add, find)');
  }
  const registered = REGISTERED.get(router);
  if (registered) return registered;

  const host = createPreviewHost({ config, log, now });
  router.add('GET', PREVIEW_ROBOTS_PATH, host.robots);
  router.add('HEAD', PREVIEW_ROBOTS_PATH, host.robots);

  const findExact = router.find.bind(router);
  router.find = (method, pathname) => {
    const exact = findExact(method, pathname);
    if (exact) return exact;
    if (!host.matches(pathname)) return null;
    return { method, path: pathname, handler: host.handleLink };
  };

  REGISTERED.set(router, host);
  return host;
}
