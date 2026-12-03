// Executable rules for docs/contracts/PREVIEW-ACTIVITY-EVENTS.md
// (schema_version: 1). The third M3 bullet: preview activity events —
// raw visit (unverified), likely human interaction, return visit,
// pricing view, assistance request, consultation request, claim
// started/completed — under data minimization, a transparent
// serve-time notice, no fingerprinting or hidden tracking pixels,
// scanner/bot filtering, retry dedupe, and the invariant that a link
// visit is never confirmed identity.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Request-log entries, event records, and served pages arrive
// as plain data and read back a drop reason, a classification verdict,
// or a deterministic event stream. The serve-time flow and
// tests/preview-activity-check.mjs import this same module so the
// contract cannot drift from its enforcement — the role
// src/preview/preview-link-rules.mjs plays for the first M3 bullet and
// src/origin/origin-separation-rules.mjs for the second.
//
// Layering: the preview links contract owns the link lifecycle and the
// resolution whose refusals are never activity; the origin separation
// contract owns the sandbox whose request log is the only signal a
// visit produces; the handoff and claim-records contracts own the claim
// flow these events project from; the lead store owns where records
// persist. This module imports the preview contract's canonical chrome
// bytes rather than restating them, so a disagreement cannot arise to
// lose.

import { createHash } from 'node:crypto';
import { tokenSha256 } from '../preview/preview-link-rules.mjs';

export const PREVIEW_ACTIVITY_RULES_VERSION = 1;

// §1 The frozen vocabulary. Seven milestone names, eight types (claim
// started/completed are two events). A type outside this list cannot
// be recorded (checkEventRecord refuses it), so no consumer can invent
// a "hot_lead" kind the contract never froze.
export const EVENT_TYPES = [
  'raw_visit', 'likely_human_interaction', 'return_visit', 'pricing_view',
  'assistance_request', 'consultation_request', 'claim_started', 'claim_completed'
];
export const EVENT_SOURCES = ['origin-log', 'operator-recorded', 'claim-flow'];
export const SOURCE_BY_TYPE = {
  raw_visit: 'origin-log',
  likely_human_interaction: 'origin-log',
  return_visit: 'origin-log',
  pricing_view: 'origin-log',
  assistance_request: 'operator-recorded',
  consultation_request: 'operator-recorded',
  claim_started: 'claim-flow',
  claim_completed: 'claim-flow'
};
// §1/§6 raw_visit alone never notifies — a scanner-like GET must not
// trigger hot-lead status. Every other type qualifies as meaningful
// engagement for the notification workstream (which owns rate limits
// and notification dedupe of its own).
export const NON_NOTIFYING_TYPES = ['raw_visit'];
// §6 The identity freeze itself: no event type ever confirms identity.
// The list stays empty by construction; populating it is a contract
// change no workstream may make silently.
export const IDENTITY_CONFIRMING_TYPES = [];

// §3 The frozen classification numbers — every one of them a G1 open
// point, none of them per-lead configurable.
export const DEDUPE_WINDOW_MS = 60 * 1000;        // same path re-served
export const SESSION_WINDOW_MS = 30 * 60 * 1000;  // session liveness
export const READ_PACE_GAP_MS = 5 * 1000;         // page-to-page reading pace
export const BURST_GAP_MS = 2 * 1000;             // prefetch/enumeration pace
export const RENDER_ASSET_MIN = 2;                // assets fetched right after a page

// §3 The scanner/bot filter: a declared robot is never a human signal.
// The declared user agent is read here and never persists into any
// event record. The list is a starter denylist and a G1 open point —
// it filters declarations, it does not prove humanity.
export const BOT_USER_AGENT_PATTERN =
  /(bot|crawler|spider|scrape|scan|slurp|headless|phantom|curl\/|wget|python-requests|linkcheck|facebookexternalhit|twitterbot|slack|telegram|whatsapp|skypeuripreview|mimecast|proofpoint|barracuda|vadesecure|mailscanner|antivirus|virus|preview)/i;

// §4 Pricing classification: a page whose path carries one of these
// tokens is a pricing view. The tokens are frozen; the frozen fixture's
// site has one page, so the read shape is rehearsed on clearly marked
// hypothetical paths.
export const PRICING_PATH_TOKENS = ['pricing', 'plans', 'quote', 'rates'];

// §2 The operator-recorded channel kinds: an explicit intent event is
// logged by a human from an inbound communication; the message content
// and the contact address never ride the event.
export const CHANNEL_KINDS = ['email-reply', 'phone-call', 'other'];

// §3 The drop vocabulary: why a request-log entry never becomes an
// event. Every code is rehearsed by the frozen fixture.
export const DROP_CODES = ['not_activity', 'filtered_bot', 'filtered_burst', 'deduped_retry'];

// §2/§5/§6 Stable refusal vocabulary. Adding a code is a contract change
// and needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'event_record_malformed', 'event_record_overprivileged',
  'activity_notice_missing', 'activity_notice_hidden',
  'activity_notice_wording', 'activity_notice_not_text',
  'visit_is_not_identity', 'event_not_qualifying'
];

// §5 The transparent activity notice, canonical: injected by the
// preview origin right after the unofficial banner on every served site
// page — never on the safe-failure page (nothing is being previewed),
// never stored under files/ or inside bundle.zip. Plain visible markup,
// text-only, non-dismissable.
export const ACTIVITY_NOTICE_HTML =
  '<div id="preview-activity-notice" role="note"><p>'
  + '<strong>Activity notice.</strong> '
  + 'Visits to this private link may be notified to 360Web Solutions '
  + 'so this concept can be followed up with the business. '
  + 'This page sets no cookies and uses no analytics, no tracking pixels, '
  + 'and no fingerprinting.'
  + '</p></div>';
export const ACTIVITY_NOTICE_ID = 'preview-activity-notice';
export const ACTIVITY_NOTICE_MARKERS = [
  'may be notified', 'no cookies', 'no tracking pixels', 'no fingerprinting'
];

// §2 The record allowlist: envelope plus per-type context, nothing else.
// ip address, user agent, referrer, cookie or session ids, contact
// channels, message bodies, location and device fragments are refused
// by absence of membership, not by a denylist that could forget one.
export const EVENT_ENVELOPE_FIELDS = [
  'schema_version', 'kind', 'event_id', 'workspace_id', 'lead_ref',
  'event_type', 'source', 'occurred_at'
];
export const EVENT_RECORD_FIELDS = {
  raw_visit: ['token_sha256'],
  likely_human_interaction: ['token_sha256'],
  return_visit: ['token_sha256', 'visit_number'],
  pricing_view: ['token_sha256', 'path'],
  assistance_request: ['channel_kind', 'recorded_by'],
  consultation_request: ['channel_kind', 'recorded_by'],
  claim_started: ['claim_ref'],
  claim_completed: ['claim_ref']
};

// §6 What an event may drive. Annotate the timeline, order the review
// queue, notify the operator — and that is all. Identity confirmation,
// verification flips, and autonomous outreach never appear here.
export const ALLOWED_DERIVATIONS = ['annotate-timeline', 'prioritize-queue', 'notify-operator'];

const HEX64 = /^[a-f0-9]{64}$/;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const isPage = (path) => typeof path === 'string' && path.toLowerCase().endsWith('.html');

// §2 The event id is the SHA-256 of the natural key — the workspace,
// the lead, the type, the instant, and the type's context fields — so
// an identical replay produces byte-identical records and ingestion
// dedupes by construction.
export function eventContextKey(event_type, fields = {}) {
  if (event_type === 'pricing_view') return JSON.stringify([fields.token_sha256, fields.path]);
  if (event_type === 'claim_started' || event_type === 'claim_completed') {
    return JSON.stringify([fields.claim_ref]);
  }
  if (event_type === 'assistance_request' || event_type === 'consultation_request') {
    return JSON.stringify([fields.channel_kind]);
  }
  return JSON.stringify([fields.token_sha256 ?? '']);
}

export function eventId({ workspace_id, lead_ref, event_type, occurred_at, context } = {}) {
  return sha256([workspace_id, lead_ref, event_type, occurred_at, context ?? ''].join('\u0000'));
}

// §4 A pricing view is a page-classified path; content is the
// prospect's own concept, so no new datum is collected.
export function isPricingPage(path) {
  if (typeof path !== 'string' || path === '') return false;
  const lower = path.toLowerCase();
  return PRICING_PATH_TOKENS.some((token) => lower.includes(token));
}

// §3 Per-request drop guards in the contract's order; the first drop
// wins. `state` is the token's session state (may be null before the
// first session); `last_activity` is the token's previous activity
// entry — kept or dropped — because a burst-shaped fetch is still part
// of the session it bursted in. Refused requests and declared robots
// never touch session state.
export function dropRequest(entry, state, last_activity) {
  if (!entry || typeof entry !== 'object') return { drop: 'not_activity' };
  // 1. Only a GET that actually served is activity: every resolution
  //    refusal answers the preview contract's one indistinguishable
  //    safe failure, so it carries no signal to classify.
  if (entry.method !== 'GET') return { drop: 'not_activity' };
  if (entry.status !== 200) return { drop: 'not_activity' };
  // 2. A declared robot — email security scanners, crawlers, link
  //    previewers — is never a human signal.
  if (BOT_USER_AGENT_PATTERN.test(String(entry.user_agent ?? ''))) {
    return { drop: 'filtered_bot' };
  }
  // 3. A fetch inside the burst window of the previous activity is
  //    prefetch, enumeration, or a connection retry — not a read.
  if (last_activity && isoInstant(entry.at) && isoInstant(last_activity.at)
    && Date.parse(entry.at) - Date.parse(last_activity.at) < BURST_GAP_MS) {
    return { drop: 'filtered_burst' };
  }
  // 4. The same path re-served inside the dedupe window is a retry —
  //    a refresh, a reconnect, a double-click — one event's worth.
  const lastServe = state?.servedAtByPath?.get(entry.path);
  if (lastServe !== undefined && isoInstant(entry.at)
    && Date.parse(entry.at) - lastServe < DEDUPE_WINDOW_MS) {
    return { drop: 'deduped_retry' };
  }
  return { ok: true };
}

// §3 Replay an ordered request log into the frozen event stream. Pure:
// the same log always yields the same events with the same ids, which
// is the milestone's "repeat events dedupe" acceptance rehearsed.
//
// Session rules: a kept serve opens a session — the first session emits
// raw_visit, every later one return_visit with its ordinal; a kept
// serve after the session window closes opens a new session. A session
// shows likely human interaction when either shape completes:
//   read shape — a second distinct page at reading pace;
//   render shape — the entry page followed by ≥ RENDER_ASSET_MIN
//   distinct asset fetches inside the burst window (a browser rendering
//   the page it fetched; link scanners stop at one file).
// A pricing-classified page emits one pricing_view per path per
// session. Burst-dropped fetches stay evidence for the render shape
// while never becoming events themselves.
export function replayActivityLog(log, { workspace_id, lead_ref } = {}) {
  if (typeof workspace_id !== 'string' || !workspace_id
    || typeof lead_ref !== 'string' || !lead_ref) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  const events = [];
  const drops = [];
  const states = new Map();
  const lastActivityByToken = new Map();
  const buildEvent = (event_type, occurred_at, fields) => ({
    schema_version: 1,
    kind: 'engagement-event-record',
    event_id: eventId({
      workspace_id, lead_ref, event_type, occurred_at,
      context: eventContextKey(event_type, fields)
    }),
    workspace_id,
    lead_ref,
    event_type,
    source: SOURCE_BY_TYPE[event_type],
    occurred_at,
    ...fields
  });
  const entries = (Array.isArray(log) ? log : [])
    .filter((entry) => entry && isoInstant(entry.at))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const entry of entries) {
    const tokenSha = tokenSha256(String(entry.token ?? ''));
    const state = states.get(tokenSha) ?? null;
    const lastActivity = lastActivityByToken.get(tokenSha) ?? null;
    const verdict = dropRequest(entry, state, lastActivity);
    if (verdict.drop) {
      drops.push({ at: entry.at, drop: verdict.drop });
      if (verdict.drop === 'filtered_burst' && state && !state.firedLikely
        && !isPage(entry.path) && state.lastPageAt !== null
        && Date.parse(entry.at) - state.lastPageAt < BURST_GAP_MS) {
        // Render evidence: the fetch was dropped as an event but the
        // classifier still reads the log shape it belongs to. Distinct
        // paths only — a browser fetches each referenced asset once.
        state.renderPaths.add(entry.path);
        if (state.renderPaths.size >= RENDER_ASSET_MIN) {
          state.firedLikely = true;
          events.push(buildEvent('likely_human_interaction', entry.at, { token_sha256: tokenSha }));
        }
      }
      if (verdict.drop === 'filtered_burst' || verdict.drop === 'deduped_retry') {
        lastActivityByToken.set(tokenSha, entry);
      }
      continue;
    }
    // Kept serve: open or continue the session.
    const newSession = !state
      || Date.parse(entry.at) - Date.parse(lastActivity.at) > SESSION_WINDOW_MS;
    let session = state;
    if (newSession) {
      const index = (state ? state.index : 0) + 1;
      session = {
        index,
        lastPageAt: null,
        lastPagePath: null,
        renderPaths: new Set(),
        firedLikely: false,
        pricingPaths: new Set(),
        servedAtByPath: new Map()
      };
      states.set(tokenSha, session);
      if (index === 1) {
        events.push(buildEvent('raw_visit', entry.at, { token_sha256: tokenSha }));
      } else {
        events.push(buildEvent('return_visit', entry.at,
          { token_sha256: tokenSha, visit_number: index }));
      }
    }
    session.servedAtByPath.set(entry.path, Date.parse(entry.at));
    lastActivityByToken.set(tokenSha, entry);
    if (isPage(entry.path)) {
      // Read shape: a second distinct page at reading pace.
      if (!session.firedLikely && session.lastPageAt !== null
        && entry.path !== session.lastPagePath
        && Date.parse(entry.at) - session.lastPageAt >= READ_PACE_GAP_MS) {
        session.firedLikely = true;
        events.push(buildEvent('likely_human_interaction', entry.at, { token_sha256: tokenSha }));
      }
      // One pricing view per path per session.
      if (isPricingPage(entry.path) && !session.pricingPaths.has(entry.path)) {
        session.pricingPaths.add(entry.path);
        events.push(buildEvent('pricing_view', entry.at,
          { token_sha256: tokenSha, path: entry.path }));
      }
      // A fresh page serve starts fresh render evidence.
      session.renderPaths = new Set();
      session.lastPageAt = Date.parse(entry.at);
      session.lastPagePath = entry.path;
    }
  }
  return { ok: true, events, drops };
}

// §2 An event record is exactly the envelope plus its type's context —
// nothing else persists. The refusal vocabulary is two codes: a record
// outside the frozen shape, and a record carrying a field the
// contract never froze (the minimize-data teeth: no ip, no user agent,
// no referrer, no cookie id, no contact channel, no message body).
export function checkEventRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  const { event_type } = record;
  if (!EVENT_TYPES.includes(event_type)) return { ok: false, refusal: 'event_record_malformed' };
  if (record.schema_version !== 1 || record.kind !== 'engagement-event-record') {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  if (record.source !== SOURCE_BY_TYPE[event_type]) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  for (const field of ['workspace_id', 'lead_ref']) {
    if (typeof record[field] !== 'string' || !record[field]) {
      return { ok: false, refusal: 'event_record_malformed' };
    }
  }
  if (!isoInstant(record.occurred_at)) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  const allowed = [...EVENT_ENVELOPE_FIELDS, ...EVENT_RECORD_FIELDS[event_type]];
  for (const field of Object.keys(record)) {
    if (!allowed.includes(field)) return { ok: false, refusal: 'event_record_overprivileged' };
  }
  for (const field of allowed) {
    if (!(field in record)) return { ok: false, refusal: 'event_record_malformed' };
  }
  const source = SOURCE_BY_TYPE[event_type];
  if (source === 'origin-log') {
    if (typeof record.token_sha256 !== 'string' || !HEX64.test(record.token_sha256)) {
      return { ok: false, refusal: 'event_record_malformed' };
    }
  }
  if (event_type === 'return_visit'
    && (!Number.isInteger(record.visit_number) || record.visit_number < 2)) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  if (event_type === 'pricing_view'
    && (typeof record.path !== 'string' || !record.path)) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  if (source === 'operator-recorded') {
    if (!CHANNEL_KINDS.includes(record.channel_kind)) {
      return { ok: false, refusal: 'event_record_malformed' };
    }
    if (typeof record.recorded_by !== 'string' || !record.recorded_by.trim()) {
      return { ok: false, refusal: 'event_record_malformed' };
    }
  }
  if (source === 'claim-flow') {
    if (typeof record.claim_ref !== 'string' || !record.claim_ref) {
      return { ok: false, refusal: 'event_record_malformed' };
    }
  }
  // Determinism: the natural key must recompute the id, so a replayed
  // or hand-edited record that no longer matches its own key refuses.
  const context = eventContextKey(event_type, record);
  if (record.event_id !== eventId({
    workspace_id: record.workspace_id, lead_ref: record.lead_ref,
    event_type, occurred_at: record.occurred_at, context
  })) {
    return { ok: false, refusal: 'event_record_malformed' };
  }
  return { ok: true };
}

// §5 Inject the activity notice right after the unofficial banner —
// the banner stays the first content in <body> (the preview contract's
// own rule), and the notice follows it. Served pages only; the
// safe-failure page carries no notice because nothing is previewed and
// every failure stays indistinguishable.
export function wrapWithActivityNotice(html) {
  if (typeof html !== 'string') return { ok: false, refusal: 'activity_notice_missing' };
  const bannerMatch = /<div\b[^>]*\bid="unofficial-preview-banner"[^>]*>/i.exec(html);
  if (!bannerMatch) return { ok: false, refusal: 'activity_notice_missing' };
  const closeIndex = html.indexOf('</div>', bannerMatch.index + bannerMatch[0].length);
  if (closeIndex < 0) return { ok: false, refusal: 'activity_notice_missing' };
  const insertAt = closeIndex + '</div>'.length;
  return { ok: true, html: html.slice(0, insertAt) + ACTIVITY_NOTICE_HTML + html.slice(insertAt) };
}

// §5 Validate a served page against the notice rules: present, after
// the banner, visible, wording-carrying, text-only. The notice is
// disclosure, not tracking — it may not carry so much as a link.
export function checkActivityNotice(html) {
  if (typeof html !== 'string') return { ok: false, refusal: 'activity_notice_missing' };
  const bannerMatch = /<div\b[^>]*\bid="unofficial-preview-banner"[^>]*>/i.exec(html);
  const noticeMatch = /<div\b[^>]*\bid="preview-activity-notice"[^>]*>/i.exec(html);
  if (!noticeMatch || !bannerMatch || noticeMatch.index < bannerMatch.index) {
    return { ok: false, refusal: 'activity_notice_missing' };
  }
  const openTag = noticeMatch[0];
  if (/\b(display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(\.0+)?)\b/i.test(openTag)
    || /\bhidden\b/i.test(openTag)) {
    return { ok: false, refusal: 'activity_notice_hidden' };
  }
  const blockEnd = html.indexOf('</div>', noticeMatch.index + openTag.length);
  const block = html.slice(noticeMatch.index + openTag.length,
    blockEnd < 0 ? html.length : blockEnd).toLowerCase();
  if (!ACTIVITY_NOTICE_MARKERS.every((marker) => block.includes(marker))) {
    return { ok: false, refusal: 'activity_notice_wording' };
  }
  if (/<(form|script|img|iframe|a|button|input|svg)\b/i.test(block)) {
    return { ok: false, refusal: 'activity_notice_not_text' };
  }
  return { ok: true };
}

// §6 The invariant itself, executable: an event may annotate the
// timeline, order the review queue, or notify the operator — and may
// never confirm identity, flip a verification, or send anything. A
// consumer derivation outside the frozen set refuses with one code; a
// raw_visit attempting to notify refuses with the other: a
// scanner-like GET does not trigger hot-lead status.
export function checkIdentityInvariant({ event_type, derived_action } = {}) {
  if (!EVENT_TYPES.includes(event_type) || !ALLOWED_DERIVATIONS.includes(derived_action)) {
    return { ok: false, refusal: 'visit_is_not_identity' };
  }
  if (derived_action === 'notify-operator' && NON_NOTIFYING_TYPES.includes(event_type)) {
    return { ok: false, refusal: 'event_not_qualifying' };
  }
  return { ok: true };
}
