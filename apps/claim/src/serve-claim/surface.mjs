// The claim origin's CTA surface (M4 workstream A).
//
// docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §1/§6: the claim
// chrome is served by the authenticated claim origin, under the owner-claim
// session, anchored `claim-portal-chrome`. The untrusted preview origin never
// gets a claim route. This module is the claim origin's HTTP half: it serves
// `GET|HEAD /claim` and accepts the CTA's two controls separately
// (`POST /claim/tier-choice`, `POST /claim/assistance`).
//
// The surface is deliberately injectable:
//
//   authorize(req)                 -> session | null   (the platform's session)
//   loadCta({ session })           -> { ok, cta } | { status, error }
//   recordTierChoice({ session, choice })   -> API-like result
//   recordAssistance({ session, record })   -> API-like result
//
// The wiring stream supplies the real owner-claim session and the server-to-
// server call to apps/api (`apps-talk-over-http`); this slice supplies the
// chrome and its two-act separation. No session key, credential or cookie
// lives in this module, and its responses never set one.
//
// Request identity comes from the session only. A body that tries to name a
// workspace, lead, price, tier on the assistance act, or any field beyond the
// frozen allowlist is refused before any callback runs. The CSRF token is
// session-bound and checked in constant time.

import { randomBytes, timingSafeEqual } from 'node:crypto';

import {
  CLAIM_TIERS,
  recordAssistanceRequest,
  recordTierChoice,
} from '../../../../src/claim/claim-cta-rules.mjs';
import { renderClaimCta } from './claim-chrome.mjs';

export const CLAIM_CTA_PAGE_PATH = '/claim';
export const CLAIM_CTA_TIER_CHOICE_PATH = '/claim/tier-choice';
export const CLAIM_CTA_ASSISTANCE_PATH = '/claim/assistance';

export const CLAIM_CTA_ORIGIN_ROUTES = Object.freeze([
  Object.freeze({ method: 'GET', path: CLAIM_CTA_PAGE_PATH }),
  Object.freeze({ method: 'HEAD', path: CLAIM_CTA_PAGE_PATH }),
  Object.freeze({ method: 'POST', path: CLAIM_CTA_TIER_CHOICE_PATH }),
  Object.freeze({ method: 'POST', path: CLAIM_CTA_ASSISTANCE_PATH }),
]);

const CLAIM_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const SECURITY_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'content-security-policy': CLAIM_CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
});

const MAX_BODY_BYTES = 16 * 1024;
const TIER_FORM_FIELDS = Object.freeze(['csrf_token', 'tier']);
const ASSISTANCE_FORM_FIELDS = Object.freeze(['csrf_token']);

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function send(res, status, { contentType, body = '' } = {}) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': payload.length,
    ...SECURITY_HEADERS,
  });
  if (res.req?.method === 'HEAD') {
    res.end();
  } else {
    res.end(payload);
  }
}

function sendHtml(res, status, html) {
  send(res, status, { contentType: 'text/html; charset=utf-8', body: html });
}

function sendJson(res, status, body) {
  send(res, status, { contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        resolve({ error: 'body_too_large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return resolve({ error: 'body_too_large' });
      const raw = Buffer.concat(chunks).toString('utf8');
      const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
      if (contentType.startsWith('application/x-www-form-urlencoded')) {
        return resolve({ fields: Object.fromEntries(new URLSearchParams(raw)) });
      }
      if (contentType.startsWith('application/json')) {
        try {
          const parsed = raw === '' ? {} : JSON.parse(raw);
          return resolve(isPlainObject(parsed) ? { fields: parsed } : { error: 'invalid_body' });
        } catch {
          return resolve({ error: 'invalid_body' });
        }
      }
      if (raw === '') return resolve({ fields: {} });
      return resolve({ error: 'unsupported_content_type' });
    });
    req.on('error', () => resolve({ error: 'invalid_body' }));
  });
}

function equalToken(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function extraFields(fields, allowed) {
  return Object.keys(fields).filter((name) => !allowed.includes(name));
}

function newAssistanceId() {
  return `asr_${randomBytes(10).toString('hex')}`;
}

function normalizeApiResult(result, key) {
  if (isPlainObject(result) && Number.isInteger(result.status)) {
    return { status: result.status, body: result.body ?? {} };
  }
  if (result && result.ok === true) {
    return { status: 200, body: { [key]: result[key] ?? null } };
  }
  if (result && result.ok === false) {
    return { status: Number.isInteger(result.status) ? result.status : 422, body: { error: result.refusal ?? 'refused' } };
  }
  return { status: 502, body: { error: 'claim_api_unavailable' } };
}

/**
 * Build the claim CTA surface. Throws when a required collaborator is absent:
 * the claim origin cannot serve an unauthenticated CTA, render without a
 * loader, or record an act without its API call.
 */
export function createClaimCtaSurface({
  authorize,
  loadCta,
  recordTierChoice: recordChoice,
  recordAssistance,
  now = () => new Date().toISOString(),
  actionPrefix = CLAIM_CTA_PAGE_PATH,
  pageOptions = () => ({}),
  renderResult = null,
} = {}) {
  for (const [name, value] of Object.entries({ authorize, loadCta, recordChoice, recordAssistance })) {
    if (typeof value !== 'function') throw new Error(`createClaimCtaSurface needs ${name}()`);
  }
  const prefix = String(actionPrefix).replace(/\/+$/, '') || CLAIM_CTA_PAGE_PATH;

  const sessionOf = async (req) => {
    const session = await authorize(req);
    if (!session || !session.workspace_id || !session.lead_ref || !session.artifact_id) return null;
    return session;
  };

  async function servePage(req, res) {
    const session = await sessionOf(req);
    if (!session) return reply(req, res, 'page', 401, { error: 'claim_session_required' });
    const loaded = await loadCta({ session });
    // An API refusal (an expired or revoked claim) keeps its own status.
    if (isPlainObject(loaded) && Number.isInteger(loaded.status) && loaded.status !== 200) {
      return reply(req, res, 'page', loaded.status, loaded.body ?? { error: 'claim_cta_unavailable' }, session);
    }
    const cta = isPlainObject(loaded) && loaded.cta !== undefined ? loaded.cta : loaded;
    if (!isPlainObject(cta)) return sendJson(res, 502, { error: 'claim_cta_unavailable' });
    // The CTA must be the one this session is bound to. A substituted
    // projection for another workspace, lead or artifact refuses before any
    // of it is rendered (the load callback is never trusted to pick a tenant).
    if (cta.workspace_id !== session.workspace_id
      || cta.lead_ref !== session.lead_ref
      || cta.artifact_id !== session.artifact_id) {
      return sendJson(res, 409, { error: 'claim_cta_mismatch' });
    }
    const rendered = renderClaimCta(cta, {
      ...pageOptions({ session }),
      actionPrefix: prefix,
      csrfToken: typeof session.csrf_token === 'string' ? session.csrf_token : '',
    });
    if (!rendered.ok) return sendJson(res, 422, { error: rendered.refusal });
    return sendHtml(res, 200, rendered.html);
  }

  // A browser form post (Accept: text/html) gets a page back when the claim
  // origin supplies `renderResult`; any other caller keeps the JSON answer.
  // The status is the same either way, so a refusal is never softened.
  const wantsHtml = (req) => typeof renderResult === 'function'
    && /\btext\/html\b/i.test(String(req.headers.accept ?? ''));

  function reply(req, res, act, status, body, session = null) {
    if (wantsHtml(req)) {
      const html = renderResult({ act, status, body, session });
      if (typeof html === 'string') return sendHtml(res, status, html);
    }
    return sendJson(res, status, body);
  }

  async function handleForm(req, res, { allowed, refusal }) {
    const session = await sessionOf(req);
    if (!session) return { session: null, status: 401, body: { error: 'claim_session_required' } };
    const parsed = await readBody(req);
    if (parsed.error) {
      const status = parsed.error === 'body_too_large' ? 413 : 400;
      return { session: null, status, body: { error: parsed.error } };
    }
    if (!equalToken(parsed.fields.csrf_token, session.csrf_token)) {
      return { session: null, status: 403, body: { error: 'csrf_invalid' } };
    }
    const extras = extraFields(parsed.fields, allowed);
    if (extras.length > 0) return { session: null, status: 400, body: { error: refusal } };
    return { session, fields: parsed.fields };
  }

  async function postTierChoice(req, res) {
    const form = await handleForm(req, res, {
      allowed: TIER_FORM_FIELDS,
      refusal: 'claim_bundles_assistance',
    });
    if (!form.session) return reply(req, res, 'tier-choice', form.status, form.body);
    const tier = form.fields.tier;
    if (!CLAIM_TIERS.includes(tier)) {
      return reply(req, res, 'tier-choice', 422, { error: 'tier_choice_malformed' });
    }
    const choice = {
      workspace_id: form.session.workspace_id,
      lead_ref: form.session.lead_ref,
      tier,
      chosen_at: now(),
    };
    const verdict = recordTierChoice(choice);
    if (!verdict.ok) return reply(req, res, 'tier-choice', 422, { error: verdict.refusal });
    const result = normalizeApiResult(await recordChoice({ session: form.session, choice }), 'choice');
    return reply(req, res, 'tier-choice', result.status, result.body, form.session);
  }

  async function postAssistance(req, res) {
    const form = await handleForm(req, res, {
      allowed: ASSISTANCE_FORM_FIELDS,
      refusal: 'assistance_request_overprivileged',
    });
    if (!form.session) return reply(req, res, 'assistance', form.status, form.body);
    const record = {
      schema_version: 1,
      kind: 'assistance-request-record',
      assistance_id: newAssistanceId(),
      workspace_id: form.session.workspace_id,
      lead_ref: form.session.lead_ref,
      requested_at: now(),
      claim_ref: typeof form.session.claim_id === 'string' ? form.session.claim_id : null,
    };
    const verdict = recordAssistanceRequest(record);
    if (!verdict.ok) return reply(req, res, 'assistance', 422, { error: verdict.refusal });
    const result = normalizeApiResult(await recordAssistance({ session: form.session, record: verdict.record }), 'record');
    return reply(req, res, 'assistance', result.status, result.body, form.session);
  }

  /**
   * Handle one claim-origin request. Returns false when the path is not the
   * claim surface's, so the server edge can answer its own 404 and no preview
   * route is ever intercepted here.
   */
  async function handle(req, res, url) {
    try {
      return await route(req, res, url);
    } catch {
      if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
      return true;
    }
  }

  async function route(req, res, url) {
    const pathname = url.pathname;
    const owns = pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (!owns) return false;
    if (url.search !== '') {
      sendJson(res, 400, { error: 'claim_query_not_allowed' });
      return true;
    }

    if (pathname === prefix) {
      if (req.method === 'GET' || req.method === 'HEAD') await servePage(req, res);
      else sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    if (pathname === `${prefix}/tier-choice`) {
      if (req.method === 'POST') await postTierChoice(req, res);
      else sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    if (pathname === `${prefix}/assistance`) {
      if (req.method === 'POST') await postAssistance(req, res);
      else sendJson(res, 405, { error: 'method_not_allowed' });
      return true;
    }
    sendJson(res, 404, { error: 'not_found' });
    return true;
  }

  return {
    handle,
    servePage,
    postTierChoice,
    postAssistance,
    routes: CLAIM_CTA_ORIGIN_ROUTES.map((route) => ({ ...route })),
  };
}

/**
 * Mount the claim CTA surface on a claim-origin router. The scaffold router is
 * exact method + path, so the four routes are registered explicitly. The
 * wiring stream mounts this on the claim host only; it must never be mounted
 * on the untrusted preview origin's router.
 */
export function registerClaimCtaRoutes({ add, ...options } = {}) {
  if (typeof add !== 'function') {
    throw new Error('registerClaimCtaRoutes needs the claim-origin router edge (add)');
  }
  const surface = createClaimCtaSurface(options);
  const prefix = String(options.actionPrefix ?? CLAIM_CTA_PAGE_PATH).replace(/\/+$/, '') || CLAIM_CTA_PAGE_PATH;
  add('GET', prefix, surface.servePage);
  add('HEAD', prefix, surface.servePage);
  add('POST', `${prefix}/tier-choice`, surface.postTierChoice);
  add('POST', `${prefix}/assistance`, surface.postAssistance);
  return surface;
}
