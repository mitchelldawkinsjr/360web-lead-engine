// HTTP surface of the consented lifecycle events slice (M4).
//
// The scaffold owns the HTTP edge (src/server.mjs): bearer authentication,
// token scope and workspace scoping happen once there. This module exposes
// exactly one seam — `registerConsentedLifecycleRoutes({ add, scoped, db,
// config, credentials, adapter, now })` — so the wiring stream adds a single
// call to src/server.mjs.
//
//   GET  /v1/lifecycle-events?claim_id=   an admin reads one claim's timeline
//   POST /v1/lifecycle-events/deliver     the contract-frozen delivery counter
//   GET  /v1/lifecycle-events/deliver     refused: the counter is POST-only
//
// The delivery counter is not an admin route. Its bearer token is a delivery
// credential, resolved by the receiver's own key-store read; the workspace
// comes from that credential, never from the envelope. The counter accepts a
// signed, versioned event and decides first-ness from the workspace ledger.
//
// A query string on either delivery method refuses `delivery_route_forbidden`
// before a byte of the body is read (§3). The POST body is the delivery
// envelope itself; nothing identity-shaped rides a URL at this boundary.

import { DELIVERY_ROUTE } from '../../../../src/events/lifecycle-events-rules.mjs';
import { resolveLifecycleCredential } from './credentials.mjs';
import { createLifecycleEventService } from './events.mjs';

export const CONSENTED_LIFECYCLE_PATHS = Object.freeze({
  events: '/v1/lifecycle-events',
  delivery: DELIVERY_ROUTE,
});

/** The declared surface, for the wiring stream and the scope probe. */
export const CONSENTED_LIFECYCLE_ROUTES = Object.freeze([
  { method: 'GET', path: CONSENTED_LIFECYCLE_PATHS.events, scope: 'admin', body: false },
  { method: 'POST', path: CONSENTED_LIFECYCLE_PATHS.delivery, scope: 'delivery-credential', body: true },
  { method: 'GET', path: CONSENTED_LIFECYCLE_PATHS.delivery, scope: 'delivery-credential', body: false },
]);

const MAX_BODY_BYTES = 1024 * 1024;
const REFUSAL_STATUS = Object.freeze({
  delivery_route_forbidden: 403,
  delivery_unauthenticated: 401,
  delivery_direction_mismatch: 403,
  delivery_stale: 409,
});

const statusFor = (refusal) => REFUSAL_STATUS[refusal] ?? 422;

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function bearerToken(req) {
  return /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;
}

// The scaffold's body reader lives inside createApp and is not exported. This
// mirror is the same cap and the same JSON contract; the M1 server tests own
// the edge's own behavior.
function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        resolve({ error: 'body_too_large' });
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      try {
        resolve({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        resolve({ error: 'invalid_json' });
      }
    });
  });
}

/**
 * Register the area's routes on the scaffold router and return the service,
 * so the wiring stream can hand the same instance to the claim, download,
 * CTA, import and order slices that own the emission roots.
 */
export function registerConsentedLifecycleRoutes({
  add,
  scoped,
  db,
  config = {},
  credentials,
  adapter,
  now,
} = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function') {
    throw new Error('registerConsentedLifecycleRoutes needs the scaffold edge: add, scoped');
  }
  if (!db) throw new Error('registerConsentedLifecycleRoutes needs the live SQLite store');

  const configured = credentials ?? config.lifecycleCredentials ?? [];
  const service = createLifecycleEventService(db, {
    now: now ?? config.now,
    credentials: configured,
    adapter,
  });

  add('GET', CONSENTED_LIFECYCLE_PATHS.events, scoped('admin', (ctx, _req, url) => {
    const claimRef = (url.searchParams.get('claim_id') ?? '').trim() || null;
    return {
      status: 200,
      body: { events: service.list(ctx.workspaceId, claimRef) },
    };
  }));

  add('POST', CONSENTED_LIFECYCLE_PATHS.delivery, async (req, res, url) => {
    if (url.search) {
      return sendJson(res, 403, { error: 'delivery_route_forbidden' });
    }
    const { value, error } = await readJson(req);
    if (error) {
      return sendJson(res, error === 'body_too_large' ? 413 : 400, { error });
    }
    const credential = resolveLifecycleCredential({
      token: bearerToken(req),
      credentials: service.credentials,
    });
    const verdict = service.receive({ credential, delivered: value ?? {} });
    if (!verdict.ok) {
      return sendJson(res, statusFor(verdict.refusal), { error: verdict.refusal });
    }
    return sendJson(res, 200, {
      ok: true,
      first: verdict.first,
      event: verdict.event,
      accepted_at: verdict.accepted_at,
    });
  });

  add('GET', CONSENTED_LIFECYCLE_PATHS.delivery, (_req, res) => {
    sendJson(res, 403, { error: 'delivery_route_forbidden' });
  });

  return service;
}
