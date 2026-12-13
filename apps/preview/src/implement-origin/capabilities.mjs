// The untrusted origin's capabilities, frozen as data
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §2 and §5).
//
// Restricted by construction: a request is GET or HEAD of the public route
// set; egress is a read of the frozen version prefix in the artifact store and
// nothing else; there is no write anywhere; the origin accepts no session,
// sets no cookie and holds no credential that any authenticated origin also
// holds. The capability record below is the one copy, exported so the wiring
// stream, the tests and the boot check read the same freeze.
//
// Boot-time refusals here are process invariants, not HTTP answers: a refusal
// throws before the listener exists, and the label never becomes a response
// body (the frozen HTTP refusal vocabulary belongs to
// src/origin/origin-separation-rules.mjs and is not extended here).

export const ORIGIN_KIND = 'preview';
export const TRUST_CLASS = 'untrusted';

export const ALLOWED_METHODS = Object.freeze(['GET', 'HEAD']);

// §2 Egress: one direction, one shape. The origin reads frozen version bytes
// from its own artifact-store prefix; it has no route to the control-plane
// API, an external provider, the public internet, or any email path.
export const EGRESS_RULES = Object.freeze([
  Object.freeze({ kind: 'artifact-read', scope: '<artifact-root>/<artifact_id>/files' }),
]);
export const FORBIDDEN_EGRESS = Object.freeze([
  'control-plane-api',
  'external-provider',
  'public-internet',
  'email',
]);

// §2 Writes: none, anywhere. Revocation, expiry, G3 state and suppression all
// arrive through the projection; the origin never records a decision.
export const WRITE_CAPABILITIES = Object.freeze([]);

// §5 The untrusted origin accepts no session and sets no cookie. A request
// that presents another origin's session cookie is refused `session_wrong_origin`
// at the edge; its name is all the origin ever reads.
export const SESSIONS_ACCEPTED = Object.freeze([]);
export const COOKIES = Object.freeze({ sets: false, accepts: false });
export const SESSION_COOKIE_NAMES = Object.freeze([
  '__Host-operator',
  '__Host-ownerclaim',
  '__Host-owner-claim',
  'operator_session',
  'owner_claim_session',
  'session',
  'sid',
  'auth',
]);

// §5 Credentials: exactly one, the read-only artifact-store access. In the
// VPS deployment (ADR 0006) that is a local directory read, so the runtime
// holds no secret at all. Every family below belongs to an authenticated
// origin and must never be projected here.
export const CREDENTIALS = Object.freeze([
  Object.freeze({ name: 'artifact-store-read-only', kind: 'filesystem-read', secret: false }),
]);
export const AUTHENTICATED_ORIGIN_SECRET_PATTERN =
  /(^|_)(secret|token|password|credential|api[_-]?key|private[_-]?key|signing[_-]?key|session[_-]?key|ticket[_-]?key)(_|$)/i;

// The environment the untrusted process may hold. Anything else the operator
// provisions for the authenticated origins is not part of this process.
export const ORIGIN_ENV_ALLOWLIST = Object.freeze([
  'HOST',
  'PORT',
  'PREVIEW_PROJECTION_FILE',
  'PREVIEW_ARTIFACT_ROOT',
  'PREVIEW_NOW',
]);

/**
 * May the origin perform this outbound operation? Only a read of a file inside
 * the resolved version's `files/` prefix. Everything else — the control plane,
 * a provider, the internet, an email path — is refused.
 */
export function checkEgress({ kind, artifactId, path: assetPath } = {}) {
  if (kind !== 'artifact-read') return { ok: false, refusal: 'egress_not_permitted' };
  if (typeof artifactId !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(artifactId)) {
    return { ok: false, refusal: 'egress_not_permitted' };
  }
  if (typeof assetPath !== 'string' || assetPath === ''
    || assetPath.startsWith('/') || assetPath.includes('\\')
    || assetPath.split('/').some((segment) => segment === '..')) {
    return { ok: false, refusal: 'egress_not_permitted' };
  }
  return { ok: true, kind: 'artifact-read', artifactId, path: assetPath };
}

/** The session cookie name a request presents, if any; never the value. */
export function presentedSessionCookie(cookieHeader) {
  if (typeof cookieHeader !== 'string' || cookieHeader === '') return null;
  for (const pair of cookieHeader.split(';')) {
    const name = pair.split('=')[0].trim();
    if (!name) continue;
    if (SESSION_COOKIE_NAMES.includes(name)) return name;
    // The authenticated origins use the __Host-/__Secure- prefix convention;
    // this origin sets no cookie at all, so a prefixed one was never its own.
    if (/^__(Host|Secure)-/i.test(name)) return name;
  }
  return null;
}

/**
 * Boot-time credential boundary (§5): the untrusted process may hold the
 * allowlisted settings and one read credential, and no value it holds may be
 * a credential the authenticated origins keep. Refuses before the listener
 * exists; `key` names the offending variable, never its value.
 */
export function assertOriginEnvironment(env, { authenticatedSecretValues = [] } = {}) {
  const settings = env ?? {};
  for (const key of Object.keys(settings)) {
    if (ORIGIN_ENV_ALLOWLIST.includes(key)) continue;
    if (AUTHENTICATED_ORIGIN_SECRET_PATTERN.test(key)) {
      return { ok: false, refusal: 'credential_shared_with_authenticated_origin', key };
    }
  }
  const forbiddenValues = new Set(
    (Array.isArray(authenticatedSecretValues) ? authenticatedSecretValues : [])
      .filter((value) => typeof value === 'string' && value.length > 0),
  );
  if (forbiddenValues.size > 0) {
    for (const [key, value] of Object.entries(settings)) {
      if (typeof value === 'string' && forbiddenValues.has(value)) {
        return { ok: false, refusal: 'credential_shared_with_authenticated_origin', key };
      }
    }
  }
  return { ok: true };
}

/** The frozen capability record, for the wiring stream, tests and boot log. */
export function originCapabilities() {
  return {
    origin: ORIGIN_KIND,
    trust_class: TRUST_CLASS,
    methods: [...ALLOWED_METHODS],
    egress: EGRESS_RULES.map((rule) => ({ ...rule })),
    forbidden_egress: [...FORBIDDEN_EGRESS],
    writes: [...WRITE_CAPABILITIES],
    sessions: [...SESSIONS_ACCEPTED],
    cookies: { ...COOKIES },
    credentials: CREDENTIALS.map((credential) => ({ ...credential })),
  };
}
