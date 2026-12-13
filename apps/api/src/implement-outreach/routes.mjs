// HTTP surface of outreach and follow-up drafts (M3, fifth bullet).
//
// The scaffold owns the HTTP edge (src/server.mjs): bearer authentication,
// token scope and workspace scoping happen once there. This module exposes
// exactly one seam — `registerOutreachRoutes({ add, scoped, withJson, db,
// config })` — so the wiring stream adds a single call inside `createApp` and
// no draft route exists outside the admin scope.
//
//   POST /v1/outreach/drafts                     prepare one draft
//   GET  /v1/outreach/drafts?lead_id=            read one lead's drafts
//   POST /v1/outreach/drafts/{draft_id}/approve  G4: approve a prepared draft
//   POST /v1/outreach/drafts/{draft_id}/supersede
//                                                end liveness, retain the record
//
// The scaffold router matches exact paths, so the per-draft routes are added
// at registration for drafts already in the store and when a new draft is
// prepared. The stable `.../approve` and `.../supersede` routes take
// `draft_id` in the body as well, so a process that restarted between
// preparation and G4 never loses the approval path. Every route is admin
// scope; the workspace always comes from the bearer token.
//
// Nothing here sends, calls Gmail or touches a prospect. Creating the Gmail
// draft and sending it stay human acts outside the system (ADR 0004).

import { createOutreachStore } from './store.mjs';

export const OUTREACH_PATHS = Object.freeze({
  drafts: '/v1/outreach/drafts',
  approve: '/v1/outreach/drafts/approve',
  supersede: '/v1/outreach/drafts/supersede',
});

export const OUTREACH_ROUTE_PATTERNS = Object.freeze({
  approve: '/v1/outreach/drafts/{draft_id}/approve',
  supersede: '/v1/outreach/drafts/{draft_id}/supersede',
});

/** The declared surface: method, path shape, admin scope and body. */
export const OUTREACH_ROUTES = Object.freeze([
  { method: 'POST', path: OUTREACH_PATHS.drafts, scope: 'admin', body: true },
  { method: 'GET', path: OUTREACH_PATHS.drafts, scope: 'admin', body: false },
  { method: 'POST', path: OUTREACH_ROUTE_PATTERNS.approve, scope: 'admin', body: true },
  { method: 'POST', path: OUTREACH_ROUTE_PATTERNS.supersede, scope: 'admin', body: false },
  { method: 'POST', path: OUTREACH_PATHS.approve, scope: 'admin', body: true },
  { method: 'POST', path: OUTREACH_PATHS.supersede, scope: 'admin', body: true },
]);

const segment = (draftId) => encodeURIComponent(String(draftId));
export const approvePath = (draftId) => `/v1/outreach/drafts/${segment(draftId)}/approve`;
export const supersedePath = (draftId) => `/v1/outreach/drafts/${segment(draftId)}/supersede`;

export function registerOutreachRoutes({ add, scoped, withJson, db, config = {}, artifactEligibility } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerOutreachRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerOutreachRoutes needs the live SQLite store');

  const store = createOutreachStore(db, { config, artifactEligibility });
  const admin = (handler) => scoped('admin', handler);
  const adminJson = (handler) => scoped('admin', withJson(handler));
  const registered = new Set();

  const addOnce = (method, path, handler) => {
    const key = `${method} ${path}`;
    if (registered.has(key)) return;
    registered.add(key);
    add(method, path, handler);
  };

  const ensureDraftRoutes = (draftId) => {
    if (typeof draftId !== 'string' || draftId.length === 0) return;
    addOnce('POST', approvePath(draftId),
      adminJson((ctx, body) => store.approve(ctx, draftId, body)));
    // Supersession needs no body: the path already names the draft.
    addOnce('POST', supersedePath(draftId), admin((ctx) => store.supersede(ctx, draftId)));
  };

  // Drafts already in the store when the area mounts (a restart, a second
  // process) keep their per-draft G4 route.
  for (const draftId of store.draftIds()) ensureDraftRoutes(draftId);

  addOnce('POST', OUTREACH_PATHS.drafts, adminJson((ctx, body) => {
    const result = store.prepare(ctx, body);
    if (result.status === 200 && result.body?.draft?.draft_id) ensureDraftRoutes(result.body.draft.draft_id);
    return result;
  }));
  addOnce('GET', OUTREACH_PATHS.drafts, admin((ctx, _req, url) => store.readDrafts(ctx, url.searchParams)));

  addOnce('POST', OUTREACH_PATHS.approve,
    adminJson((ctx, body) => store.approve(ctx, body?.draft_id, body)));
  addOnce('POST', OUTREACH_PATHS.supersede,
    adminJson((ctx, body) => store.supersede(ctx, body?.draft_id)));

  return store;
}
