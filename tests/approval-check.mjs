import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APPROVAL_RULES_VERSION,
  APPROVAL_STATES,
  BUDGET_MICRO_USD_PER_LEAD,
  DECISIONS,
  MAX_ATTEMPTS_PER_LEAD,
  NON_HUMAN_REVIEWERS,
  REFUSAL_CODES,
  authorizeRegeneration,
  decide,
  outreachEligible
} from '../src/approval/approval-rules.mjs';

// Freezes the generation approval contract
// (docs/contracts/GENERATION-APPROVAL.md) against its fictional fixture,
// tests/fixtures/approval/generation-approval.json. The rules live in
// src/approval/approval-rules.mjs (pure, offline) so the serve-time
// approval flow and this check cannot drift apart. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. replays the frozen decision log over the artifact storage
//      contract's own frozen versions (tests/fixtures/artifacts/) and
//      requires the replay to reproduce each version's stored
//      approval_state and approval_at, and each regeneration's authorized
//      attempt computed from that fixture's lineage — so the two
//      contracts cannot drift apart silently,
//   3. rehearses the transition table positively (approve, reject,
//      regenerate from every openable state, revoke),
//   4. rehearses the retry cap and generation budget, cap before budget,
//   5. derives outreach eligibility from state + QA result only, so
//      rejected output cannot be contacted by construction,
//   6. refuses every fail-closed decision shape with its stable code.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// preview origin, R2, D1, a real reviewer, or any sent outreach; the G3
// judgment itself stays human (ADR 0004).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'approval', 'generation-approval.json');
const artifactsDir = path.join(root, 'tests', 'fixtures', 'artifacts');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = 'f4b25159ae61e690a912bd57d5aab4feea34cc1b766746b938451608541538cf';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract numbers (GENERATION-APPROVAL §5). The stored state set
// mirrors the artifact versions and storage contract §3.3; that contract
// owns it — keep this copy in sync by contract review, not drift.
if (APPROVAL_RULES_VERSION !== 1) fail('approval-rules APPROVAL_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(APPROVAL_STATES) !== JSON.stringify(['draft', 'qa_failed', 'rejected', 'approved', 'revoked'])) {
  fail('APPROVAL_STATES drifted from the storage contract §3.3 stored set');
}
if (JSON.stringify(DECISIONS) !== JSON.stringify(['approve', 'reject', 'regenerate', 'revoke'])) {
  fail('DECISIONS drifted from the frozen G3 decision set');
}
if (MAX_ATTEMPTS_PER_LEAD !== 5) fail('MAX_ATTEMPTS_PER_LEAD drifted from the frozen retry cap');
if (BUDGET_MICRO_USD_PER_LEAD !== 5000000) fail('BUDGET_MICRO_USD_PER_LEAD drifted from the frozen budget');

// Decision records carry the human gate, never contact or eligibility —
// eligibility is derived (§4), mirroring the storage contract's
// no-contact-fields rule for generation records.
const forbiddenRecordFields = [
  'preview_url', 'preview_link', 'outreach_eligible', 'outreach_approved',
  'contact_eligible', 'contactable', 'eligible'
];
const hex64 = /^[a-f0-9]{64}$/;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

// Cross-read: the artifact storage contract's frozen versions of the same
// fictional lead — stored approval states, approval instants, bundle
// hashes, lineage ordinals and per-attempt costs all come from there.
const stored = new Map();
for (const entry of fs.readdirSync(artifactsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const record = JSON.parse(fs.readFileSync(path.join(artifactsDir, entry.name, 'generation.json'), 'utf8'));
  stored.set(record.artifact_id, record);
  if (record.artifact_id !== entry.name) fail('artifact fixture directory ' + entry.name + ' mismatches its artifact_id');
}
if (stored.size === 0) fail('the artifacts fixture carries no versions to cross-read — the fixtures have drifted');

// 1. Fixture envelope.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'generation-approval-fixture') fail('fixture.kind must be generation-approval-fixture');
const frozenAt = Date.parse(fixture.frozen_at);
if (!Number.isFinite(frozenAt)) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (fixture.decision_log.some((d) => Date.parse(d.decided_at) > frozenAt)) {
  fail('a decision is dated after the fixture freeze');
}
if (fixture.workspace_id !== [...stored.values()][0].workspace_id
  || fixture.lead_ref !== [...stored.values()][0].lead_ref) {
  fail('fixture header must reuse the artifacts fixture workspace and lead');
}

// 2. Replay the decision log over the frozen versions.
let approved = 0, regenerated = 0;
for (const record of fixture.decision_log) {
  const version = stored.get(record.artifact_id);
  if (!version) fail(record.name + ': decision targets a version the artifacts fixture does not store: ' + record.artifact_id);
  if (record.schema_version !== 1 || record.kind !== 'generation-approval-decision') {
    fail(record.name + ': a decision record must be a schema_version 1 generation-approval-decision');
  }
  if (record.workspace_id !== fixture.workspace_id || record.lead_ref !== fixture.lead_ref) {
    fail(record.name + ': decision record crosses workspaces or leads');
  }
  for (const field of forbiddenRecordFields) {
    if (field in record) fail(record.name + ': a decision record must not carry the contact/eligibility field ' + field);
  }
  if (typeof record.reviewer !== 'string' || !record.reviewer.trim()) {
    fail(record.name + ': a decision record must name its human reviewer');
  }
  if (!isoInstant(record.decided_at)) fail(record.name + ': decided_at is not a valid instant');
  if (!hex64.test(record.bundle_zip_sha256) || record.bundle_zip_sha256 !== version.bundle_zip_sha256) {
    fail(record.name + ': the decision must pin the version\'s stored bundle_zip_sha256');
  }
  if (record.version.approval_state === 'approved' || record.version.approval_state === 'rejected') {
    fail(record.name + ': the replayed pre-state must be an open version');
  }

  // The lineage ledger is computed from the artifacts fixture itself: one
  // attempt per stored version (stored or rejected), spent = recorded cost
  // per attempt. A deliberate change there fails here loudly.
  const attempts = stored.size;
  const spent = [...stored.values()].reduce((sum, v) => sum + v.cost_micro_usd, 0);

  const result = decide(
    { approval_state: record.version.approval_state, qa_result: record.version.qa_result,
      bundle_zip_sha256: record.version.bundle_zip_sha256 },
    record,
    { attempts, spent_micro_usd: spent }
  );
  if (!result.ok) fail(record.name + ': the frozen decision was refused: ' + result.refusal);
  if (record.version.bundle_zip_sha256 !== version.bundle_zip_sha256) {
    fail(record.name + ': the replayed version does not pin the stored bundle bytes');
  }
  if (result.state !== record.expected.state) {
    fail(record.name + ': replay produced ' + result.state + ', expected ' + record.expected.state);
  }
  // The replay must reproduce the storage contract's own frozen outcome:
  // the stored approval_state and the stored approval_at.
  if (result.state !== version.approval_state) {
    fail(record.name + ': replay produced ' + result.state + ' but the version is stored as ' + version.approval_state
      + ' — the two fixtures have drifted');
  }
  if (record.decided_at !== version.approval_at) {
    fail(record.name + ': decided_at does not match the stored approval_at — the two fixtures have drifted');
  }
  if (record.decision === 'approve') {
    approved += 1;
    if ('authorizes_attempt' in record) fail(record.name + ': an approval authorizes no attempt');
  }
  if (record.decision === 'regenerate') {
    regenerated += 1;
    if (!Number.isInteger(record.authorizes_attempt) || record.authorizes_attempt < 1) {
      fail(record.name + ': a regeneration must record the one attempt it authorizes');
    }
    const authorization = authorizeRegeneration({ attempts, spent_micro_usd: spent });
    if (!authorization.ok || authorization.next_attempt !== record.authorizes_attempt) {
      fail(record.name + ': the recorded authorized attempt does not match the artifacts fixture lineage');
    }
    if (result.authorized_attempt !== record.authorizes_attempt) {
      fail(record.name + ': decide() authorized attempt ' + result.authorized_attempt + ', fixture pins '
        + record.authorizes_attempt);
    }
  }
}

// Every stored version's eligibility is derived, never stored: only the
// approved one with a QA pass resolves to contactable; the rejected
// regeneration cannot be contacted by construction.
for (const version of stored.values()) {
  const derived = outreachEligible({ approval_state: version.approval_state, qa_result: version.qa.result });
  if (derived !== (version.approval_state === 'approved')) {
    fail('stored version ' + version.artifact_id + ': derived eligibility must follow the stored approval_state');
  }
}

// 3. Transition table, positive rehearsals: every decision from every
// state that may legally receive it.
let transitions = 0;
for (const c of fixture.transition_cases) {
  const result = decide(c.version, c.decision, c.lineage ?? null);
  if (!result.ok) fail((c.name || 'transition case') + ': unexpected refusal ' + result.refusal);
  if (result.state !== c.expected.state) {
    fail((c.name || 'transition case') + ': expected state ' + c.expected.state + ', got ' + result.state);
  }
  if ('authorized_attempt' in c.expected && result.authorized_attempt !== c.expected.authorized_attempt) {
    fail((c.name || 'transition case') + ': expected authorized attempt ' + c.expected.authorized_attempt
      + ', got ' + result.authorized_attempt);
  }
  transitions += 1;
}
const seenStates = new Set(fixture.transition_cases.map((c) => c.version.approval_state));
if (!['draft', 'qa_failed', 'rejected', 'approved'].every((s) => seenStates.has(s))) {
  fail('transition cases must cover regenerate from every openable stored state');
}
// An approved version stays eligible while a regeneration is in flight;
// a revoked one is not.
if (!outreachEligible({ approval_state: 'approved', qa_result: 'pass' })) fail('an approved version must be eligible');
if (outreachEligible({ approval_state: 'revoked', qa_result: 'pass' })) fail('a revoked version must not be eligible');

// 4. Retry cap and budget, cap binding before budget.
let retries = 0;
for (const c of fixture.retry_cases) {
  const result = authorizeRegeneration({ attempts: c.attempts, spent_micro_usd: c.spent_micro_usd });
  if (c.expected.decision === 'authorize') {
    if (!result.ok) fail((c.name || 'retry case') + ': unexpected refusal ' + result.refusal);
    if (result.next_attempt !== c.expected.next_attempt) {
      fail((c.name || 'retry case') + ': expected attempt ' + c.expected.next_attempt + ', got ' + result.next_attempt);
    }
  } else {
    if (result.ok || result.refusal !== c.expected.reason) {
      fail((c.name || 'retry case') + ': expected refusal ' + c.expected.reason
        + ', got ' + (result.ok ? 'an authorization' : result.refusal));
    }
  }
  retries += 1;
}

// 5. Outreach eligibility derivation (§4): approved + QA pass only.
let eligibilityRows = 0;
for (const c of fixture.eligibility_cases) {
  const derived = outreachEligible({ approval_state: c.approval_state, qa_result: c.qa_result });
  if (derived !== c.expected_eligible) {
    fail((c.name || 'eligibility case') + ': expected eligible=' + c.expected_eligible + ', got ' + derived);
  }
  eligibilityRows += 1;
}

// 6. Fail-closed refusal rehearsals: every refusal code fires on a shape
// that carries only the mistake being rehearsed.
let refusals = 0;
const firedCodes = new Set();
for (const c of fixture.refusal_cases) {
  const result = decide(c.version, c.decision, c.lineage ?? null);
  if (result.ok) fail((c.name || 'refusal case') + ': expected refusal ' + c.expected_refusal + ', got a decision');
  if (result.refusal !== c.expected_refusal) {
    fail((c.name || 'refusal case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
  }
  if (!REFUSAL_CODES.includes(result.refusal)) fail((c.name || 'refusal case') + ': uncontracted refusal code ' + result.refusal);
  firedCodes.add(result.refusal);
  refusals += 1;
}
// Every frozen refusal code is rehearsed; an unrehearsed code is dead
// vocabulary the contract must not carry.
const unfired = REFUSAL_CODES.filter((code) => !firedCodes.has(code));
if (unfired.length > 0) fail('refusal codes never rehearsed: ' + unfired.join(', '));
if (!NON_HUMAN_REVIEWERS.includes('agent') || !NON_HUMAN_REVIEWERS.includes('automation')) {
  fail('NON_HUMAN_REVIEWERS must at minimum refuse agent/automation reviewers');
}

console.log('PASS: ' + fixture.decision_log.length + ' frozen decision(s) replayed onto the stored artifact versions ('
  + approved + ' approved, ' + regenerated + ' regenerated), ' + transitions + ' transition(s) rehearsed, '
  + retries + ' retry case(s) within cap ' + MAX_ATTEMPTS_PER_LEAD + ' and budget '
  + (BUDGET_MICRO_USD_PER_LEAD / 1000000).toFixed(2) + ' USD, ' + eligibilityRows
  + ' eligibility row(s) derived (approved + QA pass only), ' + refusals + ' fail-closed refusal(s) across all '
  + REFUSAL_CODES.length + ' codes; no agent, automation or uncontracted decision can approve, and rejected output cannot be contacted');
