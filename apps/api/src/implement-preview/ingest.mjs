// Classification of the untrusted origin's request log into the frozen event
// stream (M3, third bullet; docs/contracts/PREVIEW-ACTIVITY-EVENTS.md §3).
//
// The origin ships its request log out-of-band; this module is the control
// plane's ingest step. It attributes every entry from the stored link its token
// hashes to (never from the body), groups by link, adds each group's served
// requests to the link's stored history, and hands that whole history to the
// frozen pure classifier, which owns the drop filters, the session shapes and
// the deterministic event ids. A batch is only a delivery: windowing and
// chunking do not change the events, and a replay stores nothing twice.
//
// The batch names no workspace and no lead. A forged `workspace_id` or
// `lead_ref` in the body is not read at all; an entry whose token does not
// resolve inside the caller's workspace attributes nothing.

import {
  checkEventRecord,
  dropRequest,
  replayActivityLog,
} from '../../../../src/events/preview-activity-rules.mjs';

export const ACTIVITY_BATCH_KIND = 'preview-activity-batch';
export const ACTIVITY_BATCH_SCHEMA_VERSION = 1;
// A bounded batch: the control plane reads a log window, never an unbounded
// body. The scaffold's own 1 MiB body cap is the outer edge.
export const MAX_ACTIVITY_ENTRIES = 500;

const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

export function ingestPreviewActivity(store, ctx, body) {
  const workspaceId = ctx.workspaceId;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(422, 'event_record_malformed');
  if (body.schema_version !== ACTIVITY_BATCH_SCHEMA_VERSION) return fail(422, 'event_record_malformed');
  if (body.kind !== ACTIVITY_BATCH_KIND) return fail(422, 'event_record_malformed');
  if (!Array.isArray(body.entries)) return fail(422, 'event_record_malformed');
  if (body.entries.length > MAX_ACTIVITY_ENTRIES) {
    return fail(422, 'event_record_malformed', { limit: MAX_ACTIVITY_ENTRIES });
  }

  const drops = [];
  const byToken = new Map();
  const linkByToken = new Map();
  let unattributed = 0;

  for (const entry of body.entries) {
    // An entry with no instant, no method, or no token is not a request the
    // classifier could read: it is not activity.
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)
      || !isoInstant(entry.at) || typeof entry.method !== 'string'
      || typeof entry.token !== 'string' || entry.token === '') {
      drops.push({ at: typeof entry?.at === 'string' ? entry.at : null, drop: 'not_activity' });
      continue;
    }
    let link = linkByToken.get(entry.token);
    if (link === undefined) {
      link = store.resolveLink(workspaceId, entry.token);
      linkByToken.set(entry.token, link);
    }
    // A token this workspace never issued — including one issued elsewhere —
    // attributes nothing: no event, no notification, no score.
    if (!link) {
      unattributed += 1;
      continue;
    }
    const group = byToken.get(entry.token) ?? { leadRef: link.lead_ref, entries: [] };
    group.entries.push(entry);
    byToken.set(entry.token, group);
  }

  const events = [];
  const history = [];
  let late = 0;
  for (const [token, group] of byToken) {
    // Refused serves and declared robots never touch session state, so they are
    // reported here and never stored.
    const served = group.entries.filter((entry) => {
      const { drop } = dropRequest(entry, null, null);
      if (drop) drops.push({ at: entry.at, drop });
      return !drop;
    });
    const stored = store.recordRequests(workspaceId, token, served);
    late += stored.late;
    const replay = replayActivityLog(
      stored.history.map(({ at, path }) => ({ at, path, token, method: 'GET', status: 200 })),
      { workspace_id: workspaceId, lead_ref: group.leadRef },
    );
    if (!replay.ok) return fail(422, replay.refusal);
    // The answer speaks about this delivery; the write covers the history.
    const delivered = new Set(stored.accepted.map((entry) => entry.at));
    history.push(...replay.events);
    events.push(...replay.events.filter((event) => delivered.has(event.occurred_at)));
    drops.push(...replay.drops.filter((drop) => delivered.has(drop.at)));
  }

  // Fail closed on anything the allowlist would refuse, before a single event is
  // written: the classifier and the record freeze disagreeing is a bug, not a
  // partial write.
  for (const event of history) {
    const verdict = checkEventRecord(event);
    if (!verdict.ok) return fail(422, verdict.refusal);
  }

  const created = store.appendEvents(workspaceId, history);
  // The notification slice is derived from the same classified records. A
  // replay re-runs the frozen decisions, whose deterministic trigger ids make
  // the second pass decide nothing; the event write above is unaffected.
  store.notifyEvents(workspaceId, history);
  return {
    status: 200,
    body: {
      workspace_id: workspaceId,
      events,
      drops,
      summary: {
        created,
        deduped: Math.max(0, events.length - created),
        unattributed,
        late,
      },
    },
  };
}
