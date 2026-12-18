// HTTP surface of preview activity events (M3, third bullet).
//
// The scaffold owns the HTTP edge (src/server.mjs): authentication, token
// scope and workspace scoping happen once there, and a feature area registers
// its routes through the router. This module exposes exactly that one seam —
// `registerPreviewActivityRoutes({ add, scoped, withJson, db })` — so the
// wiring stream adds a single call inside `createApp` and no activity route
// exists outside the declared scopes.
//
// Scopes: the origin's request log arrives on the `ingest` token (the same
// machine-to-machine scope as n8n's ingestion); every operator read and the
// explicit-intent write are `admin`. The batch body names no workspace and no
// lead, and neither does a query string: both come from the bearer token and,
// for attribution, from the stored link.

import { ingestPreviewActivity } from './ingest.mjs';
import { createPreviewActivityStore } from './store.mjs';

export const PREVIEW_ACTIVITY_PATHS = Object.freeze({
  activity: '/v1/events/preview-activity',
  events: '/v1/events',
});

// The declared surface, for the wiring stream and the scope probe in
// test/implement-preview: method, path and the token scope each one demands.
export const PREVIEW_ACTIVITY_ROUTES = Object.freeze([
  { method: 'POST', path: PREVIEW_ACTIVITY_PATHS.activity, scope: 'ingest' },
  { method: 'GET', path: PREVIEW_ACTIVITY_PATHS.events, scope: 'admin' },
  { method: 'POST', path: PREVIEW_ACTIVITY_PATHS.events, scope: 'admin' },
]);

/**
 * Register the area's routes on the scaffold router.
 *
 * `add`, `scoped` and `withJson` are the scaffold edge's own helpers, passed
 * in by src/server.mjs, so authentication and workspace scoping are not
 * re-implemented here.
 */
export function registerPreviewActivityRoutes({ add, scoped, withJson, db, store: providedStore = null } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerPreviewActivityRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerPreviewActivityRoutes needs the live SQLite store');

  const store = providedStore ?? createPreviewActivityStore(db);

  add('POST', PREVIEW_ACTIVITY_PATHS.activity,
    scoped('ingest', withJson((ctx, body) => ingestPreviewActivity(store, ctx, body))));
  add('GET', PREVIEW_ACTIVITY_PATHS.events,
    scoped('admin', (ctx, _req, url) => store.readEvents(ctx, url.searchParams)));
  add('POST', PREVIEW_ACTIVITY_PATHS.events,
    scoped('admin', withJson((ctx, body) => store.recordOperatorIntent(ctx, body))));

  return store;
}
