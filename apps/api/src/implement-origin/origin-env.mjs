// The authenticated origins' half of origin separation
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §1 and §5).
//
// The control plane provisions the untrusted preview origin. This module is
// that provisioning seam and the credential boundary around it:
//
//   - the preview process receives exactly the allowlisted settings, built
//     from explicit values — never a copy of the API's own environment;
//   - no credential value is valid on two origins, and a shared secret refuses
//     before the preview environment exists;
//   - a session cookie is issued only for the origin that owns that session
//     kind, always Host-only/Secure/HttpOnly with the frozen SameSite, and the
//     untrusted origin never receives one at all.
//
// The frozen rules (session kinds per origin, SameSite per kind, cookie
// attribute gates) live in src/origin/origin-separation-rules.mjs and are
// imported here, never restated: a disagreement loses to the contract.

import {
  SESSION_SAMESITE,
  checkAuthenticatedCookie,
  checkSessionScope,
} from '../../../../src/origin/origin-separation-rules.mjs';

// The untrusted process's environment. Deliberately the same five names the
// preview app's own capability record allows (apps/preview/src/implement-origin/
// capabilities.mjs); the two apps share contracts, not imports.
export const PREVIEW_ORIGIN_ENV_ALLOWLIST = Object.freeze([
  'HOST',
  'PORT',
  'PREVIEW_PROJECTION_FILE',
  'PREVIEW_ARTIFACT_ROOT',
  'PREVIEW_NOW',
]);

// The one credential the untrusted origin holds: read-only access to the
// artifact store, which on the VPS is a local directory read (ADR 0006) and
// therefore not a secret at all. Every authenticated credential family below
// must never be provisioned to it.
export const PREVIEW_ORIGIN_CREDENTIALS = Object.freeze([
  Object.freeze({ name: 'artifact-store-read-only', kind: 'filesystem-read', secret: false }),
]);
export const AUTHENTICATED_SECRET_NAME_PATTERN =
  /(^|_)(secret|token|password|credential|api[_-]?key|private[_-]?key|signing[_-]?key|session[_-]?key|ticket[_-]?key)(_|$)/i;

// Host-only cookies use the frozen session-cookie names; the two kinds are
// distinct so a leaked cookie of one kind is inert on the other origin.
export const SESSION_COOKIE_NAMES = Object.freeze({
  operator: '__Host-operator',
  'owner-claim': '__Host-ownerclaim',
});

/**
 * Build the untrusted origin's environment from explicit settings. Nothing is
 * copied from the API's process environment, so an operator's session key,
 * L&O ticket key, provider credential or Gmail refresh token cannot ride
 * along by accident. Undefined settings are omitted rather than stringified.
 */
export function previewOriginEnvironment({
  host,
  port,
  projectionFile,
  artifactRoot,
  now,
} = {}) {
  const env = {};
  const put = (name, value) => {
    if (value === undefined || value === null || value === '') return;
    env[name] = String(value);
  };
  put('HOST', host);
  put('PORT', port);
  put('PREVIEW_PROJECTION_FILE', projectionFile);
  put('PREVIEW_ARTIFACT_ROOT', artifactRoot);
  put('PREVIEW_NOW', now);

  for (const key of Object.keys(env)) {
    if (!PREVIEW_ORIGIN_ENV_ALLOWLIST.includes(key)) {
      return { ok: false, refusal: 'credential_shared_with_authenticated_origin', key };
    }
    if (AUTHENTICATED_SECRET_NAME_PATTERN.test(key)) {
      return { ok: false, refusal: 'credential_shared_with_authenticated_origin', key };
    }
  }
  return { ok: true, env };
}

/**
 * §5 No secret serves two origins: any value the authenticated origins call a
 * credential must not appear anywhere in the untrusted origin's settings, and
 * no credential value may be shared between the authenticated origins either.
 * The comparison is over values, so a copy under a different variable name
 * still refuses.
 */
export function assertNoCredentialServesTwoOrigins({
  authenticatedSecrets = [],
  previewEnv = {},
} = {}) {
  const secrets = (Array.isArray(authenticatedSecrets) ? authenticatedSecrets : [])
    .filter((value) => typeof value === 'string' && value.length > 0);
  for (const [key, value] of Object.entries(previewEnv)) {
    if (typeof value !== 'string') continue;
    if (secrets.includes(value)) {
      return { ok: false, refusal: 'credential_shared_with_authenticated_origin', key };
    }
  }
  return { ok: true };
}

/**
 * Issue a session cookie for the origin that owns the session kind. The
 * untrusted origin is refused outright: it accepts no session and sets no
 * cookie, so no cookie can be shared with it.
 *
 * The returned attributes round-trip through the frozen contract gate
 * (`checkAuthenticatedCookie`), so the cookie this module hands back is the
 * exact shape the contract rehearses: Host-only (no Domain), Secure,
 * HttpOnly, and the frozen SameSite (operator Strict, owner-claim Lax).
 */
export function issueSessionCookie({ origin, session, value } = {}) {
  const scope = checkSessionScope({ origin, session });
  if (!scope.ok) return { ok: false, refusal: scope.refusal };
  if (typeof value !== 'string' || value === '' || /[;\s]/.test(value)) {
    return { ok: false, refusal: 'session_wrong_origin' };
  }
  const cookie = {
    name: SESSION_COOKIE_NAMES[session],
    value,
    domain_attribute: null,
    secure: true,
    http_only: true,
    samesite: SESSION_SAMESITE[session],
    path: '/',
  };
  const verdict = checkAuthenticatedCookie({ origin, cookie });
  if (!verdict.ok) return { ok: false, refusal: verdict.refusal };
  return {
    ok: true,
    name: cookie.name,
    header: `${cookie.name}=${cookie.value}; Path=/; Secure; HttpOnly; SameSite=${cookie.samesite}`,
    attributes: {
      host_only: true,
      secure: true,
      http_only: true,
      samesite: cookie.samesite,
    },
  };
}

/** The session cookie names, exported for the console/claim wiring. */
export function sessionCookieName(session) {
  return SESSION_COOKIE_NAMES[session] ?? null;
}

// One place spells the SameSite value for a session kind.
export const sameSiteForSession = (session) => SESSION_SAMESITE[session] ?? null;
