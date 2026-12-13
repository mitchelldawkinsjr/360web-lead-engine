// Append-only reporting ledger (M5 reporting workstream D).
//
// The shared migrations/ directory belongs to the platform stream, so this
// module owns its own idempotent DDL (schema.sql beside this file) and every
// statement here is scoped by workspace_id from the authenticated context,
// never from a request body.
//
// Facts are append-only and intent-free:
// - a cost observation carries a basis (observed | estimated) and a closed
//   scope (generation | outreach | support);
// - a revenue fact must name the payment transaction that carried the money
//   and the named operator who recorded it (orders contract §5) — a service
//   request or a consultation has no path into this table;
// - a refund reduces a revenue fact already in this workspace and may never
//   exceed it;
// - a recurring attachment records observed monthly revenue on a paid order.
//
// Nothing here mutates an order, a payment status, a claim or a published
// site. The report is a read model over these facts.

import fs from 'node:fs';
import { PAID_TIERS } from '../../../../src/claim/claim-cta-rules.mjs';
import { BASIS_VALUES, COST_SCOPES, buildEconomicsReport } from './report.mjs';

const SCHEMA = new URL('./schema.sql', import.meta.url);

export const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const ID_PATTERNS = {
  cost: /^cob_[0-9a-f]{20}$/,
  revenue: /^rev_[0-9a-f]{20}$/,
  refund: /^rfd_[0-9a-f]{20}$/,
  attachment: /^rca_[0-9a-f]{20}$/,
  transaction: /^txn_[0-9a-f]{20}$/,
};

export const COST_OBSERVATION_FIELDS = [
  'schema_version', 'kind', 'observation_id', 'scope', 'basis',
  'amount_micro_usd', 'support_minutes', 'observed_at', 'source_ref',
  'lead_ref', 'recorded_by',
];
export const REVENUE_FACT_FIELDS = [
  'schema_version', 'kind', 'revenue_id', 'order_ref', 'transaction_ref',
  'service', 'amount_usd', 'paid_at', 'basis', 'recorded_by',
];
export const REFUND_FACT_FIELDS = [
  'schema_version', 'kind', 'refund_id', 'revenue_id', 'amount_usd',
  'refunded_at', 'recorded_by',
];
export const RECURRING_ATTACHMENT_FIELDS = [
  'schema_version', 'kind', 'attachment_id', 'order_ref', 'service',
  'monthly_amount_usd', 'effective_from', 'recorded_by',
];

// Fields whose presence means a body is carrying the intent family instead of
// money. The orders contract §5 keeps the two families apart by absence.
const INTENT_FIELDS = ['intent_ref', 'request_ref', 'consultation_ref', 'assistance_ref', 'tier_choice'];
const INTENT_KINDS = ['service-request-record', 'consultation-record', 'assistance-request-record'];
const CHECKOUT_FIELDS = new Set([
  'checkout', 'checkout_url', 'checkout_id', 'checkout_session', 'card',
  'card_number', 'cardholder', 'cvv', 'cvc', 'expiry', 'provider',
  'provider_name', 'provider_token', 'payment_url', 'payment_intent',
  'payment_method', 'charge', 'charge_id', 'stripe', 'paypal', 'session_id',
  'client_secret', 'secret', 'token',
]);

const str = (value) => String(value ?? '').trim();
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isMoney = (value) => Number.isInteger(value) && value > 0;
const isInstant = (value) => typeof value === 'string' && INSTANT_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
const extraFields = (value, allowed) => Object.keys(value).filter((key) => !allowed.includes(key));

export function ensureReportingSchema(db) {
  db.exec(fs.readFileSync(SCHEMA, 'utf8'));
}

function appliedAt(record, ctx) {
  // The operator entry is the server's clock, never a body field: an entry
  // time someone could type is not an audit time.
  return ctx.now();
}

function namedOperator(record, ctx) {
  if (record.recorded_by !== undefined && str(record.recorded_by) !== str(ctx.actor)) {
    return fail(422, 'recorded_by_mismatch', { actor: str(ctx.actor) });
  }
  return null;
}

function compare(existing, wanted, fields) {
  return fields.every((field) => existing[field] === wanted[field]);
}

// --- cost observations -----------------------------------------------------

export function appendCostObservation(db, ctx, record) {
  if (!isObject(record)) return fail(422, 'cost_observation_malformed');
  const extra = extraFields(record, COST_OBSERVATION_FIELDS);
  if (extra.length) return fail(422, 'cost_observation_overprivileged', { fields: extra });
  if (record.schema_version !== 1 || record.kind !== 'cost-observation') return fail(422, 'cost_observation_malformed');
  if (typeof record.observation_id !== 'string' || !ID_PATTERNS.cost.test(record.observation_id)) return fail(422, 'cost_observation_malformed');
  if (!COST_SCOPES.includes(record.scope)) return fail(422, 'cost_scope_unknown');
  if (!BASIS_VALUES.includes(record.basis)) return fail(422, 'cost_basis_unknown');
  if (!isCount(record.amount_micro_usd)) return fail(422, 'cost_observation_malformed');
  if (!isInstant(record.observed_at)) return fail(422, 'cost_observation_malformed');
  if (!str(record.source_ref)) return fail(422, 'cost_observation_malformed');
  if (record.lead_ref !== undefined && record.lead_ref !== null && !str(record.lead_ref)) return fail(422, 'cost_observation_malformed');
  const operator = namedOperator(record, ctx);
  if (operator) return operator;
  if (record.scope === 'support') {
    if (!isCount(record.support_minutes)) return fail(422, 'cost_observation_malformed');
  } else if (record.support_minutes !== undefined && record.support_minutes !== null) {
    return fail(422, 'cost_observation_malformed');
  }
  const recordedAt = appliedAt(record, ctx);
  if (Date.parse(record.observed_at) > Date.parse(recordedAt)) return fail(422, 'cost_observation_malformed');

  const wanted = {
    workspace_id: ctx.workspaceId,
    observation_id: record.observation_id,
    scope: record.scope,
    basis: record.basis,
    amount_micro_usd: record.amount_micro_usd,
    support_minutes: record.scope === 'support' ? record.support_minutes : null,
    observed_at: record.observed_at,
    source_ref: str(record.source_ref),
    lead_ref: record.lead_ref === undefined || record.lead_ref === null ? null : str(record.lead_ref),
    recorded_by: str(ctx.actor),
    recorded_at: recordedAt,
  };
  const existing = db.prepare('SELECT * FROM reporting_cost_observation WHERE workspace_id = ? AND observation_id = ?')
    .get(ctx.workspaceId, record.observation_id);
  if (existing) {
    if (compare(existing, wanted, ['scope', 'basis', 'amount_micro_usd', 'support_minutes', 'observed_at', 'source_ref', 'lead_ref', 'recorded_by'])) {
      return { status: 200, body: { action: 'already_recorded', observation: existing } };
    }
    return fail(409, 'cost_observation_conflict');
  }
  db.prepare(`INSERT INTO reporting_cost_observation
      (workspace_id, observation_id, scope, basis, amount_micro_usd, support_minutes,
       observed_at, source_ref, lead_ref, recorded_by, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(wanted.workspace_id, wanted.observation_id, wanted.scope, wanted.basis, wanted.amount_micro_usd,
      wanted.support_minutes, wanted.observed_at, wanted.source_ref, wanted.lead_ref, wanted.recorded_by, wanted.recorded_at);
  return { status: 201, body: { action: 'recorded', observation: wanted } };
}

// --- revenue facts ---------------------------------------------------------

export function appendRevenueFact(db, ctx, record) {
  if (!isObject(record)) return fail(422, 'revenue_fact_malformed');
  if (INTENT_KINDS.includes(record.kind) || Object.keys(record).some((key) => INTENT_FIELDS.includes(key))) {
    return fail(422, 'revenue_requires_paid_transaction');
  }
  const extra = extraFields(record, REVENUE_FACT_FIELDS);
  const checkout = extra.filter((key) => CHECKOUT_FIELDS.has(key.toLowerCase()));
  if (checkout.length) return fail(422, 'revenue_overprivileged', { fields: checkout });
  if (extra.length) return fail(422, 'revenue_overprivileged', { fields: extra });
  if (record.schema_version !== 1 || record.kind !== 'revenue-fact') return fail(422, 'revenue_fact_malformed');
  if (typeof record.revenue_id !== 'string' || !ID_PATTERNS.revenue.test(record.revenue_id)) return fail(422, 'revenue_fact_malformed');
  if (!str(record.order_ref)) return fail(422, 'revenue_fact_malformed');
  if (typeof record.transaction_ref !== 'string' || !ID_PATTERNS.transaction.test(record.transaction_ref)) {
    return fail(422, 'revenue_requires_paid_transaction');
  }
  if (!PAID_TIERS.includes(record.service)) return fail(422, 'revenue_fact_malformed');
  if (!isMoney(record.amount_usd)) return fail(422, 'revenue_fact_malformed');
  if (!isInstant(record.paid_at)) return fail(422, 'revenue_fact_malformed');
  if (record.basis !== undefined && record.basis !== 'observed') return fail(422, 'revenue_basis_estimated');
  const operator = namedOperator(record, ctx);
  if (operator) return operator;

  const recordedAt = appliedAt(record, ctx);
  if (Date.parse(record.paid_at) > Date.parse(recordedAt)) return fail(422, 'revenue_fact_malformed');

  const wanted = {
    workspace_id: ctx.workspaceId,
    revenue_id: record.revenue_id,
    order_ref: str(record.order_ref),
    transaction_ref: record.transaction_ref,
    service: record.service,
    amount_usd: record.amount_usd,
    paid_at: record.paid_at,
    recorded_by: str(ctx.actor),
    recorded_at: recordedAt,
  };
  const existing = db.prepare('SELECT * FROM reporting_revenue_fact WHERE workspace_id = ? AND revenue_id = ?')
    .get(ctx.workspaceId, record.revenue_id);
  if (existing) {
    if (compare(existing, wanted, ['order_ref', 'transaction_ref', 'service', 'amount_usd', 'paid_at', 'recorded_by'])) {
      return { status: 200, body: { action: 'already_recorded', revenue: existing } };
    }
    return fail(409, 'revenue_conflict');
  }
  const byTransaction = db.prepare('SELECT revenue_id FROM reporting_revenue_fact WHERE workspace_id = ? AND transaction_ref = ?')
    .get(ctx.workspaceId, record.transaction_ref);
  if (byTransaction) return fail(409, 'revenue_conflict', { transaction_ref: record.transaction_ref });

  db.prepare(`INSERT INTO reporting_revenue_fact
      (workspace_id, revenue_id, order_ref, transaction_ref, service, amount_usd,
       paid_at, recorded_by, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(wanted.workspace_id, wanted.revenue_id, wanted.order_ref, wanted.transaction_ref,
      wanted.service, wanted.amount_usd, wanted.paid_at, wanted.recorded_by, wanted.recorded_at);
  return { status: 201, body: { action: 'recorded', revenue: wanted } };
}

// --- refunds ---------------------------------------------------------------

export function appendRefundFact(db, ctx, record) {
  if (!isObject(record)) return fail(422, 'refund_fact_malformed');
  const extra = extraFields(record, REFUND_FACT_FIELDS);
  const checkout = extra.filter((key) => CHECKOUT_FIELDS.has(key.toLowerCase()));
  if (checkout.length) return fail(422, 'refund_overprivileged', { fields: checkout });
  if (extra.length) return fail(422, 'refund_overprivileged', { fields: extra });
  if (record.schema_version !== 1 || record.kind !== 'refund-fact') return fail(422, 'refund_fact_malformed');
  if (typeof record.refund_id !== 'string' || !ID_PATTERNS.refund.test(record.refund_id)) return fail(422, 'refund_fact_malformed');
  if (typeof record.revenue_id !== 'string' || !ID_PATTERNS.revenue.test(record.revenue_id)) return fail(422, 'refund_fact_malformed');
  if (!isMoney(record.amount_usd)) return fail(422, 'refund_fact_malformed');
  if (!isInstant(record.refunded_at)) return fail(422, 'refund_fact_malformed');
  const operator = namedOperator(record, ctx);
  if (operator) return operator;

  const recordedAt = appliedAt(record, ctx);
  if (Date.parse(record.refunded_at) > Date.parse(recordedAt)) return fail(422, 'refund_fact_malformed');

  const revenue = db.prepare('SELECT * FROM reporting_revenue_fact WHERE workspace_id = ? AND revenue_id = ?')
    .get(ctx.workspaceId, record.revenue_id);
  if (!revenue) return fail(422, 'refund_revenue_unresolved');
  if (Date.parse(record.refunded_at) < Date.parse(revenue.paid_at)) return fail(422, 'refund_before_payment');

  const wanted = {
    workspace_id: ctx.workspaceId,
    refund_id: record.refund_id,
    revenue_id: record.revenue_id,
    amount_usd: record.amount_usd,
    refunded_at: record.refunded_at,
    recorded_by: str(ctx.actor),
    recorded_at: recordedAt,
  };
  const existing = db.prepare('SELECT * FROM reporting_refund_fact WHERE workspace_id = ? AND refund_id = ?')
    .get(ctx.workspaceId, record.refund_id);
  if (existing) {
    if (compare(existing, wanted, ['revenue_id', 'amount_usd', 'refunded_at', 'recorded_by'])) {
      return { status: 200, body: { action: 'already_recorded', refund: existing } };
    }
    return fail(409, 'refund_conflict');
  }
  const refunded = db.prepare('SELECT COALESCE(SUM(amount_usd), 0) AS total FROM reporting_refund_fact WHERE workspace_id = ? AND revenue_id = ?')
    .get(ctx.workspaceId, record.revenue_id).total;
  if (refunded + record.amount_usd > revenue.amount_usd) {
    return fail(409, 'refund_exceeds_revenue', { refunded_usd: refunded, revenue_usd: revenue.amount_usd });
  }

  db.prepare(`INSERT INTO reporting_refund_fact
      (workspace_id, refund_id, revenue_id, amount_usd, refunded_at, recorded_by, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(wanted.workspace_id, wanted.refund_id, wanted.revenue_id, wanted.amount_usd,
      wanted.refunded_at, wanted.recorded_by, wanted.recorded_at);
  return { status: 201, body: { action: 'recorded', refund: wanted } };
}

// --- recurring attachments -------------------------------------------------

export function appendRecurringAttachment(db, ctx, record) {
  if (!isObject(record)) return fail(422, 'recurring_attachment_malformed');
  const extra = extraFields(record, RECURRING_ATTACHMENT_FIELDS);
  const checkout = extra.filter((key) => CHECKOUT_FIELDS.has(key.toLowerCase()));
  if (checkout.length) return fail(422, 'recurring_attachment_overprivileged', { fields: checkout });
  if (extra.length) return fail(422, 'recurring_attachment_overprivileged', { fields: extra });
  if (record.schema_version !== 1 || record.kind !== 'recurring-attachment-fact') return fail(422, 'recurring_attachment_malformed');
  if (typeof record.attachment_id !== 'string' || !ID_PATTERNS.attachment.test(record.attachment_id)) return fail(422, 'recurring_attachment_malformed');
  if (!str(record.order_ref)) return fail(422, 'recurring_attachment_malformed');
  if (!PAID_TIERS.includes(record.service)) return fail(422, 'recurring_attachment_malformed');
  if (!isMoney(record.monthly_amount_usd)) return fail(422, 'recurring_attachment_malformed');
  if (!isInstant(record.effective_from)) return fail(422, 'recurring_attachment_malformed');
  const operator = namedOperator(record, ctx);
  if (operator) return operator;

  const recordedAt = appliedAt(record, ctx);
  if (Date.parse(record.effective_from) > Date.parse(recordedAt)) return fail(422, 'recurring_attachment_malformed');

  const wanted = {
    workspace_id: ctx.workspaceId,
    attachment_id: record.attachment_id,
    order_ref: str(record.order_ref),
    service: record.service,
    monthly_amount_usd: record.monthly_amount_usd,
    effective_from: record.effective_from,
    recorded_by: str(ctx.actor),
    recorded_at: recordedAt,
  };
  const existing = db.prepare('SELECT * FROM reporting_recurring_attachment WHERE workspace_id = ? AND attachment_id = ?')
    .get(ctx.workspaceId, record.attachment_id);
  if (existing) {
    if (compare(existing, wanted, ['order_ref', 'service', 'monthly_amount_usd', 'effective_from', 'recorded_by'])) {
      return { status: 200, body: { action: 'already_recorded', attachment: existing } };
    }
    return fail(409, 'recurring_attachment_conflict');
  }
  db.prepare(`INSERT INTO reporting_recurring_attachment
      (workspace_id, attachment_id, order_ref, service, monthly_amount_usd,
       effective_from, recorded_by, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(wanted.workspace_id, wanted.attachment_id, wanted.order_ref, wanted.service,
      wanted.monthly_amount_usd, wanted.effective_from, wanted.recorded_by, wanted.recorded_at);
  return { status: 201, body: { action: 'recorded', attachment: wanted } };
}

// --- the read model --------------------------------------------------------

export function readEconomicsReport(db, workspaceId, { from = null, to = null } = {}) {
  for (const instant of [from, to]) {
    if (instant !== null && !isInstant(instant)) return fail(422, 'report_window_malformed');
  }
  if (from !== null && to !== null && Date.parse(from) >= Date.parse(to)) return fail(422, 'report_window_malformed');

  const costRows = db.prepare('SELECT * FROM reporting_cost_observation WHERE workspace_id = ?').all(workspaceId);
  const revenueRows = db.prepare('SELECT * FROM reporting_revenue_fact WHERE workspace_id = ?').all(workspaceId);
  const refundRows = db.prepare('SELECT * FROM reporting_refund_fact WHERE workspace_id = ?').all(workspaceId);
  const recurringRows = db.prepare('SELECT * FROM reporting_recurring_attachment WHERE workspace_id = ?').all(workspaceId);
  return {
    status: 200,
    body: {
      report: buildEconomicsReport({
        workspaceId,
        periodFrom: from,
        periodTo: to,
        costRows,
        revenueRows,
        refundRows,
        recurringRows: recurringRows.map((row) => ({ ...row, status: 'active' })),
      }),
    },
  };
}

