import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OWNER_VERIFICATION_RULES_VERSION,
  VERIFICATION_METHODS,
  VERIFIABLE_CHANNEL_KINDS,
  OWNER_REF_PATTERN,
  VERIFICATION_RECORD_FIELDS,
  CLAIM_ATTEMPT_FIELDS,
  REFUSAL_CODES,
  recordOwnerVerification,
  authorizeClaim
} from '../src/claim/owner-verification-rules.mjs';
import { EVENT_TYPES, IDENTITY_CONFIRMING_TYPES } from '../src/events/preview-activity-rules.mjs';

// Freezes the owner verification and idempotent claim binding contract
// (docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md) against its
// fictional fixture, tests/fixtures/claim/owner-verification.json. The
// rules live in src/claim/owner-verification-rules.mjs (pure, offline,
// no imports at all) so the contract cannot drift from its enforcement
// — the role src/claim/claim-cta-rules.mjs plays for the first M4
// bullet. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the canonical
//      attempt's identity fields are the claim-bundle fixture's own
//      frozen manifest, the canonical verification record is the
//      record behind that fixture's own frozen ticket owner_ref
//      completed before its mint, and the canonical claim is the
//      ticket's own claims set — asserted field by field,
//   3. imports the activity contract's own vocabulary and requires the
//      never-identity invariant to hold (the identity-confirming list
//      still empty) and the verification methods to stay disjoint from
//      the engagement vocabulary (no engagement type can ever become
//      a verification method), and asserts ADR 0004 still carries the
//      G5 line and the manual-send discipline the email challenge
//      inherits,
//   4. replays the record and authorization tables and requires every
//      verdict to reproduce exactly — the link-visit method and the
//      link-visit log rehearse the milestone's named sin at both
//      levels, and the idempotent replay returns the handoff fixture's
//      own frozen claim id,
//   5. verifies the module's export surface: exactly the frozen names,
//      no imports at all, and no send-, mail-, charge- or
//      booking-shaped function — the module structurally cannot send
//      the challenge, only freeze what its completion records,
//   6. requires every frozen refusal code, method, channel kind and
//      idempotent outcome to be rehearsed, so no dead vocabulary can
//      accrete, and replays every table a second time requiring
//      byte-identical output.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// claim origin, a real claimer, a sent challenge email, or a live
// verification store; per-deploy evidence is G7's job — and a green
// run sends nothing, because the module has no send path, and G5
// still requires the human-judgment record this contract freezes.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'owner-verification.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const handoffPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'claim-handoff.json');
const adrPath = path.join(root, 'docs', 'adr', '0004-human-review-gates-and-manual-outreach.md');
const modulePath = path.join(root, 'src', 'claim', 'owner-verification-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = 'e6e2b10eaa9dd8d36f4dbc54e90a7dbec8ed04c5e9f34c299ee646da0bbb44d2';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (OWNER-VERIFICATION-AND-CLAIM-BINDING §1–§4).
if (OWNER_VERIFICATION_RULES_VERSION !== 1) fail('owner-verification-rules OWNER_VERIFICATION_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(VERIFICATION_METHODS) !== JSON.stringify(['email_challenge', 'manual_review'])) {
  fail('VERIFICATION_METHODS drifted from the frozen two-method vocabulary');
}
if (JSON.stringify(VERIFIABLE_CHANNEL_KINDS) !== JSON.stringify(['public_email'])) {
  fail('VERIFIABLE_CHANNEL_KINDS drifted from the frozen channel vocabulary');
}
if (String(OWNER_REF_PATTERN) !== String(/^ovr_[0-9a-f]{20}$/)) {
  fail('OWNER_REF_PATTERN drifted from the claim ticket\'s own frozen pattern');
}
if (JSON.stringify(VERIFICATION_RECORD_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'owner_ref', 'workspace_id', 'lead_ref',
  'method', 'channel_kind', 'completed_at', 'reviewed_by'
])) fail('VERIFICATION_RECORD_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(CLAIM_ATTEMPT_FIELDS) !== JSON.stringify([
  'workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256', 'owner_ref'
])) fail('CLAIM_ATTEMPT_FIELDS drifted from the frozen attempt allowlist');
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'verification_record_malformed', 'verification_record_overprivileged',
  'verification_method_unknown', 'verification_channel_unknown',
  'manual_review_without_reviewer',
  'claim_attempt_malformed', 'owner_unverified', 'claim_binding_mismatch'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// 1. Fixture envelope. The workspace is the claim-bundle fixture's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'owner-verification-fixture') fail('fixture.kind must be owner-verification-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');

// 2. Cross-reads: the canonical attempt is the claim-bundle manifest's
// own, the canonical record is the ticket's own owner_ref completed
// before its mint, and the canonical claim is the ticket's own claims
// set, field by field.
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
const ticket = handoff.ticket.claims;
const adr = fs.readFileSync(adrPath, 'utf8');
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
for (const field of ['workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256']) {
  if (fixture.canonical.attempt[field] !== manifest[field]) {
    fail('the canonical attempt\'s ' + field + ' must be the claim-bundle manifest\'s own');
  }
}
if (fixture.canonical.verification.owner_ref !== ticket.owner_ref) {
  fail('the canonical verification record must be the record behind the handoff ticket\'s own owner_ref');
}
for (const field of ['claim_id', 'workspace_id', 'lead_ref', 'owner_ref', 'artifact_id', 'bundle_sha256']) {
  if (fixture.canonical.claim[field] !== ticket[field]) {
    fail('the canonical claim\'s ' + field + ' must be the handoff ticket\'s own');
  }
}
if (Date.parse(fixture.canonical.verification.completed_at) > ticket.iat * 1000) {
  fail('the canonical verification must complete before the ticket\'s mint (handoff §4 step 1: verification is recorded before minting)');
}
for (const marker of ['owner verification and artifact hash are checked', 'Manual send', 'never sends']) {
  if (!adr.includes(marker)) {
    fail('ADR 0004 no longer carries its own G5/manual-send decision: ' + marker);
  }
}
// The never-identity invariant is imported, never restated: the
// identity-confirming list is the activity contract's own and must
// still be empty, and no engagement type may ever join the
// verification methods.
if (IDENTITY_CONFIRMING_TYPES.length !== 0) {
  fail('the activity contract\'s identity-confirming list is no longer empty — its never-identity invariant is this contract\'s §3 import');
}
const overlap = VERIFICATION_METHODS.filter((method) => EVENT_TYPES.includes(method));
if (overlap.length > 0) {
  fail('engagement vocabulary became verification vocabulary: ' + overlap.join(', '));
}

// The canonical shapes pass their own rules.
const canonicalRecordVerdict = recordOwnerVerification(fixture.canonical.verification);
if (!canonicalRecordVerdict.ok) {
  fail('the canonical verification record refuses its own check: ' + canonicalRecordVerdict.refusal);
}
const canonicalAuthorization = authorizeClaim({
  attempt: fixture.canonical.attempt,
  verifications: [fixture.canonical.verification],
  claims: [fixture.canonical.claim]
});
if (!canonicalAuthorization.ok || canonicalAuthorization.idempotent !== true
  || canonicalAuthorization.claim_id !== ticket.claim_id) {
  fail('the canonical re-attempt must replay idempotently to the handoff fixture\'s own frozen claim id');
}

// 3. Module surface: pure, offline, no imports at all, and
// structurally unable to send, charge, book, or schedule anything.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^\n]*?from\s'[^']*';/g),
  (m) => m[0].trim());
if (importLines.length !== 0) {
  fail('the rules module must import nothing at all — the never-identity invariant is enforced by this check\'s cross-read, not restated in the module');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'authorizeClaim', 'recordOwnerVerification'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'CLAIM_ATTEMPT_FIELDS', 'OWNER_REF_PATTERN', 'OWNER_VERIFICATION_RULES_VERSION',
  'REFUSAL_CODES', 'VERIFIABLE_CHANNEL_KINDS', 'VERIFICATION_METHODS',
  'VERIFICATION_RECORD_FIELDS'
])) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of exportedFunctions) {
  if (/(send|mail|deliver|dispatch|charge|checkout|purchase|book|schedule)/i.test(name)) {
    fail('no send-, charge- or booking-shaped export may exist in the module surface: ' + name);
  }
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const stableStringify = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
};
const firedRefusals = new Set();
const verifiedMethods = new Set();
const verifiedChannels = new Set();
const firedIdempotent = new Set();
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

// 4. Record table: recordOwnerVerification over each frozen record.
const runVerificationCase = (c) => {
  requireMarked(c, 'verification case');
  return recordOwnerVerification(c.record);
};

// 5. Authorization table: authorizeClaim over the built attempt,
// verification log and claim log. The string 'canonical' marks the
// canonical entry for a slot; anything else is spelled out in full.
const buildAuthorizationInput = (c) => ({
  attempt: c.attempt === 'canonical' ? fixture.canonical.attempt : c.attempt,
  verifications: (c.verifications ?? []).map((entry) =>
    (entry === 'canonical' ? fixture.canonical.verification : entry)),
  claims: (c.claims ?? []).map((entry) =>
    (entry === 'canonical' ? fixture.canonical.claim : entry))
});
const runAuthorizationCase = (c) => {
  requireMarked(c, 'authorization case');
  return authorizeClaim(buildAuthorizationInput(c));
};

const tables = [
  [fixture.verification_cases, runVerificationCase, 'verification'],
  [fixture.authorization_cases, runAuthorizationCase, 'authorization']
];

const outputs = [];
let verificationOk = 0;
let authorizationOk = 0;
let idempotentReplays = 0;
let freshAuthorizations = 0;
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const verdict = run(c);
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      if (label === 'verification') {
        verificationOk += 1;
        verifiedMethods.add(c.record.method);
        verifiedChannels.add(c.record.channel_kind);
        if (c.expected_record
          && stableStringify(verdict.record) !== stableStringify(c.expected_record)) {
          fail((c.name || 'verification case') + ': record mismatch:\n'
            + '  produced: ' + stableStringify(verdict.record) + '\n'
            + '  expected: ' + stableStringify(c.expected_record));
        }
      }
      if (label === 'authorization') {
        authorizationOk += 1;
        firedIdempotent.add(verdict.idempotent);
        if (verdict.idempotent === true) idempotentReplays += 1;
        if (verdict.idempotent === false) freshAuthorizations += 1;
        if (c.expected_idempotent !== undefined && verdict.idempotent !== c.expected_idempotent) {
          fail((c.name || 'authorization case') + ': expected idempotent ' + c.expected_idempotent + ', got ' + verdict.idempotent);
        }
        if (c.expected_claim_id !== undefined && verdict.claim_id !== c.expected_claim_id) {
          fail((c.name || 'authorization case') + ': expected claim id ' + c.expected_claim_id + ', got ' + verdict.claim_id);
        }
        if (c.expected_binding
          && stableStringify(verdict.binding) !== stableStringify(c.expected_binding)) {
          fail((c.name || 'authorization case') + ': binding mismatch:\n'
            + '  produced: ' + stableStringify(verdict.binding) + '\n'
            + '  expected: ' + stableStringify(c.expected_binding));
        }
      }
    } else {
      expectRefusal(verdict, c, label + ' case');
    }
    outputs.push(stableStringify(verdict));
  }
}

// 6. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run] of tables) {
  for (const c of cases) {
    secondPass.push(stableStringify(run(c)));
  }
}
for (let index = 0; index < outputs.length; index += 1) {
  if (outputs[index] !== secondPass[index]) {
    fail('case ' + index + ' is not replay-stable across two identical passes');
  }
}

// 7. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary the
// contract must not carry.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unverifiedMethods = VERIFICATION_METHODS.filter((method) => !verifiedMethods.has(method));
if (unverifiedMethods.length > 0) fail('methods never verified in an ok case: ' + unverifiedMethods.join(', '));
const unverifiedChannels = VERIFIABLE_CHANNEL_KINDS.filter((kind) => !verifiedChannels.has(kind));
if (unverifiedChannels.length > 0) fail('channel kinds never verified in an ok case: ' + unverifiedChannels.join(', '));
for (const outcome of [true, false]) {
  if (!firedIdempotent.has(outcome)) {
    fail('the idempotent outcome ' + outcome + ' is never rehearsed — replay and fresh are both load-bearing');
  }
}

console.log('PASS: ' + verificationOk + ' verification record(s) passing — the handoff ticket\'s own owner_ref '
  + 'verified by email challenge and the ambiguous case by named manual review ('
  + (fixture.verification_cases.length - verificationOk) + ' refused — the link-visit method, the engagement-type '
  + 'method, the channel value, the preview token and the anonymous review all rehearsed), '
  + authorizationOk + ' claim authorization(s) bound to workspace, claimant and immutable artifact version — '
  + idempotentReplays + ' replaying to the handoff fixture\'s own frozen claim id and '
  + freshAuthorizations + ' authorizing fresh, a newer version its own claim ('
  + (fixture.authorization_cases.length - authorizationOk) + ' refused — no verification record, a link-visit log, '
  + 'a foreign workspace, a foreign lead and a tampered digest all rehearsed), all '
  + REFUSAL_CODES.length + ' refusal codes, ' + VERIFICATION_METHODS.length + ' methods, '
  + VERIFIABLE_CHANNEL_KINDS.length + ' channel kinds and both idempotent outcomes rehearsed across '
  + '2 identical passes; the identity-confirming list is still empty and no engagement type is a verification '
  + 'method; the module surface imports nothing and cannot send, charge, book or schedule anything');
