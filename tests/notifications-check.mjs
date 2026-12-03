import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NOTIFICATION_RULES_VERSION,
  DECISION_DROPS,
  DASHBOARD_URL_TEMPLATE,
  HANDOFF_DISPLAY_FIELDS,
  HANDOFF_FORBIDDEN_URL_MARKERS,
  HUMAN_PACED_TYPES,
  LEAD_COOLDOWN_MS,
  MACHINE_PACED_TYPES,
  NOTIFICATION_RECORD_FIELDS,
  NOTIFICATION_STATUSES,
  PRIORITY_TIERS,
  PRIORITY_TIER_BY_TYPE,
  QUALIFYING_TYPES,
  REFUSAL_CODES,
  WORKSPACE_DELIVERY_CAP,
  WORKSPACE_DELIVERY_SPACING_MS,
  WORKSPACE_DELIVERY_WINDOW_MS,
  checkFollowUpEligibility,
  checkNotificationRecord,
  composeHandoff,
  followUpPriority,
  notificationId,
  paceDeliveries,
  replayNotifications
} from '../src/notifications/notification-rules.mjs';
import {
  EVENT_TYPES,
  NON_NOTIFYING_TYPES,
  checkEventRecord
} from '../src/events/preview-activity-rules.mjs';

// Freezes the engagement notifications and follow-up contract
// (docs/contracts/NOTIFICATIONS-AND-FOLLOW-UP.md) against its fictional
// fixture, tests/fixtures/events/notifications.json. The rules live in
// src/notifications/notification-rules.mjs (pure, offline) so the
// contract cannot drift from its enforcement — the role
// src/events/preview-activity-rules.mjs plays for the third M3
// bullet. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in the contracts it cross-reads: the
//      candidate stream is the preview activity contract's own frozen
//      events and operator-recorded/claim records, the suppression
//      row is the lead query fixture's own frozen opt-out row, and
//      every hypothetical entry is marked as one,
//   3. replays the frozen candidate stream and requires the replay to
//      reproduce every expected notification and drop exactly — the
//      raw visit never notifies (a scanner-like GET does not trigger
//      hot-lead status), the cooldown absorbs machine-paced repeats,
//      human-paced and claim types always notify — and a second
//      replay to be byte-identical, then replays the stream again
//      over the first pass's records and requires every qualifying
//      trigger to dedupe (repeat events dedupe end to end),
//   4. rehearses the cooldown, pacing, record, priority, eligibility
//      and handoff tables — every frozen drop reason, refusal code,
//      status, tier and qualifying type fired, so no dead vocabulary
//      can accrete — including the minimize-data refusals (no contact
//      channel, no preview token, no display name ever rides a
//      notification) and the no-recipient handoff teeth (a
//      notification structurally cannot address a prospect),
//   5. verifies the pacing bound from the frozen output itself: no
//      rolling hour in the paced delivery list exceeds the cap.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// n8n instance, a delivered alert, a real operator, or a live delivery
// queue; per-deploy evidence is G7's job. A green run does not confirm
// identity, either — no link visit ever does — and it sends nothing:
// a notification informs a human, and a human remains the only sender
// there is (G4).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'events', 'notifications.json');
const activityFixturePath = path.join(root, 'tests', 'fixtures', 'events', 'preview-activity.json');
const seedPath = path.join(root, 'tests', 'fixtures', 'lead-query', 'seed.sql');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '147e9a1305b01bd7b282acd8bdbafb3293e81e2fa2efdb3ea4cb5da41e919f6c';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (NOTIFICATIONS-AND-FOLLOW-UP §1–§6).
if (NOTIFICATION_RULES_VERSION !== 1) fail('notification-rules NOTIFICATION_RULES_VERSION drifted from the contract revision');
// The qualifying set is derived from the activity contract's frozen
// vocabulary, never restated — this is the no-drift cross-read itself.
if (JSON.stringify(QUALIFYING_TYPES) !== JSON.stringify(EVENT_TYPES.filter((type) => !NON_NOTIFYING_TYPES.includes(type)))) {
  fail('QUALIFYING_TYPES must stay the activity contract\'s vocabulary minus its non-notifying types');
}
if (QUALIFYING_TYPES.includes('raw_visit')) {
  fail('a raw_visit must never qualify — a scanner-like GET does not trigger hot-lead status');
}
if (JSON.stringify(MACHINE_PACED_TYPES) !== JSON.stringify(['likely_human_interaction', 'return_visit', 'pricing_view'])) {
  fail('MACHINE_PACED_TYPES drifted from the frozen machine-paced split');
}
if (JSON.stringify(HUMAN_PACED_TYPES) !== JSON.stringify([
  'assistance_request', 'consultation_request', 'claim_started', 'claim_completed'
])) fail('HUMAN_PACED_TYPES drifted from the frozen human-paced split');
for (const type of QUALIFYING_TYPES) {
  if (MACHINE_PACED_TYPES.includes(type) === HUMAN_PACED_TYPES.includes(type)) {
    fail('the pacing split must cover every qualifying type exactly once: ' + type);
  }
}
if (LEAD_COOLDOWN_MS !== 60 * 60 * 1000) fail('LEAD_COOLDOWN_MS drifted from the frozen 60-minute cooldown');
if (WORKSPACE_DELIVERY_WINDOW_MS !== 60 * 60 * 1000) fail('WORKSPACE_DELIVERY_WINDOW_MS drifted from the frozen rolling hour');
if (WORKSPACE_DELIVERY_CAP !== 10) fail('WORKSPACE_DELIVERY_CAP drifted from the frozen 10-per-hour cap');
if (WORKSPACE_DELIVERY_SPACING_MS !== WORKSPACE_DELIVERY_WINDOW_MS / WORKSPACE_DELIVERY_CAP) {
  fail('WORKSPACE_DELIVERY_SPACING_MS drifted from the frozen window-over-cap spacing');
}
if (JSON.stringify(DECISION_DROPS) !== JSON.stringify(['not_qualifying', 'deduped_trigger'])) {
  fail('DECISION_DROPS drifted from the frozen drop vocabulary');
}
if (JSON.stringify(NOTIFICATION_STATUSES) !== JSON.stringify(['notified', 'absorbed'])) {
  fail('NOTIFICATION_STATUSES drifted from the frozen status vocabulary');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'notification_record_malformed', 'notification_record_overprivileged',
  'follow_up_not_qualifying', 'suppressed_no_follow_up',
  'handoff_not_notified', 'handoff_overprivileged', 'handoff_wrong_origin'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');
if (JSON.stringify(PRIORITY_TIERS) !== JSON.stringify([
  'claim', 'explicit-intent', 'pricing-interest', 'returning', 'none'
])) fail('PRIORITY_TIERS drifted from the frozen tier order');
for (const [type, tier] of Object.entries(PRIORITY_TIER_BY_TYPE)) {
  if (!QUALIFYING_TYPES.includes(type) || !PRIORITY_TIERS.includes(tier) || tier === 'none') {
    fail('PRIORITY_TIER_BY_TYPE maps a type or tier outside the frozen vocabularies: ' + type);
  }
}
if (JSON.stringify(NOTIFICATION_RECORD_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'notification_id', 'workspace_id',
  'lead_ref', 'trigger_event_id', 'trigger_event_type',
  'decided_at', 'status'
])) fail('NOTIFICATION_RECORD_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(HANDOFF_DISPLAY_FIELDS) !== JSON.stringify(['business_name', 'city'])) {
  fail('HANDOFF_DISPLAY_FIELDS drifted from the frozen display allowlist');
}

// 1. Fixture envelope. Fictional hosts only, and the workspace/lead are
// the activity fixture's own, so the cross-reads below are grounded.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'engagement-notifications-fixture') {
  fail('fixture.kind must be engagement-notifications-fixture');
}
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
for (const host of [fixture.admin_host]) {
  if (!String(host).endsWith('.example.invalid')) {
    fail('fixture host must stay fictional under example.invalid: ' + host);
  }
}
if (!DASHBOARD_URL_TEMPLATE.test(fixture.dashboard_url_template)) {
  fail('fixture.dashboard_url_template must match the frozen deep-link shape');
}
const activityFixture = JSON.parse(fs.readFileSync(activityFixturePath, 'utf8'));
if (fixture.workspace_id !== activityFixture.workspace_id
  || fixture.lead_ref !== activityFixture.lead_ref) {
  fail('fixture header must reuse the activity fixture workspace and lead');
}

// Cross-read: the candidate stream is the activity contract's own frozen
// events plus its operator-recorded/claim record cases, and every
// candidate passes that contract's own record check.
const candidates = [
  ...activityFixture.expected_events.map((entry) => entry.record),
  ...activityFixture.record_cases.filter((c) => c.expected === 'ok').map((c) => c.record)
].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
for (const candidate of candidates) {
  if (!checkEventRecord(candidate).ok) {
    fail('a cross-read candidate fails the activity contract\'s own record check');
  }
}
const candidateIds = new Set(candidates.map((event) => event.event_id));

// 2. Replay: the frozen stream must reproduce the frozen notifications
// and drops exactly, and a second replay must be byte-identical.
const sortRecord = (record) => {
  const sorted = {};
  for (const key of Object.keys(record).sort()) sorted[key] = record[key];
  return JSON.stringify(sorted);
};
const sortRecords = (records) => records.map(sortRecord).join('\n');
const replay = replayNotifications(candidates,
  { workspace_id: fixture.workspace_id, lead_ref: fixture.lead_ref });
if (!replay.ok) fail('the frozen replay refused: ' + replay.refusal);
if (replay.records.length !== fixture.expected_notifications.length) {
  fail('replay produced ' + replay.records.length + ' notification(s), expected '
    + fixture.expected_notifications.length);
}
const firedStatuses = new Set();
const firedTypes = new Set();
for (let index = 0; index < replay.records.length; index += 1) {
  const produced = replay.records[index];
  const expected = fixture.expected_notifications[index].record;
  if (sortRecord(produced) !== sortRecord(expected)) {
    fail('notification ' + index + ' (' + fixture.expected_notifications[index].name + ') mismatch:\n'
      + '  produced: ' + sortRecord(produced) + '\n'
      + '  expected: ' + sortRecord(expected));
  }
  if (!checkNotificationRecord(produced).ok) {
    fail('produced notification ' + index + ' refuses its own record check');
  }
  if (!candidateIds.has(produced.trigger_event_id)) {
    fail('produced notification ' + index + ' pins a trigger outside the frozen candidate stream');
  }
  firedStatuses.add(produced.status);
  firedTypes.add(produced.trigger_event_type);
}
const dropKey = (drop) => drop.trigger_event_id + ' ' + drop.drop;
if (replay.drops.map(dropKey).join('\n') !== fixture.expected_drops.map(dropKey).join('\n')) {
  fail('replay drops mismatch:\n  produced: ' + replay.drops.map(dropKey).join(', ')
    + '\n  expected: ' + fixture.expected_drops.map(dropKey).join(', '));
}
const replay2 = replayNotifications(candidates,
  { workspace_id: fixture.workspace_id, lead_ref: fixture.lead_ref });
if (sortRecords(replay2.records) !== sortRecords(replay.records)
  || replay2.drops.map(dropKey).join('\n') !== replay.drops.map(dropKey).join('\n')) {
  fail('the second replay is not byte-identical — decisions must be replay-stable');
}
// The milestone's scanner acceptance, rehearsed: the raw visit decided
// nothing, and no record carries it.
const rawVisit = candidates.find((event) => event.event_type === 'raw_visit');
if (!rawVisit) fail('the cross-read stream must carry the frozen raw visit');
if (replay.records.some((record) => record.trigger_event_id === rawVisit.event_id)) {
  fail('the raw visit must never produce a notification record');
}
if (!replay.drops.some((drop) => drop.trigger_event_id === rawVisit.event_id && drop.drop === 'not_qualifying')) {
  fail('the raw visit must drop as not_qualifying');
}

// 3. Repeat events dedupe end to end: replaying the same stream over
// the first pass's own records decides nothing new — every qualifying
// trigger dedupes, and the raw visit re-drops unqualified.
const replay3 = replayNotifications(candidates,
  { workspace_id: fixture.workspace_id, lead_ref: fixture.lead_ref, history: replay.records });
if (!replay3.ok) fail('the second-pass replay refused: ' + replay3.refusal);
if (replay3.records.length !== 0) {
  fail('the second pass produced ' + replay3.records.length + ' record(s) — repeat triggers must dedupe');
}
const dedupedIds = replay3.drops.filter((drop) => drop.drop === 'deduped_trigger').map((drop) => drop.trigger_event_id);
const qualifyingIds = candidates.filter((event) => QUALIFYING_TYPES.includes(event.event_type)).map((event) => event.event_id);
if (dedupedIds.length !== qualifyingIds.length
  || qualifyingIds.some((id) => !dedupedIds.includes(id))) {
  fail('every qualifying trigger must dedupe on the second pass');
}
if (replay3.drops.some((drop) => drop.trigger_event_id === rawVisit.event_id && drop.drop !== 'not_qualifying')) {
  fail('the raw visit must stay not_qualifying on the second pass — the first verdict wins');
}

// 4. Cooldown table: machine-paced repeats absorb, human-paced and
// claim types never do, and the boundary sits outside the window.
let cooldownOk = 0;
const firedDrops = new Set(replay.drops.map((drop) => drop.drop));
firedDrops.add('deduped_trigger');
for (const c of fixture.cooldown_cases) {
  for (const event of c.events) {
    if (!checkEventRecord(event).ok) {
      fail((c.name || 'cooldown case') + ': its event fails the activity contract\'s record check');
    }
  }
  const verdict = replayNotifications(c.events,
    { workspace_id: fixture.workspace_id, lead_ref: fixture.lead_ref });
  if (!verdict.ok) fail((c.name || 'cooldown case') + ': the replay refused ' + verdict.refusal);
  const statuses = verdict.records.map((record) => record.status);
  if (JSON.stringify(statuses) !== JSON.stringify(c.expected_statuses)) {
    fail((c.name || 'cooldown case') + ': expected statuses ' + c.expected_statuses.join(',')
      + ', got ' + statuses.join(','));
  }
  cooldownOk += 1;
}

// 5. Pacing table: the frozen bound holds in the paced output itself.
let pacingOk = 0;
for (const c of fixture.pacing_cases) {
  if (c.hypothetical !== true || typeof c.note !== 'string' || !c.note) {
    fail('every pacing scenario must be marked hypothetical with a note');
  }
  for (const record of c.records) {
    if (!checkNotificationRecord(record).ok) {
      fail((c.name || 'pacing case') + ': a pacing record refuses its own check');
    }
  }
  const paced = paceDeliveries(c.records);
  if (!paced.ok) fail((c.name || 'pacing case') + ': pacing refused');
  if (paced.deliveries.length !== c.expected_deliveries.length) {
    fail((c.name || 'pacing case') + ': expected ' + c.expected_deliveries.length
      + ' deliveries, got ' + paced.deliveries.length);
  }
  for (let index = 0; index < paced.deliveries.length; index += 1) {
    if (sortRecord(paced.deliveries[index]) !== sortRecord(c.expected_deliveries[index])) {
      fail((c.name || 'pacing case') + ': delivery ' + index + ' mismatch: '
        + sortRecord(paced.deliveries[index]) + ' vs ' + sortRecord(c.expected_deliveries[index]));
    }
  }
  // The bound, verified from the frozen output: no rolling hour holds
  // more than the cap, FIFO order is preserved, and nothing dropped.
  if (paced.deliveries.length !== c.records.length) {
    fail((c.name || 'pacing case') + ': pacing dropped a record — overflow must wait, never drop');
  }
  let previousDeliverAt = -Infinity;
  for (const delivery of paced.deliveries) {
    const deliverAt = Date.parse(delivery.deliver_at);
    const decidedAt = Date.parse(delivery.decided_at);
    if (deliverAt < decidedAt) {
      fail((c.name || 'pacing case') + ': a delivery precedes its own decision');
    }
    if (deliverAt < previousDeliverAt + WORKSPACE_DELIVERY_SPACING_MS) {
      fail((c.name || 'pacing case') + ': two deliveries inside the frozen spacing');
    }
    previousDeliverAt = deliverAt;
    const inWindow = paced.deliveries.filter((other) => {
      const otherAt = Date.parse(other.deliver_at);
      return otherAt >= deliverAt && otherAt < deliverAt + WORKSPACE_DELIVERY_WINDOW_MS;
    }).length;
    if (inWindow > WORKSPACE_DELIVERY_CAP) {
      fail((c.name || 'pacing case') + ': a rolling hour holds ' + inWindow
        + ' deliveries — over the frozen cap of ' + WORKSPACE_DELIVERY_CAP);
    }
  }
  pacingOk += 1;
}

// 6. Record table: the allowlist is the minimize-data teeth.
let recordsOk = 0;
const firedRefusals = new Set();
for (const c of fixture.record_cases) {
  const verdict = checkNotificationRecord(c.record);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'record case') + ': unexpected refusal ' + verdict.refusal);
    recordsOk += 1;
    firedStatuses.add(c.record.status);
    firedTypes.add(c.record.trigger_event_type);
  } else {
    if (verdict.ok) fail((c.name || 'record case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (verdict.refusal !== c.expected_refusal) {
      fail((c.name || 'record case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
    }
    if (!REFUSAL_CODES.includes(verdict.refusal)) {
      fail((c.name || 'record case') + ': uncontracted refusal code ' + verdict.refusal);
    }
    firedRefusals.add(verdict.refusal);
  }
}
// The notification_id derivation itself: a record's id is its natural key.
{
  const probe = fixture.expected_notifications[0].record;
  if (notificationId({
    workspace_id: probe.workspace_id, lead_ref: probe.lead_ref,
    trigger_event_id: probe.trigger_event_id
  }) !== probe.notification_id) {
    fail('notificationId must recompute the frozen first notification from its natural key');
  }
}

// 7. Priority table: the tier orders operator attention, never gates.
let priorityOk = 0;
const firedTiers = new Set();
for (const c of fixture.priority_cases) {
  const tier = followUpPriority(c.events);
  if (tier !== c.expected) {
    fail((c.name || 'priority case') + ': expected tier ' + c.expected + ', got ' + tier);
  }
  firedTiers.add(tier);
  priorityOk += 1;
}
// The frozen stream's own lead computes its tier from real frozen
// events, and a raw-only stream orders nothing.
{
  const streamTier = followUpPriority(candidates);
  if (streamTier !== 'claim') {
    fail('the frozen stream must compute the claim tier — it carries claim events, got ' + streamTier);
  }
  firedTiers.add(streamTier);
  const rawOnly = followUpPriority([rawVisit]);
  if (rawOnly !== 'none') {
    fail('a raw-only stream must order nothing — a scanner-like GET does not trigger hot-lead status');
  }
}

// 8. Eligibility table: suppression refuses fail-closed before the
// engagement judgment; without qualifying events there is nothing to
// follow up on.
let eligibilityOk = 0;
const seedSql = fs.readFileSync(seedPath, 'utf8');
for (const c of fixture.eligibility_cases) {
  const events = c.use_frozen_candidates ? candidates : (c.events ?? []);
  const verdict = checkFollowUpEligibility({
    workspace_id: c.workspace_id, lead_ref: c.lead_ref,
    events, suppression_rows: c.suppression_rows
  });
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'eligibility case') + ': unexpected refusal ' + verdict.refusal);
    if (verdict.tier !== c.expected_tier) {
      fail((c.name || 'eligibility case') + ': expected tier ' + c.expected_tier + ', got ' + verdict.tier);
    }
    eligibilityOk += 1;
  } else {
    if (verdict.ok) fail((c.name || 'eligibility case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (verdict.refusal !== c.expected_refusal) {
      fail((c.name || 'eligibility case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
    }
    if (!REFUSAL_CODES.includes(verdict.refusal)) {
      fail((c.name || 'eligibility case') + ': uncontracted refusal code ' + verdict.refusal);
    }
    firedRefusals.add(verdict.refusal);
  }
}
// The opt-out case must rehearse the lead query fixture's own frozen
// suppression row, verbatim — opt-out blocks follow-up on a real
// do-not-contact key, not an invented one.
{
  const harborCase = fixture.eligibility_cases.find(
    (c) => c.expected_refusal === 'suppressed_no_follow_up' && (c.events ?? []).length > 0
  );
  if (!harborCase) fail('the fixture must rehearse a suppressed lead with qualifying engagement');
  if (harborCase.hypothetical !== true || typeof harborCase.note !== 'string' || !harborCase.note) {
    fail('the suppressed-case scenario must be marked hypothetical with a note');
  }
  const row = harborCase.suppression_rows[0];
  const seedRow = new RegExp(
    '\\(\'' + row.workspace_id + '\', \'' + row.lead_id + '\', \'' + row.reason
    + '\', \'([^\']+)\', \'([^\']+)\', \'([^\']+)\'\\)'
  ).exec(seedSql);
  if (!seedRow) {
    fail('the fixture\'s suppression row must appear verbatim in the lead query fixture\'s seed');
  }
  if (seedRow[1] !== row.suppressed_at || seedRow[2] !== row.suppressed_by || seedRow[3] !== row.note) {
    fail('the fixture\'s suppression row drifted from the lead query fixture\'s seed row');
  }
  const event = harborCase.events[0];
  if (!checkEventRecord(event).ok) {
    fail('the suppressed case\'s qualifying event fails the activity contract\'s record check');
  }
}

// 9. Handoff table: the payload cannot address a prospect.
let handoffOk = 0;
for (const c of fixture.handoff_cases) {
  const verdict = composeHandoff({
    notification: c.notification, display: c.display,
    dashboard_url_template: c.dashboard_url_template
  });
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'handoff case') + ': unexpected refusal ' + verdict.refusal);
    if (sortRecord(verdict.payload) !== sortRecord(c.expected_payload)) {
      fail((c.name || 'handoff case') + ': payload mismatch:\n'
        + '  composed: ' + sortRecord(verdict.payload) + '\n'
        + '  expected: ' + sortRecord(c.expected_payload));
    }
    handoffOk += 1;
  } else {
    if (verdict.ok) fail((c.name || 'handoff case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (verdict.refusal !== c.expected_refusal) {
      fail((c.name || 'handoff case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
    }
    if (!REFUSAL_CODES.includes(verdict.refusal)) {
      fail((c.name || 'handoff case') + ': uncontracted refusal code ' + verdict.refusal);
    }
    firedRefusals.add(verdict.refusal);
  }
}
// The composed payload itself: no recipient-shaped field exists by
// contract, and the deep link carries no preview marker.
{
  const okCase = fixture.handoff_cases.find((c) => c.expected === 'ok');
  const payload = okCase.expected_payload;
  const lowered = JSON.stringify(payload).toLowerCase();
  for (const marker of HANDOFF_FORBIDDEN_URL_MARKERS) {
    if (lowered.includes(marker)) {
      fail('the composed payload carries the forbidden marker ' + marker);
    }
  }
  for (const field of Object.keys(payload)) {
    if (/^(to|cc|bcc|recipient|contact_email|phone|preview_token|preview_url)$/.test(field)) {
      fail('the payload allowlist must never carry a recipient-shaped field: ' + field);
    }
  }
}

// Every frozen drop reason, refusal code, status, tier and qualifying
// type is rehearsed — unrehearsed vocabulary is dead vocabulary the
// contract must not carry.
const unfiredDrops = DECISION_DROPS.filter((code) => !firedDrops.has(code));
if (unfiredDrops.length > 0) fail('drop codes never rehearsed: ' + unfiredDrops.join(', '));
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unfiredStatuses = NOTIFICATION_STATUSES.filter((code) => !firedStatuses.has(code));
if (unfiredStatuses.length > 0) fail('statuses never rehearsed: ' + unfiredStatuses.join(', '));
const unfiredTiers = PRIORITY_TIERS.filter((code) => !firedTiers.has(code));
if (unfiredTiers.length > 0) fail('tiers never rehearsed: ' + unfiredTiers.join(', '));
const unrehearsedTypes = QUALIFYING_TYPES.filter((type) => !firedTypes.has(type));
if (unrehearsedTypes.length > 0) fail('qualifying types never rehearsed: ' + unrehearsedTypes.join(', '));

console.log('PASS: ' + replay.records.length + ' notification(s) reproduced exactly across 2 identical replays ('
  + Array.from(firedStatuses).join('/') + ', ' + replay.drops.length + ' drop(s)), the second pass deduped all '
  + dedupedIds.length + ' qualifying trigger(s) with the raw visit re-dropped unqualified, '
  + cooldownOk + ' cooldown case(s), '
  + pacingOk + ' pacing scenario(s) verified against the ' + WORKSPACE_DELIVERY_CAP + '-per-hour bound, '
  + recordsOk + ' record shape(s) passed the allowlist (' + (fixture.record_cases.length - recordsOk) + ' refused), '
  + priorityOk + ' priority case(s), '
  + eligibilityOk + ' eligibility case(s) with opt-out rehearsed on the frozen seed row, '
  + handoffOk + ' handoff case(s) (' + (fixture.handoff_cases.length - handoffOk) + ' refused) with no recipient-shaped field in any payload, all '
  + DECISION_DROPS.length + ' drop codes, ' + REFUSAL_CODES.length + ' refusal codes, '
  + NOTIFICATION_STATUSES.length + ' statuses, ' + PRIORITY_TIERS.length + ' tiers and all '
  + QUALIFYING_TYPES.length + ' qualifying types rehearsed; a raw visit never notifies and orders nothing, and a notification informs a human and sends nothing');
