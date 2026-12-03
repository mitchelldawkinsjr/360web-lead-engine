import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PREVIEW_ACTIVITY_RULES_VERSION,
  ACTIVITY_NOTICE_HTML,
  ACTIVITY_NOTICE_ID,
  ACTIVITY_NOTICE_MARKERS,
  ALLOWED_DERIVATIONS,
  BOT_USER_AGENT_PATTERN,
  BURST_GAP_MS,
  CHANNEL_KINDS,
  DEDUPE_WINDOW_MS,
  DROP_CODES,
  EVENT_ENVELOPE_FIELDS,
  EVENT_RECORD_FIELDS,
  EVENT_SOURCES,
  EVENT_TYPES,
  IDENTITY_CONFIRMING_TYPES,
  NON_NOTIFYING_TYPES,
  PRICING_PATH_TOKENS,
  READ_PACE_GAP_MS,
  RENDER_ASSET_MIN,
  REFUSAL_CODES,
  SESSION_WINDOW_MS,
  SOURCE_BY_TYPE,
  checkActivityNotice,
  checkEventRecord,
  checkIdentityInvariant,
  dropRequest,
  eventId,
  eventContextKey,
  isPricingPage,
  replayActivityLog,
  wrapWithActivityNotice
} from '../src/events/preview-activity-rules.mjs';
import {
  PREVIEW_CHROME, checkServedPage, tokenSha256, wrapServedPage
} from '../src/preview/preview-link-rules.mjs';
import {
  FULL_PREVIEW_HEADERS, TRACKING_TOKENS, checkUntrustedResponse
} from '../src/origin/origin-separation-rules.mjs';

// Freezes the preview activity events contract
// (docs/contracts/PREVIEW-ACTIVITY-EVENTS.md) against its fictional
// fixture, tests/fixtures/events/preview-activity.json. The rules live
// in src/events/preview-activity-rules.mjs (pure, offline) so the
// serve-time flow and this check cannot drift apart. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in the contracts it cross-reads: the visited
//      link is the preview links contract's frozen live link, the
//      served paths are the artifact storage contract's frozen
//      manifest entries, the expired probe is that contract's own
//      expired link, and every hypothetical entry is marked as one,
//   3. replays the frozen request log and requires the replay to
//      reproduce every expected event and drop exactly — the
//      scanner-like GET produces nothing, the human sessions produce
//      raw_visit / return_visit / likely_human_interaction, the pricing
//      page produces pricing_view, and a second replay is
//      byte-identical (repeat events dedupe by construction),
//   4. rehearses the drop, pricing, record, notice, and identity
//      tables — every frozen code fired, so no dead vocabulary can
//      accrete — including the minimize-data refusals (no ip, no user
//      agent, no contact channel, no message body ever persists),
//   5. composes the canonical served page from the preview contract's
//      own wrap plus this contract's notice, and requires it to pass
//      all three contracts' checks: this one's notice rules, the
//      preview contract's served-page rules, and the origin
//      contract's untrusted response policy — and proves the frozen
//      surfaces carry no tracking token.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// preview origin, a real prospect, a sent link, or a live classifier
// pipeline; per-deploy evidence is G7's job. Above all, a green run
// does not confirm identity: no link visit ever does.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'events', 'preview-activity.json');
const artifactsDir = path.join(root, 'tests', 'fixtures', 'artifacts');
const previewFixturePath = path.join(root, 'tests', 'fixtures', 'preview', 'preview-links.json');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = 'fe4286f9632331c663203e95a96208116ecefd487f3b3351c41b6a99cd2a6502';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (PREVIEW-ACTIVITY-EVENTS §1–§6).
if (PREVIEW_ACTIVITY_RULES_VERSION !== 1) fail('preview-activity-rules PREVIEW_ACTIVITY_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(EVENT_TYPES) !== JSON.stringify([
  'raw_visit', 'likely_human_interaction', 'return_visit', 'pricing_view',
  'assistance_request', 'consultation_request', 'claim_started', 'claim_completed'
])) fail('EVENT_TYPES drifted from the frozen vocabulary');
if (JSON.stringify(EVENT_SOURCES) !== JSON.stringify(['origin-log', 'operator-recorded', 'claim-flow'])) {
  fail('EVENT_SOURCES drifted from the frozen source vocabulary');
}
if (JSON.stringify(SOURCE_BY_TYPE) !== JSON.stringify({
  raw_visit: 'origin-log', likely_human_interaction: 'origin-log',
  return_visit: 'origin-log', pricing_view: 'origin-log',
  assistance_request: 'operator-recorded', consultation_request: 'operator-recorded',
  claim_started: 'claim-flow', claim_completed: 'claim-flow'
})) fail('SOURCE_BY_TYPE drifted from the frozen per-type sources');
if (JSON.stringify(NON_NOTIFYING_TYPES) !== JSON.stringify(['raw_visit'])) {
  fail('NON_NOTIFYING_TYPES drifted: a raw_visit alone must never notify');
}
if (IDENTITY_CONFIRMING_TYPES.length !== 0) {
  fail('IDENTITY_CONFIRMING_TYPES must stay empty — no event type ever confirms identity');
}
if (JSON.stringify(DROP_CODES) !== JSON.stringify(['not_activity', 'filtered_bot', 'filtered_burst', 'deduped_retry'])) {
  fail('DROP_CODES drifted from the frozen drop vocabulary');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'event_record_malformed', 'event_record_overprivileged',
  'activity_notice_missing', 'activity_notice_hidden',
  'activity_notice_wording', 'activity_notice_not_text',
  'visit_is_not_identity', 'event_not_qualifying'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');
if (DEDUPE_WINDOW_MS !== 60 * 1000) fail('DEDUPE_WINDOW_MS drifted from the frozen 60s window');
if (SESSION_WINDOW_MS !== 30 * 60 * 1000) fail('SESSION_WINDOW_MS drifted from the frozen 30-minute window');
if (READ_PACE_GAP_MS !== 5 * 1000) fail('READ_PACE_GAP_MS drifted from the frozen 5s reading pace');
if (BURST_GAP_MS !== 2 * 1000) fail('BURST_GAP_MS drifted from the frozen 2s burst window');
if (RENDER_ASSET_MIN !== 2) fail('RENDER_ASSET_MIN drifted from the frozen two-asset render shape');
if (JSON.stringify(PRICING_PATH_TOKENS) !== JSON.stringify(['pricing', 'plans', 'quote', 'rates'])) {
  fail('PRICING_PATH_TOKENS drifted from the frozen pricing tokens');
}
if (JSON.stringify(CHANNEL_KINDS) !== JSON.stringify(['email-reply', 'phone-call', 'other'])) {
  fail('CHANNEL_KINDS drifted from the frozen channel kinds');
}
if (JSON.stringify(ALLOWED_DERIVATIONS) !== JSON.stringify(['annotate-timeline', 'prioritize-queue', 'notify-operator'])) {
  fail('ALLOWED_DERIVATIONS drifted from the frozen allowed derivations');
}
if (JSON.stringify(EVENT_ENVELOPE_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'event_id', 'workspace_id', 'lead_ref',
  'event_type', 'source', 'occurred_at'
])) fail('EVENT_ENVELOPE_FIELDS drifted from the frozen envelope');
if (JSON.stringify(EVENT_RECORD_FIELDS) !== JSON.stringify({
  raw_visit: ['token_sha256'],
  likely_human_interaction: ['token_sha256'],
  return_visit: ['token_sha256', 'visit_number'],
  pricing_view: ['token_sha256', 'path'],
  assistance_request: ['channel_kind', 'recorded_by'],
  consultation_request: ['channel_kind', 'recorded_by'],
  claim_started: ['claim_ref'],
  claim_completed: ['claim_ref']
})) fail('EVENT_RECORD_FIELDS drifted from the frozen per-type allowlist');
if (ACTIVITY_NOTICE_ID !== 'preview-activity-notice') {
  fail('ACTIVITY_NOTICE_ID drifted from the frozen notice anchor');
}
if (JSON.stringify(ACTIVITY_NOTICE_MARKERS) !== JSON.stringify([
  'may be notified', 'no cookies', 'no tracking pixels', 'no fingerprinting'
])) fail('ACTIVITY_NOTICE_MARKERS drifted from the frozen notice markers');

// 1. Fixture envelope. Fictional host only, and the workspace/lead are
// the artifacts fixture's own, so the cross-reads below are grounded.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'preview-activity-fixture') fail('fixture.kind must be preview-activity-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (!String(fixture.preview_host).endsWith('.example.invalid')) {
  fail('fixture preview host must stay fictional under example.invalid: ' + fixture.preview_host);
}

// Cross-read: the artifact storage contract's frozen approved version,
// and the preview links contract's frozen link records.
const stored = new Map();
for (const entry of fs.readdirSync(artifactsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const generation = JSON.parse(fs.readFileSync(path.join(artifactsDir, entry.name, 'generation.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(artifactsDir, entry.name, 'manifest.json'), 'utf8'));
  stored.set(generation.artifact_id, { generation, manifest });
  if (generation.artifact_id !== entry.name) fail('artifact fixture directory ' + entry.name + ' mismatches its artifact_id');
}
const approved = stored.get(fixture.artifact_id);
if (!approved) fail('the fixture pins a version the artifacts fixture does not store: ' + fixture.artifact_id);
if (approved.generation.workspace_id !== fixture.workspace_id
  || approved.generation.lead_ref !== fixture.lead_ref) {
  fail('fixture header must reuse the artifacts fixture workspace and lead');
}
if (approved.generation.approval_state !== 'approved') {
  fail('the fixture must pin the artifacts fixture\'s approved version');
}
const manifestPaths = approved.manifest.files.map((file) => file.path);
const previewFixture = JSON.parse(fs.readFileSync(previewFixturePath, 'utf8'));
const liveLink = previewFixture.stored_links.find((entry) => entry.name === 'live-link')?.record;
if (!liveLink || liveLink.artifact_id !== fixture.artifact_id) {
  fail('the preview fixture\'s live link must pin the same approved version');
}
const expiredLink = previewFixture.stored_links.find((entry) => entry.name === 'expired-first-link')?.record;
if (!expiredLink) fail('the preview fixture must carry the expired first link this fixture probes');

// Grounding: every served entry visits the frozen live link on a
// manifest path; hypothetical entries are marked and still visit the
// live link; every 404 is a refused resolution (expired or unknown
// token), never a served byte.
const liveSha = tokenSha256(fixture.live_link_token);
if (liveSha !== liveLink.token_sha256) {
  fail('the fixture live_link_token must hash to the preview fixture\'s live link');
}
const expiredSha = tokenSha256(fixture.expired_link_token);
if (expiredSha !== expiredLink.token_sha256) {
  fail('the fixture expired_link_token must hash to the preview fixture\'s expired link');
}
let servedEntries = 0, hypotheticalEntries = 0, refusedEntries = 0;
for (const entry of fixture.request_log) {
  const sha = tokenSha256(String(entry.token));
  if (entry.status === 200 && entry.method === 'GET') {
    if (sha !== liveSha) {
      fail((entry.note || 'request_log entry') + ': a served GET must visit the frozen live link');
    }
    if (entry.hypothetical) {
      hypotheticalEntries += 1;
      if (typeof entry.note !== 'string' || !entry.note) {
        fail('a hypothetical entry must say what is hypothetical');
      }
    } else if (!manifestPaths.includes(entry.path)) {
      fail('served path ' + entry.path + ' is not a manifest entry — mark hypothetical entries explicitly');
    }
    servedEntries += 1;
  } else {
    // The one safe failure: a refused resolution (expired or unknown
    // token) or a HEAD — never a served byte. A 404 for the live link
    // would contradict the frozen resolution fixture.
    if (entry.status === 404 && sha === liveSha) {
      fail('a 404 entry cannot reference the frozen live link — that link serves');
    }
    refusedEntries += 1;
  }
}
if (hypotheticalEntries === 0) fail('the fixture should rehearse at least one marked hypothetical entry');

// 2. Replay: the frozen log must reproduce the frozen events and drops
// exactly, and a second replay must be byte-identical.
const sortRecord = (record) => {
  const sorted = {};
  for (const key of Object.keys(record).sort()) {
    sorted[key] = record[key];
  }
  return JSON.stringify(sorted);
};
const sortRecords = (records) => records.map(sortRecord).join('\n');
const replay = replayActivityLog(fixture.request_log,
  { workspace_id: fixture.workspace_id, lead_ref: fixture.lead_ref });
if (!replay.ok) fail('the frozen replay refused: ' + replay.refusal);
if (replay.events.length !== fixture.expected_events.length) {
  fail('replay produced ' + replay.events.length + ' event(s), expected ' + fixture.expected_events.length);
}
for (let index = 0; index < replay.events.length; index += 1) {
  const produced = replay.events[index];
  const expected = fixture.expected_events[index].record;
  if (sortRecord(produced) !== sortRecord(expected)) {
    fail('event ' + index + ' (' + (fixture.expected_events[index].name) + ') mismatch:\n'
      + '  produced: ' + sortRecord(produced) + '\n'
      + '  expected: ' + sortRecord(expected));
  }
  // Every produced event is a contract-shaped record whose id
  // recomputes from its own natural key.
  const verdict = checkEventRecord(produced);
  if (!verdict.ok) {
    fail('produced event ' + index + ' refuses its own record check: ' + verdict.refusal);
  }
  // And every produced event is scoped to the live link.
  if (produced.token_sha256 !== liveSha) {
    fail('produced event ' + index + ' is not pinned to the frozen live link');
  }
}
const dropKey = (drop) => drop.at + ' ' + drop.drop;
if (replay.drops.map(dropKey).join('\n') !== fixture.expected_drops.map(dropKey).join('\n')) {
  fail('replay drops mismatch:\n  produced: ' + replay.drops.map(dropKey).join(', ')
    + '\n  expected: ' + fixture.expected_drops.map(dropKey).join(', '));
}
const replay2 = replayActivityLog(fixture.request_log,
  { workspace_id: fixture.workspace_id, lead_ref: fixture.lead_ref });
if (sortRecords(replay2.events) !== sortRecords(replay.events)
  || replay2.drops.map(dropKey).join('\n') !== replay.drops.map(dropKey).join('\n')) {
  fail('the second replay is not byte-identical — repeat events must dedupe by construction');
}
// The milestone's scanner acceptance, rehearsed: the robotic GET and
// every refused probe produced no event, and no raw_visit ever notifies.
if (replay.events.some((event) => event.occurred_at === '2026-12-02T18:20:01.000Z')) {
  fail('the proofpoint scanner fetch must never produce an event');
}
const firedTypes = new Set(replay.events.map((event) => event.event_type));

// 3. Drop table: each case fires exactly its frozen drop.
let dropCasesOk = 0, dropCaseRefusals = 0;
const firedDrops = new Set(replay.drops.map((drop) => drop.drop));
for (const c of fixture.drop_cases) {
  const state = c.prior_serves
    ? { servedAtByPath: new Map(Object.entries(c.prior_serves).map(([p, at]) => [p, Date.parse(at)])) }
    : null;
  const verdict = dropRequest(c.entry, state, c.last_activity ?? null);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'drop case') + ': expected a keep, got ' + verdict.drop);
    dropCasesOk += 1;
  } else {
    if (verdict.ok) fail((c.name || 'drop case') + ': expected drop ' + c.expected_drop + ', got a keep');
    if (verdict.drop !== c.expected_drop) {
      fail((c.name || 'drop case') + ': expected drop ' + c.expected_drop + ', got ' + verdict.drop);
    }
    if (!DROP_CODES.includes(verdict.drop)) {
      fail((c.name || 'drop case') + ': uncontracted drop code ' + verdict.drop);
    }
    firedDrops.add(verdict.drop);
    dropCaseRefusals += 1;
  }
}

// 4. Pricing classification table.
let pricingOk = 0;
for (const c of fixture.pricing_cases) {
  const result = isPricingPage(c.path);
  if (result !== c.expected) {
    fail((c.name || 'pricing case') + ': expected ' + c.expected + ', got ' + result);
  }
  pricingOk += 1;
}

// 5. Record table: the allowlist is the minimize-data teeth.
let recordsOk = 0;
const firedRefusals = new Set();
for (const c of fixture.record_cases) {
  const verdict = checkEventRecord(c.record);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'record case') + ': unexpected refusal ' + verdict.refusal);
    recordsOk += 1;
    firedTypes.add(c.record.event_type);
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
// The event_id derivation itself: a record's id is its natural key.
{
  const probe = {
    workspace_id: fixture.workspace_id, lead_ref: fixture.lead_ref,
    event_type: 'pricing_view', occurred_at: '2026-12-05T16:12:30.000Z',
    context: eventContextKey('pricing_view',
      { token_sha256: liveSha, path: 'pricing.html' })
  };
  if (eventId(probe) !== fixture.expected_events[6].record.event_id) {
    fail('eventId must recompute the frozen pricing_view id from its natural key');
  }
}

// 6. The canonical served page: the preview contract's own wrap over the
// frozen delivered page, plus this contract's notice, passes all three
// contracts' checks — and the frozen surfaces carry no tracking token.
const deliveredIndex = fs.readFileSync(path.join(artifactsDir, fixture.artifact_id, 'files', 'index.html'), 'utf8');
const canonicalWrap = wrapServedPage(deliveredIndex, { business_name: fixture.business_name });
if (!canonicalWrap.ok) fail('the preview contract\'s wrap must accept the delivered index.html: ' + canonicalWrap.refusal);
const noticeWrap = wrapWithActivityNotice(canonicalWrap.html);
if (!noticeWrap.ok) fail('the notice wrap must accept the canonical wrapped page: ' + noticeWrap.refusal);
const canonicalPage = noticeWrap.html;
if (!checkActivityNotice(canonicalPage).ok) {
  fail('the canonical composed page must carry a valid activity notice');
}
if (!checkServedPage(canonicalPage).ok) {
  const verdict = checkServedPage(canonicalPage);
  fail('the composed page must still pass the preview contract\'s served-page rules: ' + verdict.refusal);
}
const untrusted = checkUntrustedResponse({
  method: 'GET', headers: FULL_PREVIEW_HEADERS, set_cookies: [], content: canonicalPage
});
if (!untrusted.ok) {
  fail('the composed page must still pass the origin contract\'s untrusted response policy: ' + untrusted.refusal);
}
const frozenSurfaces = ACTIVITY_NOTICE_HTML + '\n' + canonicalPage;
const loweredFrozen = frozenSurfaces.toLowerCase();
for (const token of TRACKING_TOKENS) {
  if (loweredFrozen.includes(token)) fail('the frozen serve surfaces carry the tracking token ' + token);
}

// Notice table: every refusal fires over a variant of the canonical page.
let noticesOk = 0;
const noticeVariant = (kind) => {
  if (kind === 'no-notice') return canonicalWrap.html;
  if (kind === 'in-head') {
    return canonicalWrap.html.replace(/<\/head>/i, ACTIVITY_NOTICE_HTML + '</head>');
  }
  if (kind === 'hidden') {
    return canonicalPage.replace(
      /<div id="preview-activity-notice" role="note">/,
      '<div id="preview-activity-notice" role="note" style="display:none">'
    );
  }
  if (kind === 'wording') {
    return canonicalPage.replace(ACTIVITY_NOTICE_HTML,
      '<div id="preview-activity-notice" role="note"><p>Activity notice. Visits are logged for the operator.</p></div>');
  }
  if (kind === 'with-link') {
    return canonicalPage.replace(ACTIVITY_NOTICE_HTML,
      '<div id="preview-activity-notice" role="note"><p>Activity notice. Visits to this private link may be notified to 360Web Solutions so this concept can be followed up with the business. This page sets no cookies and uses no analytics, no tracking pixels, and no fingerprinting. <a href="mailto:hello@example.invalid">Reply to us</a></p></div>');
  }
  return canonicalPage;
};
for (const c of fixture.notice_cases) {
  const verdict = checkActivityNotice(noticeVariant(c.content_kind));
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'notice case') + ': unexpected refusal ' + verdict.refusal);
    noticesOk += 1;
  } else {
    if (verdict.ok) fail((c.name || 'notice case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (verdict.refusal !== c.expected_refusal) {
      fail((c.name || 'notice case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
    }
    if (!REFUSAL_CODES.includes(verdict.refusal)) {
      fail((c.name || 'notice case') + ': uncontracted refusal code ' + verdict.refusal);
    }
    firedRefusals.add(verdict.refusal);
  }
}

// 7. The never-identity invariant, rehearsed from both directions.
let identityOk = 0;
for (const c of fixture.identity_cases) {
  const verdict = checkIdentityInvariant({
    event_type: c.event_type, derived_action: c.derived_action
  });
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'identity case') + ': unexpected refusal ' + verdict.refusal);
    identityOk += 1;
  } else {
    if (verdict.ok) fail((c.name || 'identity case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (verdict.refusal !== c.expected_refusal) {
      fail((c.name || 'identity case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
    }
    if (!REFUSAL_CODES.includes(verdict.refusal)) {
      fail((c.name || 'identity case') + ': uncontracted refusal code ' + verdict.refusal);
    }
    firedRefusals.add(verdict.refusal);
  }
}

// Every frozen drop reason, refusal code, and event type is rehearsed —
// unrehearsed vocabulary is dead vocabulary the contract must not carry.
const unfiredDrops = DROP_CODES.filter((code) => !firedDrops.has(code));
if (unfiredDrops.length > 0) fail('drop codes never rehearsed: ' + unfiredDrops.join(', '));
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unrehearsedTypes = EVENT_TYPES.filter((type) => !firedTypes.has(type));
if (unrehearsedTypes.length > 0) fail('event types never rehearsed: ' + unrehearsedTypes.join(', '));
// The bot pattern itself fires on the frozen robotic spellings and
// passes the frozen human ones.
if (!BOT_USER_AGENT_PATTERN.test('Mozilla/5.0 (Proofpoint/1.0; +https://www.proofpoint.com)')) {
  fail('the bot pattern must catch the email security gateway fetch');
}
if (BOT_USER_AGENT_PATTERN.test('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15')) {
  fail('the bot pattern must not catch the frozen human browser spelling');
}

console.log('PASS: ' + servedEntries + ' served request(s) grounded on the frozen live link and manifest ('
  + hypotheticalEntries + ' marked hypothetical), '
  + refusedEntries + ' refused probe(s) produced no event, '
  + replay.events.length + ' event(s) reproduced exactly across 2 identical replays ('
  + replay.drops.length + ' drop(s), all 4 drop codes rehearsed), '
  + dropCasesOk + ' drop case(s) kept (' + dropCaseRefusals + ' dropped), '
  + pricingOk + ' pricing case(s), '
  + recordsOk + ' record shape(s) passed the allowlist (' + (fixture.record_cases.length - recordsOk) + ' refused), '
  + noticesOk + ' notice shape(s) passed (' + (fixture.notice_cases.length - noticesOk) + ' refused) with the composed page passing all three contracts, '
  + identityOk + ' allowed derivation(s) (' + (fixture.identity_cases.length - identityOk) + ' refused), all '
  + REFUSAL_CODES.length + ' refusal codes and all ' + EVENT_TYPES.length
  + ' event types rehearsed; a scanner-like GET never notifies, no event confirms identity, and no tracking token rides any frozen surface');
