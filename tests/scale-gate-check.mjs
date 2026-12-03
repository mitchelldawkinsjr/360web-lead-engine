import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCALE_GATE_RULES_VERSION,
  PILOT_ID_PATTERN,
  PUBLIC_CLAIM_ID_PATTERN,
  SCALE_GATE_EVIDENCE_FIELDS,
  RESULTS_REVIEW_FIELDS,
  CPA_REVIEW_FIELDS,
  SUPPORT_REVIEW_FIELDS,
  PRIVACY_REVIEW_FIELDS,
  PRIVACY_CHECK_FIELDS,
  PRIVACY_BLOCKER_FIELDS,
  LO_ACCEPTANCE_FIELDS,
  LO_FEATURE_FIELDS,
  PUBLIC_CLAIM_FIELDS,
  FUNNEL_STAGES,
  MEASUREMENT_KINDS,
  CPA_BASES,
  OWNER_DECISIONS,
  PRIVACY_CHECK_KINDS,
  PRIVACY_CHECK_OUTCOMES,
  LO_FEATURE_STATUSES,
  READINESS_PHRASES,
  REFUSAL_CODES,
  recordPilotResultsReview,
  recordCostPerAcquisitionReview,
  recordSupportBurdenReview,
  recordPrivacyComplianceReview,
  recordLoAcceptanceReview,
  recordPublicClaim,
  checkPublicClaim,
  evaluateScaleGate
} from '../src/scale-gate/scale-gate-rules.mjs';

// Freezes the scale-up gate contract
// (docs/contracts/SCALE-UP-GATE.md) against its fictional fixture,
// tests/fixtures/scale-gate/scale-gate.json. The rules live in
// src/scale-gate/scale-gate-rules.mjs (pure, offline, and — per the
// workstream's own independence rule — importing nothing at all,
// not even the sibling contracts' modules: the funnel, cost
// reporting, pilot and orders workstreams own the machinery whose
// frozen outputs this gate reads, and the gate consumes their
// numbers as plain evidence records, never re-derives them and never
// imports their code) so the contract cannot drift from its
// enforcement. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data)
//      and grounds the fixture in the one thing it cross-reads: the
//      harbor light family's own workspace id, from the frozen
//      orders fixture,
//   2. verifies the frozen vocabulary: the epic's own ten funnel
//      stages and three CPA bases, the four privacy check kinds that
//      map onto invariants the landed contracts already own, the
//      observed/estimate distinction, the closed owner-decision and
//      L&O feature status vocabularies, the five production-readiness
//      phrases, and the whole refusal list — scope tie, name
//      normalization and timezone-carrying instants included,
//   3. verifies the module's export surface: exactly the frozen
//      names, zero import lines, and no publish-, launch-, deploy-,
//      approve- or transport-shaped export at all — the module
//      structurally can hold a gate and can never approve one,
//   4. replays the five review record tables, the gate table and the
//      public claims table and requires every verdict to reproduce
//      exactly — including the gate's aggregate refusal lists, in
//      review order, so no blocker hides behind the first refusal,
//   5. requires every frozen refusal code, every funnel stage, every
//      CPA basis, every privacy check kind and outcome, both L&O
//      statuses, both owner decisions, both measurement kinds and
//      every readiness phrase to be rehearsed, so no dead
//      vocabulary can accrete,
//   6. replays every table a second time and requires byte-identical
//      output.
// A fixture change fails the pin until it is updated deliberately
// with the full diff in the pull request (AGENTS.md freeze policy;
// never re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal over invented numbers. A green run
// says nothing about a live pilot, a real owner review, a live L&O
// acceptance or any public claim: the scale-up decision itself is the
// owner's act (G7/G8 in the lifecycle and review gates), and an
// agent may prepare this evidence and never approve it. The module
// answers hold on incomplete evidence; its proceed is only ever the
// observation that the evidence is complete — never an approval, and
// never the owner's decision.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'scale-gate', 'scale-gate.json');
const ordersPath = path.join(root, 'tests', 'fixtures', 'orders', 'orders.json');
const modulePath = path.join(root, 'src', 'scale-gate', 'scale-gate-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '42507fce934237b294207dedfc32cc2f6ec21e77f11630e687efc329172b6364';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
if (fixture.schema_version !== 1 || fixture.kind !== 'scale-gate-fixture') {
  fail('the fixture must carry its own schema_version 1 and scale-gate-fixture kind');
}

// 1. Grounding: the one cross-read is the harbor light family's own
// workspace id, from the frozen orders fixture — one fictional
// workspace family, no module of any sibling workstream imported.
const ordersFixture = JSON.parse(fs.readFileSync(ordersPath, 'utf8'));
if (fixture.workspace_id !== ordersFixture.workspace_id) {
  fail('the fixture must stay in the orders fixture\'s own fictional workspace: '
    + fixture.workspace_id + ' vs ' + ordersFixture.workspace_id);
}
const canonical = fixture.canonical;
const twins = fixture.twins;

// 2. Frozen contract constants (SCALE-UP-GATE §1–§7).
if (SCALE_GATE_RULES_VERSION !== 1) fail('scale-gate-rules SCALE_GATE_RULES_VERSION drifted from the contract revision');
if (String(PILOT_ID_PATTERN) !== String(/^pilot_[0-9a-f]{20}$/)) {
  fail('PILOT_ID_PATTERN drifted from the frozen id pattern');
}
if (String(PUBLIC_CLAIM_ID_PATTERN) !== String(/^clm_[0-9a-f]{20}$/)) {
  fail('PUBLIC_CLAIM_ID_PATTERN drifted from the frozen id pattern');
}
if (JSON.stringify(SCALE_GATE_EVIDENCE_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'prepared_by', 'prepared_at',
  'results_review', 'cpa_review', 'support_review', 'privacy_review', 'lo_acceptance_review'
])) fail('SCALE_GATE_EVIDENCE_FIELDS drifted from the frozen envelope allowlist');
if (JSON.stringify(RESULTS_REVIEW_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'measurement_kind', 'measured',
  'failures_recorded', 'interviews_recorded',
  'owner_decision', 'reviewed_by', 'reviewed_at'
])) fail('RESULTS_REVIEW_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(CPA_REVIEW_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'measurement_kind', 'basis',
  'spend_usd_cents', 'acquisitions', 'cpa_usd_cents',
  'owner_decision', 'reviewed_by', 'reviewed_at'
])) fail('CPA_REVIEW_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(SUPPORT_REVIEW_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'measurement_kind',
  'support_minutes_total', 'support_requests_total', 'open_unresolved',
  'owner_decision', 'reviewed_by', 'reviewed_at'
])) fail('SUPPORT_REVIEW_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(PRIVACY_REVIEW_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'pilot_id', 'checks', 'unresolved_blockers',
  'owner_decision', 'reviewed_by', 'reviewed_at'
])) fail('PRIVACY_REVIEW_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(PRIVACY_CHECK_FIELDS) !== JSON.stringify(['check', 'outcome'])) {
  fail('PRIVACY_CHECK_FIELDS drifted from the frozen check allowlist');
}
if (JSON.stringify(PRIVACY_BLOCKER_FIELDS) !== JSON.stringify(['description'])) {
  fail('PRIVACY_BLOCKER_FIELDS drifted from the frozen blocker allowlist');
}
if (JSON.stringify(LO_ACCEPTANCE_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'acceptor', 'accepted_at', 'features'
])) fail('LO_ACCEPTANCE_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(LO_FEATURE_FIELDS) !== JSON.stringify(['feature', 'status', 'implementer'])) {
  fail('LO_FEATURE_FIELDS drifted from the frozen feature allowlist');
}
if (JSON.stringify(PUBLIC_CLAIM_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'claim_id', 'text', 'features'
])) fail('PUBLIC_CLAIM_FIELDS drifted from the frozen claim allowlist');
// The ten stages are the epic's own dashboard-funnel words, the last a
// parallel branch not required for publication.
if (JSON.stringify(FUNNEL_STAGES) !== JSON.stringify([
  'discovered', 'qualified', 'generated', 'approved', 'contacted',
  'engaged', 'claimed', 'imported', 'published', 'paid_assistance'
])) fail('FUNNEL_STAGES drifted from the epic\'s own ten funnel stages');
// The three bases are the epic's own three words: cost per
// generated/qualified/paid lead.
if (JSON.stringify(CPA_BASES) !== JSON.stringify(['generated', 'qualified', 'paid'])) {
  fail('CPA_BASES drifted from the epic\'s own three cost-per-lead bases');
}
if (JSON.stringify(MEASUREMENT_KINDS) !== JSON.stringify(['observed', 'estimate'])) {
  fail('MEASUREMENT_KINDS drifted from the frozen observed/estimate distinction');
}
if (JSON.stringify(OWNER_DECISIONS) !== JSON.stringify(['accept', 'reject'])) {
  fail('OWNER_DECISIONS drifted from the frozen decision vocabulary');
}
if (JSON.stringify(PRIVACY_CHECK_KINDS) !== JSON.stringify([
  'contact_boundary', 'opt_out_suppression', 'activity_notice_minimization', 'artifact_minimization'
])) fail('PRIVACY_CHECK_KINDS drifted from the frozen four check kinds');
if (JSON.stringify(PRIVACY_CHECK_OUTCOMES) !== JSON.stringify(['pass', 'fail'])) {
  fail('PRIVACY_CHECK_OUTCOMES drifted from the frozen outcome vocabulary');
}
if (JSON.stringify(LO_FEATURE_STATUSES) !== JSON.stringify(['accepted', 'not_accepted'])) {
  fail('LO_FEATURE_STATUSES drifted from the frozen status vocabulary');
}
if (JSON.stringify(READINESS_PHRASES) !== JSON.stringify([
  'production ready', 'production-ready', 'generally available', 'generally-available', 'fully operational'
])) fail('READINESS_PHRASES drifted from the frozen production-readiness vocabulary');
if (JSON.stringify([...REFUSAL_CODES].sort()) !== JSON.stringify([
  'claim_feature_unknown', 'claim_malformed', 'claim_overstates_feature', 'claim_unscoped_readiness',
  'cpa_are_estimates', 'cpa_basis_mismatch', 'cpa_basis_unknown', 'cpa_mismatch', 'cpa_not_accepted',
  'cpa_review_malformed', 'cpa_undefined',
  'lo_acceptance_malformed', 'lo_acceptance_not_independent', 'lo_feature_unaccepted',
  'privacy_blocker_unresolved', 'privacy_check_failed', 'privacy_check_missing', 'privacy_check_unknown',
  'privacy_not_accepted', 'privacy_review_malformed',
  'results_are_estimates', 'results_not_accepted', 'results_review_malformed',
  'review_before_evidence', 'review_scope_mismatch', 'scale_gate_malformed', 'scale_gate_overprivileged',
  'self_approval', 'support_are_estimates', 'support_not_accepted', 'support_review_malformed'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// 3. Module surface: pure, offline, independent, and structurally
// unable to open a gate — it can only hold one. Zero import lines
// (the workstream's own rule: no sibling module imports at all), the
// exact frozen exports, and no publish-, launch-, deploy-,
// approve- or transport-shaped export anywhere.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^\n]*?from\s'[^']*';/g),
  (m) => m[0].trim());
if (importLines.length !== 0) {
  fail('the rules module must import nothing at all: the funnel, cost reporting, pilot and orders workstreams own the machinery whose frozen outputs this gate reads — the gate consumes evidence records, never their code');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'checkPublicClaim', 'evaluateScaleGate', 'recordCostPerAcquisitionReview',
  'recordLoAcceptanceReview', 'recordPilotResultsReview', 'recordPrivacyComplianceReview',
  'recordPublicClaim', 'recordSupportBurdenReview'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'CPA_BASES', 'CPA_REVIEW_FIELDS', 'FUNNEL_STAGES', 'LO_ACCEPTANCE_FIELDS',
  'LO_FEATURE_FIELDS', 'LO_FEATURE_STATUSES', 'MEASUREMENT_KINDS', 'OWNER_DECISIONS',
  'PILOT_ID_PATTERN', 'PRIVACY_BLOCKER_FIELDS', 'PRIVACY_CHECK_FIELDS', 'PRIVACY_CHECK_KINDS',
  'PRIVACY_CHECK_OUTCOMES', 'PRIVACY_REVIEW_FIELDS', 'PUBLIC_CLAIM_FIELDS',
  'PUBLIC_CLAIM_ID_PATTERN', 'READINESS_PHRASES', 'REFUSAL_CODES', 'RESULTS_REVIEW_FIELDS',
  'SCALE_GATE_EVIDENCE_FIELDS', 'SCALE_GATE_RULES_VERSION', 'SUPPORT_REVIEW_FIELDS'
])) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of [...exportedFunctions, ...exportedConstants]) {
  if (/\b(fetch|send|post|deliver|notify|publish|launch|deploy|promote|approve|open)\b/i.test(name)) {
    fail('no publish-, launch-, deploy- or approval-shaped export may exist in the module surface: ' + name);
  }
}

// 4. The canonical story passes its own rules, end to end on one
// clock: the agent prepared the evidence at 10:00, the independent
// reviewer had accepted the L&O features at 09:15, the owner reviewed
// the four owner reviews between 11:00 and 11:15, and the envelope's
// inline review records are exactly the standalone canonical records
// (a drift guard: the envelope cannot disagree with the tables).
const stableStringify = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
};
const driftPairs = [
  ['results_review', 'results_review'],
  ['cpa_review', 'cpa_review'],
  ['support_review', 'support_review'],
  ['privacy_review', 'privacy_review'],
  ['lo_acceptance_review', 'lo_acceptance']
];
for (const [envelopeKey, canonicalKey] of driftPairs) {
  if (stableStringify(canonical.evidence[envelopeKey]) !== stableStringify(canonical[canonicalKey])) {
    fail('the canonical envelope\'s ' + envelopeKey + ' drifted from the standalone canonical record');
  }
}
const canonicalVerdict = evaluateScaleGate(canonical.evidence);
if (!canonicalVerdict.ok) {
  fail('the canonical evidence refuses its own gate: ' + canonicalVerdict.refusals.join(', '));
}
if (canonicalVerdict.decision !== 'proceed') fail('the canonical gate decision must be proceed');
if (stableStringify(canonicalVerdict.gate) !== stableStringify(canonical.expected_gate)) {
  fail('the canonical gate summary must reproduce the fixture\'s own frozen gate:\n'
    + '  produced: ' + stableStringify(canonicalVerdict.gate) + '\n'
    + '  expected: ' + stableStringify(canonical.expected_gate));
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const resolveReview = (value, defaultKey) => {
  if (typeof value !== 'string') return value;
  if (value === 'canonical') {
    if (!(defaultKey in canonical)) fail('no canonical default record: ' + defaultKey);
    return canonical[defaultKey];
  }
  const record = canonical[value] ?? twins[value];
  if (!record) fail('unknown record reference: ' + value);
  return record;
};
const resolveEvidence = (value) => {
  if (value === 'canonical') return canonical.evidence;
  const evidence = twins[value];
  if (!evidence) fail('unknown evidence reference: ' + value);
  return evidence;
};
const resolveGate = (value) => {
  if (typeof value !== 'string') return value;
  if (value === 'canonical') return canonical.expected_gate;
  fail('unknown expected_gate reference: ' + value);
};
// §7's readiness phrases match normalized copy — NFKC, then runs of
// whitespace and Unicode dashes collapsed to one space — so the
// rehearsal credits the phrase a claim actually asserts, never just
// its raw-byte spelling (the module's own rule, mirrored here).
const normalizeClaimCopy = (value) => (typeof value === 'string'
  ? value.normalize('NFKC').toLowerCase().replace(/[\s\p{Pd}]+/gu, ' ')
  : value);
const resolveAcceptance = (value) => {
  if (value === 'canonical') return canonical.lo_acceptance;
  const acceptance = twins[value];
  if (!acceptance) fail('unknown acceptance reference: ' + value);
  return acceptance;
};
const firedRefusals = new Set();
const okResultsStages = new Set();
const okCpaBases = new Set();
const okPrivacyKinds = new Set();
const okPrivacyOutcomes = new Set();
const okLoStatuses = new Set();
const okOwnerDecisions = new Set();
const okMeasurementKinds = new Set();
const refusedMeasurementKinds = new Set();
const seenReadinessPhrases = new Set();
const requireMarked = (c, tableName) => {
  if (c.seed_story !== true && c.hypothetical !== true) {
    fail((tableName || 'case') + ' must be marked seed_story or hypothetical: ' + (c.name || '(unnamed)'));
  }
  if (typeof c.note !== 'string' || !c.note) {
    fail((tableName || 'case') + ' must carry a note: ' + (c.name || '(unnamed)'));
  }
};
const expectRefusal = (verdict, c, tableName) => {
  if (verdict.ok) fail((c.name || tableName) + ': expected refusal ' + c.expected_refusal + ', got a pass');
  if (verdict.refusal !== c.expected_refusal) {
    fail((c.name || tableName) + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
  }
  if (!REFUSAL_CODES.includes(verdict.refusal)) {
    fail((c.name || tableName) + ': uncontracted refusal code ' + verdict.refusal);
  }
  firedRefusals.add(verdict.refusal);
};
const recordKindOf = (record) => (record && typeof record === 'object' ? record.measurement_kind : undefined);

const runResultsCase = (c) => {
  requireMarked(c, 'results review case');
  const record = resolveReview(c.record, 'results_review');
  return { verdict: recordPilotResultsReview(record), record };
};
const runCpaCase = (c) => {
  requireMarked(c, 'cpa review case');
  const record = resolveReview(c.record, 'cpa_review');
  return { verdict: recordCostPerAcquisitionReview(record), record };
};
const runSupportCase = (c) => {
  requireMarked(c, 'support review case');
  const record = resolveReview(c.record, 'support_review');
  return { verdict: recordSupportBurdenReview(record), record };
};
const runPrivacyCase = (c) => {
  requireMarked(c, 'privacy review case');
  const record = resolveReview(c.record, 'privacy_review');
  return { verdict: recordPrivacyComplianceReview(record), record };
};
const runLoCase = (c) => {
  requireMarked(c, 'lo acceptance case');
  const record = resolveReview(c.record, 'lo_acceptance');
  return { verdict: recordLoAcceptanceReview(record), record };
};
const runGateCase = (c) => {
  requireMarked(c, 'gate case');
  const evidence = c.evidence
    ? resolveEvidence(c.evidence)
    : {
        ...canonical.evidence,
        results_review: resolveReview(c.reviews.results, 'results_review'),
        cpa_review: resolveReview(c.reviews.cpa, 'cpa_review'),
        support_review: resolveReview(c.reviews.support, 'support_review'),
        privacy_review: resolveReview(c.reviews.privacy, 'privacy_review'),
        lo_acceptance_review: resolveReview(c.reviews.lo_acceptance, 'lo_acceptance')
      };
  return { verdict: evaluateScaleGate(evidence), evidence };
};
const runClaimCase = (c) => {
  requireMarked(c, 'claim case');
  const acceptance = resolveAcceptance(c.acceptance);
  const normalizedText = normalizeClaimCopy(c.claim.text);
  for (const phrase of READINESS_PHRASES) {
    if (normalizedText.includes(normalizeClaimCopy(phrase))) seenReadinessPhrases.add(phrase);
  }
  return { verdict: checkPublicClaim(c.claim, acceptance), claim: c.claim };
};

const tables = [
  [fixture.results_review_cases, runResultsCase, 'results review'],
  [fixture.cpa_review_cases, runCpaCase, 'cpa review'],
  [fixture.support_review_cases, runSupportCase, 'support review'],
  [fixture.privacy_review_cases, runPrivacyCase, 'privacy review'],
  [fixture.lo_acceptance_cases, runLoCase, 'lo acceptance'],
  [fixture.gate_cases, runGateCase, 'gate'],
  [fixture.claim_cases, runClaimCase, 'claim']
];

const outputs = [];
const okCounts = {};
for (const [cases, run, label] of tables) {
  okCounts[label] = 0;
  for (const c of cases) {
    const outcome = run(c);
    const verdict = outcome.verdict ?? outcome;
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      okCounts[label] += 1;
      if (outcome.record !== undefined) {
        if (stableStringify(verdict.record) !== stableStringify(outcome.record)) {
          fail((c.name || label + ' case') + ': record mismatch — the validator must return the record unchanged');
        }
        const kind = recordKindOf(outcome.record);
        if (kind !== undefined) okMeasurementKinds.add(kind);
        if (label === 'results review') {
          for (const stage of FUNNEL_STAGES) okResultsStages.add(stage);
          okOwnerDecisions.add(outcome.record.owner_decision);
        }
        if (label === 'cpa review') {
          okCpaBases.add(outcome.record.basis);
          okOwnerDecisions.add(outcome.record.owner_decision);
        }
        if (label === 'support review') {
          okOwnerDecisions.add(outcome.record.owner_decision);
        }
        if (label === 'privacy review') {
          for (const check of outcome.record.checks) {
            okPrivacyKinds.add(check.check);
            okPrivacyOutcomes.add(check.outcome);
          }
          okOwnerDecisions.add(outcome.record.owner_decision);
        }
        if (label === 'lo acceptance') {
          for (const feature of outcome.record.features) okLoStatuses.add(feature.status);
        }
      }
      if (outcome.claim !== undefined
        && stableStringify(verdict.claim) !== stableStringify(outcome.claim)) {
        fail((c.name || 'claim case') + ': claim mismatch — the screen must return the claim unchanged');
      }
      if (label === 'gate') {
        if (verdict.decision !== 'proceed') {
          fail((c.name || 'gate case') + ': an ok gate must answer proceed');
        }
        const expectedGate = resolveGate(c.expected_gate);
        if (stableStringify(verdict.gate) !== stableStringify(expectedGate)) {
          fail((c.name || 'gate case') + ': gate summary mismatch:\n'
            + '  produced: ' + stableStringify(verdict.gate) + '\n'
            + '  expected: ' + stableStringify(expectedGate));
        }
        okCpaBases.add(outcome.evidence.cpa_review.basis);
        for (const check of outcome.evidence.privacy_review.checks) okPrivacyKinds.add(check.check);
        for (const stage of FUNNEL_STAGES) okResultsStages.add(stage);
      }
    } else if (label === 'gate') {
      if (verdict.ok) fail((c.name || 'gate case') + ': expected hold, got a proceed');
      if (verdict.decision !== 'hold') {
        fail((c.name || 'gate case') + ': a refusing gate must answer hold');
      }
      if (JSON.stringify(verdict.refusals) !== JSON.stringify(c.expected_refusals)) {
        fail((c.name || 'gate case') + ': refusal list mismatch:\n'
          + '  produced: ' + JSON.stringify(verdict.refusals) + '\n'
          + '  expected: ' + JSON.stringify(c.expected_refusals));
      }
      for (const code of verdict.refusals) {
        if (!REFUSAL_CODES.includes(code)) {
          fail((c.name || 'gate case') + ': uncontracted refusal code ' + code);
        }
        firedRefusals.add(code);
      }
      if (outcome.record !== undefined) {
        const kind = recordKindOf(outcome.record);
        if (kind !== undefined) refusedMeasurementKinds.add(kind);
      }
    } else {
      expectRefusal(verdict, c, label + ' case');
      if (outcome.record !== undefined) {
        const kind = recordKindOf(outcome.record);
        if (kind !== undefined) refusedMeasurementKinds.add(kind);
      }
    }
    outputs.push(stableStringify(verdict));
  }
}

// 5. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run] of tables) {
  for (const c of cases) {
    const outcome = run(c);
    secondPass.push(stableStringify(outcome.verdict ?? outcome));
  }
}
for (let index = 0; index < outputs.length; index += 1) {
  if (outputs[index] !== secondPass[index]) {
    fail('case ' + index + ' is not replay-stable across two identical passes');
  }
}

// 6. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary
// the contract must not carry.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unseenStages = FUNNEL_STAGES.filter((stage) => !okResultsStages.has(stage));
if (unseenStages.length > 0) fail('funnel stages never carried in an ok results review: ' + unseenStages.join(', '));
const unseenBases = CPA_BASES.filter((basis) => !okCpaBases.has(basis));
if (unseenBases.length > 0) fail('CPA bases never measured in an ok case: ' + unseenBases.join(', '));
const unseenPrivacyKinds = PRIVACY_CHECK_KINDS.filter((kind) => !okPrivacyKinds.has(kind));
if (unseenPrivacyKinds.length > 0) fail('privacy check kinds never carried in an ok case: ' + unseenPrivacyKinds.join(', '));
const unseenOutcomes = PRIVACY_CHECK_OUTCOMES.filter((outcome) => !okPrivacyOutcomes.has(outcome));
if (unseenOutcomes.length > 0) fail('privacy outcomes never shown in an ok case: ' + unseenOutcomes.join(', '));
const unseenLoStatuses = LO_FEATURE_STATUSES.filter((status) => !okLoStatuses.has(status));
if (unseenLoStatuses.length > 0) fail('L&O feature statuses never shown in an ok case: ' + unseenLoStatuses.join(', '));
const unseenDecisions = OWNER_DECISIONS.filter((decision) => !okOwnerDecisions.has(decision));
if (unseenDecisions.length > 0) fail('owner decisions never shown in an ok case: ' + unseenDecisions.join(', '));
if (!okMeasurementKinds.has('observed')) fail('the observed measurement kind must be shown in an ok case');
if (!refusedMeasurementKinds.has('estimate')) fail('the estimate measurement kind must be exercised in a refusal');
const unspokenPhrases = READINESS_PHRASES.filter((phrase) => !seenReadinessPhrases.has(phrase));
if (unspokenPhrases.length > 0) fail('production-readiness phrases never exercised in a claim case: ' + unspokenPhrases.join(', '));

console.log('PASS: ' + okCounts['results review'] + ' results review(s) recorded, observed over all ten of the epic\'s own funnel stages with failures and interviews carried ('
  + (fixture.results_review_cases.length - okCounts['results review']) + ' refused — estimates, missing stages, negative and fractional cohorts, invented decisions, unreadable and timezone-less instants included), '
  + okCounts['cpa review'] + ' cost-per-acquisition review(s) measured on the epic\'s own generated, qualified and paid bases, the CPA computed from the record\'s own spend and acquisitions ('
  + (fixture.cpa_review_cases.length - okCounts['cpa review']) + ' refused — typed-in CPAs, CPAs asserted over zero acquisitions, invented bases, estimates and negative spend included), '
  + okCounts['support review'] + ' support burden review(s) with minutes, requests and the open unresolved tail observed ('
  + (fixture.support_review_cases.length - okCounts['support review']) + ' refused — estimates and impossible totals included), '
  + okCounts['privacy review'] + ' privacy/compliance review(s) over the four frozen check kinds with failed checks and named blockers rehearsed as honest records the gate holds on ('
  + (fixture.privacy_review_cases.length - okCounts['privacy review']) + ' refused — unknown kinds and outcomes, duplicate kinds, empty postures and wordless blockers included), '
  + okCounts['lo acceptance'] + ' L&O acceptance record(s) with the epic\'s own pending feature honestly not_accepted ('
  + (fixture.lo_acceptance_cases.length - okCounts['lo acceptance']) + ' refused — empty acceptances, duplicate rows, invented statuses, unreadable instants and missing workspace scope included), '
  + okCounts['gate'] + ' evidence envelope(s) answering proceed with the canonical gate reproduced exactly ('
  + (fixture.gate_cases.length - okCounts['gate']) + ' holding — the estimate in every review\'s own refusal code, the rejected owner decision, the self-approved evidence plainly and re-spelled, the backdated review, the undefined CPA, the basis tie, the review recorded in another workspace and the CPA measured on another pilot, the unwaivable failed check, the missing kind, the named blocker, the pending feature, both non-independent acceptors through the one name normalizer, the shapeless and the overprivileged envelope, and three blockers aggregated in one refusal list included), '
  + okCounts['claim'] + ' public claim(s) screened against the acceptance records with every readiness phrase exercised ('
  + (fixture.claim_cases.length - okCounts['claim']) + ' refused — the pending feature overstated by declaration and by text mention, readiness leaning on a non-independent acceptance, readiness dodged with a double space, a line wrap and a non-breaking hyphen, readiness about a feature no acceptance record carries, the blanket claim over a pending sibling, and shapeless claims and acceptances included), all '
  + REFUSAL_CODES.length + ' refusal codes, all ' + FUNNEL_STAGES.length + ' funnel stages, all ' + CPA_BASES.length
  + ' CPA bases, all ' + PRIVACY_CHECK_KINDS.length + ' privacy check kinds with both outcomes, both L&O statuses, both owner decisions and both measurement kinds rehearsed across 2 identical passes; the module surface imports nothing at all — it answers hold on incomplete evidence, and its proceed is only ever the evidence being complete, never an approval');
