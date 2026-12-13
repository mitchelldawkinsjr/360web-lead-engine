// The untrusted preview origin's half of preview activity events (M3, third
// bullet; docs/contracts/PREVIEW-ACTIVITY-EVENTS.md §3, §5).
//
// Two responsibilities, and consciously nothing else:
//
// 1. **The request log.** The origin writes one minimized NDJSON line per
//    request — instant, method, token, path, status, declared user agent — into
//    a local, size-bounded log. That log is the only signal a visit produces
//    (origin separation §2). Classification runs on the control plane; a
//    separate control-plane collector ships the window out-of-band. This
//    module therefore opens no network route, holds no credential, and never
//    talks to the API: the untrusted origin's egress stays the artifact store's
//    (origin separation §2, §5).
//
// 2. **The transparent notice.** Every served concept page is composed from
//    the preview contract's own wrap (robots meta + unofficial banner) plus the
//    activity contract's canonical notice, injected right after the banner.
//    The composed page must pass all three checks — this contract's notice
//    rules and the preview contract's served-page rules — or it is refused
//    rather than served with the notice missing, hidden, misworded or carrying
//    a link. The one safe failure carries no notice: nothing is being
//    previewed, and every refusal stays indistinguishable (preview links §4).
//
// House rules for this file: no `fetch`, no `http`, no environment read, no
// credential, no cookie. The origin stays zero-logic.

import fs from 'node:fs';
import path from 'node:path';

import {
  checkActivityNotice,
  wrapWithActivityNotice,
} from '../../../../src/events/preview-activity-rules.mjs';
import {
  checkServedPage,
  safeFailureResponse,
  wrapServedPage,
} from '../../../../src/preview/preview-link-rules.mjs';

// The contract's §3 request-log fields — the whole of what a line may carry.
// Anything else a request exposes (address, referrer, cookie, headers) is
// dropped at the door, not stored and filtered later.
export const ACTIVITY_LOG_FIELDS = Object.freeze([
  'at', 'method', 'token', 'path', 'status', 'user_agent',
]);

// The bounded retention (contract §3 open point 2, decided as a bound here):
// the newest N lines survive; older serves age out. A log is evidence, never an
// archive of everything a prospect did.
export const ACTIVITY_LOG_MAX_ENTRIES = 500;
export const ACTIVITY_LOG_FILENAME = 'requests.ndjson';

const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

/**
 * Keep exactly the six request fields. Returns null when the entry is not a
 * request the origin could have served — a later layer would classify it as
 * `not_activity` anyway, so it is not written at all.
 */
export function minimizeActivityEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (!isoInstant(entry.at)) return null;
  if (typeof entry.method !== 'string' || entry.method === '') return null;
  if (typeof entry.token !== 'string' || entry.token === '') return null;
  const minimized = {};
  for (const field of ACTIVITY_LOG_FIELDS) {
    if (entry[field] !== undefined) minimized[field] = entry[field];
  }
  return minimized;
}

const logFile = (dir) => path.join(dir, ACTIVITY_LOG_FILENAME);

function readLines(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter((line) => line.trim() !== '');
}

/**
 * Append one minimized entry and hold the log to its retention bound.
 *
 * `dir` is the deployment's log directory, passed by the preview server.
 * Synchronous on purpose: the origin writes its own evidence in the request
 * path, with no queue, timer or worker to lose a line in.
 */
export function appendActivityLog(entry, { dir, maxEntries = ACTIVITY_LOG_MAX_ENTRIES } = {}) {
  const minimized = minimizeActivityEntry(entry);
  if (!minimized) return { ok: false, refusal: 'not_activity' };
  if (typeof dir !== 'string' || dir === '') return { ok: false, refusal: 'log_dir_required' };
  if (!Number.isInteger(maxEntries) || maxEntries < 1) return { ok: false, refusal: 'log_bound_invalid' };

  fs.mkdirSync(dir, { recursive: true });
  const file = logFile(dir);
  fs.appendFileSync(file, `${JSON.stringify(minimized)}\n`);

  const lines = readLines(file);
  if (lines.length > maxEntries) {
    fs.writeFileSync(file, `${lines.slice(lines.length - maxEntries).join('\n')}\n`);
  }
  return { ok: true, file, written: minimized };
}

/** Read the retained window back as entries (diagnostics, the collector's input). */
export function readActivityLog({ dir } = {}) {
  if (typeof dir !== 'string' || dir === '') return { ok: false, refusal: 'log_dir_required' };
  try {
    return { ok: true, text: fs.readFileSync(logFile(dir), 'utf8') };
  } catch (error) {
    if (error.code === 'ENOENT') return { ok: true, text: '' };
    throw error;
  }
}

/**
 * Compose the bytes of one served concept page: the preview contract's wrap
 * (robots meta, unofficial banner first in <body>) plus this contract's notice
 * directly after the banner. Refuses — never serves a page whose disclosure did
 * not land — with the rules' own frozen refusal code.
 */
export function composeServedPage(html, { business_name } = {}) {
  const wrapped = wrapServedPage(html, { business_name });
  if (!wrapped.ok) return { ok: false, refusal: wrapped.refusal };
  const withNotice = wrapWithActivityNotice(wrapped.html);
  if (!withNotice.ok) return { ok: false, refusal: withNotice.refusal };
  // The notice's own contract first (present, after the banner, visible,
  // worded, text-only), then the preview contract's chrome and content safety —
  // the page we hand back passes both.
  const notice = checkActivityNotice(withNotice.html);
  if (!notice.ok) return { ok: false, refusal: notice.refusal };
  const served = checkServedPage(withNotice.html);
  if (!served.ok) return { ok: false, refusal: served.refusal };
  return { ok: true, html: withNotice.html };
}

/**
 * The one indistinguishable safe failure, untouched: no banner, no notice, no
 * business name, no reason (preview links §4, activity §5).
 */
export function refusedPreview() {
  return safeFailureResponse();
}
