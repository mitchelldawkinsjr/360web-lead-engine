import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LO_IMPORT_RULES_VERSION,
  IMPORT_SOURCES,
  IMPORT_VALIDATOR,
  IMPORT_ATTEMPT_FIELDS,
  IMPORT_MANIFEST_FIELDS,
  IMPORT_MANIFEST_FILE_FIELDS,
  STAGED_IMPORT_FIELDS,
  PREVIEW_STAGES,
  PREVIEW_FIELDS,
  CONNECTION_FIELDS,
  APPROVAL_FIELDS,
  PUBLICATION_ATTEMPT_FIELDS,
  REFUSAL_CODES,
  authorizeImport,
  authorizePublication
} from '../src/claim/lo-import-rules.mjs';
import {
  DELIVERY_MANIFEST_FIELDS,
  DELIVERY_MANIFEST_FILE_FIELDS
} from '../src/claim/claim-exchange-rules.mjs';

// Freezes the L&O import path, private preview and publication gates
// contract (docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md)
// against its fictional fixture, tests/fixtures/claim/lo-import.json.
// The rules live in src/claim/lo-import-rules.mjs (pure, offline, no
// imports at all) so the contract cannot drift from its rehearsal —
// the role src/claim/claim-exchange-rules.mjs plays for the fourth M4
// bullet. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the canonical
//      exchange-door attempt stages the claim-exchange fixture's own
//      canonical delivery (the consumed exchange xch_7c3a9e1b5d2f4a608cba
//      — its delivered manifest is the claim-bundle fixture's own
//      frozen manifest, field for field, and its file set is that
//      manifest's own files), the canonical manual attempt stages the
//      direct-download contract's own delivered ZIP (the same frozen
//      file set), and the whole canonical journey binds one content
//      identity — delivered, staged, previewed and approved bytes
//      agree, which is the acceptance line (imported bytes match
//      approved preview) made executable,
//   3. imports the cross-contract facts instead of trusting them: the
//      manifest and file-entry allowlists must equal the frozen
//      manifest's own field sets, in its own order, and the
//      claim-exchange module's own — one manifest shape, every
//      contract; the handoff contract must still carry its §4 step 5
//      (the owner authorizes their accounts, publication only at
//      L&O's own gate, Lead Engine never sees or holds L&O
//      credentials); the claim-exchange contract must still carry its
//      no-deployment line and its deferral of the import, the private
//      preview and the publication decision to this workstream; the
//      direct-download contract must still carry its manual fallback
//      line (ZIP download/manual upload remains fallback) and the
//      import path it names; the lifecycle must still carry G6's own
//      question; the ownership boundaries and ADR 0003 must still
//      carry their lines,
//   4. replays the import and publication tables and requires every
//      verdict to reproduce exactly — both doors stage through the one
//      validator literal, every bypass, grant, pointer, tampered,
//      missing and extra file refuses its own code, and publication
//      walks the journey in order: unimported, without preview, a
//      preview of other bytes, without the owner's own OAuth, without
//      the explicit approval, a snapshot mismatch, and the
//      overprivileged grants that must never ride any shape,
//   5. verifies the module's export surface: exactly the frozen names,
//      no imports at all, no fetch-, provisioning- or
//      deployment-shaped export, and no url-, channel-, repository- or
//      account-shaped field in any frozen allowlist — the module
//      structurally cannot move a byte, connect an account or
//      publish anything, only decide what may happen next,
//   6. requires every frozen refusal code, both import doors and both
//      preview stages to be rehearsed, so no dead vocabulary can
//      accrete, and replays every table a second time requiring
//      byte-identical output.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about L&O's
// live importer, its preview worker, its provider OAuth, its launch
// jobs or a real publication; per-deploy evidence is G7's job — and it
// stages no byte, connects no account and publishes nothing.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'lo-import.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const handoffPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'claim-handoff.json');
const exchangeFixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'claim-exchange.json');
const handoffDocPath = path.join(root, 'docs', 'contracts', 'SITE-BUNDLE-AND-CLAIM-HANDOFF.md');
const exchangeDocPath = path.join(root, 'docs', 'contracts', 'VERSIONED-CLAIM-EXCHANGE.md');
const directDownloadDocPath = path.join(root, 'docs', 'contracts', 'DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md');
const lifecycleDocPath = path.join(root, 'docs', 'architecture', 'LIFECYCLE-AND-REVIEW-GATES.md');
const ownershipDocPath = path.join(root, 'docs', 'architecture', 'OWNERSHIP-BOUNDARIES.md');
const adrPath = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const modulePath = path.join(root, 'src', 'claim', 'lo-import-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '893aa9feb63eea91abe9b9a87e6346f6d7e4396aec44b2167da906b8d610337b';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES
// §1–§5).
if (LO_IMPORT_RULES_VERSION !== 1) fail('lo-import-rules LO_IMPORT_RULES_VERSION drifted from the contract revision');
if (IMPORT_VALIDATOR !== 'extract-website-zip') {
  fail('IMPORT_VALIDATOR drifted from the existing ZIP security/import path\'s own name (launch-and-own onboarding/website-zip.mjs, extractWebsiteZip)');
}
if (JSON.stringify(IMPORT_SOURCES) !== JSON.stringify(['exchange_delivery', 'manual_upload'])) {
  fail('IMPORT_SOURCES drifted from the frozen two-door vocabulary');
}
if (JSON.stringify(IMPORT_ATTEMPT_FIELDS) !== JSON.stringify([
  'v', 'kind', 'source', 'validator', 'bundle_sha256', 'files', 'delivered_manifest'
])) fail('IMPORT_ATTEMPT_FIELDS drifted from the frozen import-attempt allowlist');
if (JSON.stringify(STAGED_IMPORT_FIELDS) !== JSON.stringify([
  'v', 'kind', 'source', 'bundle_sha256', 'file_count', 'total_bytes'
])) fail('STAGED_IMPORT_FIELDS drifted from the frozen staged-import allowlist');
if (JSON.stringify(PREVIEW_STAGES) !== JSON.stringify(['draft', 'approved'])) {
  fail('PREVIEW_STAGES drifted from the two stages L&O\'s own preview access freezes');
}
if (JSON.stringify(PREVIEW_FIELDS) !== JSON.stringify(['v', 'kind', 'stage', 'bundle_sha256'])) {
  fail('PREVIEW_FIELDS drifted from the frozen private-preview allowlist');
}
if (JSON.stringify(CONNECTION_FIELDS) !== JSON.stringify(['github', 'cloudflare'])) {
  fail('CONNECTION_FIELDS drifted from the frozen two-boolean connections allowlist');
}
if (JSON.stringify(APPROVAL_FIELDS) !== JSON.stringify(['v', 'kind', 'bundle_sha256', 'approved'])) {
  fail('APPROVAL_FIELDS drifted from the frozen explicit-approval allowlist');
}
if (JSON.stringify(PUBLICATION_ATTEMPT_FIELDS) !== JSON.stringify([
  'v', 'kind', 'staged', 'preview', 'connections', 'approval'
])) fail('PUBLICATION_ATTEMPT_FIELDS drifted from the frozen publication-attempt allowlist');
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'import_attempt_malformed', 'import_attempt_overprivileged',
  'import_source_forbidden', 'import_path_bypassed', 'import_content_mismatch',
  'publication_attempt_malformed', 'publication_attempt_overprivileged',
  'publication_unimported', 'publication_without_preview', 'publication_preview_mismatch',
  'publication_without_oauth', 'publication_without_approval', 'publication_snapshot_mismatch'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// The no-automation teeth, asserted structurally over the frozen
// allowlists themselves: no field of any shape this contract freezes
// can name a place to fetch from, a repository, an account, a deploy
// target or a credential — publication aims itself at the owner's own
// connected accounts inside L&O's launch job after the approval, and
// nothing riding these shapes can redirect it. The delivered manifest
// keeps its owning lead_ref, exactly as the claim-exchange contract's
// own manifest allowlist does.
for (const [name, allowlist] of [
  ['IMPORT_ATTEMPT_FIELDS', IMPORT_ATTEMPT_FIELDS],
  ['STAGED_IMPORT_FIELDS', STAGED_IMPORT_FIELDS],
  ['PREVIEW_FIELDS', PREVIEW_FIELDS],
  ['CONNECTION_FIELDS', CONNECTION_FIELDS],
  ['APPROVAL_FIELDS', APPROVAL_FIELDS],
  ['PUBLICATION_ATTEMPT_FIELDS', PUBLICATION_ATTEMPT_FIELDS]
]) {
  for (const field of allowlist) {
    if (/(url|uri|href|link|address|email|phone|channel|session|cookie|repo|account|deploy|credential|token)/i.test(field)) {
      fail(name + ' must never carry a url-, channel-, repository- or account-shaped field: ' + field);
    }
  }
}
for (const [name, allowlist] of [
  ['IMPORT_MANIFEST_FIELDS', IMPORT_MANIFEST_FIELDS],
  ['IMPORT_MANIFEST_FILE_FIELDS', IMPORT_MANIFEST_FILE_FIELDS]
]) {
  for (const field of allowlist) {
    if (/(url|uri|href|link|address|email|phone|channel|session|cookie|repo|account|deploy|credential|token)/i.test(field)) {
      fail(name + ' must never carry a url- or channel-shaped field: ' + field);
    }
  }
}

// 1. Fixture envelope. The workspace is the claim family's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'lo-import-fixture') fail('fixture.kind must be lo-import-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');

// 2. Cross-reads: the canonical delivered manifest is the frozen
// manifest's own; the canonical file set is its own files; the manual
// door stages the same set (one file set, every consumer); the staged
// counts are computed from those files; and the whole canonical
// journey binds one content identity — the acceptance line (imported
// bytes match approved preview) holds by construction.
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
const exchangeFixture = JSON.parse(fs.readFileSync(exchangeFixturePath, 'utf8'));
const ticket = handoff.ticket.claims;
const canonical = fixture.canonical;
const stableStringify = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
};
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
if (stableStringify(canonical.import_attempt.delivered_manifest) !== stableStringify(manifest)) {
  fail('the canonical import attempt\'s delivered manifest must be the claim-bundle fixture\'s own frozen manifest, field for field');
}
if (stableStringify(canonical.import_attempt.delivered_manifest) !== stableStringify(exchangeFixture.canonical.delivery.manifest)) {
  fail('the canonical delivered manifest must be the claim-exchange fixture\'s own canonical delivery manifest — the exchange this import stages');
}
if (stableStringify(canonical.import_attempt.files) !== stableStringify(manifest.files)) {
  fail('the canonical imported file set must be the frozen manifest\'s own files, field for field');
}
if (stableStringify(canonical.manual_attempt.files) !== stableStringify(manifest.files)) {
  fail('the canonical manual attempt\'s file set must be the same frozen files — one file set, every consumer, the fallback door included');
}
if (canonical.manual_attempt.delivered_manifest !== null) {
  fail('the canonical manual attempt must carry no delivered manifest — the fallback door never had a delivery');
}
if (canonical.import_attempt.source !== 'exchange_delivery' || canonical.manual_attempt.source !== 'manual_upload') {
  fail('the canonical attempts must carry the frozen doors in order: the exchange delivery first, the manual upload second');
}
let manifestBytes = 0;
for (const entry of manifest.files) manifestBytes += entry.bytes;
if (canonical.staged.bundle_sha256 !== manifest.bundle_sha256
  || canonical.staged.file_count !== manifest.files.length
  || canonical.staged.total_bytes !== manifestBytes
  || canonical.manual_staged.bundle_sha256 !== manifest.bundle_sha256
  || canonical.manual_staged.file_count !== manifest.files.length
  || canonical.manual_staged.total_bytes !== manifestBytes) {
  fail('the canonical staged records must project the frozen manifest\'s own identity and computed counts');
}
// The content-identity chain: delivered, staged, previewed and
// approved bytes agree — the acceptance line this contract exists to
// make executable, asserted once where it lives.
for (const [name, record] of [
  ['the canonical import attempt', canonical.import_attempt],
  ['the canonical staged record', canonical.staged],
  ['the canonical manual attempt', canonical.manual_attempt],
  ['the canonical manual staged record', canonical.manual_staged],
  ['the canonical preview', canonical.preview],
  ['the canonical approved-stage preview', canonical.approved_preview],
  ['the canonical approval', canonical.approval],
  ['the canonical expected launch', canonical.expected_launch]
]) {
  if (record.bundle_sha256 !== manifest.bundle_sha256) {
    fail(name + ' must bind the frozen manifest\'s own bundle_sha256 — one content identity end to end');
  }
}
if (canonical.approval.approved !== true) {
  fail('the canonical approval must be the explicit act itself, marked approved');
}
if (ticket.artifact_id !== manifest.artifact_id || ticket.bundle_sha256 !== manifest.bundle_sha256
  || ticket.workspace_id !== manifest.workspace_id) {
  fail('the handoff fixture\'s own ticket must still bind the frozen manifest — the claim family\'s shared story');
}

// 3. The manifest allowlists are the frozen manifest's own field sets,
// in its own order, and the claim-exchange module's own — one
// manifest shape, every contract, checked rather than restated.
if (JSON.stringify(IMPORT_MANIFEST_FIELDS) !== JSON.stringify(Object.keys(manifest))) {
  fail('IMPORT_MANIFEST_FIELDS must be the frozen manifest\'s own exact field set, in its own order');
}
if (JSON.stringify(IMPORT_MANIFEST_FILE_FIELDS) !== JSON.stringify(Object.keys(manifest.files[0]))) {
  fail('IMPORT_MANIFEST_FILE_FIELDS must be the frozen manifest\'s own file-entry field set, in its own order');
}
if (JSON.stringify(IMPORT_MANIFEST_FIELDS) !== JSON.stringify(DELIVERY_MANIFEST_FIELDS)
  || JSON.stringify(IMPORT_MANIFEST_FILE_FIELDS) !== JSON.stringify(DELIVERY_MANIFEST_FILE_FIELDS)) {
  fail('the manifest and file-entry allowlists must still equal the claim-exchange module\'s own — one manifest shape, every contract');
}

// The canonical shapes pass their own gates, and the canonical
// projections are exactly what the gates return on the canonical
// inputs — the delivered bytes stage, and the whole journey publishes.
const canonicalImport = authorizeImport(canonical.import_attempt);
if (!canonicalImport.ok) {
  fail('the canonical exchange-door import refuses its own gate: ' + canonicalImport.refusal);
}
if (stableStringify(canonicalImport.staged) !== stableStringify(canonical.staged)) {
  fail('the canonical staged projection is not exactly the expected record:\n'
    + '  produced: ' + stableStringify(canonicalImport.staged) + '\n'
    + '  expected: ' + stableStringify(canonical.staged));
}
const canonicalManualImport = authorizeImport(canonical.manual_attempt);
if (!canonicalManualImport.ok) {
  fail('the canonical manual-door import refuses its own gate: ' + canonicalManualImport.refusal);
}
if (stableStringify(canonicalManualImport.staged) !== stableStringify(canonical.manual_staged)) {
  fail('the canonical manual staged projection is not exactly the expected record');
}
const canonicalPublication = authorizePublication({
  v: 1,
  kind: 'lo-publication-attempt',
  staged: canonical.staged,
  preview: canonical.preview,
  connections: canonical.connections,
  approval: canonical.approval
});
if (!canonicalPublication.ok) {
  fail('the canonical journey refuses its own gate: ' + canonicalPublication.refusal);
}
if (stableStringify(canonicalPublication.launch) !== stableStringify(canonical.expected_launch)) {
  fail('the canonical launch projection is not exactly the expected record:\n'
    + '  produced: ' + stableStringify(canonicalPublication.launch) + '\n'
    + '  expected: ' + stableStringify(canonical.expected_launch));
}

// 4. The cross-contract facts, imported and asserted against the
// owning documents' own frozen text — never restated in the module.
// Doc prose wraps; markers are matched over collapsed whitespace.
const docIncludes = (text, marker) =>
  text.replace(/\s+/g, ' ').includes(marker.replace(/\s+/g, ' '));
for (const [file, marker] of [
  [handoffDocPath, 'the owner authorizes their accounts'],
  [handoffDocPath, "publication happens only at L&O's own gate"],
  [handoffDocPath, 'Lead Engine never sees or holds L&O credentials'],
  [exchangeDocPath, 'The token exchange does not authorize deployment'],
  [exchangeDocPath, "the import, the private preview and the publication decision are L&O's"],
  [exchangeDocPath, 'A consumed exchange is a delivery of bytes'],
  [directDownloadDocPath, "Launch & Own's own import path"],
  [directDownloadDocPath, 'ZIP download/manual upload remains fallback if automated handoff is unavailable'],
  [lifecycleDocPath, 'Did the customer authorize publication?'],
  [lifecycleDocPath, 'Explicit customer approval in L&O'],
  [ownershipDocPath, 'No ownership loss'],
  [adrPath, 'optional L&O import']
]) {
  if (!docIncludes(fs.readFileSync(file, 'utf8'), marker)) {
    fail('a boundary this contract imports is gone from its owning document: ' + marker + ' (' + file + ')');
  }
}

// 5. Module surface: pure, offline, no imports at all, and
// structurally unable to fetch, stage, connect, provision or deploy
// anything. The two gate functions decide what may happen next over
// plain records; the module cannot move a byte, and no frozen export
// name claims it can.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^\n]*?from\s'[^']*';/g),
  (m) => m[0].trim());
if (importLines.length !== 0) {
  fail('the rules module must import nothing at all — the cross-contract reads are enforced by this check, not restated in the module');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'authorizeImport', 'authorizePublication'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'APPROVAL_FIELDS', 'CONNECTION_FIELDS', 'IMPORT_ATTEMPT_FIELDS', 'IMPORT_MANIFEST_FIELDS',
  'IMPORT_MANIFEST_FILE_FIELDS', 'IMPORT_SOURCES', 'IMPORT_VALIDATOR', 'LO_IMPORT_RULES_VERSION',
  'PREVIEW_FIELDS', 'PREVIEW_STAGES', 'PUBLICATION_ATTEMPT_FIELDS', 'REFUSAL_CODES',
  'STAGED_IMPORT_FIELDS'
].sort())) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of exportedFunctions.concat(exportedConstants)) {
  if (/(fetch|send|mail|dispatch|charge|checkout|purchase|book|provision|deploy|publish|repo|account|signup|callback)/i.test(name)) {
    fail('no fetch-, provisioning- or deployment-shaped export may exist in the module surface: ' + name);
  }
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const firedRefusals = new Set();
const okStagedSources = new Set();
const okPreviewStages = new Set();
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

// 6. The import table: authorizeImport over the built attempt. The
// string 'canonical' marks the canonical exchange attempt,
// 'canonical_manual' the canonical manual attempt; inside an inline
// attempt 'canonical_files' and 'canonical_manifest' mark the
// canonical attempt's own file set and delivered manifest.
const canonicalFiles = canonical.import_attempt.files;
const canonicalManifest = canonical.import_attempt.delivered_manifest;
const resolveManifest = (value) => {
  if (value === 'canonical_manifest') return canonicalManifest;
  if (value && typeof value === 'object' && !Array.isArray(value) && value.files === 'canonical_files') {
    return { ...value, files: canonicalFiles };
  }
  return value;
};
const resolveAttempt = (value) => {
  if (value === 'canonical') return canonical.import_attempt;
  if (value === 'canonical_manual') return canonical.manual_attempt;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const attempt = { ...value };
    if (attempt.files === 'canonical_files') attempt.files = canonicalFiles;
    if (attempt.delivered_manifest !== undefined) {
      attempt.delivered_manifest = resolveManifest(attempt.delivered_manifest);
    }
    return attempt;
  }
  return value;
};
const runImportCase = (c) => {
  requireMarked(c, 'import case');
  return authorizeImport(resolveAttempt(c.attempt));
};
const resolveExpectedStaged = (value) =>
  value === 'canonical_staged' ? canonical.staged
    : (value === 'canonical_manual_staged' ? canonical.manual_staged : value);

// 7. The publication table: authorizePublication over the built
// four-slot attempt. 'canonical_staged' and 'canonical_manual_staged'
// mark the staged records the import gate projects from the two
// canonical attempts, 'canonical_preview' the draft-stage preview,
// 'canonical_approved_preview' the approved-stage preview,
// 'canonical_connections' the owner's connected accounts and
// 'canonical_approval' the explicit approval; a null slot marks a
// moment of the journey that has not happened.
const resolveSlot = (value, canonicals) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (!(value in canonicals)) {
      fail('unknown canonical slot marker: ' + value);
    }
    return canonicals[value];
  }
  return value;
};
// The publication case is the attempt: the four slots, the identity
// fields, and — for the overreach rehearsals — any invented field the
// case spells, riding the attempt exactly as it would ride the real
// one. Only the bookkeeping keys stay behind.
const PUBLICATION_BOOKKEEPING = [
  'name', 'note', 'seed_story', 'hypothetical',
  'expected', 'expected_refusal', 'expected_launch',
  'staged', 'preview', 'connections', 'approval', 'v', 'kind'
];
const runPublicationCase = (c) => {
  requireMarked(c, 'publication case');
  const input = { ...c };
  for (const key of PUBLICATION_BOOKKEEPING) delete input[key];
  input.v = c.v ?? 1;
  input.kind = c.kind ?? 'lo-publication-attempt';
  input.staged = resolveSlot(c.staged, {
    canonical_staged: canonical.staged,
    canonical_manual_staged: canonical.manual_staged
  });
  input.preview = resolveSlot(c.preview, {
    canonical_preview: canonical.preview,
    canonical_approved_preview: canonical.approved_preview
  });
  input.connections = resolveSlot(c.connections, {
    canonical_connections: canonical.connections
  });
  input.approval = resolveSlot(c.approval, {
    canonical_approval: canonical.approval
  });
  return authorizePublication(input);
};
const resolveExpectedLaunch = (value) =>
  value === 'canonical_launch' ? canonical.expected_launch : value;

const tables = [
  [fixture.import_cases, runImportCase, 'import'],
  [fixture.publication_cases, runPublicationCase, 'publication']
];

const outputs = [];
let importOk = 0;
let publicationOk = 0;
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const verdict = run(c);
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      if (label === 'import') {
        importOk += 1;
        okStagedSources.add(verdict.staged.source);
        const expectedStaged = resolveExpectedStaged(c.expected_staged);
        if (stableStringify(verdict.staged) !== stableStringify(expectedStaged)) {
          fail((c.name || 'import case') + ': staged projection mismatch:\n'
            + '  produced: ' + stableStringify(verdict.staged) + '\n'
            + '  expected: ' + stableStringify(expectedStaged));
        }
      } else {
        publicationOk += 1;
        okPreviewStages.add(resolveSlot(c.preview, {
          canonical_preview: canonical.preview,
          canonical_approved_preview: canonical.approved_preview
        })?.stage ?? '(none)');
        const expectedLaunch = resolveExpectedLaunch(c.expected_launch);
        if (stableStringify(verdict.launch) !== stableStringify(expectedLaunch)) {
          fail((c.name || 'publication case') + ': launch projection mismatch:\n'
            + '  produced: ' + stableStringify(verdict.launch) + '\n'
            + '  expected: ' + stableStringify(expectedLaunch));
        }
      }
    } else {
      expectRefusal(verdict, c, label + ' case');
    }
    outputs.push(stableStringify(verdict));
  }
}

// 8. Determinism: the second pass must be byte-identical.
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

// 9. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary
// the contract must not carry — every refusal code, both doors on the
// ok side of the import table, and both preview stages on the ok side
// of the publication table.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unstagedSources = IMPORT_SOURCES.filter((source) => !okStagedSources.has(source));
if (unstagedSources.length > 0) {
  fail('import sources never staged in an ok case: ' + unstagedSources.join(', ')
    + ' — the manual door is the fallback the milestone keeps, and the exchange door is the automated handoff');
}
const unpreviewedStages = PREVIEW_STAGES.filter((stage) => !okPreviewStages.has(stage));
if (unpreviewedStages.length > 0) {
  fail('preview stages never rehearsed in an ok publication: ' + unpreviewedStages.join(', ')
    + ' — both of L&O\'s own preview stages walk G6');
}

console.log('PASS: ' + importOk + ' import(s) staging through the one existing security path, both doors rehearsed ('
  + (fixture.import_cases.length - importOk) + ' refused — two out-of-vocabulary doors, a pre-validated and an exchange-trusted bypass, '
  + 'a url, a provider account grant, a repository id and a publish authorization riding the attempt, a deploy target riding the delivered '
  + 'manifest, an invented field inside a file entry, an exchange delivery without its manifest and a manual upload claiming one, a tampered '
  + 'file, a missing file, an extra file, a staged identity that disagrees with the delivery, an unsorted set and a wrong kind all rehearsed), '
  + publicationOk + ' publication(s) authorized at the end of the explicit journey, both preview stages rehearsed ('
  + (fixture.publication_cases.length - publicationOk) + ' refused — nothing staged, no preview, a preview of other bytes, a stage named public '
  + 'and a visibility field claiming it, an unconnected account, no connection record, no approval, an unmarked approval, an approval of other '
  + 'bytes, a repository name, provider credentials, a deploy target and a token riding the attempt or the connections, and two shape failures '
  + 'all rehearsed), all '
  + REFUSAL_CODES.length + ' refusal codes rehearsed across 2 identical passes; the canonical journey is one content identity — the frozen '
  + 'manifest\'s own digest delivered, staged, previewed and approved — and the manual door walks the identical G6; the manifest and '
  + 'file-entry allowlists still equal the frozen manifest\'s own field sets and the claim-exchange module\'s own; the handoff contract still '
  + 'carries its owner-authorizes, publication-gate and no-credentials lines, the claim-exchange contract still carries its no-deployment '
  + 'line and its deferral of this workstream, the direct-download contract still carries the milestone\'s manual-fallback line and the import '
  + 'path it names, and the lifecycle still carries G6\'s own question; and the module surface imports nothing and cannot fetch, stage, '
  + 'connect, provision or deploy anything');
