// HTTP surface of the manual order, payment and fulfilment tracks.
//
// The scaffold owns the HTTP edge (src/server.mjs): authentication, token
// scope and workspace scoping happen once there, and a feature area registers
// its routes through the router. This module exposes exactly that one seam —
// `registerManualOrderRoutes({ add, scoped, withJson, db, claims })` — so the
// wiring stream adds a single call to src/server.mjs and no money route exists
// outside the admin scope.
//
// Every route here is an authenticated operator act: admin scope, workspace
// from the bearer token (never the body), and no unauthenticated variant. The
// request bodies are the contracts' own records under their own names.

import { createManualOrderStore } from './orders.mjs';

export const MANUAL_ORDER_PATHS = Object.freeze({
  pricingHistory: '/v1/pricing/history',
  serviceRequests: '/v1/orders/requests',
  consultations: '/v1/orders/consultations',
  orders: '/v1/orders',
  orderTransitions: '/v1/orders/transitions',
  payments: '/v1/orders/payments',
  revenue: '/v1/revenue',
});

// The declared surface, for the wiring stream and for the scope probe in
// test/implement-manual: every entry is one admin-scope route.
export const MANUAL_ORDER_ROUTES = Object.freeze([
  { method: 'POST', path: MANUAL_ORDER_PATHS.pricingHistory, body: true },
  { method: 'POST', path: MANUAL_ORDER_PATHS.serviceRequests, body: true },
  { method: 'POST', path: MANUAL_ORDER_PATHS.consultations, body: true },
  { method: 'POST', path: MANUAL_ORDER_PATHS.orders, body: true },
  { method: 'POST', path: MANUAL_ORDER_PATHS.payments, body: true },
  { method: 'POST', path: MANUAL_ORDER_PATHS.orderTransitions, body: true },
  { method: 'GET', path: MANUAL_ORDER_PATHS.orders, body: false },
  { method: 'GET', path: MANUAL_ORDER_PATHS.revenue, body: false },
]);

/**
 * Register the area's routes on the scaffold router.
 *
 * `add(method, path, handler)`, `scoped(scope, handler)` and
 * `withJson(handler)` are the scaffold edge's own helpers, passed in by
 * src/server.mjs. `claims(workspaceId)` resolves the workspace's claim log
 * (the M4 owned store); omitted, a `claim` table is read when present and
 * claim references stay unresolved otherwise.
 */
export function registerManualOrderRoutes({ add, scoped, withJson, db, claims } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerManualOrderRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerManualOrderRoutes needs the live SQLite store');

  const store = createManualOrderStore(db, { claims });
  const adminJson = (handler) => scoped('admin', withJson((ctx, body) => handler(ctx, body)));
  const admin = (handler) => scoped('admin', handler);

  add('POST', MANUAL_ORDER_PATHS.pricingHistory, adminJson((ctx, body) => store.appendPriceRow(ctx, body)));
  add('POST', MANUAL_ORDER_PATHS.serviceRequests, adminJson((ctx, body) => store.recordRequest(ctx, body)));
  add('POST', MANUAL_ORDER_PATHS.consultations, adminJson((ctx, body) => store.recordConsultation(ctx, body)));
  add('POST', MANUAL_ORDER_PATHS.orders, adminJson((ctx, body) => store.acceptOrder(ctx, body)));
  add('POST', MANUAL_ORDER_PATHS.payments, adminJson((ctx, body) => store.recordTransaction(ctx, body)));
  add('POST', MANUAL_ORDER_PATHS.orderTransitions, adminJson((ctx, body) => store.transitionOrder(ctx, body)));
  add('GET', MANUAL_ORDER_PATHS.orders, admin((ctx, _req, url) => store.getOrder(ctx, url.searchParams)));
  add('GET', MANUAL_ORDER_PATHS.revenue, admin((ctx) => store.revenue(ctx)));

  return store;
}
