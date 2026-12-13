// The serve sandbox and the response policy of the untrusted origin
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §4–§6).
//
// Every response this origin sends — a served page, a served asset, robots.txt
// and the one safe failure alike — carries the byte-frozen sandbox set: the
// contract's CSP/sandbox/permissions headers composed with the preview links
// contract's robots and cache headers. The header bytes are imported from the
// owning rules modules, never restated here, so the two sets cannot drift.
//
// `finalizeResponse` is the single gate every outgoing response passes: no
// cookie, no non-GET/HEAD method, a byte-equal CSP, no tracking token in any
// header or in the served bytes, and no claim chrome anchor in preview bytes.
// A response that fails policy is replaced — never loosened — with the one
// indistinguishable safe failure.

import {
  FULL_PREVIEW_HEADERS,
  PREVIEW_CSP,
  checkChromeSeparation,
  checkUntrustedResponse,
} from '../../../../src/origin/origin-separation-rules.mjs';
import {
  safeFailureResponse,
  wrapServedPage,
  checkServedPage,
} from '../../../../src/preview/preview-link-rules.mjs';
import {
  wrapWithActivityNotice,
  checkActivityNotice,
} from '../../../../src/events/preview-activity-rules.mjs';

export const SANDBOX_VERSION = 1;

export { PREVIEW_CSP };

/**
 * The composed frozen header set for one response. Extra headers are limited
 * to the two transport headers a static response needs; the sandbox set is
 * never parameterised.
 */
export function sandboxHeaders({ contentType = 'text/html; charset=utf-8', contentLength } = {}) {
  const headers = { ...FULL_PREVIEW_HEADERS, 'Content-Type': contentType };
  if (Number.isInteger(contentLength)) headers['Content-Length'] = String(contentLength);
  return headers;
}

/** The one safe failure: status, frozen page, composed sandbox headers. */
export function safeFailure() {
  const frozen = safeFailureResponse();
  return {
    status: frozen.status,
    headers: sandboxHeaders({ contentLength: Buffer.byteLength(frozen.html) }),
    body: frozen.html,
    refusal: true,
  };
}

/**
 * Compose one served HTML page: the preview contract's chrome (unofficial
 * banner + robots meta), then the events contract's transparent activity
 * notice, then both contracts' own checks. Deliverable bytes are untouched
 * otherwise — preview = export bytes (storage §5).
 */
export function composeServedPage(html, { business_name } = {}) {
  const wrapped = wrapServedPage(html, { business_name });
  if (!wrapped.ok) return { ok: false, refusal: wrapped.refusal };
  const noticed = wrapWithActivityNotice(wrapped.html);
  if (!noticed.ok) return { ok: false, refusal: noticed.refusal };
  const page = noticed.html;
  const chrome = checkServedPage(page);
  if (!chrome.ok) return { ok: false, refusal: chrome.refusal };
  const notice = checkActivityNotice(page);
  if (!notice.ok) return { ok: false, refusal: notice.refusal };
  return { ok: true, html: page };
}

/**
 * The single response gate. Returns `{ ok: true, status, headers, body }` or
 * `{ ok: false, refusal }`; the caller answers a refusal with `safeFailure()`.
 *
 * `policyContent` is the bytes the policy scans (the page or asset content,
 * also for a HEAD that sends no body). `setCookies` exists only so the policy
 * can refuse one if a future edit ever produced it; this origin passes none.
 */
export function finalizeResponse({
  method,
  status = 200,
  contentType = 'text/html; charset=utf-8',
  body = '',
  policyContent = body,
  setCookies = [],
} = {}) {
  const headers = sandboxHeaders({ contentType, contentLength: Buffer.byteLength(body) });
  const policy = checkUntrustedResponse({
    method,
    headers,
    set_cookies: setCookies,
    content: policyContent,
  });
  if (!policy.ok) return { ok: false, refusal: policy.refusal };
  const chrome = checkChromeSeparation({
    served_by: 'preview',
    chrome: 'preview',
    content: policyContent,
  });
  if (!chrome.ok) return { ok: false, refusal: chrome.refusal };
  return { ok: true, status, headers, body };
}
