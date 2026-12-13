// The live store half of preview activity events (M3, third bullet;
// docs/contracts/PREVIEW-ACTIVITY-EVENTS.md, schema_version 1).
//
// The frozen rules in src/events/preview-activity-rules.mjs own the event
// vocabulary, the record allowlist, the deterministic `event_id`, the drop
// filters and the serve-time notice. This module owns only what the contract
// leaves to a runtime: workspace-scoped, append-only persistence over the live
// SQLite store, the token-hash attribution the preview-links issuance feeds,
// and the read-time `engagement_score` / follow-up tier derivations.
//
// Invariants this module keeps:
//
// - Every read and write is scoped by the token's workspace_id. A record that
//   names another workspace is never stored and never read back.
// - Attribution comes from the stored link, never from a request body. The
//   activity batch carries no workspace and no lead; a token that does not
//   resolve here attributes nothing.
// - No event carries more than the contract's allowlist. `checkEventRecord`
//   gates every row before it is inserted, and the row-to-record read is built
//   from the same allowlist, so an ip, user agent, referrer, cookie id, contact
//   channel or message body has no column to live in.
// - A replay is idempotent: the deterministic event id is the primary key, so
//   the second insert is ignored and the stored set is unchanged.
// - A raw visit never becomes a hot lead: it has engagement weight 0, orders
//   no follow-up tier, and the rules' own `checkIdentityInvariant` refuses
//   `notify-operator` for it.
// - No event flips a verification, moves a lead's state, edits suppression or
//   sends anything.

import {
  CHANNEL_KINDS,
  EVENT_ENVELOPE_FIELDS,
  EVENT_RECORD_FIELDS,
  SOURCE_BY_TYPE,
  checkEventRecord,
  eventContextKey,
  eventId,
} from '../../../../src/events/preview-activity-rules.mjs';
import { followUpPriority } from '../../../../src/notifications/notification-rules.mjs';
import { TOKEN_PATTERN, tokenSha256 } from '../../../../src/preview/preview-link-rules.mjs';
import { recordNotifications } from '../implement-notifications/notifications.mjs';
import { transaction } from '../store/db.mjs';
import {
  PREVIEW_EVENT_TABLE,
  PREVIEW_LINK_RECORD_TABLE,
  PREVIEW_LINK_REVOCATION_TABLE,
  PREVIEW_LINK_TABLE,
  PREVIEW_REQUEST_TABLE,
  ensurePreviewActivitySchema,
} from './schema.mjs';

// The two types a human operator may log by hand: an inbound reply or call
// where the owner asks for help, or asks to talk services or pricing
// (contract §1, §2). The channel kind rides the record; the message and the
// address never do.
export const OPERATOR_INTENT_TYPES = Object.freeze(['assistance_request', 'consultation_request']);

// The two types the claim flow projects from its own state instants
// (contract §1). They arrive through `recordClaimActivity`, never through an
// operator body: a typed-in claim event would be forged claim evidence.
export const CLAIM_EVENT_TYPES = Object.freeze(['claim_started', 'claim_completed']);

// The read-time engagement measure. It answers "how much qualifying human
// activity has this prospect shown?" — never "how promising is the lead"
// (that is `opportunity_score`, lead query §1). Weights are per event type and
// additive over the deduped stored set, so a replay can never inflate the
// score. `raw_visit` weighs nothing: an unverified serve, worst case a
// scanner, orders nothing. The cap keeps one busy session from dominating.
//
// The measure's *exposure* on the lead payload is the lead query contract's
// additive change (preview activity §7); this module is the producer it reads.
export const ENGAGEMENT_WEIGHTS = Object.freeze({
  raw_visit: 0,
  likely_human_interaction: 25,
  return_visit: 30,
  pricing_view: 30,
  assistance_request: 70,
  consultation_request: 80,
  claim_started: 60,
  claim_completed: 90,
});
export const ENGAGEMENT_SCORE_CAP = 100;

const EVENT_COLUMNS = [
  'workspace_id', 'event_id', 'lead_ref', 'event_type', 'source', 'occurred_at',
  'token_sha256', 'visit_number', 'path', 'channel_kind', 'recorded_by', 'claim_ref',
];

const str = (value) => String(value ?? '').trim();
const HEX64 = /^[0-9a-f]{64}$/;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

/** The additive engagement measure over an already-deduped event list. */
export function engagementScore(events) {
  let total = 0;
  for (const event of Array.isArray(events) ? events : []) {
    total += ENGAGEMENT_WEIGHTS[event?.event_type] ?? 0;
  }
  return Math.min(ENGAGEMENT_SCORE_CAP, total);
}

/** Build the contract record from a stored row — allowlist fields only. */
export function recordFromRow(row) {
  const record = {
    schema_version: 1,
    kind: 'engagement-event-record',
    event_id: row.event_id,
    workspace_id: row.workspace_id,
    lead_ref: row.lead_ref,
    event_type: row.event_type,
    source: row.source,
    occurred_at: row.occurred_at,
  };
  for (const field of EVENT_RECORD_FIELDS[row.event_type] ?? []) record[field] = row[field];
  return record;
}

/** Build one canonical record (the rules' own id derivation, never a client's). */
export function buildRecord({
  workspace_id, lead_ref, event_type, occurred_at, fields = {},
}) {
  return {
    schema_version: 1,
    kind: 'engagement-event-record',
    event_id: eventId({
      workspace_id, lead_ref, event_type, occurred_at,
      context: eventContextKey(event_type, fields),
    }),
    workspace_id,
    lead_ref,
    event_type,
    source: SOURCE_BY_TYPE[event_type],
    occurred_at,
    ...fields,
  };
}

export function createPreviewActivityStore(db, { now = () => new Date().toISOString() } = {}) {
  ensurePreviewActivitySchema(db);

  const leadInWorkspace = (workspaceId, leadId) => db
    .prepare('SELECT lead_id FROM lead WHERE workspace_id = ? AND lead_id = ?')
    .get(workspaceId, leadId) !== undefined;

  const insertEvent = db.prepare(
    `INSERT OR IGNORE INTO ${PREVIEW_EVENT_TABLE} (${EVENT_COLUMNS.join(', ')})
     VALUES (${EVENT_COLUMNS.map(() => '?').join(', ')})`,
  );

  function writeEvents(workspaceId, events) {
    return transaction(db, () => {
      let created = 0;
      for (const event of events) {
        const { changes } = insertEvent.run(...EVENT_COLUMNS.map((column) => {
          if (column === 'workspace_id') return workspaceId;
          if (column === 'event_id') return event.event_id;
          return event[column] ?? null;
        }));
        created += Number(changes ?? 0);
      }
      return created;
    });
  }

  /**
   * Add a link's served requests to its history and return the whole history in
   * time order. A request already stored is a no-op. A new request older than
   * the newest stored one is counted `late` and left out: taking it would
   * reclassify instants whose events are already stored and cannot be removed.
   */
  function recordRequests(workspaceId, token, entries) {
    const sha = tokenSha256(token);
    const scope = `FROM ${PREVIEW_REQUEST_TABLE} WHERE workspace_id = ? AND token_sha256 = ?`;
    return transaction(db, () => {
      const newest = db.prepare(`SELECT MAX(at_ms) AS at_ms ${scope}`).get(workspaceId, sha).at_ms;
      const known = db.prepare(`SELECT 1 ${scope} AND at = ? AND path = ?`);
      const insert = db.prepare(
        `INSERT OR IGNORE INTO ${PREVIEW_REQUEST_TABLE} (workspace_id, token_sha256, at, at_ms, path)
         VALUES (?, ?, ?, ?, ?)`,
      );
      const accepted = [];
      let late = 0;
      for (const entry of [...entries].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
        const path = String(entry.path ?? '');
        const atMs = Date.parse(entry.at);
        if (newest !== null && atMs < newest && !known.get(workspaceId, sha, entry.at, path)) {
          late += 1;
          continue;
        }
        insert.run(workspaceId, sha, entry.at, atMs, path);
        accepted.push(entry);
      }
      const history = db.prepare(`SELECT at, path ${scope} ORDER BY at_ms, rowid`).all(workspaceId, sha);
      return { history, accepted, late };
    });
  }

  function storedEvents(workspaceId, leadId) {
    return db.prepare(
      `SELECT ${EVENT_COLUMNS.join(', ')} FROM ${PREVIEW_EVENT_TABLE}
       WHERE workspace_id = ? AND lead_ref = ?
       ORDER BY occurred_at ASC, event_id ASC`,
    ).all(workspaceId, leadId).map(recordFromRow);
  }

  return {
    ensureSchema: () => ensurePreviewActivitySchema(db),

    /**
     * The preview-links issuance seam: record which prospect a token was
     * issued to, storing only its SHA-256. A malformed token or a lead outside
     * the workspace refuses before anything is stored.
     */
    bindLink({ workspaceId, leadId, token, boundAt = now() } = {}) {
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
        return fail(422, 'malformed_token');
      }
      if (!isoInstant(boundAt)) return fail(422, 'malformed_token');
      if (typeof leadId !== 'string' || !leadInWorkspace(workspaceId, leadId)) {
        return fail(404, 'not_found');
      }
      const sha = tokenSha256(token);
      const existing = db.prepare(
        `SELECT lead_ref FROM ${PREVIEW_LINK_TABLE} WHERE workspace_id = ? AND token_sha256 = ?`,
      ).get(workspaceId, sha);
      if (existing) {
        // Re-binding the same token to the same prospect is idempotent; a
        // token already bound elsewhere in the workspace refuses rather than
        // silently attributing two prospects to one link.
        return existing.lead_ref === leadId
          ? { status: 200, body: { bound: true, token_sha256: sha } }
          : fail(409, 'token_already_bound');
      }
      db.prepare(
        `INSERT INTO ${PREVIEW_LINK_TABLE} (workspace_id, token_sha256, lead_ref, bound_at)
         VALUES (?, ?, ?, ?)`,
      ).run(workspaceId, sha, leadId, boundAt);
      return { status: 200, body: { bound: true, token_sha256: sha } };
    },

    /** Resolve a presented token to the prospect it was issued to, or null. */
    resolveLink(workspaceId, token) {
      if (typeof token !== 'string' || token === '') return null;
      const row = db.prepare(
        `SELECT lead_ref FROM ${PREVIEW_LINK_TABLE} WHERE workspace_id = ? AND token_sha256 = ?`,
      ).get(workspaceId, tokenSha256(token));
      return row ?? null;
    },

    /**
     * The prospect's live link at one instant: an issued record that has not
     * been revoked and has not expired. One live link per prospect is the
     * contract rule; a supersession revokes the prior record in the same
     * append-only act.
     */
    liveLink({ workspaceId, leadId, at = now() } = {}) {
      if (typeof workspaceId !== 'string' || typeof leadId !== 'string' || !isoInstant(at)) return null;
      return db.prepare(`
        SELECT r.workspace_id, r.token_sha256, r.lead_ref, r.artifact_id,
               r.issued_at, r.expires_at, r.supersedes
        FROM ${PREVIEW_LINK_RECORD_TABLE} r
        LEFT JOIN ${PREVIEW_LINK_REVOCATION_TABLE} v
          ON v.workspace_id = r.workspace_id AND v.token_sha256 = r.token_sha256
        WHERE r.workspace_id = ? AND r.lead_ref = ?
          AND v.token_sha256 IS NULL AND r.expires_at > ?
        ORDER BY r.issued_at DESC, r.rowid DESC
        LIMIT 1
      `).get(workspaceId, leadId, at) ?? null;
    },

    /** Persist one issued link record (append-only; the token is already hashed). */
    insertLinkRecord(record) {
      if (!record || typeof record !== 'object') return fail(422, 'malformed_token');
      db.prepare(`
        INSERT INTO ${PREVIEW_LINK_RECORD_TABLE}
          (workspace_id, token_sha256, lead_ref, artifact_id, issued_at, expires_at, supersedes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        record.workspace_id,
        record.token_sha256,
        record.lead_ref,
        record.artifact_id,
        record.issued_at,
        record.expires_at,
        record.supersedes ?? null,
      );
      return { status: 200, body: { recorded: true } };
    },

    /** Append a revocation. The record itself is never edited. */
    revokeLinkRecord({ workspaceId, tokenSha256, revokedAt, revokedBy, revokeReason } = {}) {
      if (typeof workspaceId !== 'string' || !HEX64.test(String(tokenSha256 ?? ''))) {
        return fail(422, 'unknown_token');
      }
      if (!isoInstant(revokedAt) || typeof revokedBy !== 'string' || revokedBy.trim() === ''
        || typeof revokeReason !== 'string' || revokeReason.trim() === '') {
        return fail(422, 'unknown_token');
      }
      db.prepare(`
        INSERT OR IGNORE INTO ${PREVIEW_LINK_REVOCATION_TABLE}
          (workspace_id, token_sha256, revoked_at, revoked_by, revoke_reason)
        VALUES (?, ?, ?, ?, ?)
      `).run(workspaceId, tokenSha256, revokedAt, revokedBy.trim(), revokeReason.trim());
      return { status: 200, body: { revoked: true } };
    },

    /**
     * Decide and persist notifications for newly classified events. The
     * frozen rules own the qualifying set, dedupe and cooldown; this method
     * only groups the batch by the lead its stored link names and calls the
     * notification slice once per lead. A notification failure never changes
     * the event record (the event is evidence; the notification is derived).
     */
    notifyEvents(workspaceId, events = []) {
      const byLead = new Map();
      for (const event of events) {
        if (!event || typeof event !== 'object' || typeof event.lead_ref !== 'string') continue;
        const group = byLead.get(event.lead_ref) ?? [];
        group.push(event);
        byLead.set(event.lead_ref, group);
      }
      const results = [];
      for (const [leadRef, leadEvents] of byLead) {
        results.push(recordNotifications(db, {
          workspace_id: workspaceId,
          lead_ref: leadRef,
          events: leadEvents,
        }));
      }
      return results;
    },

    /** The lead an event belongs to, when the lead is in this workspace. */
    leadInWorkspace,

    /** Persist an already-classified batch; returns the rows actually created. */
    appendEvents(workspaceId, events) {
      return writeEvents(workspaceId, events);
    },

    storedEvents,

    recordRequests,

    /**
     * GET /v1/events?lead_id= — the lead's stored events plus the two
     * read-time derivations. Another workspace's lead is not found.
     */
    readEvents(ctx, params) {
      const leadId = str(params?.get?.('lead_id'));
      if (!leadId) return fail(422, 'lead_id_required');
      if (!leadInWorkspace(ctx.workspaceId, leadId)) return fail(404, 'not_found');
      const events = storedEvents(ctx.workspaceId, leadId);
      return {
        status: 200,
        body: {
          workspace_id: ctx.workspaceId,
          lead_id: leadId,
          events,
          engagement_score: engagementScore(events),
          follow_up_tier: followUpPriority(events),
          summary: { stored: events.length },
        },
      };
    },

    /**
     * POST /v1/events — a human operator logs explicit intent (an inbound
     * reply or call). The workspace comes from the token, the operator from the
     * token's actor, and the type must be one of the two operator-recorded
     * types: a claim event or an invented type refuses with the frozen code.
     */
    recordOperatorIntent(ctx, body) {
      const eventType = str(body?.event_type);
      if (!OPERATOR_INTENT_TYPES.includes(eventType)) {
        return fail(422, 'event_record_malformed');
      }
      const leadId = str(body?.lead_id);
      if (!leadId) return fail(422, 'event_record_malformed');
      if (!leadInWorkspace(ctx.workspaceId, leadId)) return fail(404, 'not_found');
      const channelKind = str(body?.channel_kind);
      if (!CHANNEL_KINDS.includes(channelKind)) return fail(422, 'event_record_malformed');
      const recordedBy = str(ctx.actor);
      if (!recordedBy) return fail(422, 'event_record_malformed');
      const occurredAt = body?.occurred_at === undefined ? ctx.now() : body.occurred_at;
      if (!isoInstant(occurredAt)) return fail(422, 'event_record_malformed');
      const record = buildRecord({
        workspace_id: ctx.workspaceId,
        lead_ref: leadId,
        event_type: eventType,
        occurred_at: occurredAt,
        fields: { channel_kind: channelKind, recorded_by: recordedBy },
      });
      const verdict = checkEventRecord(record);
      if (!verdict.ok) return fail(422, verdict.refusal);
      const created = writeEvents(ctx.workspaceId, [record]);
      recordNotifications(db, { workspace_id: ctx.workspaceId, lead_ref: leadId, events: [record] });
      return { status: 200, body: { event: record, summary: { created } } };
    },

    /**
     * The claim-flow seam: project `claim_started` / `claim_completed` from the
     * claim records' own state instants. Not an HTTP route — a claim event a
     * caller types in would be forged claim evidence.
     */
    recordClaimActivity({ workspaceId, leadId, claimRef, eventType, occurredAt, actor } = {}) {
      if (!CLAIM_EVENT_TYPES.includes(eventType)) return fail(422, 'event_record_malformed');
      if (!isoInstant(occurredAt)) return fail(422, 'event_record_malformed');
      if (typeof claimRef !== 'string' || !claimRef.trim()) return fail(422, 'event_record_malformed');
      if (typeof leadId !== 'string' || !leadInWorkspace(workspaceId, leadId)) return fail(404, 'not_found');
      if (typeof actor !== 'string' || !actor.trim()) return fail(422, 'event_record_malformed');
      const record = buildRecord({
        workspace_id: workspaceId,
        lead_ref: leadId,
        event_type: eventType,
        occurred_at: occurredAt,
        fields: { claim_ref: claimRef.trim() },
      });
      const verdict = checkEventRecord(record);
      if (!verdict.ok) return fail(422, verdict.refusal);
      const created = writeEvents(workspaceId, [record]);
      recordNotifications(db, { workspace_id: workspaceId, lead_ref: leadId, events: [record] });
      return { status: 200, body: { event: record, summary: { created } } };
    },
  };
}

// Re-exported for the wiring stream and the read model it feeds, so the
// additive `engagement_score` change reads one producer.
export { EVENT_ENVELOPE_FIELDS, EVENT_RECORD_FIELDS };
