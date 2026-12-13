// Guided/done-for-you service requests and consultation tracking (M5 bullet 1,
// docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §1–§2): the read side of
// the intent log whose schema is migrations/0003.
//
// The two POSTs on these paths belong to registerManualOrderRoutes
// (../implement-manual/routes.mjs) over the same tables. They are deliberately
// not registered again here: the router answers with the first match, so a
// second handler would make the contract depend on registration order.
//
// Intent-only: no revenue, order, price or payment surface. Every query is
// scoped by the bearer token's workspace_id.

export const GUIDED_SCOPE = 'admin';

export const GUIDED_ROUTES = Object.freeze({
  requests: '/v1/orders/requests',
  consultations: '/v1/orders/consultations',
});

const NOT_FOUND = { status: 404, body: { error: 'not_found' } };

// The record is stored verbatim, so a read reproduces what was accepted.
const parse = (row) => JSON.parse(row.record);

// §1 GET /v1/orders/requests[?request_id=] — the workspace's intent log.
export function listServiceRequests(db, workspaceId, params) {
  const requestId = params.get('request_id');
  if (requestId) {
    const row = db.prepare('SELECT record FROM service_request WHERE workspace_id = ? AND request_id = ?')
      .get(workspaceId, requestId);
    return row ? { status: 200, body: { request: parse(row) } } : NOT_FOUND;
  }
  const rows = db.prepare(`SELECT record FROM service_request
    WHERE workspace_id = ? ORDER BY rowid ASC`).all(workspaceId);
  return { status: 200, body: { requests: rows.map(parse) } };
}

// §2 GET /v1/orders/consultations[?consultation_id=] — one consultation's
// append-only snapshots in append order, or every tracked consultation with
// its current snapshot.
export function listConsultations(db, workspaceId, params) {
  const consultationId = params.get('consultation_id');
  const rows = consultationId
    ? db.prepare(`SELECT record FROM service_consultation
        WHERE workspace_id = ? AND consultation_id = ? ORDER BY rowid ASC`).all(workspaceId, consultationId)
    : db.prepare(`SELECT record FROM service_consultation
        WHERE workspace_id = ? ORDER BY consultation_id ASC, rowid ASC`).all(workspaceId);
  if (consultationId && rows.length === 0) return NOT_FOUND;
  const snapshots = rows.map(parse);
  if (consultationId) return { status: 200, body: { consultation: snapshots.at(-1), snapshots } };
  const grouped = new Map();
  for (const snapshot of snapshots) {
    if (!grouped.has(snapshot.consultation_id)) grouped.set(snapshot.consultation_id, []);
    grouped.get(snapshot.consultation_id).push(snapshot);
  }
  return {
    status: 200,
    body: {
      consultations: [...grouped.values()].map((group) => ({ consultation: group.at(-1), snapshots: group })),
    },
  };
}

// The wiring seam: src/server.mjs owns the HTTP edge (bearer auth and the
// token's workspace) and registers this beside registerManualOrderRoutes.
export function registerGuidedRoutes(router, { scoped, db }) {
  router.add('GET', GUIDED_ROUTES.requests,
    scoped(GUIDED_SCOPE, (ctx, _req, url) => listServiceRequests(db, ctx.workspaceId, url.searchParams)));
  router.add('GET', GUIDED_ROUTES.consultations,
    scoped(GUIDED_SCOPE, (ctx, _req, url) => listConsultations(db, ctx.workspaceId, url.searchParams)));
  return router;
}
