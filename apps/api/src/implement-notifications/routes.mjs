// HTTP surface of the engagement notifications slice (M3 workstream D).
//
// The scaffold owns the HTTP edge (src/server.mjs): bearer authentication,
// token scope and workspace scoping happen once there. This module exposes
// exactly one seam — `registerNotificationRoutes({ add, scoped, withJson, db,
// config })` — so the wiring stream adds a single call and no notification
// route exists outside the admin scope. The workspace always comes from the
// bearer token; the query string can name a lead, never a workspace.
//
//   GET  /v1/notifications?lead_id=       one lead's notification records
//   POST /v1/notifications/handoffs       lease the next paced n8n handoff
//   POST /v1/notifications/handoffs/ack?notification_id=
//                                         workflow confirms the operator channel succeeded
//
// The handoff is a pull: n8n calls it with a Header Auth credential (never a
// token in workflow JSON) and dedupes by notification_id. Nothing here sends
// an email, drafts a message or touches a prospect channel.

import {
  NOTIFICATION_RECORD_TABLE,
  ackHandoff,
  claimDueHandoffs,
  ensureNotificationSchema,
  listNotifications,
  recordNotifications,
} from './notifications.mjs';

export const NOTIFICATION_PATHS = Object.freeze({
  notifications: '/v1/notifications',
  handoffs: '/v1/notifications/handoffs',
  ack: '/v1/notifications/handoffs/ack',
});

/** The declared surface, for the wiring stream and the scope probe. */
export const NOTIFICATION_ROUTES = Object.freeze([
  { method: 'GET', path: NOTIFICATION_PATHS.notifications, body: false },
  { method: 'POST', path: NOTIFICATION_PATHS.handoffs, body: false },
  { method: 'POST', path: NOTIFICATION_PATHS.ack, body: false },
]);

/**
 * Register the area's routes on the scaffold router.
 *
 * `add`, `scoped` and `withJson` are the scaffold edge's own helpers, passed
 * in by src/server.mjs. `config` may carry the workspace's admin origin as
 * `notifications.dashboardUrlTemplate` (or `dashboardUrlTemplate`); the
 * contract's `.invalid` example is used until a deploy records its own.
 */
export function registerNotificationRoutes({ add, scoped, db, config = {} } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function') {
    throw new Error('registerNotificationRoutes needs the scaffold edge: add, scoped');
  }
  if (!db) throw new Error('registerNotificationRoutes needs the live SQLite store');
  ensureNotificationSchema(db);

  const admin = (handler) => scoped('admin', handler);

  add('GET', NOTIFICATION_PATHS.notifications, admin((ctx, _req, url) => {
    const leadId = (url.searchParams.get('lead_id') ?? '').trim();
    if (!leadId) return { status: 422, body: { error: 'lead_id_required' } };
    return {
      status: 200,
      body: { notifications: listNotifications(db, ctx.workspaceId, leadId) },
    };
  }));

  add('POST', NOTIFICATION_PATHS.handoffs, admin(async (ctx) => {
    const at = typeof ctx.now === 'function' ? ctx.now() : new Date().toISOString();
    const result = claimDueHandoffs(db, ctx.workspaceId, { now: at, config });
    if (!result.ok) {
      const status = result.refusal === 'handoff_wrong_origin' ? 422 : 409;
      return { status, body: { error: result.refusal } };
    }
    return { status: 200, body: { handoffs: result.handoffs } };
  }));

  add('POST', NOTIFICATION_PATHS.ack, admin((ctx, _req, url) => {
    const at = typeof ctx.now === 'function' ? ctx.now() : new Date().toISOString();
    const id = (url.searchParams.get('notification_id') ?? '').trim();
    const result = ackHandoff(db, ctx.workspaceId, id, { now: at });
    if (!result.ok) {
      return { status: result.refusal === 'handoff_not_offered' ? 404 : 422, body: { error: result.refusal } };
    }
    return { status: 200, body: { acknowledged: true } };
  }));

  return { table: NOTIFICATION_RECORD_TABLE };
}

export { ensureNotificationSchema, listNotifications, recordNotifications };
