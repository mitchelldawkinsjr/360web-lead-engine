// Executable rules for docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md
// (schema_version: 1). The second M3 bullet: the untrusted website
// origin is separate from the authenticated admin/API/claim controls;
// sandbox, CSP, safe asset paths, restricted network capabilities, and
// no shared auth cookies or secrets; preview and claim chrome served
// separately so exported files carry no outreach tracking.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Requests, cookies, projections, and chrome arrive as plain
// records and read back a verdict with a stable refusal code. The
// serve-time preview flow and tests/origin-separation-check.mjs import
// this same module so the contract cannot drift from its enforcement —
// the role src/preview/preview-link-rules.mjs plays for the first M3
// bullet.
//
// Layering: the preview links contract owns what the untrusted origin
// says (banner, robots, cache headers, the one safe failure) and the
// resolution guards this contract's rules feed; the artifact storage
// contract owns the manifest this contract's asset paths gate; the
// handoff contract owns the sealed-ticket claim exchange. This module
// imports the preview contract's canonical bytes (serve headers,
// banner chrome) rather than restating them, so a disagreement cannot
// arise to lose.

import { PREVIEW_CHROME, SERVE_HEADERS } from '../preview/preview-link-rules.mjs';

export const ORIGIN_SEPARATION_RULES_VERSION = 1;

// §1 Two trust classes over three origin kinds. Hosts are per-deploy
// (contract open point 1); the class rules are the freeze.
export const ORIGIN_KINDS = ['preview', 'claim', 'admin-api'];
export const TRUST_CLASSES = {
  preview: 'untrusted',
  claim: 'authenticated',
  'admin-api': 'authenticated'
};
export const SESSION_KINDS = ['operator', 'owner-claim'];
// The session kind each origin accepts; the untrusted origin accepts
// none at all.
export const SESSION_BY_ORIGIN = {
  preview: null,
  claim: 'owner-claim',
  'admin-api': 'operator'
};

// §4 The frozen serve sandbox, byte-equal on every response the
// untrusted origin sends — site pages and safe failures alike. A CSP
// that is not byte-equal this one is refused (sandbox_csp_missing).
// sandbox allow-scripts: the served page runs in an opaque origin (no
// same-origin access — document.cookie and storage are unavailable
// even to delivered JS) with forms, popups, and top navigation blocked;
// only scripts stay allowed so a compliant export's enhancement JS
// runs. connect-src 'none' is the browser-level network kill.
export const PREVIEW_CSP =
  "default-src 'none'; img-src 'self'; media-src 'self'; "
  + "style-src 'self' 'unsafe-inline'; script-src 'self'; "
  + "manifest-src 'self'; connect-src 'none'; worker-src 'none'; "
  + "form-action 'none'; frame-ancestors 'none'; base-uri 'none'; "
  + 'sandbox allow-scripts';

export const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), '
  + 'serial=(), bluetooth=(), browsing-topics=()';

// §4 This contract's sandbox headers; the robots and cache headers are
// the preview links contract's SERVE_HEADERS, imported (never restated)
// and composed into FULL_PREVIEW_HEADERS so the two sets cannot drift.
export const PREVIEW_RESPONSE_HEADERS = {
  'Content-Security-Policy': PREVIEW_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': PERMISSIONS_POLICY
};

export const FULL_PREVIEW_HEADERS = {
  ...SERVE_HEADERS,
  ...PREVIEW_RESPONSE_HEADERS
};

// §5 Session cookie shape: SameSite frozen per session kind — operator
// Strict (the console is never entered cross-site), owner-claim Lax
// (the claimer may return from the L&O handoff redirect on a top-level
// GET). Host-only, Secure, and HttpOnly are enforced as attribute
// guards in checkAuthenticatedCookie.
export const SESSION_SAMESITE = { 'owner-claim': 'Lax', operator: 'Strict' };

// §6 The claim chrome anchor. The preview banner's anchor is the
// preview contract's own (derived from its canonical bytes below, not
// restated); the two anchors make either chrome crossing origins
// detectable by id.
export const CLAIM_CHROME_ID = 'claim-portal-chrome';
const bannerAnchor = /id="([^"]+)"/.exec(PREVIEW_CHROME.bannerHtml);
export const PREVIEW_BANNER_ID = bannerAnchor ? bannerAnchor[1] : null;

// §6/§4 Tracking tokens: never in either chrome's bytes nor in any
// serve header. Mirrors the storage contract's stored-bytes denylist
// (tests/artifact-check.mjs) minus the tokens that would collide with
// the serve-time chrome itself, plus sendBeacon for the serve header.
export const TRACKING_TOKENS = [
  'googletagmanager', 'google-analytics', 'gtag(', 'fbq(',
  'connect.facebook.net', 'scorecardresearch', 'sendbeacon',
  'utm_source=', 'utm_medium=', 'utm_campaign='
];

// §2 The resolution projection allowlist: every field the untrusted
// origin may hold. revoked_by/revoke_reason, suppression reasons,
// contact channels, and cost figures stay behind by construction.
export const PREVIEW_PROJECTION_FIELDS = {
  link: [
    'workspace_id', 'lead_ref', 'artifact_id', 'token_sha256',
    'issued_at', 'expires_at', 'revoked_at'
  ],
  version: ['approval_state', 'qa_result'],
  lead: ['suppressed'],
  files: ['path', 'sha256']
};

// §3 The out-of-band records that live beside files/, never inside it —
// refused by the manifest gate, listed here so the intent is explicit.
export const INTERNAL_RECORD_BASENAMES = [
  'manifest.json', 'generation.json', 'asset-licenses.json', 'bundle.zip'
];

// Stable refusal vocabulary (contract §2–§6). Every code is internal
// log only: a refusal on the untrusted origin answers with the preview
// contract's one indistinguishable safe failure. Adding a code is a
// contract change and needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'malformed_path', 'unsafe_path', 'path_not_in_manifest',
  'cookie_on_untrusted_origin', 'claim_control_on_untrusted_origin',
  'sandbox_csp_missing', 'tracking_in_chrome', 'chrome_crossed_origins',
  'cookie_not_host_only', 'cookie_not_secure', 'cookie_not_http_only',
  'cookie_samesite_mismatch', 'session_wrong_origin',
  'projection_overprivileged'
];

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

const headerValue = (headers, name) => {
  if (!headers || typeof headers !== 'object') return undefined;
  const key = Object.keys(headers).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase()
  );
  return key === undefined ? undefined : headers[key];
};

const carriesTracking = (...surfaces) => {
  const haystack = surfaces.filter((surface) => typeof surface === 'string')
    .join('\n').toLowerCase();
  return TRACKING_TOKENS.some((token) => haystack.includes(token));
};

// §3 Safe asset paths: the servable set is exactly the pinned version's
// manifest entries. One percent-decode, then refuse unsafe shapes, then
// refuse anything not byte-equal a manifest entry — internal records
// included, because they are not manifest entries either.
export function servableAssetPath(requestPath, manifestPaths) {
  if (typeof requestPath !== 'string' || requestPath === '') {
    return { ok: false, refusal: 'malformed_path' };
  }
  let decoded;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return { ok: false, refusal: 'malformed_path' };
  }
  if (decoded === '' || decoded.startsWith('/') || decoded.includes('\\')
    || CONTROL_CHARS.test(decoded)
    || decoded.split('/').some((segment) => segment === '..')) {
    return { ok: false, refusal: 'unsafe_path' };
  }
  if (!Array.isArray(manifestPaths) || !manifestPaths.includes(decoded)) {
    return { ok: false, refusal: 'path_not_in_manifest' };
  }
  return { ok: true, path: decoded };
}

// §1/§5 Session scope: a session kind is valid only on the origin kind
// that owns it; the untrusted origin accepts none at all. Distinct
// cookie names and validation keys make a leaked cookie of one kind
// inert on the other origin — this guard is the belt to that brace.
export function checkSessionScope({ origin, session } = {}) {
  const expected = SESSION_BY_ORIGIN[origin];
  if (expected === undefined) return { ok: false, refusal: 'session_wrong_origin' };
  if (session !== expected) return { ok: false, refusal: 'session_wrong_origin' };
  return { ok: true };
}

// §5 Authenticated session cookies: Host-only (any Domain attribute is
// the one shape that can span hosts, so it never exists), Secure,
// HttpOnly, and the frozen SameSite for the session kind the origin
// accepts. The untrusted origin never reaches this function's ok path —
// it accepts no session at all.
export function checkAuthenticatedCookie({ origin, cookie } = {}) {
  const kind = SESSION_BY_ORIGIN[origin];
  if (kind === undefined || kind === null) {
    return { ok: false, refusal: 'session_wrong_origin' };
  }
  const attributes = cookie ?? {};
  const domain = attributes.domain_attribute;
  if (domain !== undefined && domain !== null && domain !== '') {
    return { ok: false, refusal: 'cookie_not_host_only' };
  }
  if (attributes.secure !== true) return { ok: false, refusal: 'cookie_not_secure' };
  if (attributes.http_only !== true) return { ok: false, refusal: 'cookie_not_http_only' };
  if (attributes.samesite !== SESSION_SAMESITE[kind]) {
    return { ok: false, refusal: 'cookie_samesite_mismatch' };
  }
  return { ok: true };
}

// §2 The untrusted origin's data: exactly the resolution projection.
// Any field beyond the frozen allowlist — contact channels, suppression
// reasons, revocation identities, claim ticket fields, cost figures,
// whole extra sections — is over-privileged and refused.
export function checkProjection(projection) {
  if (!projection || typeof projection !== 'object' || Array.isArray(projection)) {
    return { ok: false, refusal: 'projection_overprivileged' };
  }
  const allowed = PREVIEW_PROJECTION_FIELDS;
  for (const section of Object.keys(projection)) {
    if (!(section in allowed)) {
      return { ok: false, refusal: 'projection_overprivileged' };
    }
  }
  for (const section of ['link', 'version', 'lead']) {
    const value = projection[section];
    if (value === undefined) continue;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, refusal: 'projection_overprivileged' };
    }
    for (const field of Object.keys(value)) {
      if (!allowed[section].includes(field)) {
        return { ok: false, refusal: 'projection_overprivileged' };
      }
    }
  }
  if (projection.files !== undefined) {
    if (!Array.isArray(projection.files)) {
      return { ok: false, refusal: 'projection_overprivileged' };
    }
    for (const file of projection.files) {
      if (!file || typeof file !== 'object' || Array.isArray(file)) {
        return { ok: false, refusal: 'projection_overprivileged' };
      }
      for (const field of Object.keys(file)) {
        if (!allowed.files.includes(field)) {
          return { ok: false, refusal: 'projection_overprivileged' };
        }
      }
    }
  }
  return { ok: true };
}

// §4/§5/§6 The untrusted origin's response policy, guards in the
// contract's order; the first refusal wins. A passing response carries
// the composed frozen header set, sets no cookie, answers no active
// control, and carries no tracking in headers or chrome bytes.
export function checkUntrustedResponse({ method, headers, set_cookies, content } = {}) {
  // 1. The untrusted origin sets no cookie, ever — even the safe
  //    failure must answer without one.
  const cookies = Array.isArray(set_cookies)
    ? set_cookies
    : set_cookies ? [set_cookies] : [];
  if (cookies.length > 0) {
    return { ok: false, refusal: 'cookie_on_untrusted_origin' };
  }
  // 2. Claim controls are active and authenticated; none exists here.
  //    (Mirror of the preview contract's resolution guard 1 at the
  //    origin-policy layer; keep in sync by contract review.)
  if (method !== 'GET' && method !== 'HEAD') {
    return { ok: false, refusal: 'claim_control_on_untrusted_origin' };
  }
  // 3. The sandbox CSP is byte-equal the frozen one on every response.
  if (headerValue(headers, 'Content-Security-Policy') !== PREVIEW_CSP) {
    return { ok: false, refusal: 'sandbox_csp_missing' };
  }
  // 4. No tracking token rides any header value or the served bytes.
  if (carriesTracking(...Object.values(headers ?? {}), content)) {
    return { ok: false, refusal: 'tracking_in_chrome' };
  }
  return { ok: true };
}

// §6 Preview and claim chrome are disjoint byte sets served by disjoint
// origins; whichever crossing appears, it refuses with one code. The
// admin/API origin serves neither chrome — operators review concepts at
// the preview origin or in QA screenshots.
export function checkChromeSeparation({ served_by, chrome, content } = {}) {
  const body = typeof content === 'string' ? content : '';
  // 1. Tracking first: neither chrome ever carries it.
  if (carriesTracking(body)) {
    return { ok: false, refusal: 'tracking_in_chrome' };
  }
  // 2. Unknown vocabulary fails closed rather than passing.
  if (!ORIGIN_KINDS.includes(served_by) || !['preview', 'claim'].includes(chrome)) {
    return { ok: false, refusal: 'chrome_crossed_origins' };
  }
  // 3. Chrome matches its origin; the admin/API origin serves neither.
  if (served_by === 'admin-api') {
    return { ok: false, refusal: 'chrome_crossed_origins' };
  }
  if (served_by !== chrome) {
    return { ok: false, refusal: 'chrome_crossed_origins' };
  }
  // 4. The anchors never cross: each chrome contains only its own id.
  const hasClaim = body.includes(CLAIM_CHROME_ID);
  const hasBanner = PREVIEW_BANNER_ID !== null && body.includes(PREVIEW_BANNER_ID);
  if (chrome === 'preview' && hasClaim) {
    return { ok: false, refusal: 'chrome_crossed_origins' };
  }
  if (chrome === 'claim' && hasBanner) {
    return { ok: false, refusal: 'chrome_crossed_origins' };
  }
  return { ok: true };
}
