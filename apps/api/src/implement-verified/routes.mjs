// HTTP surface of verified business facts and licensed assets (M2).
//
// docs/contracts/BUSINESS-FACTS-AND-ASSETS.md freezes the brief envelope and
// its decision tables. The scaffold owns the HTTP edge (src/server.mjs):
// bearer authentication and token scope happen once there, and this slice
// exposes exactly one registration seam. Every route is admin-scoped; the
// workspace always comes from the bearer token, never from the body, path or
// query.
//
//   POST /v1/business/briefs             record one brief version
//   GET  /v1/business/briefs             list the workspace's briefs
//                                        (?lead_id=, ?limit=)
//   GET  /v1/business/brief?brief_id=    one stored brief with provenance
//   GET  /v1/business/brief/latest?lead_id=
//                                        the newest brief for one lead
//
// The paths are exact literals with query parameters, like the existing
// `GET /v1/lead?lead_id=` surface: the scaffold router matches exact paths
// and strips the query, so no shared router change is needed.
//
// A refusal writes nothing. The stable codes:
//   401 unauthorized / 403 forbidden        the scaffold edge
//   403 verification_requires_human         an automation actor tried to record
//                                           a human verification
//   403 workspace_mismatch                  the body names another workspace
//   404 lead_not_found                      no such lead in this workspace
//   404 brief_not_found                     unknown or other-workspace brief
//   422 unsupported_schema_version
//   422 brief_invalid                       malformed envelope/fact/asset shape
//                                           (field + reason name the problem)
//   422 brief_refused                       a prohibited or uncontracted fact
//                                           kind refused the whole brief
//   422 brief_query_invalid                 unknown/malformed list query
//
// Wiring (the shared entry point is edited by the wiring stream):
//
//   import { registerVerifiedFactsRoutes } from './implement-verified/routes.mjs';
//   registerVerifiedFactsRoutes({ add, scoped, withJson, db });

import { createVerifiedFactsStore } from './store.mjs';
import { leadIdValid } from './rules.mjs';

export const VERIFIED_FACTS_PATHS = Object.freeze({
  briefs: '/v1/business/briefs',
  brief: '/v1/business/brief',
  latestForLead: '/v1/business/brief/latest',
});

/** The declared surface, for the wiring stream and the scope probe. */
export const VERIFIED_FACTS_ROUTES = Object.freeze([
  Object.freeze({ method: 'POST', path: VERIFIED_FACTS_PATHS.briefs, scope: 'admin', body: true }),
  Object.freeze({ method: 'GET', path: VERIFIED_FACTS_PATHS.briefs, scope: 'admin', body: false }),
  Object.freeze({ method: 'GET', path: VERIFIED_FACTS_PATHS.brief, scope: 'admin', body: false }),
  Object.freeze({ method: 'GET', path: VERIFIED_FACTS_PATHS.latestForLead, scope: 'admin', body: false }),
]);

function singleQuery(url, key) {
  const values = url.searchParams.getAll(key);
  return values.length === 1 ? values[0] : null;
}

/**
 * Register the area's routes on the scaffold router.
 *
 * `add`, `scoped` and `withJson` are the scaffold edge's own helpers, passed
 * in by src/server.mjs. The store is the live SQLite database the app opens.
 */
export function registerVerifiedFactsRoutes({ add, scoped, withJson, db } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerVerifiedFactsRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerVerifiedFactsRoutes needs the live SQLite store');

  const store = createVerifiedFactsStore(db);
  const admin = (handler) => scoped('admin', handler);

  add('POST', VERIFIED_FACTS_PATHS.briefs,
    admin(withJson((ctx, body) => store.recordBrief(ctx, body))));

  add('GET', VERIFIED_FACTS_PATHS.briefs,
    admin((ctx, _req, url) => store.listBriefs(ctx.workspaceId, url.searchParams)));

  add('GET', VERIFIED_FACTS_PATHS.brief, admin((ctx, _req, url) => {
    for (const key of url.searchParams.keys()) {
      if (key !== 'brief_id') {
        return { status: 422, body: { error: 'brief_query_invalid', field: key } };
      }
    }
    const briefId = singleQuery(url, 'brief_id');
    if (briefId === null || briefId === '') {
      return { status: 422, body: { error: 'brief_query_invalid', field: 'brief_id' } };
    }
    const record = store.readBrief(ctx.workspaceId, briefId);
    return record
      ? { status: 200, body: record }
      : { status: 404, body: { error: 'brief_not_found' } };
  }));

  add('GET', VERIFIED_FACTS_PATHS.latestForLead, admin((ctx, _req, url) => {
    for (const key of url.searchParams.keys()) {
      if (key !== 'lead_id') {
        return { status: 422, body: { error: 'brief_query_invalid', field: key } };
      }
    }
    const leadId = singleQuery(url, 'lead_id');
    if (leadId === null || !leadIdValid(leadId)) {
      return { status: 422, body: { error: 'brief_query_invalid', field: 'lead_id' } };
    }
    const record = store.latestBrief(ctx.workspaceId, leadId);
    return record
      ? { status: 200, body: record }
      : { status: 404, body: { error: 'brief_not_found' } };
  }));

  return store;
}
