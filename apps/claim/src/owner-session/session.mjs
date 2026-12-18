// The owner-claim session (docs/architecture/CLAIM-ORIGIN.md).
//
// docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §1 and §5: the claim
// origin is the only origin that holds an owner session, and its cookie is
// host-only (`__Host-` prefix: no Domain, Path=/, Secure), HttpOnly and
// SameSite=Lax, under a name and key no other origin uses.
//
// The session is stateless: the cookie carries the claim binding the API
// returned at sign-in, sealed with AES-256-GCM under a key derived from
// CLAIM_SESSION_KEY_HEX. Nothing in it is a credential for the API: every
// later call still goes through the claim origin's own service token, and the
// API re-reads the stored claim (owner, lifetime, revocation) on each one.
// The session ends when the claim's lifetime does.
//
// The CSRF token is derived from the session's random id under a second
// derived key, so it is bound to this session and needs no server state.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = '__Host-lead_engine_claim';
const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const SESSION_FIELDS = Object.freeze([
  'v', 'sid', 'workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256',
  'claim_id', 'owner_ref', 'exp', 'business_name',
]);

function deriveKey(master, label) {
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `lead-engine-claim-session:${label}`, 32));
}

function parseCookies(header) {
  const jar = new Map();
  for (const part of String(header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at <= 0) continue;
    const name = part.slice(0, at).trim();
    if (!jar.has(name)) jar.set(name, part.slice(at + 1).trim());
  }
  return jar;
}

function cookie(value, maxAgeSeconds) {
  return [
    `${SESSION_COOKIE}=${value}`,
    'Path=/',
    'Secure',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ].join('; ');
}

/**
 * `sessionKeyHex` is the 32-byte master key; `now()` returns an ISO instant.
 */
export function createSessionStore({ sessionKeyHex, now = () => new Date().toISOString() }) {
  if (!/^[0-9a-f]{64}$/.test(String(sessionKeyHex ?? ''))) {
    throw new Error('createSessionStore needs a 64-hex-character session key');
  }
  const master = Buffer.from(sessionKeyHex, 'hex');
  const sealKey = deriveKey(master, 'seal');
  const csrfKey = deriveKey(master, 'csrf');
  const nowSeconds = () => Math.floor(Date.parse(now()) / 1000);

  function seal(payload) {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', sealKey, iv);
    cipher.setAAD(Buffer.from(SESSION_COOKIE));
    const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
  }

  function unseal(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length > 4096) return null;
    const raw = Buffer.from(value, 'base64url');
    if (raw.length <= IV_BYTES + TAG_BYTES) return null;
    try {
      const decipher = createDecipheriv('aes-256-gcm', sealKey, raw.subarray(0, IV_BYTES));
      decipher.setAAD(Buffer.from(SESSION_COOKIE));
      decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
      const text = Buffer.concat([
        decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)),
        decipher.final(),
      ]).toString('utf8');
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  const csrfFor = (sid) => createHmac('sha256', csrfKey).update(`csrf\u0000${sid}`).digest('base64url');

  /** The Set-Cookie value opening a session for the API's claim grant. */
  function open(grant) {
    const session = {
      v: VERSION,
      sid: randomBytes(16).toString('base64url'),
      workspace_id: grant.workspace_id,
      lead_ref: grant.lead_ref,
      artifact_id: grant.artifact_id,
      bundle_sha256: grant.bundle_sha256,
      claim_id: grant.claim_id,
      owner_ref: grant.owner_ref,
      exp: grant.exp,
      business_name: typeof grant.business_name === 'string' ? grant.business_name : '',
    };
    for (const field of SESSION_FIELDS) {
      if (session[field] === undefined || session[field] === null || session[field] === '') {
        if (field !== 'business_name') throw new Error(`claim grant is missing ${field}`);
      }
    }
    if (!Number.isInteger(session.exp)) throw new Error('claim grant exp must be an integer');
    return cookie(seal(session), session.exp - nowSeconds());
  }

  /** The live session the request carries, with its CSRF token, or null. */
  function read(req) {
    const value = parseCookies(req.headers.cookie).get(SESSION_COOKIE);
    if (!value) return null;
    const session = unseal(value);
    if (!session || session.v !== VERSION || !SID_PATTERN.test(String(session.sid ?? ''))) return null;
    if (Object.keys(session).some((key) => !SESSION_FIELDS.includes(key))) return null;
    if (!Number.isInteger(session.exp) || nowSeconds() >= session.exp) return null;
    return { ...session, csrf_token: csrfFor(session.sid) };
  }

  /** Constant-time CSRF check for a form on a live session. */
  function csrfMatches(session, presented) {
    if (!session || typeof presented !== 'string') return false;
    const expected = Buffer.from(csrfFor(session.sid));
    const actual = Buffer.from(presented);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  return { open, read, csrfMatches, clear: () => cookie('', 0) };
}
