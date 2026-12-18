// Owner sign-in, sign-out and the ZIP download on the claim origin
// (docs/architecture/CLAIM-ORIGIN.md).
//
//   GET  /c/<entry token>   the code page for a live invite
//   POST /c/<entry token>   code -> API verification + claim -> session -> /claim
//   GET  /claim/download    the session's bound ZIP, streamed from the API
//   POST /claim/sign-out    ends the session (CSRF-checked)
//
// The link alone grants nothing (owner verification §3): the code from the
// business email is required, and the API checks it, its expiry and its
// attempt cap. A malformed code is refused here so it never spends an attempt.
// Every response is no-store and every POST must come from this origin.

import { Readable } from 'node:stream';

import { codePage, refusalPage, messagePage } from './pages.mjs';

export const ENTRY_PREFIX = '/c/';
export const DOWNLOAD_PATH = '/claim/download';
export const SIGN_OUT_PATH = '/claim/sign-out';
const ENTRY_TOKEN_PATTERN = /^cle_[A-Za-z0-9_-]{43}$/;
const MAX_FORM_BYTES = 4 * 1024;

export const CLAIM_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'content-security-policy': CLAIM_CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
});

export function sendHtml(res, status, html, extra = {}) {
  const payload = Buffer.from(html, 'utf8');
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': payload.length,
    ...SECURITY_HEADERS,
    ...extra,
  });
  res.end(res.req?.method === 'HEAD' ? undefined : payload);
}

/**
 * A POST is accepted only from this origin: a cross-site Origin or
 * Sec-Fetch-Site refuses before any session or API work.
 */
export function sameOrigin(req, origin) {
  const presented = req.headers.origin;
  if (presented !== undefined && presented !== origin) return false;
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  return true;
}

function readForm(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_FORM_BYTES) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const type = String(req.headers['content-type'] ?? '').toLowerCase();
      if (!type.startsWith('application/x-www-form-urlencoded')) return resolve(null);
      resolve(Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    });
    req.on('error', () => resolve(null));
  });
}

export function createOwnerEntry({ api, sessions, origin }) {
  async function entry(req, res, url) {
    const token = url.pathname.slice(ENTRY_PREFIX.length);
    if (url.search !== '' || !ENTRY_TOKEN_PATTERN.test(token)) {
      return sendHtml(res, 404, refusalPage(404, 'entry_not_found'));
    }
    const action = `${ENTRY_PREFIX}${token}`;

    if (req.method === 'GET' || req.method === 'HEAD') {
      const resolved = await api.resolveEntry(token);
      if (resolved.status !== 200) return sendHtml(res, resolved.status, refusalPage(resolved.status, resolved.body?.error));
      return sendHtml(res, 200, codePage({ businessName: resolved.body.entry.business_name, action }));
    }
    if (req.method !== 'POST') return sendHtml(res, 405, refusalPage(405, 'method_not_allowed'), { allow: 'GET, HEAD, POST' });
    if (!sameOrigin(req, origin)) return sendHtml(res, 403, refusalPage(403, 'csrf_invalid'));

    const form = await readForm(req);
    const fields = form ? Object.keys(form) : [];
    const code = String(form?.code ?? '').replace(/\s+/g, '');
    if (!form || fields.length !== 1 || fields[0] !== 'code' || !/^\d{6}$/.test(code)) {
      const resolved = await api.resolveEntry(token);
      if (resolved.status !== 200) return sendHtml(res, resolved.status, refusalPage(resolved.status, resolved.body?.error));
      return sendHtml(res, 400, codePage({
        businessName: resolved.body.entry.business_name,
        action,
        error: 'Enter the 6 digits from the email.',
      }));
    }

    const done = await api.completeEntry(token, code);
    if (done.status === 200 && done.body?.grant) {
      let cookie;
      try {
        cookie = sessions.open(done.body.grant);
      } catch {
        return sendHtml(res, 502, refusalPage(502, 'claim_api_unavailable'));
      }
      res.writeHead(303, { location: '/claim', 'set-cookie': cookie, ...SECURITY_HEADERS, 'content-length': 0 });
      return res.end();
    }
    if (done.status === 403 && done.body?.error === 'challenge_code_invalid') {
      const left = Number(done.body.attempts_remaining);
      const resolved = await api.resolveEntry(token);
      const businessName = resolved.status === 200 ? resolved.body.entry.business_name : '';
      return sendHtml(res, 403, codePage({
        businessName,
        action,
        error: `That code did not match. ${left === 1 ? '1 try left.' : `${left} tries left.`}`,
      }));
    }
    return sendHtml(res, done.status, refusalPage(done.status, done.body?.error));
  }

  async function download(req, res) {
    const session = sessions.read(req);
    if (!session) return sendHtml(res, 401, refusalPage(401, 'claim_session_required'));
    const result = await api.downloadZip(session);
    if (result.status !== 200) return sendHtml(res, result.status, refusalPage(result.status, result.body?.error));
    const upstream = result.response;
    const headers = {
      'content-type': 'application/zip',
      'content-disposition': 'attachment; filename="website.zip"',
      ...SECURITY_HEADERS,
    };
    const length = upstream.headers.get('content-length');
    if (length && /^\d+$/.test(length)) headers['content-length'] = length;
    res.writeHead(200, headers);
    if (req.method === 'HEAD' || !upstream.body) return res.end();
    Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
    return undefined;
  }

  async function signOut(req, res) {
    if (!sameOrigin(req, origin)) return sendHtml(res, 403, refusalPage(403, 'csrf_invalid'));
    const session = sessions.read(req);
    const form = await readForm(req);
    if (session && !sessions.csrfMatches(session, form?.csrf_token)) {
      return sendHtml(res, 403, refusalPage(403, 'csrf_invalid'));
    }
    return sendHtml(res, 200, messagePage({
      title: 'You are signed out',
      text: 'To come back, open the claim link from your email. If it was already used, reply to that email to ask for a new link.',
    }), { 'set-cookie': sessions.clear() });
  }

  return { entry, download, signOut };
}
