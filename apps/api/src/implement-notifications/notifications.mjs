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
// batch (module API, never a second event path), and stream G registers the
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
export const NOTIFICATION_HANDOFF_TABLE = 'engagement_notification_handoff';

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
 * Claim at most one due n8n handoff for the workspace. The paced schedule is
 * the frozen rule's: FIFO by decided_at, spaced at least six minutes, at most
 * ten per rolling hour. The append-only ledger records what was handed off,
 * so a poll can never deliver more than the cap however many records waited;
 * the workflow additionally dedupes by notification_id for a lost response.
 */
export function claimDueHandoffs(db, workspaceId, { now, config = {} } = {}) {
  if (typeof workspaceId !== 'string' || !workspaceId) throw new Error('claimDueHandoffs needs a workspace_id');
  if (!isInstant(now)) throw new Error('claimDueHandoffs needs an ISO instant');
  ensureNotificationSchema(db);
  const template = handoffTemplate(config);
  if (!template.ok) return template;

  const base = db.prepare(`
    SELECT ${SELECT_COLUMNS} FROM ${NOTIFICATION_RECORD_TABLE}
    WHERE workspace_id = ? AND status = 'notified'
    ORDER BY decided_at ASC, notification_id ASC
  `).all(workspaceId).map(rowToRecord);
  if (base.length === 0) return { ok: true, handoffs: [] };

  const plan = paceDeliveries(base);
  if (!plan.ok) return plan;
  const handedOff = new Set(db.prepare(
    `SELECT notification_id FROM ${NOTIFICATION_HANDOFF_TABLE} WHERE workspace_id = ?`,
  ).all(workspaceId).map((row) => row.notification_id));

  const nowMs = Date.parse(now);
  const recent = db.prepare(
    `SELECT handed_off_at FROM ${NOTIFICATION_HANDOFF_TABLE}
     WHERE workspace_id = ? AND handed_off_at > ?
     ORDER BY handed_off_at DESC`,
  ).all(workspaceId, new Date(nowMs - 60 * 60 * 1000).toISOString());
  if (recent.length >= WORKSPACE_DELIVERY_CAP) return { ok: true, handoffs: [] };
  const lastHandoff = recent[0]?.handed_off_at;
  if (lastHandoff && nowMs - Date.parse(lastHandoff) < WORKSPACE_DELIVERY_SPACING_MS) {
    return { ok: true, handoffs: [] };
  }

  const due = plan.deliveries.find((delivery) => !handedOff.has(delivery.notification_id)
    && Date.parse(delivery.deliver_at) <= nowMs);
  if (!due) return { ok: true, handoffs: [] };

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
    db.prepare(`INSERT OR IGNORE INTO ${NOTIFICATION_HANDOFF_TABLE}
      (workspace_id, notification_id, handed_off_at) VALUES (?, ?, ?)`)
      .run(workspaceId, record.notification_id, now);
  });
  return { ok: true, handoffs: [composed.payload] };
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
