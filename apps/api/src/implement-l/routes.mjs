// HTTP surface of the L&O import, publication and adapter-status rehearsal
// (M4 workstream E).
//
// The scaffold owns the HTTP edge (apps/api/src/server.mjs): bearer
// authentication, token scope and workspace scoping happen once there. This
// module exposes exactly one seam — `registerLaunchAndOwnRoutes({ add,
// scoped, withJson, db, config })` — so the wiring stream adds a single call
// and the L&O rehearsal route never exists outside the admin scope.
//
//   POST /v1/launch-and-own/imports       stage one ZIP through the two doors
//   POST /v1/launch-and-own/publications  the explicit G6 publication gate
//   GET  /v1/launch-and-own/adapter       adapter availability (read only)
//
// The workspace and actor come from the bearer token, never the path, query
// or body. No route carries a price, payment, checkout, provider credential,
// repository or deploy target; the adapter port is the only provider-specific
// surface and the mock behind it contacts nothing.

import { createLaunchAndOwnService } from './launch-service.mjs';

export const LAUNCH_AND_OWN_PATHS = Object.freeze({
  imports: '/v1/launch-and-own/imports',
  publications: '/v1/launch-and-own/publications',
  adapter: '/v1/launch-and-own/adapter',
});

// The declared surface for the wiring stream and the scope probe in
// test/implement-l. Every entry is one admin-scope route.
export const LAUNCH_AND_OWN_ROUTES = Object.freeze([
  Object.freeze({ method: 'POST', path: LAUNCH_AND_OWN_PATHS.imports, scope: 'admin', body: true }),
  Object.freeze({ method: 'POST', path: LAUNCH_AND_OWN_PATHS.publications, scope: 'admin', body: true }),
  Object.freeze({ method: 'GET', path: LAUNCH_AND_OWN_PATHS.adapter, scope: 'admin' }),
]);

/**
 * Register the area's routes on the scaffold router.
 *
 * `add`, `scoped` and `withJson` are the scaffold edge's own helpers, passed
 * in by src/server.mjs. `config.launchAdapterMode` is the direct-download
 * offer's own knob (`mock` | `unavailable`); `config.launchAdapter` may carry
 * the rehearsal handoff key. The service reads both once per app instance,
 * so a mode change is a process restart rather than a silently different
 * answer mid-request.
 */
export function registerLaunchAndOwnRoutes({
  add,
  scoped,
  withJson,
  db,
  config = {},
  now = () => Date.now(),
  selection,
} = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerLaunchAndOwnRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerLaunchAndOwnRoutes needs the live SQLite store');

  const service = createLaunchAndOwnService({ db, config, now, selection });

  add('POST', LAUNCH_AND_OWN_PATHS.imports,
    scoped('admin', withJson((ctx, body) => service.importBundle(ctx, body))));
  add('POST', LAUNCH_AND_OWN_PATHS.publications,
    scoped('admin', withJson((ctx, body) => service.publish(ctx, body))));
  add('GET', LAUNCH_AND_OWN_PATHS.adapter,
    scoped('admin', () => ({ status: 200, body: { adapter: service.status() } })));

  return service;
}
