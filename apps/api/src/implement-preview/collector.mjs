// The out-of-band log transport's control-plane half (M3, third bullet;
// docs/contracts/PREVIEW-ACTIVITY-EVENTS.md §3, origin separation §2 open
// point 3).
//
// The untrusted preview origin may not open a route to the control plane and
// holds none of its credentials, so it cannot ship its own request log. It
// writes a local, minimized, bounded NDJSON log (apps/preview's activity
// module); this collector runs on the control plane beside the API, on a timer
// the deployment owns, reads that log and posts batches to
// POST /v1/events/preview-activity with the `ingest` token.
//
// Three properties this module keeps:
//
// - the seam re-checks the log's minimization: a line carrying any field
//   outside the contract's six request fields (an ip, a referrer, a cookie — a
//   leaked or hand-edited line) is refused here, never shipped onward;
// - shipping is retry-safe: the API dedupes on the deterministic event id, so
//   re-shipping an overlapping window creates nothing twice, and a failed batch
//   leaves the file alone rather than pretending to have shipped it;
// - the collector only reads the origin's log. It never edits or deletes it,
//   and it holds no preview-origin secret.

import { PREVIEW_ACTIVITY_PATHS } from './routes.mjs';

// The contract's §3 request-log fields — the whole of what a log entry may
// carry. The declared user agent is read by the classifier's bot filter and
// never persists into an event.
export const ACTIVITY_LOG_FIELDS = Object.freeze([
  'at', 'method', 'token', 'path', 'status', 'user_agent',
]);

export const COLLECTOR_BATCH_SIZE = 200;

/** Parse NDJSON log text, refusing malformed and over-shaped lines. */
export function parseActivityLog(text) {
  const entries = [];
  const refused = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      refused.push({ line: line.slice(0, 160), reason: 'malformed_line' });
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      refused.push({ line: line.slice(0, 160), reason: 'malformed_line' });
      continue;
    }
    const extra = Object.keys(entry).filter((field) => !ACTIVITY_LOG_FIELDS.includes(field));
    if (extra.length > 0) {
      refused.push({ line: line.slice(0, 160), reason: 'overprivileged_entry', fields: extra.sort() });
      continue;
    }
    entries.push(entry);
  }
  return { entries, refused };
}

/**
 * Build a collector that ships log text to the API route.
 *
 * `apiBaseUrl` and `ingestToken` are the deployment's configuration, passed in
 * by the wiring/cron entry point — never read from the environment here, and
 * never a preview-origin credential.
 */
export function createActivityCollector({
  apiBaseUrl,
  ingestToken,
  fetchImpl = globalThis.fetch,
  batchSize = COLLECTOR_BATCH_SIZE,
  path = PREVIEW_ACTIVITY_PATHS.activity,
} = {}) {
  if (typeof apiBaseUrl !== 'string' || apiBaseUrl === '') {
    throw new Error('createActivityCollector needs the control plane API base URL');
  }
  if (typeof ingestToken !== 'string' || ingestToken === '') {
    throw new Error('createActivityCollector needs the ingest token');
  }
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error('createActivityCollector needs a positive integer batch size');
  }
  const collector = {
    async shipEntries(entries) {
      const result = {
        ok: true, batches: 0, created: 0, deduped: 0, unattributed: 0,
        events: [], drops: [], refused: [],
      };
      for (let index = 0; index < entries.length; index += batchSize) {
        const batch = entries.slice(index, index + batchSize);
        result.batches += 1;
        let response;
        try {
          response = await fetchImpl(`${apiBaseUrl}${path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${ingestToken}`,
            },
            body: JSON.stringify({
              schema_version: 1,
              kind: 'preview-activity-batch',
              entries: batch,
            }),
          });
        } catch (error) {
          // The transport failed: the log is untouched, so the next run
          // re-ships the same window and the deterministic ids dedupe it.
          return { ...result, ok: false, status: null, error: error.message };
        }
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          return { ...result, ok: false, status: response.status, error: body?.error ?? 'activity_ship_failed' };
        }
        result.created += Number(body?.summary?.created ?? 0);
        result.deduped += Number(body?.summary?.deduped ?? 0);
        result.unattributed += Number(body?.summary?.unattributed ?? 0);
        result.events.push(...(body?.events ?? []));
        result.drops.push(...(body?.drops ?? []));
      }
      return result;
    },

    async ship(logText) {
      const { entries, refused } = parseActivityLog(logText);
      const result = await collector.shipEntries(entries);
      return { ...result, refused };
    },
  };
  return collector;
}
