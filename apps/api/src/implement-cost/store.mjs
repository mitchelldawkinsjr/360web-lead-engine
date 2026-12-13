// Reporting store for the M5 unit-economics rollup (workstream D).
//
// The contract (docs/contracts/UNIT-ECONOMICS.md) decides every verdict; this
// module only persists the input families and serves the rollup over the
// live SQLite store. Invariants:
//
// - every read and write is scoped by the token's workspace_id (AGENTS.md);
// - every family is append-only (schema.sql raises on UPDATE/DELETE);
// - a write is validated by the frozen rules before it is stored, using the
//   same `rollupEconomics` the offline check rehearses, so a malformed,
//   overprivileged, cross-workspace or replaying record never poisons the
//   report;
// - revenue is never entered here: settlements are projected from the orders
//   module's own paid snapshots (`service_order`), and an unpaid or intent
//   record projects nothing. A reporting write can never mark money paid;
// - the report is one `rollupEconomics` call over the stored records and the
//   workspace-scoped prior settlement context. Estimates come only from the
//   declared assumption set and are named in the mixed margin.

import fs from 'node:fs';
import {
  checkAssumptionSet,
  rollupEconomics,
} from '../../../../src/economics/unit-economics-rules.mjs';
import { buildEconomicsReport, projectSettlement } from './report.mjs';

const SCHEMA = new URL('./schema.sql', import.meta.url);

// A wide probe period for write-time validation. The frozen rules validate a
// record's shape, workspace and bindings regardless of window; the empty
// lists keep the probe to the family being written.
const PROBE_FROM = '0001-01-01T00:00:00.000Z';
const PROBE_TO = '9999-12-31T23:59:59.999Z';

const TABLES = Object.freeze({
  generation: 'reporting_generation_cost',
  outreach: 'reporting_outreach_cost',
  support: 'reporting_support_time',
  refund: 'reporting_refund',
  attachment: 'reporting_recurring_attachment',
  assumptions: 'reporting_assumption_set',
});

const CONFLICT_REFUSALS = new Set([
  'record_duplicate',
  'revision_unmatched',
  'refund_exceeds_revenue',
  'attachment_unpaid',
  'settlement_not_paid',
]);

const parse = (row) => JSON.parse(row.record);
const instantMs = (value) => Date.parse(value);
const actorOf = (ctx) => (typeof ctx?.actor === 'string' && ctx.actor.length > 0 ? ctx.actor : null);
const ACTOR_REQUIRED = Object.freeze({ status: 403, body: { error: 'actor_required' } });

function refusalResult(code) {
  const status = code === 'record_workspace_mismatch'
    ? 403
    : CONFLICT_REFUSALS.has(code) ? 409 : 422;
  return { status, body: { error: code } };
}

export function ensureReportingSchema(db) {
  db.exec(fs.readFileSync(SCHEMA, 'utf8'));
}

// --- reads -----------------------------------------------------------------

function readAll(db, table, workspaceId) {
  return db.prepare(`SELECT record FROM ${table} WHERE workspace_id = ? ORDER BY rowid ASC`)
    .all(workspaceId).map(parse);
}

function readWindow(db, table, msColumn, workspaceId, fromMs, toMs) {
  return db.prepare(`SELECT record FROM ${table}
      WHERE workspace_id = ? AND ${msColumn} >= ? AND ${msColumn} < ?
      ORDER BY rowid ASC`)
    .all(workspaceId, fromMs, toMs).map(parse);
}

/**
 * The orders module's paid snapshots, projected onto the contract's
 * settlement record. The latest snapshot per order is authoritative (the
 * orders track is append-only); an unpaid snapshot projects nothing.
 */
export function readSettlements(db, workspaceId) {
  let present = false;
  try {
    present = Boolean(db.prepare("SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = 'service_order'").get());
  } catch {
    present = false;
  }
  if (!present) return [];

  const latest = new Map();
  for (const row of db.prepare('SELECT record FROM service_order WHERE workspace_id = ? ORDER BY rowid ASC').all(workspaceId)) {
    const order = parse(row);
    if (order && typeof order.order_id === 'string') latest.set(order.order_id, order);
  }
  const settlements = [];
  for (const order of latest.values()) {
    const settlement = projectSettlement(order);
    if (settlement) settlements.push(settlement);
  }
  return settlements;
}

// --- validation ------------------------------------------------------------

function probeAssumptionSet(workspaceId) {
  return {
    schema_version: 1,
    kind: 'cost-assumption-set',
    workspace_id: workspaceId,
    assumptions_version: 'reporting-write-probe-v1',
    declared_by: 'reporting-write-probe',
    declared_at: PROBE_FROM,
    entries: [
      {
        name: 'support_rate_micro_usd_per_minute',
        value: 1,
        basis: 'estimate',
        note: 'write-time shape probe only; never reported',
      },
      {
        name: 'outreach_rate_micro_usd_per_message',
        value: 0,
        basis: 'estimate',
        note: 'write-time shape probe only; never reported',
      },
    ],
  };
}

function probe(workspaceId, overrides = {}) {
  return rollupEconomics({
    workspace_id: workspaceId,
    period: { from: PROBE_FROM, to: PROBE_TO },
    assumption_set: probeAssumptionSet(workspaceId),
    generation_records: [],
    outreach_cost_records: [],
    support_time_records: [],
    settlements: [],
    prior_settlements: [],
    refunds: [],
    prior_refunds: [],
    recurring_attachments: [],
    ...overrides,
  });
}

function validate(workspaceId, overrides) {
  const verdict = probe(workspaceId, overrides);
  return verdict.ok ? null : refusalResult(verdict.refusal);
}

// --- writes ----------------------------------------------------------------

export function appendGenerationCost(db, ctx, body) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const record = body?.generation;
  const invalid = validate(ctx.workspaceId, { generation_records: [record] });
  if (invalid) return invalid;

  const existing = db.prepare(`SELECT record FROM ${TABLES.generation}
      WHERE workspace_id = ? AND artifact_id = ?`).get(ctx.workspaceId, record.artifact_id);
  if (existing) return refusalResult('record_duplicate');

  db.prepare(`INSERT INTO ${TABLES.generation}
      (workspace_id, artifact_id, generated_at_ms, record, actor, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(
    ctx.workspaceId, record.artifact_id, instantMs(record.generated_at),
    JSON.stringify(record), actor, ctx.now(),
  );
  return { status: 201, body: { action: 'recorded', generation: record } };
}

export function appendOutreachCost(db, ctx, body) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const record = body?.outreach;
  const log = readAll(db, TABLES.outreach, ctx.workspaceId);
  const invalid = validate(ctx.workspaceId, { outreach_cost_records: [...log, record] });
  if (invalid) return invalid;

  db.prepare(`INSERT INTO ${TABLES.outreach}
      (workspace_id, entry_id, revision_id, occurred_at_ms, record, actor, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    ctx.workspaceId, record.entry_id, record.revision_id, instantMs(record.occurred_at),
    JSON.stringify(record), actor, ctx.now(),
  );
  return { status: 201, body: { action: 'recorded', outreach: record } };
}

export function appendSupportTime(db, ctx, body) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const record = body?.support;
  const log = readAll(db, TABLES.support, ctx.workspaceId);
  const invalid = validate(ctx.workspaceId, { support_time_records: [...log, record] });
  if (invalid) return invalid;

  db.prepare(`INSERT INTO ${TABLES.support}
      (workspace_id, entry_id, revision_id, occurred_at_ms, record, actor, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    ctx.workspaceId, record.entry_id, record.revision_id, instantMs(record.occurred_at),
    JSON.stringify(record), actor, ctx.now(),
  );
  return { status: 201, body: { action: 'recorded', support: record } };
}

export function appendRefund(db, ctx, body) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const record = body?.refund;
  const settlements = readSettlements(db, ctx.workspaceId);
  const refunds = readAll(db, TABLES.refund, ctx.workspaceId);
  const invalid = validate(ctx.workspaceId, { settlements, refunds: [...refunds, record] });
  if (invalid) return invalid;

  db.prepare(`INSERT INTO ${TABLES.refund}
      (workspace_id, refund_id, order_id, refunded_at_ms, record, actor, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    ctx.workspaceId, record.refund_id, record.order_id, instantMs(record.refunded_at),
    JSON.stringify(record), actor, ctx.now(),
  );
  return { status: 201, body: { action: 'recorded', refund: record } };
}

export function appendRecurringAttachment(db, ctx, body) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const record = body?.attachment;
  const settlements = readSettlements(db, ctx.workspaceId);
  const attachments = readAll(db, TABLES.attachment, ctx.workspaceId);
  const invalid = validate(ctx.workspaceId, {
    settlements,
    recurring_attachments: [...attachments, record],
  });
  if (invalid) return invalid;

  db.prepare(`INSERT INTO ${TABLES.attachment}
      (workspace_id, agreement_id, order_id, attached_at_ms, record, actor, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    ctx.workspaceId, record.agreement_id, record.order_id, instantMs(record.attached_at),
    JSON.stringify(record), actor, ctx.now(),
  );
  return { status: 201, body: { action: 'recorded', attachment: record } };
}

export function appendAssumptionSet(db, ctx, body) {
  const actor = actorOf(ctx);
  if (!actor) return ACTOR_REQUIRED;
  const record = body?.assumption_set;
  const verdict = checkAssumptionSet(record);
  if (!verdict.ok) return refusalResult(verdict.refusal);
  if (record.workspace_id !== ctx.workspaceId) return refusalResult('record_workspace_mismatch');

  const existing = db.prepare(`SELECT record FROM ${TABLES.assumptions}
      WHERE workspace_id = ? AND assumptions_version = ?`).get(ctx.workspaceId, record.assumptions_version);
  if (existing) return refusalResult('record_duplicate');

  db.prepare(`INSERT INTO ${TABLES.assumptions}
      (workspace_id, assumptions_version, declared_at_ms, record, actor, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(
    ctx.workspaceId, record.assumptions_version, instantMs(record.declared_at),
    JSON.stringify(record), actor, ctx.now(),
  );
  return { status: 201, body: { action: 'recorded', assumption_set: record } };
}

// --- report ----------------------------------------------------------------

function selectAssumptionSet(db, workspaceId, { version, toMs }) {
  if (version !== null) {
    const row = db.prepare(`SELECT record FROM ${TABLES.assumptions}
        WHERE workspace_id = ? AND assumptions_version = ?`).get(workspaceId, version);
    return row ? parse(row) : null;
  }
  const row = db.prepare(`SELECT record FROM ${TABLES.assumptions}
      WHERE workspace_id = ? AND declared_at_ms <= ?
      ORDER BY declared_at_ms DESC, rowid DESC LIMIT 1`).get(workspaceId, toMs);
  return row ? parse(row) : null;
}

/**
 * Serve one workspace's unit-economics rollup for `[from, to)`.
 *
 * The point-in-time families are selected by the window; the operator logs
 * are handed whole so the contract can resolve a correction that carried an
 * occurrence across the boundary. Paid orders are background context before
 * the window and revenue inside it; no intent record is ever a settlement.
 */
export function readEconomicsReport(db, workspaceId, { from, to, assumptionsVersion = null } = {}) {
  // Validate the period and the required shape with the contract itself
  // before any window arithmetic reads the bounds.
  const periodCheck = rollupEconomics({
    workspace_id: workspaceId,
    period: { from, to },
    assumption_set: probeAssumptionSet(workspaceId),
    generation_records: [],
    outreach_cost_records: [],
    support_time_records: [],
    settlements: [],
    prior_settlements: [],
    refunds: [],
    prior_refunds: [],
    recurring_attachments: [],
  });
  if (!periodCheck.ok) return refusalResult(periodCheck.refusal);

  const fromMs = instantMs(from);
  const toMs = instantMs(to);
  const assumptionSet = selectAssumptionSet(db, workspaceId, {
    version: typeof assumptionsVersion === 'string' && assumptionsVersion !== '' ? assumptionsVersion : null,
    toMs,
  });
  if (!assumptionSet) return refusalResult('assumption_missing');

  const settlements = readSettlements(db, workspaceId);
  const settlementsInWindow = settlements.filter((row) => {
    const at = instantMs(row.settled_at);
    return at >= fromMs && at < toMs;
  });
  const priorSettlements = settlements.filter((row) => instantMs(row.settled_at) < fromMs);

  const allRefunds = readAll(db, TABLES.refund, workspaceId);
  const refunds = allRefunds.filter((row) => {
    const at = instantMs(row.refunded_at);
    return at >= fromMs && at < toMs;
  });
  const priorRefunds = allRefunds.filter((row) => instantMs(row.refunded_at) < fromMs);

  const verdict = buildEconomicsReport({
    workspace_id: workspaceId,
    period: { from, to },
    assumption_set: assumptionSet,
    generation_records: readWindow(db, TABLES.generation, 'generated_at_ms', workspaceId, fromMs, toMs),
    outreach_cost_records: readAll(db, TABLES.outreach, workspaceId),
    support_time_records: readAll(db, TABLES.support, workspaceId),
    settlements: settlementsInWindow,
    prior_settlements: priorSettlements,
    refunds,
    prior_refunds: priorRefunds,
    recurring_attachments: readWindow(db, TABLES.attachment, 'attached_at_ms', workspaceId, fromMs, toMs),
  });
  if (!verdict.ok) return refusalResult(verdict.refusal);
  return { status: 200, body: { report: verdict.rollup } };
}

export default {
  ensureReportingSchema,
  readSettlements,
  appendGenerationCost,
  appendOutreachCost,
  appendSupportTime,
  appendRefund,
  appendRecurringAttachment,
  appendAssumptionSet,
  readEconomicsReport,
};
