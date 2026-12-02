import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the public contact verification and suppression contract
// (docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md) against its
// fixture, tests/fixtures/public-contact-suppression.json. Rehearses the
// ingestion decision table — prohibited and uncontracted kinds fail closed,
// a state filing can never supply a contact channel, an unknown source
// supplies nothing, a suppressed key is an idempotent skip — and replays the
// preserved V1 semantics through the real src/lead-rules.js under the
// fixture's frozen clock: unverified channels are never usable, and a
// do-not-contact row always holds.
//
// This is an offline rehearsal. A green run says nothing about live
// ingestion endpoints, n8n adaptation, Sheets, or production.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'public-contact-suppression.json');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy;
// never re-freeze to make an unexplained failure green).
const FIXTURE_SHA256 = '3ba2d6285f585388b0a02fbef26b1db76c62c037265ddd4740f7d1984e0d4400';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');

const frozenAt = Date.parse(fixture.frozen_at);
if (!Number.isFinite(frozenAt)) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (!fixture.workspace_id) fail('fixture.workspace_id is missing');

// The preserved V1 rules, evaluated under the frozen clock (same technique
// as tests/fixtures-check.mjs; src/lead-rules.js has no exports by design).
class FrozenDate extends Date {
  constructor(...args) { super(...(args.length ? args : [frozenAt])); }
  static now() { return frozenAt; }
}
const rulesSource = fs.readFileSync(path.join(root, 'src', 'lead-rules.js'), 'utf8');
const { normalize, qualify, key } =
  new Function('Date', rulesSource + '\n;return {normalize,qualify,key};')(FrozenDate);

// The frozen contract enums (docs/contracts/PUBLIC-CONTACT-VERIFICATION-AND-SUPPRESSION.md §2, §3, §5, §6).
const ALLOWED_SOURCES = ['business_website', 'public_directory', 'operator_verification'];
const ALLOWED_CHANNEL_KINDS = ['public_email', 'contact_url'];
const PROHIBITED_KINDS = [
  'registered_agent_name', 'registered_agent_address',
  'personal_email', 'personal_phone', 'personal_address'
];
const DECISIONS = [
  'reject_payload', 'ignore_unknown_source', 'skip_suppressed',
  'ingest_verified_contact', 'ingest_unverified_evidence'
];
const SUPPRESSION_REASONS = ['intake_do_not_contact', 'reply_opt_out', 'complaint', 'owner_objection', 'other'];
const yes = (v) => ['yes', 'true', '1'].includes(String(v ?? '').trim().toLowerCase());

// Fixture shape guards.
if (!Array.isArray(fixture.suppression_rows) || fixture.suppression_rows.length === 0) {
  fail('fixture.suppression_rows must be a non-empty array');
}
const suppressedKeys = new Set();
for (const row of fixture.suppression_rows) {
  if (!row.lead_id || !row.lead_id.startsWith('mi:')) fail('suppression row has a malformed lead_id: ' + JSON.stringify(row));
  if (!SUPPRESSION_REASONS.includes(row.reason)) fail('suppression row reason is not in the frozen enum: ' + JSON.stringify(row));
  suppressedKeys.add(row.lead_id);
}
if (!Array.isArray(fixture.ingestion_cases) || fixture.ingestion_cases.length === 0) {
  fail('fixture.ingestion_cases must be a non-empty array');
}

// §6 decision table, executable form. Applied to payloads carrying at least
// one contact observation, in the contract's order.
function classify(c) {
  const contacts = c.contact;
  if (!Array.isArray(contacts) || contacts.length === 0) fail(c.name + ': the decision table applies only to payloads with a contact observation');
  if (contacts.some((x) => PROHIBITED_KINDS.includes(x.kind))) return 'reject_payload';            // §6.1 prohibited kind
  if (contacts.some((x) => !ALLOWED_CHANNEL_KINDS.includes(x.kind))) return 'reject_payload';       // §6.1 uncontracted kind
  if (c.source_kind === 'state_filing') return 'reject_payload';                                    // §6.2 filing is never a contact source
  if (!ALLOWED_SOURCES.includes(c.source_kind)) return 'ignore_unknown_source';                    // §6.3 unrecognized source
  if (suppressedKeys.has(key(c.row))) return 'skip_suppressed';                                    // §6.4 suppression before any write
  return yes(c.row.contact_verified) ? 'ingest_verified_contact' : 'ingest_unverified_evidence';    // §6.5
}

let rejected = 0, skipped = 0, ignored = 0, ingestedVerified = 0, ingestedUnverified = 0;
for (const c of fixture.ingestion_cases) {
  if (!c.name || !c.source_kind || !c.row) fail('fixture case is missing name, source_kind or row: ' + JSON.stringify(c));
  if (!DECISIONS.includes(c.expected_decision)) fail(c.name + ': expected_decision is not in the frozen enum: ' + c.expected_decision);

  // Rejected values are never recorded — not even in this fixture.
  if (c.expected_decision === 'reject_payload') {
    for (const x of c.contact) {
      if ('value' in x) fail(c.name + ': a rejected case must never carry a contact value (kind only)');
    }
  }
  // Nothing is written on reject/ignore, so those cases must not declare written outcomes.
  if ((c.expected_decision === 'reject_payload' || c.expected_decision === 'ignore_unknown_source')
      && ('expected_contact' in c || 'expected_status' in c)) {
    fail(c.name + ': nothing is written, so expected_contact/expected_status must be absent');
  }
  // A skip claim must match a real suppression row for that exact key.
  if (c.expected_decision === 'skip_suppressed' && !suppressedKeys.has(key(c.row))) {
    fail(c.name + ': expects skip_suppressed but its key is not in fixture.suppression_rows');
  }

  const decision = classify(c);
  assert.strictEqual(decision, c.expected_decision, c.name + ': decision');

  if (decision === 'ingest_verified_contact' || decision === 'ingest_unverified_evidence') {
    // Replay the preserved V1 semantics: usable channels exist only when
    // contact_verified says so, exactly as src/lead-rules.js has always done.
    const normalized = normalize(c.row);
    if (normalized === null) fail(c.name + ': fixture row does not normalize; fix the fixture, the rules are the contract');
    assert.deepStrictEqual(
      { public_email: normalized.public_email, contact_url: normalized.contact_url, contact_verified: normalized.contact_verified },
      c.expected_contact,
      c.name + ': preserved channel fields'
    );
    const qualified = qualify(normalized);
    assert.strictEqual(qualified.status, c.expected_status, c.name + ': preserved status');
    if (decision === 'ingest_verified_contact') ingestedVerified++; else ingestedUnverified++;
  } else if (decision === 'skip_suppressed') {
    // The V2 store suppresses by key; V1 suppressed by the do_not_contact
    // column. Replaying the column semantics proves the preserved behavior:
    // an opt-out always holds the lead, whatever else is true.
    const replay = c.v1_column_replay;
    if (!replay) fail(c.name + ': skip_suppressed cases must carry v1_column_replay');
    const normalized = normalize({ ...c.row, do_not_contact: replay.do_not_contact });
    if (normalized === null) fail(c.name + ': v1_column_replay row does not normalize');
    const qualified = qualify(normalized);
    assert.strictEqual(qualified.status, replay.expected_status, c.name + ': v1_column_replay status');
    assert.strictEqual(qualified.offer, replay.expected_offer, c.name + ': v1_column_replay offer');
    skipped++;
  } else if (decision === 'reject_payload') {
    rejected++;
  } else {
    ignored++;
  }
}

console.log('PASS: ' + fixture.ingestion_cases.length + ' ingestion case(s) rehearsed at '
  + fixture.frozen_at + ' — ' + rejected + ' rejected fail-closed, ' + ignored + ' unknown-source ignored, '
  + skipped + ' suppressed skipped, ' + ingestedVerified + ' verified channel(s), '
  + ingestedUnverified + ' unverified evidence-only; V1 channel and opt-out semantics replay identically');
