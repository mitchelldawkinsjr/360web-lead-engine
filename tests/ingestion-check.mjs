import { createHash } from 'node:crypto';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the n8n ingestion and cutover contract
// (docs/contracts/N8N-INGESTION-AND-CUTOVER.md) against its fixture,
// tests/fixtures/n8n-ingestion.json. The check embodies the contract's
// decision table as a reference implementation, replays the real
// src/lead-rules.js under the fixture's frozen clock, and asserts the
// frozen batch reproduces the frozen responses: creation at needs_review,
// idempotent replay within and across runs, ingestion that never mutates,
// suppression before a lead row exists and its precedence under the
// fail-closed contact-source guard (workstream F), unverified channels
// never becoming channel fields, dry-run that writes nothing, and the
// V1-parity batch cap.
//
// After a deliberate, reviewed contract change, re-freeze with:
//   node tests/ingestion-check.mjs --update
// then update FIXTURE_SHA256 below and include the full fixture diff in
// the pull request. Never re-freeze to make an unexplained failure green.
//
// This is an offline decision-table rehearsal. A green run says nothing
// about live D1, the HTTP endpoint, tokens, n8n import, rate limits, or
// the Sheets migration.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'n8n-ingestion.json');

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately.
const FIXTURE_SHA256 = '7c816e435fa84dcc4688012deb1b7ede2fbae96878fb89d5c8ff39b21e4770cc';

const WORKSPACE = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41'; // fictional fixture workspace
const ACTOR = 'n8n:02-research'; // stands in for the token's provisioned identity
const BATCH_LIMIT = 10; // V1 parity: Prepare Research processes at most 10 rows per run
const ALLOWED_CONTACT_KINDS = new Set(['business_website', 'public_directory', 'operator_verification']);
const FACT_FIELDS = ['business_name', 'city', 'registered_date', 'industry', 'source_url',
  'operating_verified', 'website_status', 'website_url', 'public_email', 'contact_url', 'contact_verified'];

let checks = 0;
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };
const ok = () => { checks += 1; };
const update = process.argv.includes('--update');

const fixtureRaw = fs.readFileSync(fixturePath);
const fixture = JSON.parse(fixtureRaw);
const frozenAt = Date.parse(fixture.frozen_at);
if (!Number.isFinite(frozenAt)) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);

// Digest pin (verify mode only; --update is the deliberate re-freeze path).
if (!update) {
  if (createHash('sha256').update(fixtureRaw).digest('hex') !== FIXTURE_SHA256)
    fail('tests/fixtures/n8n-ingestion.json drifted from the pinned digest — re-freeze deliberately or revert');
  ok();
}

// The rules call Date.now() and new Date(); inject a Date whose now() is
// frozen so every case replays identically on any machine, on any day.
const rulesSource = fs.readFileSync(path.join(root, 'src', 'lead-rules.js'), 'utf8');
const RealDate = Date;
class FrozenDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [frozenAt])); }
  static now() { return frozenAt; }
}
const { normalize, qualify } = new Function('Date', rulesSource + '\n;return {normalize,qualify};')(FrozenDate);

// --- Reference decision table (contract §3). Rehearsal only: no module
// code may claim to implement this contract before G1 sign-off. ---
const str = (v) => String(v ?? '').trim();
const newState = () => ({ leads: new Map(), suppression: new Map(), evidence: [], lifecycle: [] });
const channelFields = (intake) => ['public_email', 'contact_url'].filter((f) => str(intake[f]) !== '');
const leadBlock = (row) => ({ state: 'needs_review', opportunity_score: row.score, offer: row.offer, research_status: row.research_status });

function ingestItem(state, item, index, dryRun) {
  // 1. Contact-source guard — fail closed first, before suppression
  //    (workstream F: rejection takes precedence over every other decision).
  const fields = channelFields(item.intake);
  if (fields.length > 0) {
    const kind = str(item.contact_source_kind);
    if (!kind) return { index, lead_id: null, outcome: 'rejected', reason: 'contact_source_missing', refusal: { fields } };
    if (kind === 'state_filing')
      return { index, lead_id: null, outcome: 'rejected', reason: 'state_filing_channel', refusal: { fields, source_kind: kind } };
    if (!ALLOWED_CONTACT_KINDS.has(kind))
      return { index, lead_id: null, outcome: 'rejected', reason: 'contact_source_not_allowed', refusal: { fields, source_kind: kind } };
  }
  // 2. Server-side normalize — the client cannot bypass the rules.
  const facts = normalize(item.intake);
  if (!facts) return { index, lead_id: null, outcome: 'rejected', reason: 'normalize_null' };
  const leadId = facts.lead_id;
  // 3. Suppression, keyed by the provisional lead id before any write.
  if (facts.do_not_contact === 'yes') {
    const existing = state.suppression.get(leadId + '|intake_do_not_contact');
    if (!dryRun && !existing)
      state.suppression.set(leadId + '|intake_do_not_contact', { lead_id: leadId, reason: 'intake_do_not_contact' });
    return { index, lead_id: leadId, outcome: 'suppressed', suppression: { action: existing ? 'already_present' : 'recorded', reason: 'intake_do_not_contact' } };
  }
  const suppressed = [...state.suppression.values()].find((s) => s.lead_id === leadId);
  if (suppressed)
    return { index, lead_id: leadId, outcome: 'suppressed', suppression: { action: 'already_present', reason: suppressed.reason } };
  // 4. Qualification comparison — the server re-derives; the client's V1
  //    result is compared, never trusted.
  const qualified = qualify(facts);
  const server = { score: qualified.score, offer: qualified.offer, status: qualified.status };
  const client = item.qualification
    ? { score: item.qualification.score, offer: item.qualification.offer, status: item.qualification.status }
    : null;
  const comparison = { client, server, match: true };
  if (client) {
    const differs = ['score', 'offer', 'status'].filter((f) => String(client[f]) !== String(server[f]));
    if (differs.length > 0) {
      comparison.match = false;
      return { index, lead_id: leadId, outcome: 'rejected', reason: 'qualification_mismatch', differs, v1_comparison: comparison };
    }
  }
  // 5. Existing lead — ingestion never mutates (V1: research never
  //    overwrites an existing Lead; reconciliation is a human decision).
  const stored = state.leads.get(leadId);
  if (stored) {
    const differs = [
      ...FACT_FIELDS.filter((f) => stored.facts[f] !== facts[f]),
      ...['score', 'offer', 'status'].filter((f) => String(stored[f]) !== String(qualified[f]))
    ];
    if (differs.length === 0)
      return { index, lead_id: leadId, outcome: 'unchanged', lead: leadBlock(stored), v1_comparison: comparison };
    return { index, lead_id: leadId, outcome: 'rejected', reason: 'existing_lead_differs', differs, v1_comparison: comparison };
  }
  // 6/7. Create at needs_review — ingestion never promotes into review.
  const research = item.research ?? {};
  const row = {
    facts, score: qualified.score, offer: qualified.offer, status: qualified.status,
    research_status: str(research.status), ai_note: str(research.note)
  };
  const result = {
    index, lead_id: leadId, outcome: 'created',
    lead: { state: 'needs_review', opportunity_score: qualified.score, offer: qualified.offer, research_status: row.research_status },
    v1_comparison: comparison
  };
  if (!dryRun) {
    state.leads.set(leadId, row);
    state.evidence.push({ lead_id: leadId, kind: 'registration_check' });
    state.evidence.push({ lead_id: leadId, kind: 'website_check' });
    if (facts.public_email || facts.contact_url) state.evidence.push({ lead_id: leadId, kind: 'contact_channel' });
    for (const link of (research.links ?? []).slice(0, 5))
      state.evidence.push({ lead_id: leadId, kind: 'research_link' });
    state.lifecycle.push({
      lead_id: leadId, from_state: null, to_state: 'needs_review', actor: ACTOR,
      reason: 'v1 qualification: score ' + qualified.score + ', offer ' + qualified.offer + ', status ' + qualified.status
    });
  }
  return result;
}

function ingestRequest(state, request) {
  if (request.schema_version !== 1)
    return { http_status: 422, response: { schema_version: 1, error: 'unsupported_schema_version' } };
  const items = request.items ?? [];
  if (items.length > BATCH_LIMIT)
    return { http_status: 422, response: { schema_version: 1, error: 'batch_too_large', limit: BATCH_LIMIT } };
  const dryRun = request.dry_run === true;
  const results = items.map((item, index) => ingestItem(state, item, index, dryRun));
  const summary = { created: 0, unchanged: 0, suppressed: 0, rejected: 0, v1_match: 0, v1_mismatch: 0 };
  for (const r of results) {
    summary[r.outcome] += 1;
    if (r.v1_comparison && r.v1_comparison.client) {
      if (r.v1_comparison.match) summary.v1_match += 1; else summary.v1_mismatch += 1;
    }
  }
  return { http_status: 200, response: { schema_version: 1, dry_run: dryRun, workspace_id: WORKSPACE, summary, results } };
}

// Prestate: a fresh store seeded by cleanly ingesting the prestate items
// (they must all create) plus any pre-existing suppression rows.
function buildState(prestate) {
  const state = newState();
  for (const item of prestate.ingested ?? []) {
    const seeded = ingestItem(state, item, 0, false);
    if (seeded.outcome !== 'created') fail('prestate item did not ingest cleanly: ' + JSON.stringify(seeded));
  }
  for (const row of prestate.suppression ?? [])
    state.suppression.set(row.lead_id + '|' + row.reason, { lead_id: row.lead_id, reason: row.reason });
  return state;
}

const snapshot = (state) => JSON.stringify({
  leads: [...state.leads.entries()], suppression: [...state.suppression.entries()],
  evidence: state.evidence, lifecycle: state.lifecycle
});

for (const c of fixture.cases) {
  const state = buildState(c.prestate);
  const evidenceBefore = state.evidence.length;
  const before = snapshot(state);
  const actual = ingestRequest(state, c.request);

  if (update) {
    c.expected = { http_status: actual.http_status, response: actual.response };
    continue;
  }

  if (!c.expected || c.expected.http_status == null)
    fail(c.name + ': fixture has no expected values; run with --update and review');
  assert.strictEqual(actual.http_status, c.expected.http_status, c.name + ': http_status');
  assert.deepStrictEqual(actual.response, c.expected.response, c.name + ': response');
  ok(); ok();

  const results = actual.response.results ?? [];
  const createdCount = results.filter((r) => r.outcome === 'created').length;
  const recordedCount = results.filter((r) => r.suppression && r.suppression.action === 'recorded').length;

  // Invariants (contract §3, §4) — structural, independent of the frozen data.
  // A dry run writes nothing at all.
  if (c.request.dry_run === true && actual.http_status === 200) {
    if (snapshot(state) !== before) fail(c.name + ': dry run mutated the store');
    ok();
  }
  if (actual.http_status === 200 && c.request.dry_run !== true) {
    // The dedupe boundary: one row per (workspace, lead_id); no new row for
    // any non-created outcome.
    if (state.leads.size !== (c.prestate.ingested ?? []).length + createdCount)
      fail(c.name + ': lead count violates the dedupe boundary');
    // Suppression rows are insert-once; a replay reports already_present.
    if (state.suppression.size !== (c.prestate.suppression ?? []).length + recordedCount)
      fail(c.name + ': suppression rows were duplicated or dropped');
    ok(); ok();
    // One creation audit row per created lead, from_state NULL, landing at
    // needs_review; evidence written only at creation with the contract kinds.
    const lifecycleTail = state.lifecycle.slice(state.lifecycle.length - createdCount);
    if (lifecycleTail.length !== createdCount) fail(c.name + ': lifecycle rows do not match created leads');
    for (const row of lifecycleTail) {
      if (row.from_state !== null || row.to_state !== 'needs_review' || row.actor !== ACTOR)
        fail(c.name + ': creation audit row is not NULL -> needs_review by ' + ACTOR);
      if (!row.reason.startsWith('v1 qualification: score ')) fail(c.name + ': audit reason lost the V1 result');
    }
    let expectedEvidence = 0;
    for (const r of results) {
      if (r.outcome !== 'created') continue;
      const item = c.request.items[r.index];
      const facts = normalize(item.intake);
      expectedEvidence += 2 + ((facts.public_email || facts.contact_url) ? 1 : 0)
        + Math.min((item.research?.links ?? []).length, 5);
    }
    if (state.evidence.length - evidenceBefore !== expectedEvidence)
      fail(c.name + ': evidence written outside creation, or with the wrong kinds');
    for (const row of state.evidence) {
      if (!state.leads.has(row.lead_id)) fail(c.name + ': evidence references a lead row that does not exist');
    }
    ok(); ok();
  }
}

if (update) {
  fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2) + '\n');
  const digest = createHash('sha256').update(fs.readFileSync(fixturePath)).digest('hex');
  console.log('UPDATED: ' + path.relative(root, fixturePath) + ' — ' + fixture.cases.length
    + ' case(s) re-frozen at ' + fixture.frozen_at);
  console.log('Expected responses were regenerated from the reference decision table and src/lead-rules.js.');
  console.log('New fixture sha256: ' + digest);
  console.log('Update FIXTURE_SHA256 in tests/ingestion-check.mjs, review the full diff before committing.');
} else {
  console.log('PASS: n8n-ingestion fixture — ' + fixture.cases.length + ' case(s), ' + checks
    + ' assertion(s) replay identically at ' + fixture.frozen_at
    + '; idempotent replay, suppression precedence, dry-run no-write, batch cap');
}
