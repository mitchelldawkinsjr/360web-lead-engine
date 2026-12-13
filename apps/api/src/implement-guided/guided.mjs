import {
  checkConsultationTransition,
  recordConsultation,
  recordServiceRequest,
} from '../../../../src/orders/orders-rules.mjs';

// Guided/done-for-you service requests and consultation tracking (M5 bullet 1,
// docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §1–§2).
//
// These are intent-only records: a request is an expression of intent, never a
// quote and never a payment, and a consultation is a tracked conversation, not
// a note and not a gate. The contract's own validators
// (src/orders/orders-rules.mjs — the module tests/orders-check.mjs freezes) are
// the authority; this slice supplies the workspace-scoped store, the append-only
// snapshot sequencing against the latest consultation, and the HTTP handlers.
// It has no revenue, order, price or payment surface at all, so an intent here
// cannot be counted as a sale.
//
// The tables are the shared M5 intent log (migrations/0002): the manual-order
// slice reads the same `service_request` and `service_consultation` rows to
// resolve an accepted order's references and to count intent apart from
// revenue. This module writes the contract record verbatim into `record`,
// beside the authenticated `actor` and the normalized instant the manual-order
// slice keys on — never a second, parallel log.
//
// The workspace and actor always come from the bearer token: a record whose
// workspace_id disagrees with the token's refuses 403 workspace_mismatch, and
// every query is scoped by workspace_id. The frozen status table is enforced
// twice — by checkConsultationTransition before the insert and by the
// service_consultation_follows_frozen_table trigger in migration 0002.

export const GUIDED_SCOPE = 'admin';

// The declared route surface the M5 acceptance suite names
// (apps/api/test/m5/README.md), so the wiring stream registers exactly these
// paths through registerGuidedRoutes.
export const GUIDED_ROUTES = Object.freeze({
  requests: '/v1/orders/requests',
  consultations: '/v1/orders/consultations',
});

// A contract refusal code becomes the HTTP status the edge answers with:
// shape and allowlist refusals are the request's fault (422), a pair outside
// the frozen transition table is a state conflict (409).
const REFUSAL_STATUS = Object.freeze({
  service_request_malformed: 422,
  service_request_overprivileged: 422,
  service_unknown: 422,
  consultation_record_malformed: 422,
  consultation_record_overprivileged: 422,
  consultation_status_unknown: 422,
  consultation_transition_malformed: 422,
  consultation_transition_unknown: 409,
});

const ACTOR_REQUIRED = { status: 403, body: { error: 'actor_required' } };

const fail = (status, error) => ({ status, body: { error } });
const refuse = (refusal) => fail(REFUSAL_STATUS[refusal] ?? 422, refusal);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmpty = (value) => typeof value === 'string' && value.length > 0;

// A record is the same record only if every contract field agrees, whatever
// order the caller spelled the keys in.
const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};
const sameRecord = (a, b) => canonical(a) === canonical(b);

// The authenticated actor comes from the bearer token at the edge, never from
// the body. A write with no actor is refused before anything is read or stored
// (the same rule every append-only M5 table follows).
const actorOf = (ctx) => (typeof ctx?.actor === 'string' && ctx.actor.length > 0 ? ctx.actor : null);

// The record the validator accepted is stored verbatim, so a read reproduces
// it byte for byte.
const asRequest = (row) => JSON.parse(row.record);
const asConsultation = (row) => JSON.parse(row.record);

// A record can only belong to a provisioned workspace; a token that names no
// workspace row owns nothing here (the FK the schema declares, surfaced as a
// refusal rather than a driver error).
const knownWorkspace = (db, workspaceId) =>
  Boolean(db.prepare('SELECT 1 AS one FROM workspace WHERE workspace_id = ?').get(workspaceId));

// §1 POST /v1/orders/requests — record a guided/done-for-you intent. The
// request is immutable and trackable, never a quote: the allowlist refuses a
// price, a checkout url or any other extra field before the store is touched.
export function recordServiceRequestIntent(db, ctx, body = {}) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const request = isRecord(body) ? body.request : undefined;
  if (!isRecord(request)) return fail(422, 'service_request_malformed');
  if (!isNonEmpty(request.workspace_id)) return fail(422, 'service_request_malformed');
  if (request.workspace_id !== ctx.workspaceId) return fail(403, 'workspace_mismatch');
  const verdict = recordServiceRequest(request);
  if (!verdict.ok) return refuse(verdict.refusal);
  const record = { ...verdict.record, workspace_id: ctx.workspaceId };
  if (!knownWorkspace(db, ctx.workspaceId)) return fail(403, 'service_request_malformed');
  const existing = db
    .prepare('SELECT record FROM service_request WHERE workspace_id = ? AND request_id = ?')
    .get(ctx.workspaceId, record.request_id);
  if (existing) {
    // A replay of the same intent is idempotent; a different body under a
    // recorded id is a conflict, never an edit (the record is append-only).
    const stored = asRequest(existing);
    return sameRecord(stored, record)
      ? { status: 200, body: { request: stored, recorded: 'already_present' } }
      : fail(409, 'record_conflict');
  }
  db.prepare(`INSERT INTO service_request
    (workspace_id, request_id, requested_at, service, record, actor) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(record.workspace_id, record.request_id, record.requested_at, record.service,
      JSON.stringify(record), actor);
  return { status: 201, body: { request: record } };
}

// §2 POST /v1/orders/consultations — record the talk. A new snapshot with the
// same consultation_id must walk the frozen table from the latest one (last
// appended, never the textually greatest instant), with a strictly later
// status_at and immutable link fields (checked here and by the store trigger).
// An exact replay is idempotent.
export function recordConsultationSnapshot(db, ctx, body = {}) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const consultation = isRecord(body) ? body.consultation : undefined;
  if (!isRecord(consultation)) return fail(422, 'consultation_record_malformed');
  if (!isNonEmpty(consultation.workspace_id)) return fail(422, 'consultation_record_malformed');
  if (consultation.workspace_id !== ctx.workspaceId) return fail(403, 'workspace_mismatch');
  const verdict = recordConsultation(consultation);
  if (!verdict.ok) return refuse(verdict.refusal);
  const record = { ...verdict.record, workspace_id: ctx.workspaceId };
  if (!knownWorkspace(db, ctx.workspaceId)) return fail(403, 'consultation_record_malformed');

  const statusAtMs = Date.parse(record.status_at);
  const sameMoment = db.prepare(
    `SELECT record FROM service_consultation
     WHERE workspace_id = ? AND consultation_id = ? AND status_at_ms = ?`,
  ).get(ctx.workspaceId, record.consultation_id, statusAtMs);
  if (sameMoment) {
    const stored = asConsultation(sameMoment);
    return sameRecord(stored, record)
      ? { status: 200, body: { consultation: stored, recorded: 'already_present' } }
      : fail(409, 'record_conflict');
  }

  const latest = db.prepare(
    `SELECT record FROM service_consultation
     WHERE workspace_id = ? AND consultation_id = ?
     ORDER BY rowid DESC LIMIT 1`,
  ).get(ctx.workspaceId, record.consultation_id);
  if (latest) {
    const transition = checkConsultationTransition(asConsultation(latest), record);
    if (!transition.ok) return refuse(transition.refusal);
  }
  db.prepare(`INSERT INTO service_consultation
    (workspace_id, consultation_id, status_at, status_at_ms, status, record, actor)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(record.workspace_id, record.consultation_id, record.status_at, statusAtMs, record.status,
      JSON.stringify(record), actor);
  return { status: 201, body: { consultation: record } };
}

// §1 GET /v1/orders/requests[?request_id=] — the workspace's intent log.
export function listServiceRequests(db, workspaceId, params) {
  const requestId = params.get('request_id');
  if (requestId) {
    const row = db.prepare('SELECT record FROM service_request WHERE workspace_id = ? AND request_id = ?')
      .get(workspaceId, requestId);
    return row ? { status: 200, body: { request: asRequest(row) } } : fail(404, 'not_found');
  }
  const rows = db.prepare(`SELECT record FROM service_request
    WHERE workspace_id = ? ORDER BY rowid ASC`).all(workspaceId);
  return { status: 200, body: { requests: rows.map(asRequest) } };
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
  if (consultationId && rows.length === 0) return fail(404, 'not_found');
  const snapshots = rows.map(asConsultation);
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

// The wiring contract: src/server.mjs owns the HTTP edge (bearer auth and the
// token's workspace); this slice registers its own paths behind it. The tests
// mount the same contract, so the routes cannot drift from the declared
// surface.
export function registerGuidedRoutes(router, { scoped, withJson, db }) {
  router.add('POST', GUIDED_ROUTES.requests,
    scoped(GUIDED_SCOPE, withJson((ctx, body) => recordServiceRequestIntent(db, ctx, body))));
  router.add('GET', GUIDED_ROUTES.requests,
    scoped(GUIDED_SCOPE, (ctx, _req, url) => listServiceRequests(db, ctx.workspaceId, url.searchParams)));
  router.add('POST', GUIDED_ROUTES.consultations,
    scoped(GUIDED_SCOPE, withJson((ctx, body) => recordConsultationSnapshot(db, ctx, body))));
  router.add('GET', GUIDED_ROUTES.consultations,
    scoped(GUIDED_SCOPE, (ctx, _req, url) => listConsultations(db, ctx.workspaceId, url.searchParams)));
  return router;
}
