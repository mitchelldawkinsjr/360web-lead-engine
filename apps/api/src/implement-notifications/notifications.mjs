// Engagement notifications API slice (M3 workstream D).
//
// The frozen rules live in src/notifications/notification-rules.mjs and are
// pinned by tests/notifications-check.mjs. This slice owns only the parts the
// rules deliberately leave to the platform: the append-only SQLite records,
// the per-lead history the cooldown reads, the workspace handoff ledger that
// paces n8n deliveries, and the read/handoff HTTP surface.
//
// Nothing here sends, drafts or contacts anything. A notification informs a
// human and points at the authenticated dashboard; the n8n workflow resolves
// the operator's own channel from its own configuration. A payload carrying a
// prospect-shaped field or a preview link is refused before it can exist.
//
// Wiring: the activity stream calls `recordNotifications` once per ingested
// batch (module API, never a second event path), and stream H registers the
// routes with `registerNotificationRoutes`. Every query is scoped by the
// bearer token's workspace.

import { getLead } from '../leads/leads.mjs';
import { transaction } from '../store/db.mjs';
import {
  DASHBOARD_URL_TEMPLATE,
  HANDOFF_FORBIDDEN_URL_MARKERS,
  WORKSPACE_DELIVERY_CAP,
  WORKSPACE_DELIVERY_SPACING_MS,
  composeHandoff,
  followUpPriority,
  paceDeliveries,
  replayNotifications,
} from '../../../../src/notifications/notification-rules.mjs';

export const NOTIFICATION_RECORD_TABLE = 'engagement_notification';
// Acknowledged handoffs only: a row means the operator channel confirmed delivery.
export const NOTIFICATION_HANDOFF_TABLE = 'engagement_notification_handoff';
// Every offer made to n8n, including re-offers. Pacing counts these, so a
// re-offer spends the same ten-per-hour budget as a first offer.
export const NOTIFICATION_OFFER_TABLE = 'engagement_notification_offer';

/** An unacknowledged offer is re-offered once this lease has run out. */
export const DEFAULT_HANDOFF_LEASE_MS = 10 * 60 * 1000;

// The contract's example origin. A deploy overrides it with the workspace's
// recorded admin origin; the `.invalid` host can never resolve.
export const DEFAULT_DASHBOARD_URL_TEMPLATE =
  'https://admin.360web-lead-engine.example.invalid/w/{workspace_id}/leads/{lead_id}/follow-up';

const RECORD_COLUMNS = [
  'schema_version', 'kind', 'notification_id', 'workspace_id',
  'lead_ref', 'trigger_event_id', 'trigger_event_type',
  'decided_at', 'status',
];
const SELECT_COLUMNS = RECORD_COLUMNS.map((column) => (column === 'schema_version' ? '1 AS schema_version' : column === 'kind' ? "'engagement-notification-record' AS kind" : column)).join(', ');
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

const isInstant = (value) => typeof value === 'string' && ISO_INSTANT.test(value) && Number.isFinite(Date.parse(value));

export function ensureNotificationSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${NOTIFICATION_RECORD_TABLE} (
      workspace_id TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      lead_ref TEXT NOT NULL,
      trigger_event_id TEXT NOT NULL,
      trigger_event_type TEXT NOT NULL,
      decided_at TEXT NOT NULL,
      status TEXT NOT NULL,
      PRIMARY KEY (workspace_id, notification_id)
    );
    CREATE INDEX IF NOT EXISTS ${NOTIFICATION_RECORD_TABLE}_lead
      ON ${NOTIFICATION_RECORD_TABLE} (workspace_id, lead_ref, decided_at);
    CREATE TABLE IF NOT EXISTS ${NOTIFICATION_HANDOFF_TABLE} (
      workspace_id TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      handed_off_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, notification_id)
    );
    CREATE INDEX IF NOT EXISTS ${NOTIFICATION_HANDOFF_TABLE}_window
      ON ${NOTIFICATION_HANDOFF_TABLE} (workspace_id, handed_off_at);
    CREATE TABLE IF NOT EXISTS ${NOTIFICATION_OFFER_TABLE} (
      workspace_id TEXT NOT NULL,
      notification_id TEXT NOT NULL,
      offered_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, notification_id, offered_at)
    );
    CREATE INDEX IF NOT EXISTS ${NOTIFICATION_OFFER_TABLE}_window
      ON ${NOTIFICATION_OFFER_TABLE} (workspace_id, offered_at);
  `);
  return db;
}

const rowToRecord = (row) => ({
  schema_version: 1,
  kind: 'engagement-notification-record',
  notification_id: row.notification_id,
  workspace_id: row.workspace_id,
  lead_ref: row.lead_ref,
  trigger_event_id: row.trigger_event_id,
  trigger_event_type: row.trigger_event_type,
  decided_at: row.decided_at,
  status: row.status,
});

/**
 * The stored notification records of one lead, oldest first. Exactly the
 * contract allowlist; no display row, contact channel, token or event context
 * ever lives here.
 */
export function listNotifications(db, workspaceId, leadRef) {
  ensureNotificationSchema(db);
  const rows = db.prepare(`
    SELECT ${SELECT_COLUMNS} FROM ${NOTIFICATION_RECORD_TABLE}
    WHERE workspace_id = ? AND lead_ref = ?
    ORDER BY decided_at ASC, notification_id ASC
  `).all(workspaceId, leadRef);
  return rows.map(rowToRecord);
}

/**
 * Decide and persist the notifications for one batch of engagement-event
 * records of one lead. Pure decisions come from the frozen rules; this
 * function only reads the lead's prior history and appends the new records
 * once (deterministic id + INSERT OR IGNORE). Replaying the same batch
 * decides nothing twice and never edits a decided record.
 *
 * Returns `{ ok: true, records, drops }` or the frozen refusal.
 */
export function recordNotifications(db, { workspace_id, lead_ref, events } = {}) {
  if (typeof workspace_id !== 'string' || !workspace_id
    || typeof lead_ref !== 'string' || !lead_ref) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  ensureNotificationSchema(db);
  const history = listNotifications(db, workspace_id, lead_ref);
  const decision = replayNotifications(events, { workspace_id, lead_ref, history });
  if (!decision.ok) return decision;
  if (decision.records.length === 0) return { ok: true, records: [], drops: decision.drops };

  const insert = db.prepare(`
    INSERT OR IGNORE INTO ${NOTIFICATION_RECORD_TABLE}
      (workspace_id, notification_id, lead_ref, trigger_event_id, trigger_event_type, decided_at, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const persisted = [];
  transaction(db, () => {
    for (const record of decision.records) {
      const { changes } = insert.run(
        record.workspace_id, record.notification_id, record.lead_ref,
        record.trigger_event_id, record.trigger_event_type, record.decided_at, record.status,
      );
      if (changes === 1) persisted.push(record);
    }
  });
  return { ok: true, records: persisted, drops: decision.drops };
}

const handoffTemplate = (config = {}) => {
  const candidate = config.notifications?.dashboardUrlTemplate
    ?? config.notificationDashboardUrlTemplate
    ?? config.dashboardUrlTemplate
    ?? DEFAULT_DASHBOARD_URL_TEMPLATE;
  if (typeof candidate !== 'string' || !DASHBOARD_URL_TEMPLATE.test(candidate)) {
    return { ok: false, refusal: 'handoff_wrong_origin' };
  }
  if (HANDOFF_FORBIDDEN_URL_MARKERS.some((marker) => candidate.toLowerCase().includes(marker))) {
    return { ok: false, refusal: 'handoff_wrong_origin' };
  }
  return { ok: true, template: candidate };
};

/**
 * Offer at most one due n8n handoff for the workspace. The paced schedule is
 * the frozen rule's: FIFO by decided_at, spaced at least six minutes, at most
 * ten offers per rolling hour. An offer is a lease, not a delivery: it is
 * recorded in the offer table and the notification stays pending until the
 * workflow acknowledges it (`ackHandoff`) after the operator channel
 * succeeded. An unacknowledged offer is offered again once the lease runs out
 * (spacing and cap permitting), so a lost response or a failed operator
 * webhook never silently drops a qualifying engagement. Re-offers count
 * against the same hourly cap. FIFO holds: a pending head blocks the records
 * behind it until it is acknowledged or its lease expires.
 */
export function claimDueHandoffs(db, workspaceId, { now, config = {} } = {}) {
  if (typeof workspaceId !== 'string' || !workspaceId) throw new Error('claimDueHandoffs needs a workspace_id');
  if (!isInstant(now)) throw new Error('claimDueHandoffs needs an ISO instant');
  ensureNotificationSchema(db);
  const template = handoffTemplate(config);
  if (!template.ok) return template;
  const configuredLease = config.notifications?.handoffLeaseMs;
  const leaseMs = Number.isFinite(configuredLease) && configuredLease > 0 ? configuredLease : DEFAULT_HANDOFF_LEASE_MS;

  const base = db.prepare(`
    SELECT ${SELECT_COLUMNS} FROM ${NOTIFICATION_RECORD_TABLE}
    WHERE workspace_id = ? AND status = 'notified'
    ORDER BY decided_at ASC, notification_id ASC
  `).all(workspaceId).map(rowToRecord);
  if (base.length === 0) return { ok: true, handoffs: [] };

  const plan = paceDeliveries(base);
  if (!plan.ok) return plan;
  const acked = new Set(db.prepare(
    `SELECT notification_id FROM ${NOTIFICATION_HANDOFF_TABLE} WHERE workspace_id = ?`,
  ).all(workspaceId).map((row) => row.notification_id));

  const nowMs = Date.parse(now);
  const recent = db.prepare(
    `SELECT offered_at FROM ${NOTIFICATION_OFFER_TABLE}
     WHERE workspace_id = ? AND offered_at > ?
     ORDER BY offered_at DESC`,
  ).all(workspaceId, new Date(nowMs - 60 * 60 * 1000).toISOString());
  if (recent.length >= WORKSPACE_DELIVERY_CAP) return { ok: true, handoffs: [] };
  const lastOffer = recent[0]?.offered_at;
  if (lastOffer && nowMs - Date.parse(lastOffer) < WORKSPACE_DELIVERY_SPACING_MS) {
    return { ok: true, handoffs: [] };
  }

  const due = plan.deliveries.find((delivery) => !acked.has(delivery.notification_id));
  if (!due || Date.parse(due.deliver_at) > nowMs) return { ok: true, handoffs: [] };
  const lastForDue = db.prepare(
    `SELECT max(offered_at) AS at FROM ${NOTIFICATION_OFFER_TABLE} WHERE workspace_id = ? AND notification_id = ?`,
  ).get(workspaceId, due.notification_id)?.at;
  if (lastForDue && nowMs - Date.parse(lastForDue) < leaseMs) return { ok: true, handoffs: [] };

  const record = base.find((candidate) => candidate.notification_id === due.notification_id);
  const lead = getLead(db, workspaceId, record.lead_ref);
  if (lead.status !== 200) return { ok: false, refusal: 'notification_record_malformed' };
  const composed = composeHandoff({
    notification: record,
    display: { business_name: lead.body.lead.business_name, city: lead.body.lead.city },
    dashboard_url_template: template.template,
  });
  if (!composed.ok) return composed;

  transaction(db, () => {
    db.prepare(`INSERT OR IGNORE INTO ${NOTIFICATION_OFFER_TABLE}
      (workspace_id, notification_id, offered_at) VALUES (?, ?, ?)`)
      .run(workspaceId, record.notification_id, now);
  });
  return { ok: true, handoffs: [composed.payload] };
}

/**
 * Acknowledge a handoff after the operator channel confirmed delivery. Only a
 * notification of this workspace that was actually offered can be
 * acknowledged; repeating the ack is a no-op. Refusals write nothing.
 */
export function ackHandoff(db, workspaceId, notificationId, { now } = {}) {
  if (typeof workspaceId !== 'string' || !workspaceId) throw new Error('ackHandoff needs a workspace_id');
  if (!isInstant(now)) throw new Error('ackHandoff needs an ISO instant');
  ensureNotificationSchema(db);
  if (typeof notificationId !== 'string' || !notificationId) return { ok: false, refusal: 'notification_id_required' };
  const offered = db.prepare(
    `SELECT 1 FROM ${NOTIFICATION_OFFER_TABLE} WHERE workspace_id = ? AND notification_id = ? LIMIT 1`,
  ).get(workspaceId, notificationId);
  if (!offered) return { ok: false, refusal: 'handoff_not_offered' };
  const { changes } = db.prepare(`INSERT OR IGNORE INTO ${NOTIFICATION_HANDOFF_TABLE}
    (workspace_id, notification_id, handed_off_at) VALUES (?, ?, ?)`).run(workspaceId, notificationId, now);
  return { ok: true, acknowledged: changes === 1 };
}

/**
 * The follow-up tier implied by a lead's notification records, resolved at
 * read time. This is work-ordering only; it never gates a lead, edits
 * suppression or sends anything. The lead query contract owns how the tier is
 * exposed on the lead read; this helper lets the owning slice derive it from
 * the same notification records without restating the tier table.
 */
export function notificationTier(db, workspaceId, leadRef) {
  return followUpPriority(listNotifications(db, workspaceId, leadRef)
    .map((record) => ({ event_type: record.trigger_event_type })));
}
