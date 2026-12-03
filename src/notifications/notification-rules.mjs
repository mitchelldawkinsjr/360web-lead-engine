// Executable rules for docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md
// (schema_version: 1). The fourth M3 bullet: notifications via n8n
// for meaningful engagement and explicit intent, dashboard
// prioritization, and manual follow-up drafts — under per-event
// dedupe, a per-lead cooldown, a per-workspace delivery pacing bound,
// and the invariant a notification informs a human and sends nothing.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Event records, notification records and handoff payloads
// arrive as plain data and read back a decision verdict, a paced
// delivery order, or a refusal. tests/notifications-check.mjs imports
// this same module so the contract cannot drift from its enforcement
// — the role src/events/preview-activity-rules.mjs plays for the
// third M3 bullet.
//
// Layering: the preview activity events contract owns the event
// vocabulary, the qualifying set and the never-identity invariant;
// this module imports that contract's frozen vocabulary and derives
// the qualifying types from it, so the two contracts cannot drift.
// The lead query contract owns the read model this contract's tier
// orders additively; the suppression contracts own the rows §5
// refuses on; the outreach lifecycle owns G4 and the manual send this
// contract never touches.

import { createHash } from 'node:crypto';
import {
  EVENT_TYPES,
  NON_NOTIFYING_TYPES
} from '../events/preview-activity-rules.mjs';

export const NOTIFICATION_RULES_VERSION = 1;

// §1 What notifies: the qualifying set is the activity contract's
// vocabulary minus its non-notifying types — derived, never restated,
// so a raw_visit alone can never notify (a scanner-like GET does not
// trigger hot-lead status) and no consumer can invent a type the
// upstream contract never froze.
export const QUALIFYING_TYPES =
  EVENT_TYPES.filter((type) => !NON_NOTIFYING_TYPES.includes(type));

// §1/§3 The pacing split: origin-log qualifying types are
// machine-producible, so the per-lead cooldown governs them;
// operator-recorded and claim-flow types are paced by a human hand or
// the owner's own claim action, so each is unique information the
// cooldown never absorbs. Every type still dedupes per trigger (§3).
export const MACHINE_PACED_TYPES = [
  'likely_human_interaction', 'return_visit', 'pricing_view'
];
export const HUMAN_PACED_TYPES = [
  'assistance_request', 'consultation_request', 'claim_started', 'claim_completed'
];

// §3 The frozen rate-limit numbers — every one a G1 open point, none
// per-lead or per-workspace configurable at this layer.
export const LEAD_COOLDOWN_MS = 60 * 60 * 1000;              // per-lead notification cooldown
export const WORKSPACE_DELIVERY_WINDOW_MS = 60 * 60 * 1000;  // rolling window for the cap
export const WORKSPACE_DELIVERY_CAP = 10;                    // handoffs per workspace per window
export const WORKSPACE_DELIVERY_SPACING_MS =
  WORKSPACE_DELIVERY_WINDOW_MS / WORKSPACE_DELIVERY_CAP;      // 6 minutes between handoffs

// §2 The decision statuses: final the moment they are decided. Pacing
// delays a handoff (§3), it never edits a record.
export const NOTIFICATION_STATUSES = ['notified', 'absorbed'];

// §3 The drop vocabulary: why a candidate never becomes a
// notification record. Every code is rehearsed by the frozen fixture.
export const DECISION_DROPS = ['not_qualifying', 'deduped_trigger'];

// §2/§5/§6 Stable refusal vocabulary. Adding a code is a contract
// change and needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'notification_record_malformed', 'notification_record_overprivileged',
  'follow_up_not_qualifying', 'suppressed_no_follow_up',
  'handoff_not_notified', 'handoff_overprivileged', 'handoff_wrong_origin'
];

// §4 The follow-up priority tiers, highest first. A tier orders
// operator attention, never gates work; raw visits order nothing.
export const PRIORITY_TIERS = [
  'claim', 'explicit-intent', 'pricing-interest', 'returning', 'none'
];
export const PRIORITY_TIER_BY_TYPE = {
  claim_started: 'claim',
  claim_completed: 'claim',
  assistance_request: 'explicit-intent',
  consultation_request: 'explicit-intent',
  pricing_view: 'pricing-interest',
  likely_human_interaction: 'pricing-interest',
  return_visit: 'returning'
};

// §2 The record allowlist: the notification points the operator at
// the dashboard; it is not itself a copy of the lead. Contact
// channels, message bodies, preview tokens or URLs, display names,
// operator identities and event context are refused by absence of
// membership, not by a denylist that could forget a field.
export const NOTIFICATION_RECORD_FIELDS = [
  'schema_version', 'kind', 'notification_id', 'workspace_id',
  'lead_ref', 'trigger_event_id', 'trigger_event_type',
  'decided_at', 'status'
];

// §6 The handoff payload allowlist: the notification record's fields,
// the display row (business_name, city), and one deep link. No
// recipient field exists, by contract — the workflow resolves the
// workspace's operator channel from its own configuration.
export const HANDOFF_DISPLAY_FIELDS = ['business_name', 'city'];
export const DASHBOARD_URL_TEMPLATE =
  /^https:\/\/[a-z0-9][a-z0-9.-]*\/w\/\{workspace_id\}\/leads\/\{lead_id\}\/follow-up$/;
// §6 A notification deep link never points at the untrusted preview
// origin — the operator goes to the authenticated dashboard; the
// preview link is rendered there under its own contract's rules.
export const HANDOFF_FORBIDDEN_URL_MARKERS = ['preview', 'token'];

const HEX64 = /^[a-f0-9]{64}$/;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');

// §2 The notification id is the SHA-256 of the natural key — the
// workspace, the lead, the trigger event's id — so one qualifying
// event yields exactly one notification and an identical replay
// redelivers nothing.
export function notificationId({ workspace_id, lead_ref, trigger_event_id } = {}) {
  return sha256([workspace_id, lead_ref, trigger_event_id].join('\u0000'));
}

const isEventShape = (event) => Boolean(event && typeof event === 'object'
  && typeof event.workspace_id === 'string' && event.workspace_id
  && typeof event.lead_ref === 'string' && event.lead_ref
  && typeof event.event_id === 'string' && event.event_id
  && typeof event.event_type === 'string' && event.event_type
  && isoInstant(event.occurred_at));

const buildRecord = (event, status) => ({
  schema_version: 1,
  kind: 'engagement-notification-record',
  notification_id: notificationId({
    workspace_id: event.workspace_id,
    lead_ref: event.lead_ref,
    trigger_event_id: event.event_id
  }),
  workspace_id: event.workspace_id,
  lead_ref: event.lead_ref,
  trigger_event_id: event.event_id,
  trigger_event_type: event.event_type,
  decided_at: event.occurred_at,
  status
});

// §3 Replay an ordered candidate stream into the frozen notification
// decisions. Pure: the same stream always yields the same records with
// the same ids. Verdicts run in the contract's order —
// not_qualifying, then deduped_trigger, then the cooldown, then
// notified — and the first verdict wins. `history` is the prior
// pass's records (or any prior notification records): its trigger ids
// dedupe and its last notified instant per lead opens the cooldown, so
// replaying the same stream over its own output must decide nothing.
export function replayNotifications(events, { workspace_id, lead_ref, history = [] } = {}) {
  if (typeof workspace_id !== 'string' || !workspace_id
    || typeof lead_ref !== 'string' || !lead_ref) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  const seen = new Set();
  const lastNotifiedAt = new Map();
  for (const record of Array.isArray(history) ? history : []) {
    if (!record || typeof record !== 'object') continue;
    if (typeof record.trigger_event_id === 'string') seen.add(record.trigger_event_id);
    if (record.status === 'notified' && isoInstant(record.decided_at)) {
      const at = Date.parse(record.decided_at);
      const prior = lastNotifiedAt.get(record.lead_ref);
      if (prior === undefined || at > prior) lastNotifiedAt.set(record.lead_ref, at);
    }
  }
  const entries = (Array.isArray(events) ? events : [])
    .filter(isEventShape)
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  const records = [];
  const drops = [];
  for (const event of entries) {
    // Workspace scope is fail-closed: a replay is per workspace and
    // per lead, and a stream that mixes scopes refuses.
    if (event.workspace_id !== workspace_id || event.lead_ref !== lead_ref) {
      return { ok: false, refusal: 'notification_record_malformed' };
    }
    // 1. A non-qualifying type never becomes a record: raw_visit and
    //    any type no contract froze notify nothing.
    if (!QUALIFYING_TYPES.includes(event.event_type)) {
      drops.push({ trigger_event_id: event.event_id, drop: 'not_qualifying' });
      continue;
    }
    // 2. A trigger that already decided is one notification's worth:
    //    repeat events dedupe on top of the upstream determinism.
    if (seen.has(event.event_id)) {
      drops.push({ trigger_event_id: event.event_id, drop: 'deduped_trigger' });
      continue;
    }
    // 3. The cooldown absorbs machine-paced repetition only; a
    //    human-paced type always notifies.
    const decidedAt = Date.parse(event.occurred_at);
    const last = lastNotifiedAt.get(lead_ref);
    const absorbed = MACHINE_PACED_TYPES.includes(event.event_type)
      && last !== undefined && decidedAt - last < LEAD_COOLDOWN_MS;
    seen.add(event.event_id);
    const status = absorbed ? 'absorbed' : 'notified';
    if (!absorbed) lastNotifiedAt.set(lead_ref, decidedAt);
    records.push(buildRecord(event, status));
  }
  return { ok: true, records, drops };
}

// §2 A notification record is exactly the allowlist — nothing else
// persists. The refusal vocabulary is two codes: a record outside the
// frozen shape, and a record carrying a field the contract never
// froze (the minimize-data teeth: no contact channel, no preview
// token, no display name, no event context ever rides a notification).
export function checkNotificationRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  if (record.schema_version !== 1 || record.kind !== 'engagement-notification-record') {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  for (const field of ['workspace_id', 'lead_ref']) {
    if (typeof record[field] !== 'string' || !record[field]) {
      return { ok: false, refusal: 'notification_record_malformed' };
    }
  }
  if (typeof record.trigger_event_id !== 'string' || !HEX64.test(record.trigger_event_id)) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  // A raw visit (or a type no contract froze) never became a record in
  // the first place; a record claiming one refuses.
  if (!QUALIFYING_TYPES.includes(record.trigger_event_type)) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  if (!isoInstant(record.decided_at)) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  if (!NOTIFICATION_STATUSES.includes(record.status)) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  for (const field of Object.keys(record)) {
    if (!NOTIFICATION_RECORD_FIELDS.includes(field)) {
      return { ok: false, refusal: 'notification_record_overprivileged' };
    }
  }
  for (const field of NOTIFICATION_RECORD_FIELDS) {
    if (!(field in record)) return { ok: false, refusal: 'notification_record_malformed' };
  }
  // Determinism: the natural key must recompute the id, so a replayed
  // or hand-edited record that no longer matches its own key refuses.
  if (record.notification_id !== notificationId({
    workspace_id: record.workspace_id,
    lead_ref: record.lead_ref,
    trigger_event_id: record.trigger_event_id
  })) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  return { ok: true };
}

// §3 Workspace delivery pacing: notified records hand off FIFO by
// decided_at, spaced at least WORKSPACE_DELIVERY_SPACING_MS apart —
// at most WORKSPACE_DELIVERY_CAP per rolling hour by construction.
// Overflow waits in order; pacing never drops, reorders or absorbs.
export function paceDeliveries(records) {
  const notified = (Array.isArray(records) ? records : [])
    .filter((record) => record && typeof record === 'object' && record.status === 'notified'
      && isoInstant(record.decided_at))
    .sort((a, b) => Date.parse(a.decided_at) - Date.parse(b.decided_at)
      || String(a.notification_id).localeCompare(String(b.notification_id)));
  const deliveries = [];
  let previousAt = null;
  for (const record of notified) {
    const decidedAt = Date.parse(record.decided_at);
    const deliverAt = previousAt === null
      ? decidedAt
      : Math.max(decidedAt, previousAt + WORKSPACE_DELIVERY_SPACING_MS);
    previousAt = deliverAt;
    deliveries.push({
      notification_id: record.notification_id,
      decided_at: record.decided_at,
      deliver_at: new Date(deliverAt).toISOString()
    });
  }
  return { ok: true, deliveries };
}

// §4 The follow-up tier: the strongest qualifying event sets it, a
// later weaker event never lowers it, and raw visits order nothing.
// Read-time derived, never stored, never a gate.
export function followUpPriority(events) {
  let tier = 'none';
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue;
    const eventTier = PRIORITY_TIER_BY_TYPE[event.event_type];
    if (eventTier === undefined) continue;
    if (PRIORITY_TIERS.indexOf(tier) > PRIORITY_TIERS.indexOf(eventTier)) {
      tier = eventTier;
    }
  }
  return tier;
}

// §5 Follow-up draft eligibility: suppression refuses fail-closed
// before any engagement judgment runs — opt-out blocks follow-up
// whatever the activity showed — and without at least one qualifying
// event there is nothing to follow up on. Eligibility orders operator
// work; it never sends anything (G4 stays the only path to outreach).
export function checkFollowUpEligibility(
  { workspace_id, lead_ref, events, suppression_rows } = {}
) {
  if (typeof workspace_id !== 'string' || !workspace_id
    || typeof lead_ref !== 'string' || !lead_ref) {
    return { ok: false, refusal: 'notification_record_malformed' };
  }
  for (const row of Array.isArray(suppression_rows) ? suppression_rows : []) {
    if (row && typeof row === 'object'
      && row.workspace_id === workspace_id && row.lead_id === lead_ref) {
      return { ok: false, refusal: 'suppressed_no_follow_up' };
    }
  }
  const qualifying = (Array.isArray(events) ? events : [])
    .filter((event) => event && typeof event === 'object'
      && event.workspace_id === workspace_id && event.lead_ref === lead_ref
      && QUALIFYING_TYPES.includes(event.event_type));
  if (qualifying.length === 0) {
    return { ok: false, refusal: 'follow_up_not_qualifying' };
  }
  return { ok: true, tier: followUpPriority(qualifying) };
}

// §6 Compose the n8n handoff payload: the notification record's
// fields, the display row (business_name, city — public business
// facts the dashboard already shows), and one deep link to the
// authenticated origin's lead view. No recipient field exists, by
// contract; a payload that could address a prospect refuses, and so
// does a deep link off the authenticated origin.
export function composeHandoff({ notification, display, dashboard_url_template } = {}) {
  const verdict = checkNotificationRecord(notification);
  if (!verdict.ok) return { ok: false, refusal: verdict.refusal };
  if (notification.status !== 'notified') {
    return { ok: false, refusal: 'handoff_not_notified' };
  }
  if (!display || typeof display !== 'object' || Array.isArray(display)) {
    return { ok: false, refusal: 'handoff_overprivileged' };
  }
  for (const field of Object.keys(display)) {
    if (!HANDOFF_DISPLAY_FIELDS.includes(field)) {
      return { ok: false, refusal: 'handoff_overprivileged' };
    }
  }
  for (const field of HANDOFF_DISPLAY_FIELDS) {
    if (typeof display[field] !== 'string' || !display[field].trim()) {
      return { ok: false, refusal: 'handoff_overprivileged' };
    }
  }
  if (typeof dashboard_url_template !== 'string'
    || !DASHBOARD_URL_TEMPLATE.test(dashboard_url_template)) {
    return { ok: false, refusal: 'handoff_wrong_origin' };
  }
  const loweredTemplate = dashboard_url_template.toLowerCase();
  if (HANDOFF_FORBIDDEN_URL_MARKERS.some((marker) => loweredTemplate.includes(marker))) {
    return { ok: false, refusal: 'handoff_wrong_origin' };
  }
  const dashboard_url = dashboard_url_template
    .replace('{workspace_id}', encodeURIComponent(notification.workspace_id))
    .replace('{lead_id}', encodeURIComponent(notification.lead_ref));
  return {
    ok: true,
    payload: {
      schema_version: 1,
      kind: 'engagement-notification-handoff',
      notification_id: notification.notification_id,
      workspace_id: notification.workspace_id,
      lead_ref: notification.lead_ref,
      trigger_event_type: notification.trigger_event_type,
      decided_at: notification.decided_at,
      business_name: display.business_name,
      city: display.city,
      dashboard_url
    }
  };
}
