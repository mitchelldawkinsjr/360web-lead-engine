import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OUTREACH_RULES_VERSION,
  DECEPTIVE_SUBJECT_PREFIXES,
  DRAFT_RECORD_FIELDS,
  DRAFT_STATUSES,
  EMAIL_PATTERN,
  LIVE_DRAFT_STATUSES,
  OPT_OUT_MARKER,
  POSTAL_PLACEHOLDER,
  REFUSAL_CODES,
  approveOutreachDraft,
  checkApprovedDraftPreserved,
  checkOutreachDraftRecord,
  checkPreparationBatch,
  prepareOutreachDraft,
  supersedeOutreachDraft
} from '../src/outreach/outreach-rules.mjs';

// Freezes the outreach drafts and compliance contract
// (docs/contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md) against its
// fictional fixture, tests/fixtures/outreach/outreach-drafts.json.
// The rules live in src/outreach/outreach-rules.mjs (pure, offline,
// import-free) so the contract cannot drift from its enforcement —
// the role src/notifications/notification-rules.mjs plays for the
// fourth M3 bullet. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the draft story —
//      the approved draft, its preparation and G4 instants, and its
//      reply_opt_out row — is the lead query fixture's own frozen
//      seed story, and the clean-lead cases use that seed's own
//      front porch bakery row (eligible, unsuppressed, never
//      drafted); the V1 one-draft guard, postal-placeholder
//      refusal, unsubscribe line, example.* channel refusal and
//      duplicate-draft guard are asserted against the shipped
//      workflows/03-gmail-draft.json itself; every scenario entry is
//      marked seed_story or hypothetical,
//   3. replays the preparation table and requires every verdict to
//      reproduce exactly — suppression refuses fail-closed before
//      the one-draft guard and every compliance judgment, and each
//      suppressed case proves the precedence by re-running without
//      its rows — and every ok preparation twice, byte-identical,
//   4. rehearses G4 (approval re-reads suppression; only a prepared
//      draft approves; the seed's own G4 record is reproduced from
//      the story's prepared form), preservation (any tampered
//      approved draft refuses — the words the human approved are
//      the words that exist), supersession (append-only, G4 record
//      retained), the batch table (two leads or one lead twice
//      refuse — no automated bulk send) and the record table,
//   5. verifies the module's export surface: exactly the frozen
//      names, no import statement, and no send-shaped function at
//      all — the module structurally cannot send,
//   6. requires every frozen refusal code, status and deceptive
//      subject prefix to be rehearsed, so no dead vocabulary can
//      accrete.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// Gmail account, a delivered draft, a real operator, or a live store;
// per-deploy evidence is G7's job. A green run sends nothing — the
// module has no send path, and a human remains the only sender there
// is (G4, ADR 0004).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'outreach', 'outreach-drafts.json');
const seedPath = path.join(root, 'tests', 'fixtures', 'lead-query', 'seed.sql');
const workflowPath = path.join(root, 'workflows', '03-gmail-draft.json');
const modulePath = path.join(root, 'src', 'outreach', 'outreach-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '6dff920e3e2fec3a49f5e1d7be96ed3c4765afaf7212c051258dfa52c6293c7d';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (OUTREACH-DRAFTS-AND-COMPLIANCE §1–§6).
if (OUTREACH_RULES_VERSION !== 1) fail('outreach-rules OUTREACH_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(DRAFT_STATUSES) !== JSON.stringify(['prepared', 'approved', 'superseded'])) {
  fail('DRAFT_STATUSES drifted from the frozen status vocabulary');
}
if (JSON.stringify(LIVE_DRAFT_STATUSES) !== JSON.stringify(['prepared', 'approved'])) {
  fail('LIVE_DRAFT_STATUSES drifted from the frozen liveness vocabulary');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'draft_record_malformed', 'draft_record_overprivileged',
  'suppressed_no_draft', 'lead_already_drafted',
  'recipient_channel_unverified', 'sender_inaccurate', 'sender_deceptive',
  'subject_deceptive', 'subject_inaccurate', 'postal_address_invalid',
  'opt_out_missing', 'draft_not_prepared', 'draft_not_live',
  'approved_draft_immutable', 'bulk_send_forbidden'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');
if (JSON.stringify(DRAFT_RECORD_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'draft_id', 'workspace_id', 'lead_ref',
  'recipient_email', 'subject', 'body', 'sender_business', 'status',
  'prepared_at', 'approved_at', 'approved_by'
])) fail('DRAFT_RECORD_FIELDS drifted from the frozen record allowlist');
if (POSTAL_PLACEHOLDER !== '[INSERT VALID BUSINESS POSTAL ADDRESS]') {
  fail('POSTAL_PLACEHOLDER drifted from the preserved V1 marker');
}
if (OPT_OUT_MARKER !== 'unsubscribe') fail('OPT_OUT_MARKER drifted from the preserved V1 line');
if (JSON.stringify(DECEPTIVE_SUBJECT_PREFIXES) !== JSON.stringify(['re:', 'fwd:', 'fw:'])) {
  fail('DECEPTIVE_SUBJECT_PREFIXES drifted from the frozen prefix vocabulary');
}
if (String(EMAIL_PATTERN) !== String(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)) {
  fail('EMAIL_PATTERN drifted from the preserved V1 syntax check');
}

// 1. Fixture envelope. The workspace is the lead query seed's own; the
// sender identity is fictional and clearly marked as such.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'outreach-drafts-fixture') {
  fail('fixture.kind must be outreach-drafts-fixture');
}
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.sender.business_name !== 'string' || !fixture.sender.business_name
  || typeof fixture.sender.postal_address !== 'string' || !fixture.sender.postal_address) {
  fail('fixture.sender must carry a business name and a postal address');
}
if (fixture.sender.postal_address.includes(POSTAL_PLACEHOLDER)) {
  fail('the fixture sender address must never be the placeholder itself');
}

// The story: the lead query seed's own outreach story.
const story = fixture.draft_story;
if (story.seed_story !== true || typeof story.note !== 'string' || !story.note) {
  fail('the draft story must be marked seed_story with a note');
}
for (const field of ['workspace_id', 'lead_ref', 'business_name', 'city',
  'recipient_email', 'draft_id', 'subject', 'body', 'sender_business',
  'prepared_at', 'approved_by', 'approved_at']) {
  if (typeof story[field] !== 'string' || !story[field]) {
    fail('the draft story is missing ' + field);
  }
}
if (fixture.workspace_id !== story.workspace_id) {
  fail('fixture.workspace_id must be the story workspace (the seed\'s own)');
}
if (!story.record.body.includes(fixture.sender.postal_address)
  || !story.record.body.toLowerCase().includes(OPT_OUT_MARKER)) {
  fail('the story body must carry the sender postal address and the opt-out line');
}

// The story's prepared form: content, draft id and preparation instant;
// no G4 fields — approval is a human act recorded at G4.
const storyPrepared = { ...story.record };
delete storyPrepared.approved_at;
delete storyPrepared.approved_by;
storyPrepared.status = 'prepared';
if (storyPrepared.prepared_at !== story.prepared_at) {
  fail('the story record\'s preparation instant drifted from the story');
}

// 2. Seed cross-reads: the story's values are the seed's own rows.
const seedSql = fs.readFileSync(seedPath, 'utf8');
const seedLine = (contains) => seedSql.split('\n').find((line) => line.includes(contains));
const harborLeadRow = seedLine('fixture-draft-001');
if (!harborLeadRow || !harborLeadRow.includes(story.lead_ref)) {
  fail('the seed must carry the story lead row keyed by its draft id');
}
for (const value of [story.workspace_id, story.lead_ref, story.business_name,
  story.city, story.recipient_email, story.subject, 'opted_out']) {
  if (!harborLeadRow.includes(value)) {
    fail('the seed\'s lead row drifted from the story value: ' + value);
  }
}
const row = story.suppression_row;
const suppressedRow = new RegExp(
  '\\(\'' + row.workspace_id + '\', \'' + row.lead_id + '\', \'' + row.reason
  + '\', \'([^\']+)\', \'([^\']+)\', \'([^\']+)\'\\)'
).exec(seedSql);
if (!suppressedRow) {
  fail('the story suppression row must appear verbatim in the lead query seed');
}
if (suppressedRow[1] !== row.suppressed_at || suppressedRow[2] !== row.suppressed_by
  || suppressedRow[3] !== row.note) {
  fail('the story suppression row drifted from the lead query fixture\'s seed row');
}
// The G4 record and the preparation instant are the seed's own audit rows.
const approvedTransition = new RegExp(
  `'outreach_ready', 'approved', '([^']+)', '([^']+)', '([^']+)'\\)`
).exec(seedSql);
if (!approvedTransition || !approvedTransition.input.includes(story.lead_ref)) {
  fail('the seed must carry the story\'s outreach_ready → approved transition');
}
if (approvedTransition[2] !== story.approved_by || approvedTransition[3] !== story.approved_at) {
  fail('the story G4 record drifted from the seed\'s approved transition');
}
const preparedTransition = new RegExp(
  `'site_approved', 'outreach_ready', '([^']+)', '([^']+)', '([^']+)'\\)`
).exec(seedSql);
if (!preparedTransition || !preparedTransition.input.includes(story.lead_ref)) {
  fail('the seed must carry the story\'s site_approved → outreach_ready transition');
}
if (preparedTransition[3] !== story.prepared_at) {
  fail('the story preparation instant drifted from the seed\'s prepared transition');
}
// The clean lead is the seed's own: eligible, unsuppressed, never drafted.
const porchLeadRef = 'mi:front porch bakery:hastings';
const porchRow = seedLine(porchLeadRef);
if (!porchRow) fail('the seed must carry the front porch bakery lead row');
for (const value of ['Front Porch Bakery', 'hello@frontporchbakery.example.invalid', 'not_found_after_review']) {
  if (!porchRow.includes(value)) fail('the seed\'s front porch row drifted from the fixture\'s clean lead: ' + value);
}
if (porchRow.includes('fixture-draft-')) {
  fail('the seed\'s front porch lead must never have been drafted');
}
const suppressionStart = seedSql.indexOf('INSERT INTO suppression');
const suppressionBlock = seedSql.slice(suppressionStart, seedSql.indexOf(';', suppressionStart));
if (suppressionBlock.includes(porchLeadRef)) {
  fail('the seed must not suppress the front porch bakery lead — it is the clean case');
}

// 3. V1 cross-read: the preserved teeth are still in the shipped
// workflow file — draft-create only, one draft per manual execution,
// the postal placeholder refusal, the unsubscribe line, the
// example.* channel refusal, and the duplicate-draft guard.
const workflow = JSON.parse(fs.readFileSync(workflowPath, 'utf8'));
const gmailNodes = workflow.nodes.filter((node) => node.type === 'n8n-nodes-base.gmail');
if (gmailNodes.length !== 1) fail('the V1 draft workflow must keep exactly one Gmail node');
if (gmailNodes[0].name !== fixture.v1_workflow.gmail_node.name
  || gmailNodes[0].parameters.resource !== fixture.v1_workflow.gmail_node.resource
  || gmailNodes[0].parameters.operation !== fixture.v1_workflow.gmail_node.operation) {
  fail('the V1 Gmail node must stay draft-create only — never send');
}
for (const node of workflow.nodes) {
  if (node.parameters && node.parameters.operation === fixture.v1_workflow.forbidden_node_operation) {
    fail('the V1 draft workflow gained a send operation: ' + node.name);
  }
}
const eligibilityCode = workflow.nodes.find(
  (node) => node.name === fixture.v1_workflow.eligibility_node
);
if (!eligibilityCode || typeof eligibilityCode.parameters.jsCode !== 'string') {
  fail('the V1 eligibility node is missing from the shipped workflow');
}
for (const marker of fixture.v1_workflow.required_code_markers) {
  if (!eligibilityCode.parameters.jsCode.includes(marker)) {
    fail('the V1 eligibility code lost a preserved marker: ' + marker);
  }
}
const guardNode = workflow.nodes.find(
  (node) => node.name === fixture.v1_workflow.duplicate_guard_node
);
if (!guardNode || !guardNode.parameters.jsCode.includes(fixture.v1_workflow.duplicate_guard_marker)) {
  fail('the V1 duplicate-draft guard (check Gmail before retrying) must stay in the workflow');
}

// 4. Module surface: pure, offline, and structurally send-free.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
if (/(^|\n)\s*import\s/.test(moduleSource)) {
  fail('the rules module must not import anything — it stays pure and offline');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'approveOutreachDraft', 'checkApprovedDraftPreserved', 'checkOutreachDraftRecord',
  'checkPreparationBatch', 'prepareOutreachDraft', 'supersedeOutreachDraft'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'DECEPTIVE_SUBJECT_PREFIXES', 'DRAFT_RECORD_FIELDS', 'DRAFT_STATUSES',
  'EMAIL_PATTERN', 'LIVE_DRAFT_STATUSES', 'OPT_OUT_MARKER',
  'OUTREACH_RULES_VERSION', 'POSTAL_PLACEHOLDER', 'REFUSAL_CODES'
])) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of [...exportedFunctions, ...exportedConstants]) {
  if (/(^|_)(send|deliver|dispatch|smtp)/i.test(name)) {
    fail('no send-shaped export may exist in the module surface: ' + name);
  }
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const sortRecord = (record) => {
  const sorted = {};
  for (const key of Object.keys(record).sort()) sorted[key] = record[key];
  return JSON.stringify(sorted);
};
const firedRefusals = new Set();
const firedStatuses = new Set();
const firedPrefixes = new Set();
const firedDrops = [];
const requireMarked = (c, _name, tableName) => {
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

// The front porch canonical records live in the frozen live-draft
// guards: one prepared, one approved, one superseded.
const frontPorch = {};
for (const c of fixture.preparation_cases) {
  for (const draft of c.request.live_drafts ?? []) {
    if (draft && draft.lead_ref === porchLeadRef) {
      frontPorch[draft.status] = draft;
    }
  }
}
for (const status of ['prepared', 'approved', 'superseded']) {
  if (!frontPorch[status]) fail('the fixture must carry a front porch ' + status + ' record');
}
for (const status of Object.keys(frontPorch)) {
  const verdict = checkOutreachDraftRecord(frontPorch[status]);
  if (!verdict.ok) fail('the front porch ' + status + ' record refuses its own check: ' + verdict.refusal);
}

// 5. Preparation table: the ordered verdicts, suppression fail-closed
// first, with the precedence probes proving the order.
let preparationOk = 0;
const prepareOnce = (c) => {
  requireMarked(c, c.name, 'preparation case');
  const request = { ...c.request, suppression_rows: c.request.suppression_rows ?? [] };
  if (c.request.live_drafts_story === 'approved') request.live_drafts = [story.record];
  if (c.request.live_drafts_story === 'superseded') {
    request.live_drafts = [supersedeOutreachDraft(story.record).draft];
  }
  if (c.request.postal_address === undefined) request.postal_address = fixture.sender.postal_address;
  return prepareOutreachDraft(request);
};
const preparationOutputs = [];
for (const c of fixture.preparation_cases) {
  const verdict = prepareOnce(c);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'preparation case') + ': unexpected refusal ' + verdict.refusal);
    if (sortRecord(verdict.draft) !== sortRecord(c.expected_draft)) {
      fail((c.name || 'preparation case') + ': draft mismatch:\n'
        + '  produced: ' + sortRecord(verdict.draft) + '\n'
        + '  expected: ' + sortRecord(c.expected_draft));
    }
    const selfCheck = checkOutreachDraftRecord(verdict.draft);
    if (!selfCheck.ok) fail((c.name || 'preparation case') + ': produced draft refuses its own record check');
    firedStatuses.add(verdict.draft.status);
    preparationOk += 1;
  } else {
    expectRefusal(verdict, c, 'preparation case');
    firedDrops.push(c.expected_refusal);
  }
  preparationOutputs.push(verdict);
  if (typeof c.precedence_probe === 'string') {
    // The suppression row is what refused; without it the next verdict
    // in the frozen order must appear — the order is load-bearing.
    const request = { ...c.request, suppression_rows: [] };
    if (c.request.live_drafts_story === 'approved') request.live_drafts = [story.record];
    if (c.request.live_drafts_story === 'superseded') {
      request.live_drafts = [supersedeOutreachDraft(story.record).draft];
    }
    if (c.request.postal_address === undefined) request.postal_address = fixture.sender.postal_address;
    const probe = prepareOutreachDraft(request);
    if (c.precedence_probe === 'ok') {
      if (!probe.ok) {
        fail((c.name || 'preparation case') + ': the probe without suppression rows must pass, refused ' + probe.refusal);
      }
    } else if (probe.ok || probe.refusal !== c.precedence_probe) {
      fail((c.name || 'preparation case') + ': the probe without suppression rows must refuse '
        + c.precedence_probe + ', got ' + (probe.ok ? 'a pass' : probe.refusal));
    }
  }
}
// Determinism: the second pass must be byte-identical.
for (let index = 0; index < fixture.preparation_cases.length; index += 1) {
  const again = prepareOnce(fixture.preparation_cases[index]);
  const first = preparationOutputs[index];
  if (first.ok !== again.ok || first.refusal !== again.refusal) {
    fail('preparation case ' + index + ' is not replay-stable');
  }
  if (first.ok && sortRecord(first.draft) !== sortRecord(again.draft)) {
    fail('preparation case ' + index + ' produced different drafts on replay');
  }
}

// 6. Approval table: G4 records who and when, re-reads suppression, and
// only a prepared draft approves. The seed's own G4 record must be
// reproduced from the story's prepared form.
let approvalOk = 0;
for (const c of fixture.approval_cases) {
  requireMarked(c, c.name, 'approval case');
  let draft;
  if (c.use_story_prepared === true) draft = { ...storyPrepared };
  else if (c.use_story === 'approved') draft = { ...story.record };
  else if (c.use_front_porch) draft = { ...frontPorch[c.use_front_porch] };
  else draft = c.draft;
  const verdict = approveOutreachDraft(draft, {
    suppression_rows: c.suppression_rows ?? [],
    approved_at: c.approved_at,
    approved_by: c.approved_by
  });
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'approval case') + ': unexpected refusal ' + verdict.refusal);
    if (sortRecord(verdict.draft) !== sortRecord(story.record)) {
      fail((c.name || 'approval case') + ': the G4 output must be the seed\'s own approved record:\n'
        + '  produced: ' + sortRecord(verdict.draft) + '\n'
        + '  expected: ' + sortRecord(story.record));
    }
    firedStatuses.add(verdict.draft.status);
    approvalOk += 1;
  } else {
    expectRefusal(verdict, c, 'approval case');
  }
}

// 7. Preservation table: the words the human approved are the words
// that exist; any difference — even the G4 record itself — refuses.
let preservationOk = 0;
for (const c of fixture.preservation_cases) {
  requireMarked(c, c.name, 'preservation case');
  const approved = c.use_story_as_approved === true ? story.record : c.approved;
  const candidate = c.use_story_as_candidate === true ? story.record : c.candidate;
  const verdict = checkApprovedDraftPreserved(approved, candidate);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'preservation case') + ': unexpected refusal ' + verdict.refusal);
    preservationOk += 1;
  } else {
    expectRefusal(verdict, c, 'preservation case');
  }
}

// 8. Supersession table: append-only liveness. An approved draft keeps
// every word and its G4 record; a superseded draft is done.
let supersessionOk = 0;
for (const c of fixture.supersession_cases) {
  requireMarked(c, c.name, 'supersession case');
  const draft = c.use_story_as_draft === true ? story.record
    : (c.use_front_porch ? frontPorch[c.use_front_porch] : c.draft);
  const verdict = supersedeOutreachDraft(draft);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'supersession case') + ': unexpected refusal ' + verdict.refusal);
    if (verdict.draft.status !== 'superseded') {
      fail((c.name || 'supersession case') + ': supersession must set the superseded status');
    }
    const expected = { ...draft, status: 'superseded' };
    if (sortRecord(verdict.draft) !== sortRecord(expected)) {
      fail((c.name || 'supersession case') + ': supersession changed more than liveness');
    }
    if (c.use_story_as_draft === true) {
      if (verdict.draft.approved_at !== story.record.approved_at
        || verdict.draft.approved_by !== story.record.approved_by) {
        fail('superseding the approved story must retain its G4 record');
      }
      if (verdict.draft.subject !== story.record.subject
        || verdict.draft.body !== story.record.body
        || verdict.draft.recipient_email !== story.record.recipient_email) {
        fail('superseding the approved story must preserve its words');
      }
    }
    firedStatuses.add(verdict.draft.status);
    supersessionOk += 1;
  } else {
    expectRefusal(verdict, c, 'supersession case');
  }
}

// 9. Batch table: one draft per manual execution — two leads, or one
// lead twice, refuse; nothing is silently truncated.
let batchOk = 0;
for (const c of fixture.batch_cases) {
  requireMarked(c, c.name, 'batch case');
  const verdict = checkPreparationBatch(c.leads);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'batch case') + ': unexpected refusal ' + verdict.refusal);
    batchOk += 1;
  } else {
    expectRefusal(verdict, c, 'batch case');
  }
}

// 10. Record table: the allowlist is the whole of it, and the G4
// record exists exactly when the record says it does.
let recordsOk = 0;
const resolveRecord = (c) => {
  let record;
  if (c.use_story) {
    if (c.use_story === 'approved') record = { ...story.record };
    else if (c.use_story === 'prepared') record = { ...storyPrepared };
    else if (c.use_story === 'superseded') record = { ...story.record, status: 'superseded' };
    else fail('record case names an unknown story form: ' + c.use_story);
    if (c.remove_field) delete record[c.remove_field];
    if (c.kind) record.kind = c.kind;
    if (c.status) record.status = c.status;
    if ('draft_id' in c) record.draft_id = c.draft_id;
  } else if (c.use_front_porch) {
    record = { ...frontPorch[c.use_front_porch] };
  } else {
    record = c.record;
  }
  if (c.add_approved_at) record.approved_at = c.add_approved_at;
  if (c.extra_field) record[c.extra_field] = c.extra_value;
  return record;
};
for (const c of fixture.record_cases) {
  const record = resolveRecord(c);
  const verdict = checkOutreachDraftRecord(record);
  if (c.expected === 'ok') {
    if (!verdict.ok) fail((c.name || 'record case') + ': unexpected refusal ' + verdict.refusal);
    firedStatuses.add(record.status);
    recordsOk += 1;
  } else {
    expectRefusal(verdict, c, 'record case');
  }
}
// The story record is the allowlist whole and nothing else.
for (const field of DRAFT_RECORD_FIELDS) {
  if (!(field in story.record)) fail('the story record must carry every allowlist field: ' + field);
}

// Every frozen refusal code, status and deceptive subject prefix is
// rehearsed — unrehearsed vocabulary is dead vocabulary the contract
// must not carry.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unFiredList(unfiredRefusals));
const unfiredStatuses = DRAFT_STATUSES.filter((code) => !firedStatuses.has(code));
if (unfiredStatuses.length > 0) fail('statuses never rehearsed: ' + unFiredList(unfiredStatuses));
for (const c of fixture.preparation_cases) {
  if (c.expected_refusal === 'subject_deceptive' && c.request && typeof c.request.subject === 'string') {
    const lowered = c.request.subject.trim().toLowerCase();
    for (const prefix of DECEPTIVE_SUBJECT_PREFIXES) {
      if (lowered.startsWith(prefix)) firedPrefixes.add(prefix);
    }
  }
}
const unfiredPrefixes = DECEPTIVE_SUBJECT_PREFIXES.filter((prefix) => !firedPrefixes.has(prefix));
if (unfiredPrefixes.length > 0) fail('deceptive subject prefixes never rehearsed: ' + unFiredList(unfiredPrefixes));

function unFiredList(list) {
  return list.join(', ');
}

console.log('PASS: ' + preparationOk + ' draft(s) prepared exactly across 2 identical passes ('
  + (fixture.preparation_cases.length - preparationOk) + ' refused, every suppression refusal '
  + 'precedence-proven before the one-draft guard and every compliance judgment), '
  + approvalOk + ' G4 approval(s) reproducing the seed\'s own record with the opt-out re-read rehearsed, '
  + preservationOk + ' preservation case(s) holding the approved story immutable, '
  + supersessionOk + ' supersession case(s) keeping the G4 record and every word, '
  + batchOk + ' batch case(s) refusing two leads and a duplicated lead, '
  + recordsOk + ' record shape(s) passing the allowlist (' + (fixture.record_cases.length - recordsOk) + ' refused), all '
  + REFUSAL_CODES.length + ' refusal codes, ' + DRAFT_STATUSES.length + ' statuses and all '
  + DECEPTIVE_SUBJECT_PREFIXES.length + ' deceptive prefixes rehearsed; the V1 draft workflow is still '
  + 'draft-create-only with its placeholder, unsubscribe, example-domain and duplicate-draft guards intact; '
  + 'the module surface carries no import and no send path — one draft per manual execution, '
  + 'and a human remains the only sender there is');
