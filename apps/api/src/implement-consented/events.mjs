// Runtime for the consented lifecycle events boundary
// (docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md, schema_version 1).
//
// The decisions are not re-implemented here: `src/events/lifecycle-events-rules.mjs`
// owns the seven-name vocabulary, the emission gates, the record validator, the
// canonical signature bytes, the counter's ten-row decision table and the
// 600-second replay window. This module stores the verdicts, signs the
// envelopes, reads the ledger back and runs the mock adapter.
//
// What this slice owns:
//
// - `emit(input)` projects one event from its frozen root through the rules,
//   then appends it once (`event_id` is the primary key, so a replay is a
//   no-op). Refusals store nothing.
// - `receive({ credential, delivered })` is the receiver's counter: it
//   re-reads this workspace's first-acceptance ledger, lets the rules decide,
//   and on first acceptance appends one ledger row and the received event.
// - `deliverPending({ workspaceId, direction })` signs each emitted, not-yet-
//   accepted event with a fresh `delivered_at`, sends it to the adapter (the
//   in-process mock counter by default) and appends one attempt row. A failed
//   adapter attempt is a new row and stays pending; a retry signs fresh, and
//   the counter's ledger decides first-ness.
//
// Every read and write is scoped by `workspace_id`. Nothing here fetches a
// URL, sends an email, contacts a provider, publishes a site or authorizes a
// deployment: an event is a notice.

import {
  CONTEXT_FIELDS_BY_TYPE,
  DELIVERY_ROUTE,
  DIRECTION_BY_TYPE,
  authorizeDelivery,
  projectEvent,
} from '../../../../src/events/lifecycle-events-rules.mjs';
import { transaction } from '../store/db.mjs';
import {
  credentialForDirection,
  normalizeLifecycleCredentials,
  signLifecycleDelivery,
} from './credentials.mjs';
import { createMockLaunchOwnCounter } from './mock-adapter.mjs';
import {
  LIFECYCLE_DELIVERY_TABLE,
  LIFECYCLE_EVENT_TABLE,
  LIFECYCLE_LEDGER_TABLE,
  ensureConsentedLifecycleSchema,
} from './schema.mjs';

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

/** One canonical clock: ISO instants at the edge, epoch seconds for the rules. */
function createClock(now) {
  if (now === undefined) return () => new Date().toISOString();
  if (typeof now === 'function') {
    return () => {
      const value = now();
      const instant = value instanceof Date ? value.getTime() : Date.parse(String(value));
      if (!Number.isFinite(instant)) throw new Error('the lifecycle clock returned a non-finite instant');
      return new Date(instant).toISOString();
    };
  }
  const fixed = now instanceof Date ? now.getTime() : Date.parse(String(now));
  if (!Number.isFinite(fixed)) throw new Error('the lifecycle clock must be a finite instant');
  return () => new Date(fixed).toISOString();
}

/**
 * The stored record is the contract's own field order — envelope, then the
 * type's frozen context — so an emitted record and a received record of the
 * same event serialize identically.
 */
export function normalizeLifecycleEventRecord(event) {
  const record = {
    schema_version: event.schema_version,
    kind: event.kind,
    event_id: event.event_id,
    type: event.type,
    workspace_id: event.workspace_id,
    occurred_at: event.occurred_at,
  };
  for (const field of CONTEXT_FIELDS_BY_TYPE[event.type] ?? []) {
    record[field] = event[field];
  }
  return record;
}

function insertEventRow(db, { event, origin, createdAt }) {
  const direction = DIRECTION_BY_TYPE[event.type];
  if (!direction) throw new Error(`no frozen delivery direction for event type: ${event.type}`);
  const record = JSON.stringify(normalizeLifecycleEventRecord(event));
  return db.prepare(`
    INSERT OR IGNORE INTO ${LIFECYCLE_EVENT_TABLE}
      (workspace_id, event_id, type, occurred_at, occurred_at_ms, direction, origin, record, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    event.workspace_id,
    event.event_id,
    event.type,
    event.occurred_at,
    Date.parse(event.occurred_at),
    direction,
    origin,
    record,
    createdAt,
  ).changes;
}

/**
 * The claim timeline read model: this workspace's events, oldest first, with
 * the optional `claim_ref` filter applied to the stored record. Only the
 * contract allowlist is stored, so there is nothing else to project away.
 */
export function listLifecycleEvents(db, workspaceId, claimRef = null) {
  ensureConsentedLifecycleSchema(db);
  const rows = db.prepare(`
    SELECT record FROM ${LIFECYCLE_EVENT_TABLE}
    WHERE workspace_id = ?
    ORDER BY occurred_at_ms ASC, event_id ASC
  `).all(workspaceId);
  return rows
    .map((row) => JSON.parse(row.record))
    .filter((event) => !claimRef || event.claim_ref === claimRef);
}

/** The signed attempts for one event, for an operator's audit and the tests. */
export function listDeliveryAttempts(db, workspaceId, eventId = null) {
  ensureConsentedLifecycleSchema(db);
  const rows = eventId
    ? db.prepare(`
        SELECT * FROM ${LIFECYCLE_DELIVERY_TABLE}
        WHERE workspace_id = ? AND event_id = ? ORDER BY attempt ASC
      `).all(workspaceId, eventId)
    : db.prepare(`
        SELECT * FROM ${LIFECYCLE_DELIVERY_TABLE}
        WHERE workspace_id = ? ORDER BY delivered_at_ms ASC, event_id ASC, attempt ASC
      `).all(workspaceId);
  return rows.map((row) => ({
    ...row,
    envelope: JSON.parse(row.envelope),
  }));
}

/** The receiver's first-acceptance ledger, oldest first. */
export function listAcceptedDeliveries(db, workspaceId) {
  ensureConsentedLifecycleSchema(db);
  return db.prepare(`
    SELECT workspace_id, event_id, type, delivered_at, accepted_at, signature
    FROM ${LIFECYCLE_LEDGER_TABLE}
    WHERE workspace_id = ?
    ORDER BY accepted_at_ms ASC, event_id ASC
  `).all(workspaceId);
}

/**
 * Create the store-backed service. `adapter` is the L&O port; omitted, the
 * in-process mock counter runs (the milestone's posture). `credentials` are
 * the operator-provisioned entries with an optional `token_sha256` for the
 * receiver's bearer-token read.
 */
export function createLifecycleEventService(db, { now, credentials = [], adapter } = {}) {
  ensureConsentedLifecycleSchema(db);
  const entries = normalizeLifecycleCredentials(credentials);
  const clock = createClock(now);
  const receiver = adapter ?? createMockLaunchOwnCounter({ now: clock });

  function emit(input = {}) {
    const verdict = projectEvent(input);
    if (!verdict.ok) return verdict;
    const createdAt = clock();
    const changes = insertEventRow(db, {
      event: verdict.event,
      origin: 'emitted',
      createdAt,
    });
    return {
      ok: true,
      created: changes === 1,
      event: normalizeLifecycleEventRecord(verdict.event),
    };
  }

  function receive({ credential, delivered, method = 'POST', route = DELIVERY_ROUTE } = {}) {
    const receivedAt = clock();
    return transaction(db, () => {
      const ledger = isNonEmptyString(credential?.workspace_id)
        ? db.prepare(`
            SELECT event_id, workspace_id, accepted_at
            FROM ${LIFECYCLE_LEDGER_TABLE}
            WHERE workspace_id = ?
          `).all(credential.workspace_id)
        : [];
      const verdict = authorizeDelivery({
        method,
        route,
        now: Math.floor(Date.parse(receivedAt) / 1000),
        credential,
        delivered,
        ledger,
      });
      if (!verdict.ok) return verdict;
      if (verdict.first) {
        const deliveredAt = delivered.delivered_at;
        db.prepare(`
          INSERT OR IGNORE INTO ${LIFECYCLE_LEDGER_TABLE}
            (workspace_id, event_id, type, delivered_at, delivered_at_ms,
             accepted_at, accepted_at_ms, signature, envelope, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          verdict.event.workspace_id,
          verdict.event.event_id,
          verdict.event.type,
          deliveredAt,
          Date.parse(deliveredAt),
          verdict.accepted_at,
          Date.parse(verdict.accepted_at),
          delivered.signature,
          JSON.stringify(delivered),
          receivedAt,
        );
        insertEventRow(db, {
          event: verdict.event,
          origin: 'received',
          createdAt: receivedAt,
        });
      }
      return {
        ok: true,
        first: verdict.first,
        event: normalizeLifecycleEventRecord(verdict.event),
        accepted_at: verdict.accepted_at,
      };
    });
  }

  function deliverPending({ workspaceId, direction, limit = 100 } = {}) {
    if (!isNonEmptyString(workspaceId)) {
      return { ok: false, refusal: 'lifecycle_workspace_required', results: [] };
    }
    const rows = db.prepare(`
      SELECT event_id, type, direction, record
      FROM ${LIFECYCLE_EVENT_TABLE} AS e
      WHERE workspace_id = ?
        AND origin = 'emitted'
        ${direction ? 'AND direction = ?' : ''}
        AND NOT EXISTS (
          SELECT 1 FROM ${LIFECYCLE_DELIVERY_TABLE} AS d
          WHERE d.workspace_id = e.workspace_id
            AND d.event_id = e.event_id
            AND d.status IN ('accepted', 'duplicate')
        )
      ORDER BY occurred_at_ms ASC, event_id ASC
      LIMIT ?
    `).all(...(direction ? [workspaceId, direction, limit] : [workspaceId, limit]));

    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row.direction)) groups.set(row.direction, []);
      groups.get(row.direction).push(row);
    }

    const results = [];
    for (const [groupDirection, events] of groups) {
      const credential = credentialForDirection({
        credentials: entries,
        workspaceId,
        direction: groupDirection,
      });
      if (!credential) {
        results.push({
          direction: groupDirection,
          ok: false,
          refusal: 'delivery_unauthenticated',
        });
        continue;
      }
      for (const row of events) {
        const event = JSON.parse(row.record);
        results.push(transaction(db, () => {
          const attempt = db.prepare(`
            SELECT COALESCE(MAX(attempt), 0) + 1 AS next
            FROM ${LIFECYCLE_DELIVERY_TABLE}
            WHERE workspace_id = ? AND event_id = ?
          `).get(workspaceId, row.event_id).next;
          const deliveredAt = clock();
          const envelope = signLifecycleDelivery({
            event,
            deliveredAt,
            key: credential.key,
          });
          let verdict;
          try {
            verdict = receiver.receive({ credential, delivered: envelope });
          } catch (error) {
            verdict = { ok: false, refusal: 'delivery_adapter_failed' };
          }
          const status = verdict.ok
            ? (verdict.first ? 'accepted' : 'duplicate')
            : 'refused';
          db.prepare(`
            INSERT INTO ${LIFECYCLE_DELIVERY_TABLE}
              (workspace_id, event_id, direction, attempt, delivered_at,
               delivered_at_ms, signature, envelope, status, refusal,
               accepted_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            workspaceId,
            row.event_id,
            groupDirection,
            attempt,
            deliveredAt,
            Date.parse(deliveredAt),
            envelope.signature,
            JSON.stringify(envelope),
            status,
            verdict.ok ? null : (verdict.refusal ?? 'delivery_adapter_failed'),
            verdict.ok ? verdict.accepted_at : null,
            deliveredAt,
          );
          return {
            event_id: row.event_id,
            type: row.type,
            direction: groupDirection,
            attempt,
            ok: verdict.ok === true,
            first: verdict.ok ? verdict.first : null,
            accepted_at: verdict.ok ? verdict.accepted_at : null,
            refusal: verdict.ok ? null : (verdict.refusal ?? 'delivery_adapter_failed'),
          };
        }));
      }
    }
    return { ok: true, results };
  }

  return {
    mode: adapter ? 'adapter' : 'mock',
    clock,
    counter: receiver,
    credentials: entries,
    emit,
    receive,
    deliverPending,
    list: (workspaceId, claimRef = null) => listLifecycleEvents(db, workspaceId, claimRef),
    attempts: (workspaceId, eventId = null) => listDeliveryAttempts(db, workspaceId, eventId),
  };
}
