// HTTP surface of the versioned claim exchange (M4, fourth bullet).
//
// docs/contracts/VERSIONED-CLAIM-EXCHANGE.md §3–§4 freezes two server-to-
// server routes, both POST-only literals with no query component:
//
//   POST /v1/claim-exchange/mint     { request: <sealed bridge request> }
//                                     -> { token: <sealed opaque token> }
//   POST /v1/claim-exchange/redeem   { token: <sealed opaque token> }
//                                     -> application/zip bytes, with the
//                                        delivery envelope in
//                                        `x-claim-exchange-delivery`
//
// There is no bearer authentication on these routes: the caller is the L&O
// backend and its credential is the per-purpose seal, not an operator token.
// The two routes live on the authenticated server origin, never the untrusted
// preview origin, and never the claimer's browser.
//
// A wrong method or any query string refuses `exchange_route_forbidden`
// before the body is read. The body allowlists are exact: `{ request }` at
// the mint and `{ token }` at the redemption. An artifact id, URL, account
// hint or deploy flag riding either body refuses by shape, so there is
// nothing to fetch and nowhere to point.
//
// The scaffold owns the HTTP edge (src/server.mjs); the wiring stream adds one
// registration call inside `createApp` after the store is open and passes the
// same clock it gives the app:
//
//   registerVersionedClaimExchangeRoutes({
//     add: (method, path, handler) => router.add(method, path, handler),
//     db, config, now,
//   });

import { createVersionedClaimExchange } from './exchange.mjs';
import { EXCHANGE_REQUEST_AAD, EXCHANGE_TOKEN_AAD, EXCHANGE_ROUTES } from '../../../../src/claim/claim-exchange-rules.mjs';

export const VERSIONED_CLAIM_EXCHANGE_PATHS = Object.freeze({
  mint: EXCHANGE_ROUTES.mint,
  redeem: EXCHANGE_ROUTES.redeem,
});

export const VERSIONED_CLAIM_EXCHANGE_ROUTES = Object.freeze([
  Object.freeze({ method: 'POST', path: EXCHANGE_ROUTES.mint, auth: 'seal:request' }),
  Object.freeze({ method: 'POST', path: EXCHANGE_ROUTES.redeem, auth: 'seal:token' }),
]);

const MAX_BODY_BYTES = 1024 * 1024;
const ROUTE_FORBIDDEN = 'exchange_route_forbidden';

const REFUSAL_STATUS = Object.freeze({
  exchange_route_forbidden: 403,
  exchange_request_malformed: 422,
  exchange_request_invalid: 422,
  exchange_audience_mismatch: 422,
  claim_unauthorized: 403,
  artifact_version_mismatch: 409,
  claim_revoked: 410,
  claim_expired: 410,
  exchange_redeem_malformed: 422,
  exchange_token_malformed: 422,
  exchange_token_invalid: 422,
  exchange_token_expired: 410,
  exchange_replay_denied: 410,
  bundle_unavailable: 404,
  bundle_mismatch: 409,
  exchange_delivery_malformed: 422,
  exchange_delivery_overprivileged: 422,
});

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function refuse(res, code) {
  sendJson(res, REFUSAL_STATUS[code] ?? 422, { error: code });
}

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        finish({ error: 'body_too_large' });
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => {
      if (settled) return;
      try {
        finish({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        finish({ error: 'invalid_json' });
      }
    });
    req.on('error', () => finish({ error: 'invalid_json' }));
  });
}

function exactFields(value, fields) {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== fields.length) return false;
  return fields.every((field) => field in value) && keys.every((key) => fields.includes(key));
}

function sendDelivery(res, { delivery, first, bytes }) {
  // The contract envelope is delivery-only and is validated by the pure gate.
  // `first` is the wire's retry marker from the acceptance surface; it rides
  // beside the envelope, never inside the frozen contract fields.
  const wire = { ...delivery, first };
  const header = Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url');
  res.writeHead(200, {
    'content-type': 'application/zip',
    'content-length': bytes.byteLength,
    'content-disposition': `attachment; filename="${delivery.exchange_id}.zip"`,
    'cache-control': 'no-store',
    'x-claim-exchange-delivery': header,
    'x-claim-exchange-first': first ? 'true' : 'false',
    'x-claim-exchange-id': delivery.exchange_id,
    'x-claim-bundle-zip-sha256': delivery.bundle_zip_sha256,
  });
  res.end(bytes);
}

/**
 * Build the request handler. Exported so the wiring stream can mount the same
 * behavior behind its own edge adapter without re-implementing the gate.
 */
export function createVersionedClaimExchangeHandler({ service } = {}) {
  if (!service || typeof service.mint !== 'function' || typeof service.redeem !== 'function') {
    throw new Error('createVersionedClaimExchangeHandler needs the versioned exchange service');
  }

  return async (req, res, url) => {
    if (req.method !== 'POST' || url.search !== '') {
      refuse(res, ROUTE_FORBIDDEN);
      return;
    }

    const { value, error } = await readJson(req);
    if (error) {
      const code = url.pathname === EXCHANGE_ROUTES.redeem
        ? 'exchange_redeem_malformed'
        : 'exchange_request_malformed';
      refuse(res, code);
      return;
    }

    if (url.pathname === EXCHANGE_ROUTES.mint) {
      if (!exactFields(value, ['request'])
        || typeof value.request !== 'string' || value.request === '') {
        refuse(res, 'exchange_request_malformed');
        return;
      }
      const result = service.mint({ requestBlob: value.request });
      if (!result.ok) {
        refuse(res, result.refusal);
        return;
      }
      sendJson(res, 200, { token: result.token });
      return;
    }

    if (url.pathname === EXCHANGE_ROUTES.redeem) {
      if (!exactFields(value, ['token'])
        || typeof value.token !== 'string' || value.token === '') {
        refuse(res, 'exchange_redeem_malformed');
        return;
      }
      const result = service.redeem({ tokenBlob: value.token });
      if (!result.ok) {
        refuse(res, result.refusal);
        return;
      }
      sendDelivery(res, result);
      return;
    }

    // Unreachable through the registered literals; kept fail closed.
    refuse(res, ROUTE_FORBIDDEN);
  };
}

/**
 * Register the two frozen exchange routes on the scaffold router.
 *
 * `add(method, path, handler)` is the scaffold edge's own helper. The routes
 * are mounted for every common method so a wrong-method call reaches the
 * handler's `exchange_route_forbidden` refusal instead of a bare 404 (the
 * contract's table names that refusal explicitly). The service is the live
 * store plus the config's `claimExchangeKeyHex` and `artifactsDir`; `claims`
 * may inject the claim log reader the wiring stream owns, and `now` must be
 * the same clock `createApp` was given.
 */
export function registerVersionedClaimExchangeRoutes({ add, router, db, config = {}, claims, now } = {}) {
  const addRoute = typeof add === 'function'
    ? add
    : (router && typeof router.add === 'function' ? router.add.bind(router) : null);
  if (typeof addRoute !== 'function') {
    throw new Error('registerVersionedClaimExchangeRoutes needs the scaffold add(method, path, handler)');
  }
  if (!db) throw new Error('registerVersionedClaimExchangeRoutes needs the live SQLite store');

  const service = createVersionedClaimExchange({ db, config, claims, now });
  const handler = createVersionedClaimExchangeHandler({ service });

  for (const method of ['POST', 'GET', 'PUT', 'PATCH', 'DELETE']) {
    addRoute(method, EXCHANGE_ROUTES.mint, handler);
    addRoute(method, EXCHANGE_ROUTES.redeem, handler);
  }

  return service;
}

export { EXCHANGE_REQUEST_AAD, EXCHANGE_TOKEN_AAD };
