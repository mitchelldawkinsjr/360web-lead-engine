// Manual order, payment and fulfilment tracks over the live SQLite store
// (docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md, schema_version 1).
//
// The pure verdicts — the birth gate's attribution, one-act-per-update, the
// named operator, the frozen paid moment — live in src/orders/orders-rules.mjs
// and are imported here, never restated. This module is the runtime half the
// contract leaves to it: it records the verdicts in workspace-scoped,
// append-only tables, resolves a payment transaction from its own log rather
// than trusting a request body, and projects revenue only from paid orders.
//
// Invariants this module has to keep:
//
// - Every read and write is scoped by the token's workspace_id. A record that
//   names another workspace is refused before it is stored.
// - An order is born only through the acceptance gate, against the
//   workspace's own price history and its own request/claim logs.
// - Nothing but a recorded payment transaction moves the payment track. The
//   transition looks the transaction up in `service_payment_transaction` by
//   id; an unrecorded id pays nothing (`order_not_paid`), and a copy that
//   differs from the recorded one by any field — reference, operator, a
//   shifted paid moment — refuses `payment_transaction_mismatch`. The stored
//   record is the only evidence the rules ever see.
// - `paid_at` is the moment money moved and is frozen onto the paid order
//   snapshot beside `paid_transaction_ref`; `recorded_at` is the operator's
//   entry. They are different instants and the store keeps both.
// - Revenue counts paid orders only, re-projected through the frozen rules
//   against their frozen transaction. Intent records are counted separately
//   and never added to money.
// - No checkout, card, provider or session field exists anywhere on this
//   surface: the rules' allowlists are the whole record, and nothing is
//   invented between them and the store.

import {
  acceptServiceOrder,
  checkConsultationTransition,
  checkOrderUpdate,
  checkPriceHistory,
  projectServicePurchase,
  recordConsultation,
  recordPaymentTransaction,
  recordServiceOrder,
  recordServiceRequest,
} from '../../../../src/orders/orders-rules.mjs';
import { transaction } from '../store/db.mjs';
import { ensureManualOrderSchema } from './schema.mjs';

// Refusals that are a conflict with durable state rather than bad input.
const CONFLICT_REFUSALS = new Set([
  'price_history_conflict',
  'payment_transaction_mismatch',
  'payment_amount_mismatch',
  'payment_order_mismatch',
  'payment_before_acceptance',
  'payment_after_entry',
  'payment_after_transition',
  'order_not_paid',
  'order_transition_unknown',
  'order_update_malformed',
  'consultation_transition_malformed',
  'consultation_transition_unknown',
]);

const refusal = (code, status) => ({
  status: status ?? (CONFLICT_REFUSALS.has(code) ? 409 : 422),
  body: { error: code },
});

// Stable serialization: two records are the same record only if every field
// agrees, whatever order the caller typed them in.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
const sameRecord = (a, b) => canonical(a) === canonical(b);

const parse = (row) => JSON.parse(row.record);

// A client-spelled instant as epoch milliseconds — the only form a key or a
// comparison is ever made on. The rules have already proved it parses.
const instantMs = (value) => Date.parse(value);

// The authenticated actor comes from the bearer token at the edge, never from
// the body. A write with no actor is refused before anything is read or stored.
const actorOf = (ctx) => (typeof ctx?.actor === 'string' && ctx.actor.length > 0 ? ctx.actor : null);
const ACTOR_REQUIRED = { status: 403, body: { error: 'actor_required' } };

// The claim log is another module's store (the M4 verification/download
// contract owns it). This slice resolves a claim reference through it; the
// reader is injected at registration when the wiring stream knows the owning
// store. Until then a `claim` table with the owning contract's own columns is
// read if it exists, and every claim reference stays unresolved otherwise —
// never assumed. The gate refuses `order_reference_unresolved`, it does not
// invent a claim.
function storeClaimReader(db) {
  let present = false;
  try {
    present = Boolean(db.prepare("SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = 'claim'").get());
  } catch {
    present = false;
  }
  if (!present) return () => [];
  let stmt = null;
  try {
    stmt = db.prepare('SELECT * FROM claim WHERE workspace_id = ?');
  } catch {
    return () => [];
  }
  return (workspaceId) => stmt.all(workspaceId);
}

export function createManualOrderStore(db, { claims } = {}) {
  ensureManualOrderSchema(db);
  const claimReader = claims ?? storeClaimReader(db);

  const historyFor = (workspaceId) =>
    db.prepare('SELECT record FROM service_price_history WHERE workspace_id = ? ORDER BY effective_from_ms ASC, rowid ASC')
      .all(workspaceId).map(parse);

  const requestsFor = (workspaceId) =>
    db.prepare('SELECT record FROM service_request WHERE workspace_id = ? ORDER BY rowid ASC')
      .all(workspaceId).map(parse);

  const claimsFor = (workspaceId) => {
    try {
      const records = claimReader(workspaceId);
      return Array.isArray(records) ? records : [];
    } catch {
      // An absent claim store resolves nothing; the gate refuses, never guesses.
      return [];
    }
  };

  // A record can only belong to a provisioned workspace; a token that names
  // no workspace row owns nothing here (the same FK the schema declares,
  // surfaced as a refusal rather than a driver error).
  const knownWorkspace = (workspaceId) =>
    Boolean(db.prepare('SELECT 1 AS one FROM workspace WHERE workspace_id = ?').get(workspaceId));

  // Snapshots are read in append order. Every accepted act is strictly later
  // than the one before it (the rules compare instants), so the last row
  // appended is the latest; sorting the raw, client-spelled text would put
  // `...-05:00` or `...00Z` against `...00.500Z` in the wrong place.
  const latestOrder = (workspaceId, orderId) => {
    const row = db.prepare(`SELECT record FROM service_order
      WHERE workspace_id = ? AND order_id = ?
      ORDER BY rowid DESC LIMIT 1`).get(workspaceId, orderId);
    return row ? parse(row) : null;
  };

  const orderSnapshots = (workspaceId, orderId) =>
    db.prepare(`SELECT record FROM service_order
      WHERE workspace_id = ? AND order_id = ?
      ORDER BY rowid ASC`).all(workspaceId, orderId).map(parse);

  const recordedTransaction = (workspaceId, transactionId) => {
    const row = db.prepare(`SELECT record FROM service_payment_transaction
      WHERE workspace_id = ? AND transaction_id = ?`).get(workspaceId, transactionId);
    return row ? parse(row) : null;
  };

  const insertOrder = (order, actor) => {
    db.prepare(`INSERT INTO service_order
      (workspace_id, order_id, status_changed_at, status_changed_at_ms, payment_status, record, actor)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      order.workspace_id, order.order_id, order.status_changed_at, instantMs(order.status_changed_at),
      order.payment_status, JSON.stringify(order), actor,
    );
  };

  // §4 — append one pricing config row. Idempotent for the identical row,
  // a conflict for a different row at the same service/effective instant —
  // the instant, not its spelling. The candidate is validated together with
  // the stored history before it is inserted: a row that would make the
  // history ambiguous is refused, because once stored it could never be
  // removed and every attribution in the workspace would refuse after it.
  function appendPriceRow(ctx, body) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const row = body?.row;
    const checked = checkPriceHistory([row]);
    if (!checked.ok) return refusal(checked.refusal);
    if (row.workspace_id !== ctx.workspaceId) return refusal('price_history_malformed', 403);
    if (!knownWorkspace(ctx.workspaceId)) return refusal('price_history_malformed', 403);

    const effectiveMs = instantMs(row.effective_from);
    const existing = db.prepare(`SELECT record FROM service_price_history
      WHERE workspace_id = ? AND service = ? AND effective_from_ms = ?`)
      .get(ctx.workspaceId, row.service, effectiveMs);
    if (existing) {
      const stored = parse(existing);
      return sameRecord(stored, row)
        ? { status: 200, body: { row: stored, appended: false } }
        : refusal('price_history_conflict');
    }
    const whole = checkPriceHistory([...historyFor(ctx.workspaceId), row]);
    if (!whole.ok) return refusal(whole.refusal);
    try {
      db.prepare(`INSERT INTO service_price_history (workspace_id, service, effective_from, effective_from_ms, record, actor)
        VALUES (?, ?, ?, ?, ?, ?)`).run(ctx.workspaceId, row.service, row.effective_from, effectiveMs, JSON.stringify(row), actor);
    } catch (error) {
      if (/UNIQUE|PRIMARY KEY/i.test(error.message)) return refusal('price_history_conflict');
      throw error;
    }
    return { status: 201, body: { row, appended: true } };
  }

  // §1 — guided/done-for-you intent, recorded and kept apart from money.
  function recordRequest(ctx, body) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const request = body?.request;
    const checked = recordServiceRequest(request);
    if (!checked.ok) return refusal(checked.refusal);
    if (request.workspace_id !== ctx.workspaceId) return refusal('service_request_malformed', 403);
    if (!knownWorkspace(ctx.workspaceId)) return refusal('service_request_malformed', 403);

    const existing = db.prepare(`SELECT record FROM service_request
      WHERE workspace_id = ? AND request_id = ?`).get(ctx.workspaceId, request.request_id);
    if (existing) {
      const stored = parse(existing);
      return sameRecord(stored, request)
        ? { status: 200, body: { request: stored, recorded: false } }
        : refusal('service_request_malformed', 409);
    }
    db.prepare(`INSERT INTO service_request (workspace_id, request_id, requested_at, service, record, actor)
      VALUES (?, ?, ?, ?, ?, ?)`).run(
      ctx.workspaceId, request.request_id, request.requested_at, request.service, JSON.stringify(request), actor,
    );
    return { status: 201, body: { request, recorded: true } };
  }

  // §2 — consultation snapshots. A snapshot with no predecessor is recorded;
  // with one, the frozen transition table decides, and a same-instant replay
  // is idempotent while a different record at that instant is a conflict.
  function recordConsultationSnapshot(ctx, body) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const record = body?.consultation;
    const checked = recordConsultation(record);
    if (!checked.ok) return refusal(checked.refusal);
    if (record.workspace_id !== ctx.workspaceId) return refusal('consultation_record_malformed', 403);
    if (!knownWorkspace(ctx.workspaceId)) return refusal('consultation_record_malformed', 403);

    // Latest by append order — see latestOrder.
    const before = db.prepare(`SELECT record FROM service_consultation
      WHERE workspace_id = ? AND consultation_id = ?
      ORDER BY rowid DESC LIMIT 1`).get(ctx.workspaceId, record.consultation_id);
    if (before) {
      const previous = parse(before);
      if (instantMs(previous.status_at) === instantMs(record.status_at)) {
        return sameRecord(previous, record)
          ? { status: 200, body: { consultation: previous, recorded: false } }
          : refusal('consultation_transition_malformed', 409);
      }
      const transition = checkConsultationTransition(previous, record);
      if (!transition.ok) return refusal(transition.refusal);
    }
    try {
      db.prepare(`INSERT INTO service_consultation
        (workspace_id, consultation_id, status_at, status_at_ms, status, record, actor)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        ctx.workspaceId, record.consultation_id, record.status_at, instantMs(record.status_at), record.status,
        JSON.stringify(record), actor,
      );
    } catch (error) {
      if (/UNIQUE|PRIMARY KEY/i.test(error.message)) return refusal('consultation_transition_malformed', 409);
      throw error;
    }
    return { status: 201, body: { consultation: record, recorded: true } };
  }

  // §3 — the acceptance gate, the only birth path. Closed over the
  // workspace's own history and its own request and claim logs.
  function acceptOrder(ctx, body) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const order = body?.order;
    const checked = recordServiceOrder(order);
    if (!checked.ok) return refusal(checked.refusal);
    if (order.workspace_id !== ctx.workspaceId) return refusal('service_order_malformed', 403);
    if (!knownWorkspace(ctx.workspaceId)) return refusal('service_order_malformed', 403);
    if (latestOrder(ctx.workspaceId, order.order_id)) return refusal('service_order_malformed', 409);

    const accepted = acceptServiceOrder(order, historyFor(ctx.workspaceId), {
      requests: requestsFor(ctx.workspaceId),
      claims: claimsFor(ctx.workspaceId),
    });
    if (!accepted.ok) return refusal(accepted.refusal);

    try {
      insertOrder(accepted.order, actor);
    } catch (error) {
      if (/UNIQUE|PRIMARY KEY/i.test(error.message)) return refusal('service_order_malformed', 409);
      throw error;
    }
    return { status: 201, body: { order: accepted.order } };
  }

  // §5 — the money record. Only an operator records it, and the record's
  // existence is what the paid transition reads. A different body under an
  // already-recorded id is a conflict, never an overwrite.
  function recordTransaction(ctx, body) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const record = body?.transaction;
    const checked = recordPaymentTransaction(record);
    if (!checked.ok) return refusal(checked.refusal);
    if (record.workspace_id !== ctx.workspaceId) return refusal('payment_transaction_malformed', 403);
    if (!knownWorkspace(ctx.workspaceId)) return refusal('payment_transaction_malformed', 403);

    const existing = recordedTransaction(ctx.workspaceId, record.transaction_id);
    if (existing) {
      return sameRecord(existing, record)
        ? { status: 200, body: { transaction: existing, recorded: false } }
        : refusal('payment_transaction_mismatch');
    }
    try {
      db.prepare(`INSERT INTO service_payment_transaction
        (workspace_id, transaction_id, order_id, paid_at, recorded_at, record, actor)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        ctx.workspaceId, record.transaction_id, record.order_id, record.paid_at, record.recorded_at,
        JSON.stringify(record), actor,
      );
    } catch (error) {
      if (/UNIQUE|PRIMARY KEY/i.test(error.message)) return refusal('payment_transaction_mismatch');
      throw error;
    }
    return { status: 201, body: { transaction: record, recorded: true } };
  }

  // §3 — one recorded act moves one track. The payment track's transaction is
  // resolved from this module's own log by id; the body's copy is only used
  // to prove it is the recorded one.
  function transitionOrder(ctx, body) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const next = body?.order;
    const checked = recordServiceOrder(next);
    if (!checked.ok) return refusal(checked.refusal);
    if (next.workspace_id !== ctx.workspaceId) return refusal('service_order_malformed', 403);
    if (!knownWorkspace(ctx.workspaceId)) return refusal('service_order_malformed', 403);

    const previous = latestOrder(ctx.workspaceId, next.order_id);
    if (!previous) return { status: 404, body: { error: 'not_found' } };

    const paymentMoves = previous.payment_status !== next.payment_status;
    let evidence = null;
    if (paymentMoves) {
      if (body?.transaction !== undefined && body?.transaction !== null) {
        const supplied = body.transaction;
        if (typeof supplied?.transaction_id !== 'string') return refusal('payment_transaction_malformed');
        const stored = recordedTransaction(ctx.workspaceId, supplied.transaction_id);
        if (!stored) {
          // A valid, canonical transaction nobody recorded pays nothing.
          return refusal('order_not_paid');
        }
        if (!sameRecord(stored, supplied)) return refusal('payment_transaction_mismatch');
        evidence = stored;
      }
    } else if (body?.transaction !== undefined) {
      // A payment that pays no track is out of shape; the rule names it.
      evidence = body.transaction;
    }

    const updated = checkOrderUpdate(previous, next, evidence, historyFor(ctx.workspaceId));
    if (!updated.ok) return refusal(updated.refusal);

    try {
      transaction(db, () => insertOrder(updated.order, actor));
    } catch (error) {
      if (/UNIQUE|PRIMARY KEY/i.test(error.message)) return refusal('order_transition_unknown');
      throw error;
    }
    return { status: 200, body: { order: updated.order, history: orderSnapshots(ctx.workspaceId, next.order_id) } };
  }

  // The newest snapshot plus its full append-only history.
  function getOrder(ctx, params) {
    const orderId = String(params?.get('order_id') ?? '');
    const history = orderId ? orderSnapshots(ctx.workspaceId, orderId) : [];
    if (history.length === 0) return { status: 404, body: { error: 'not_found' } };
    return { status: 200, body: { order: history[history.length - 1], history } };
  }

  // §5 — revenue is observed money, never intent. A paid order counts only
  // when its frozen transaction still projects its purchase through the
  // frozen rules; intent requests and consultations are reported apart.
  function revenue(ctx) {
    const orderIds = db.prepare('SELECT DISTINCT order_id FROM service_order WHERE workspace_id = ?')
      .all(ctx.workspaceId).map((row) => row.order_id);
    const history = historyFor(ctx.workspaceId);
    const paidOrderIds = [];
    let revenueUsd = 0;
    for (const orderId of orderIds) {
      const order = latestOrder(ctx.workspaceId, orderId);
      if (!order || order.payment_status !== 'paid') continue;
      const evidence = order.paid_transaction_ref
        ? recordedTransaction(ctx.workspaceId, order.paid_transaction_ref)
        : null;
      if (!evidence) continue;
      const projection = projectServicePurchase(order, evidence, history);
      if (!projection.ok) continue;
      paidOrderIds.push(orderId);
      revenueUsd += order.accepted_price_usd;
    }
    const intentRequests = db.prepare('SELECT count(*) AS n FROM service_request WHERE workspace_id = ?')
      .get(ctx.workspaceId).n;
    const consultations = db.prepare(`SELECT count(DISTINCT consultation_id) AS n
      FROM service_consultation WHERE workspace_id = ?`).get(ctx.workspaceId).n;
    return {
      status: 200,
      body: {
        paid_orders: paidOrderIds.length,
        revenue_usd: revenueUsd,
        paid_order_ids: paidOrderIds,
        intent_requests: intentRequests,
        consultations,
      },
    };
  }

  return {
    appendPriceRow,
    recordRequest,
    recordConsultation: recordConsultationSnapshot,
    acceptOrder,
    recordTransaction,
    transitionOrder,
    getOrder,
    revenue,
  };
}
