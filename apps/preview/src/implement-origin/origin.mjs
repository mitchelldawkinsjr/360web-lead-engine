// The untrusted preview origin's serving surface
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md).
//
// This module composes the second M3 bullet's runtime: the byte-frozen sandbox
// CSP and header set on every response, manifest-gated asset paths with
// serve-time hash verification, GET/HEAD only, no session and no cookie, no
// egress beyond the frozen version prefix, and the preview chrome served here
// alone — claim chrome has no route, no anchor and no handler on this origin.
//
// Wiring seam (owned by the wiring stream): `createPreviewOrigin(config)`
// returns `handle(req, res, url)`. src/server.mjs mounts it as the request
// fallback, after `/healthz` and before (instead of) the JSON 404:
//
//   import { createPreviewOrigin } from './implement-origin/origin.mjs';
//   const origin = createPreviewOrigin({
//     projectionFile: config.previewProjectionFile,
//     artifactRoot: config.previewArtifactRoot,
//     now: config.previewNow,
//     env: process.env,
//   });
//   // inside the http.createServer callback, after the router lookup:
//   if (origin.handle(req, res, url)) return;
//
// The route inventory is the preview links contract's own: `/robots.txt`,
// `/p/{token}` and `/p/{token}/<manifest path>` (the resolved serve's assets),
// and the one indistinguishable safe failure for everything else. `respond`
// is the same surface as a plain `{ method, target, headers }` request, so the
// demo, the tests and the wiring stream exercise one implementation.

import {
  ROBOTS_TXT,
  resolveLink,
} from '../../../../src/preview/preview-link-rules.mjs';
import { createProjectionReader } from './projection-reader.mjs';
import {
  contentTypeFor,
  gateAssetPath,
  isTextualContentType,
  readVerifiedAsset,
} from './asset-gate.mjs';
import { composeServedPage, finalizeResponse, safeFailure } from './sandbox.mjs';
import {
  ALLOWED_METHODS,
  assertOriginEnvironment,
  checkEgress,
  originCapabilities,
  presentedSessionCookie,
} from './capabilities.mjs';

export const ENTRY_PATH = 'index.html';

export const PREVIEW_ROUTE_PATHS = Object.freeze({
  robots: '/robots.txt',
  preview: '/p/{token}',
});

export const PREVIEW_ROUTE_INVENTORY = Object.freeze([
  Object.freeze({ method: 'GET', path: PREVIEW_ROUTE_PATHS.robots }),
  Object.freeze({ method: 'HEAD', path: PREVIEW_ROUTE_PATHS.robots }),
  Object.freeze({ method: 'GET', path: PREVIEW_ROUTE_PATHS.preview }),
  Object.freeze({ method: 'HEAD', path: PREVIEW_ROUTE_PATHS.preview }),
  Object.freeze({ method: 'GET', path: `${PREVIEW_ROUTE_PATHS.preview}/<manifest path>` }),
  Object.freeze({ method: 'HEAD', path: `${PREVIEW_ROUTE_PATHS.preview}/<manifest path>` }),
]);

const PREVIEW_PATH = /^\/p\/([^/]+)(?:\/(.*))?$/;

const headerValue = (headers, name) => {
  if (!headers || typeof headers !== 'object') return undefined;
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : headers[key];
};

/**
 * The banner's display name, derived from the `lead_ref` the projection already
 * carries (`mi:<business name>:<city>`, the frozen dedupe key). The §2
 * projection allowlist has no display-name field, so this origin never holds a
 * second copy of lead data to render the chrome.
 */
export function displayNameFromLeadRef(leadRef) {
  if (typeof leadRef !== 'string') return '';
  const parts = leadRef.split(':');
  const name = parts.length >= 2 ? parts[1].trim() : '';
  if (!name) return '';
  return name.split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const RELATIVE_REF = (ref) => !/^(?:[a-z][a-z0-9+.-]*:|[/#?]|$)/i.test(ref.trim());
const prefixRef = (ref, token) => (RELATIVE_REF(ref) ? `${token}/${ref.trim()}` : ref);

/**
 * `/p/{token}` has no trailing slash, so a browser resolves the export's
 * relative references against `/p/` and `css/site.css` would become token
 * `css`. `base-uri 'none'` rules out a `<base>` tag, and a redirect is a
 * response shape the contract does not list, so the entry page served at the
 * bare link has its relative `href`/`src`/`poster`/`srcset` values prefixed
 * with `{token}/` at serve time. The delivered (export) bytes are untouched.
 * The token has already matched a stored digest, so it is `[A-Za-z0-9_-]`.
 * shortcut: quoted attributes only (unquoted values and CSS `url()` inside the
 * HTML stay as delivered); upgrade if the generator ever emits those.
 */
export function rebaseEntryReferences(html, token) {
  return html
    .replace(/(\s(?:href|src|poster)\s*=\s*)(["'])([^"']*)\2/gi,
      (_, lead, quote, ref) => `${lead}${quote}${prefixRef(ref, token)}${quote}`)
    .replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi,
      (_, lead, quote, set) => `${lead}${quote}${set.split(',')
        .map((candidate) => candidate.replace(/^(\s*)(\S+)/, (__, space, ref) => `${space}${prefixRef(ref, token)}`))
        .join(',')}${quote}`);
}

/**
 * Build the untrusted origin. Throws before a listener exists if the
 * *provisioned* environment carries an authenticated origin's credential (§5)
 * or if the projection/artifact settings are missing — the origin fails closed
 * at boot. `env` is the allowlisted settings object the control plane builds
 * (`apps/api/src/implement-origin/origin-env.mjs`), not the ambient shell.
 */
export function createPreviewOrigin({
  projectionFile,
  artifactRoot,
  now = () => new Date().toISOString(),
  log = () => {},
  env,
  authenticatedSecretValues = [],
} = {}) {
  if (env !== undefined) {
    const verdict = assertOriginEnvironment(env, { authenticatedSecretValues });
    if (!verdict.ok) {
      const error = new Error(`preview origin refused to start: ${verdict.refusal} (${verdict.key})`);
      error.refusal = verdict.refusal;
      throw error;
    }
  }
  if (typeof projectionFile !== 'string' || projectionFile === '') {
    throw new Error('createPreviewOrigin needs PREVIEW_PROJECTION_FILE (the published read-only projection)');
  }
  if (typeof artifactRoot !== 'string' || artifactRoot === '') {
    throw new Error('createPreviewOrigin needs PREVIEW_ARTIFACT_ROOT (the frozen artifact store)');
  }

  const reader = createProjectionReader({ file: projectionFile });
  const clock = () => (typeof now === 'function' ? now() : new Date().toISOString());

  function respond(request = {}) {
    const { method = 'GET', target = '/', headers = {} } = request;
    const refuse = (code) => {
      // The refusal code lives in the origin's internal log only; the response
      // is the preview contract's one indistinguishable safe failure.
      log({ event: 'preview_refusal', code, method });
      return { ...safeFailure(), code };
    };

    // §2 Ingress: GET and HEAD of the public route set. Anything else is the
    // active control this origin does not have (a form, a claim, a checkout).
    if (!ALLOWED_METHODS.includes(method)) return refuse('claim_control_on_untrusted_origin');

    // §5 The origin accepts no session: another origin's cookie never rides a
    // preview request, and the value is never read or logged.
    if (presentedSessionCookie(headerValue(headers, 'cookie'))) return refuse('session_wrong_origin');

    let url;
    try {
      url = new URL(target, 'http://preview.invalid');
    } catch {
      return refuse('unknown_token');
    }
    // §1 The URL shape carries no query string; a parameterised link is not an
    // issued link, and outreach parameters never ride this origin.
    if (url.search) return refuse('query_not_handled');

    if (url.pathname === PREVIEW_ROUTE_PATHS.robots) {
      const robots = finalizeResponse({
        method,
        contentType: 'text/plain; charset=utf-8',
        body: ROBOTS_TXT,
        policyContent: ROBOTS_TXT,
      });
      return robots.ok ? robots : refuse(robots.refusal);
    }

    const match = PREVIEW_PATH.exec(url.pathname);
    if (!match) return refuse('unknown_token');
    const token = match[1];
    const requestedPath = match[2] === undefined || match[2] === '' ? ENTRY_PATH : match[2];

    const found = reader.lookup(token);
    if (!found.ok) return refuse(found.refusal);
    const { entry } = found;

    // §3 The manifest gate: exactly the pinned version's `files[]` entries,
    // one percent-decode, unsafe shapes refused before any filesystem read.
    const gate = gateAssetPath(requestedPath, entry.files);
    if (!gate.ok) return refuse(gate.refusal);

    // §2 Egress: a read inside this frozen version's `files/` prefix, and
    // nothing else. The guard runs even though the gate already admitted the
    // path, so an edit that loosens the gate still cannot leave the prefix.
    const egress = checkEgress({
      kind: 'artifact-read',
      artifactId: entry.link.artifact_id,
      path: gate.file.path,
    });
    if (!egress.ok) return refuse(egress.refusal);

    // §3 Fetched paths are never served unverified.
    const asset = readVerifiedAsset({
      artifactRoot,
      artifactId: entry.link.artifact_id,
      file: gate.file,
    });
    if (!asset.ok) return refuse(asset.refusal);

    // §4 The preview links contract's resolution guards, re-run at serve on
    // every request (expiry, revocation, eligibility, suppression, bytes).
    const verdict = resolveLink({
      method,
      token,
      link: entry.link,
      version: entry.version,
      suppressed: entry.lead.suppressed,
      file_sha256: asset.sha256,
      manifest_sha256: gate.file.sha256,
    }, clock());
    if (!verdict.ok) return refuse(verdict.refusal);

    const contentType = contentTypeFor(gate.file.path);
    const textual = isTextualContentType(contentType);
    let body = textual ? asset.bytes.toString('utf8') : asset.bytes;
    if (contentType.startsWith('text/html')) {
      // §6 Preview chrome (unofficial banner, robots meta) and the events
      // contract's notice are serve-time only: the delivered bytes stay
      // verbatim and the export carries no chrome.
      const delivered = asset.bytes.toString('utf8');
      const page = composeServedPage(match[2] === undefined ? rebaseEntryReferences(delivered, token) : delivered, {
        business_name: displayNameFromLeadRef(entry.link.lead_ref),
      });
      if (!page.ok) return refuse(page.refusal);
      body = page.html;
    }

    const finalized = finalizeResponse({
      method,
      contentType,
      body,
      policyContent: textual ? body.toString('utf8') : asset.bytes.toString('latin1'),
    });
    return finalized.ok ? finalized : refuse(finalized.refusal);
  }

  /**
   * Mount the origin on a Node HTTP request. Always answers: this origin owns
   * every path outside the scaffold's own liveness route, and the preview
   * links contract requires one indistinguishable failure rather than a JSON
   * 404 for unmatched paths.
   */
  function handle(req, res, url) {
    const target = url ? `${url.pathname}${url.search}` : String(req.url ?? '/');
    const response = respond({ method: req.method, target, headers: req.headers ?? {} });
    res.writeHead(response.status, response.headers);
    if (req.method === 'HEAD' || response.body === undefined || response.body === '') {
      res.end();
    } else {
      res.end(response.body);
    }
    return true;
  }

  return {
    respond,
    handle,
    reader,
    capabilities: originCapabilities(),
    routes: PREVIEW_ROUTE_INVENTORY,
  };
}
