import {
  CONSULTATION_FIELDS,
  SERVICE_REQUEST_FIELDS,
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
// The workspace and actor always come from the bearer token: a record whose
// workspace_id disagrees with the token's refuses 403 workspace_mismatch, and
// every query is scoped by workspace_id. The frozen status table is enforced
// twice — by checkConsultationTransition before the insert and by the
// consultation_follows_frozen_table trigger in migration 0002.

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

const fail = (status, error) => ({ status, body: { error } });
const refuse = (refusal) => fail(REFUSAL_STATUS[refusal] ?? 422, refusal);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNonEmpty = (value) => typeof value === 'string' && value.length > 0;
const sameFields = (fields, left, right) => fields.every((field) => left[field] === right[field]);

const REQUEST_COLUMNS = 'workspace_id, request_id, lead_ref, service, requested_at, claim_ref';
const CONSULTATION_COLUMNS =
  'workspace_id, consultation_id, lead_ref, claim_ref, assistance_ref, status, scheduled_for, status_at';

// Store rows carry the contract's own fields plus the fixed kind/schema, so a
// read reproduces the record the validator accepted byte for byte.
const asRequest = (row) => ({
  schema_version: 1,
  kind: 'service-request-record',
  request_id: row.request_id,
  workspace_id: row.workspace_id,
  lead_ref: row.lead_ref,
  service: row.service,
  requested_at: row.requested_at,
  claim_ref: row.claim_ref,
});

const asConsultation = (row) => ({
  schema_version: 1,
  kind: 'consultation-record',
  consultation_id: row.consultation_id,
  workspace_id: row.workspace_id,
  lead_ref: row.lead_ref,
  claim_ref: row.claim_ref,
  assistance_ref: row.assistance_ref,
  status: row.status,
  scheduled_for: row.scheduled_for,
  status_at: row.status_at,
});

// §1 POST /v1/orders/requests — record a guided/done-for-you intent. The
// request is immutable and trackable, never a quote: the allowlist refuses a
// price, a checkout url or any other extra field before the store is touched.
export function recordServiceRequestIntent(db, { workspaceId }, body = {}) {
  const request = isRecord(body) ? body.request : undefined;
  if (!isRecord(request)) return fail(422, 'service_request_malformed');
  if (!isNonEmpty(request.workspace_id)) return fail(422, 'service_request_malformed');
  if (request.workspace_id !== workspaceId) return fail(403, 'workspace_mismatch');
  const verdict = recordServiceRequest(request);
  if (!verdict.ok) return refuse(verdict.refusal);
  const record = { ...verdict.record, workspace_id: workspaceId };
  const existing = db
    .prepare(`SELECT ${REQUEST_COLUMNS} FROM service_request WHERE workspace_id = ? AND request_id = ?`)
    .get(workspaceId, record.request_id);
  if (existing) {
    // A replay of the same intent is idempotent; a different body under a
    // recorded id is a conflict, never an edit (the record is append-only).
    return sameFields(SERVICE_REQUEST_FIELDS, asRequest(existing), record)
      ? { status: 200, body: { request: asRequest(existing), recorded: 'already_present' } }
      : fail(409, 'record_conflict');
  }
  db.prepare(`INSERT INTO service_request (${REQUEST_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(record.workspace_id, record.request_id, record.lead_ref, record.service,
      record.requested_at, record.claim_ref);
  return { status: 201, body: { request: record } };
}

// §2 POST /v1/orders/consultations — record the talk. A new snapshot with the
// same consultation_id must walk the frozen table from the latest one, with a
// strictly later status_at and immutable link fields (checked here and by the
// store trigger). An exact replay is idempotent.
export function recordConsultationSnapshot(db, { workspaceId }, body = {}) {
  const consultation = isRecord(body) ? body.consultation : undefined;
  if (!isRecord(consultation)) return fail(422, 'consultation_record_malformed');
  if (!isNonEmpty(consultation.workspace_id)) return fail(422, 'consultation_record_malformed');
  if (consultation.workspace_id !== workspaceId) return fail(403, 'workspace_mismatch');
  const verdict = recordConsultation(consultation);
  if (!verdict.ok) return refuse(verdict.refusal);
  const record = { ...verdict.record, workspace_id: workspaceId };
  const sameMoment = db.prepare(
    `SELECT ${CONSULTATION_COLUMNS} FROM consultation
     WHERE workspace_id = ? AND consultation_id = ? AND status_at = ?`,
  ).get(workspaceId, record.consultation_id, record.status_at);
  if (sameMoment) {
    return sameFields(CONSULTATION_FIELDS, asConsultation(sameMoment), record)
      ? { status: 200, body: { consultation: asConsultation(sameMoment), recorded: 'already_present' } }
      : fail(409, 'record_conflict');
  }
  const latest = db.prepare(
    `SELECT ${CONSULTATION_COLUMNS} FROM consultation
     WHERE workspace_id = ? AND consultation_id = ?
     ORDER BY status_at DESC LIMIT 1`,
  ).get(workspaceId, record.consultation_id);
  if (latest) {
    const transition = checkConsultationTransition(asConsultation(latest), record);
    if (!transition.ok) return refuse(transition.refusal);
  }
  db.prepare(`INSERT INTO consultation (${CONSULTATION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(record.workspace_id, record.consultation_id, record.lead_ref, record.claim_ref,
      record.assistance_ref, record.status, record.scheduled_for, record.status_at);
  return { status: 201, body: { consultation: record } };
}

// §1 GET /v1/orders/requests[?request_id=] — the workspace's intent log.
export function listServiceRequests(db, workspaceId, params) {
  const requestId = params.get('request_id');
  if (requestId) {
    const row = db.prepare(`SELECT ${REQUEST_COLUMNS} FROM service_request WHERE workspace_id = ? AND request_id = ?`)
      .get(workspaceId, requestId);
    return row ? { status: 200, body: { request: asRequest(row) } } : fail(404, 'not_found');
  }
  const rows = db.prepare(`SELECT ${REQUEST_COLUMNS} FROM service_request
    WHERE workspace_id = ? ORDER BY requested_at ASC, request_id ASC`).all(workspaceId);
  return { status: 200, body: { requests: rows.map(asRequest) } };
}

// §2 GET /v1/orders/consultations[?consultation_id=] — one consultation's
// append-only snapshots in status_at order, or every tracked consultation
// with its current snapshot.
export function listConsultations(db, workspaceId, params) {
  const consultationId = params.get('consultation_id');
  const rows = consultationId
    ? db.prepare(`SELECT ${CONSULTATION_COLUMNS} FROM consultation
        WHERE workspace_id = ? AND consultation_id = ? ORDER BY status_at ASC`)
      .all(workspaceId, consultationId)
    : db.prepare(`SELECT ${CONSULTATION_COLUMNS} FROM consultation
        WHERE workspace_id = ? ORDER BY consultation_id ASC, status_at ASC`).all(workspaceId);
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
