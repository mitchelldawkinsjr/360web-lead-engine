import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DIRECT_DOWNLOAD_RULES_VERSION,
  DOWNLOAD_REQUEST_FIELDS,
  CLAIM_ID_PATTERN,
  OWNER_REF_PATTERN,
  DOWNLOADABLE_CLAIM_STATES,
  DOWNLOAD_REFUSING_STATES,
  RIGHTS_MARKERS,
  LICENSE_MARKERS,
  NO_LOCK_IN_MARKERS,
  RIGHTS_NOTICE_FIELDS,
  HANDOFF_OFFER_MODES,
  HANDOFF_OFFER_FIELDS,
  FALLBACK_INSTRUCTION_MARKER,
  REFUSAL_CODES,
  authorizeDownload,
  checkRightsNotice,
  checkHandoffOffer
} from '../src/claim/direct-download-rules.mjs';
import { FREE_ROUTE_STEPS } from '../src/claim/claim-cta-rules.mjs';

// Freezes the direct ZIP download, rights and ownership-portability
// contract (docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md) against
// its fictional fixture, tests/fixtures/claim/direct-download.json.
// The rules live in src/claim/direct-download-rules.mjs (pure,
// offline, no imports at all) so the contract cannot drift from its
// enforcement — the role src/claim/owner-verification-rules.mjs
// plays for the second M4 bullet. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the canonical
//      request and claim are the claim-bundle fixture's own frozen
//      ticket (field by field, state minted by that ticket's own
//      definition), and the canonical notice's identity fields are
//      the frozen manifest's own,
//   3. imports the cross-contract facts instead of trusting them:
//      the handoff contract's §5 state table must still partition
//      exactly into this module's two exported sets, the CTA
//      module's own FREE_ROUTE_STEPS must still carry the
//      zip_download step this gate completes, the CTA contract must
//      still name this workstream in its deferral table, ADR 0003
//      must still carry its download and rejected-mandatory-hosting
//      decisions, the ownership boundaries must still carry their
//      never-gated and no-ownership-loss lines, the artifact
//      storage contract must still carry its claim-gated-download
//      line and LICENSES.txt half, and the frozen artifact
//      fixture's own LICENSES.txt must still tell both
//      documentation halves,
//   4. replays the gate, notice and offer tables and requires every
//      verdict to reproduce exactly — the no-log and
//      wrong-claimant requests rehearse the no-link discipline, the
//      seven downloadable states rehearse no-ownership-loss across
//      the whole provider journey (a consumed or replay-denied
//      ticket never consumed the site), and every marker removal
//      rehearses its own named refusal,
//   5. verifies the module's export surface: exactly the frozen
//      names, no imports at all, and no send-, fetch-, charge- or
//      provisioning-shaped function — the module structurally
//      cannot serve a byte, only decide who may receive one,
//   6. requires every frozen refusal code, claim state, marker and
//      offer mode to be rehearsed, so no dead vocabulary can
//      accrete, and replays every table a second time requiring
//      byte-identical output.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// claim origin, a real claimer, a served byte, or R2; per-deploy
// evidence is G7's job — and it serves nothing outside the
// workspace's own claim log, charges nothing, and provisions nobody.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'direct-download.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const handoffPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'claim-handoff.json');
const handoffDocPath = path.join(root, 'docs', 'contracts', 'SITE-BUNDLE-AND-CLAIM-HANDOFF.md');
const ctaDocPath = path.join(root, 'docs', 'contracts', 'CLAIM-CTA-AND-TIER-OFFERS.md');
const storageDocPath = path.join(root, 'docs', 'contracts', 'ARTIFACT-VERSIONS-AND-STORAGE.md');
const adrPath = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const ownershipDocPath = path.join(root, 'docs', 'architecture', 'OWNERSHIP-BOUNDARIES.md');
const artifactLicensesPath = path.join(root,
  'tests', 'fixtures', 'artifacts', 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', 'files', 'LICENSES.txt');
const modulePath = path.join(root, 'src', 'claim', 'direct-download-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '5e8ef18511d2ac952731a870892216949d015b9c5df902d57e0d8c6d09044f62';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (DIRECT-ZIP-DOWNLOAD-AND-RIGHTS §1–§5).
if (DIRECT_DOWNLOAD_RULES_VERSION !== 1) fail('direct-download-rules DIRECT_DOWNLOAD_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(DOWNLOAD_REQUEST_FIELDS) !== JSON.stringify([
  'workspace_id', 'owner_ref', 'claim_id', 'artifact_id', 'bundle_sha256'
])) fail('DOWNLOAD_REQUEST_FIELDS drifted from the frozen request allowlist');
if (String(CLAIM_ID_PATTERN) !== String(/^claim_[0-9a-f]{20}$/)) {
  fail('CLAIM_ID_PATTERN drifted from the claim record\'s own frozen pattern');
}
if (String(OWNER_REF_PATTERN) !== String(/^ovr_[0-9a-f]{20}$/)) {
  fail('OWNER_REF_PATTERN drifted from the verification record\'s own frozen pattern');
}
if (JSON.stringify(RIGHTS_MARKERS) !== JSON.stringify(['you own', 'modify', 'host anywhere'])) {
  fail('RIGHTS_MARKERS drifted from the frozen rights grant markers');
}
if (JSON.stringify(LICENSE_MARKERS) !== JSON.stringify(['LICENSES.txt'])) {
  fail('LICENSE_MARKERS drifted from the frozen license documentation markers');
}
if (JSON.stringify(NO_LOCK_IN_MARKERS) !== JSON.stringify(['no account', 'no provider'])) {
  fail('NO_LOCK_IN_MARKERS drifted from the frozen no-lock-in markers');
}
if (JSON.stringify(RIGHTS_NOTICE_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256', 'statement'
])) fail('RIGHTS_NOTICE_FIELDS drifted from the frozen notice allowlist');
if (JSON.stringify(HANDOFF_OFFER_MODES) !== JSON.stringify(['available', 'unavailable'])) {
  fail('HANDOFF_OFFER_MODES drifted from the frozen two-mode vocabulary');
}
if (JSON.stringify(HANDOFF_OFFER_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'lead_ref', 'mode', 'required', 'fallback_note'
])) fail('HANDOFF_OFFER_FIELDS drifted from the frozen offer allowlist');
if (FALLBACK_INSTRUCTION_MARKER !== 'upload') {
  fail('FALLBACK_INSTRUCTION_MARKER drifted from the frozen fallback instruction marker');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'download_request_malformed', 'claim_unauthorized', 'claim_revoked', 'claim_expired',
  'artifact_version_mismatch',
  'rights_notice_malformed', 'rights_notice_overprivileged', 'rights_undisclosed',
  'license_undisclosed', 'lock_in_undisclosed',
  'handoff_offer_malformed', 'handoff_offer_required', 'handoff_fallback_missing'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// 1. Fixture envelope. The workspace is the claim-bundle fixture's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'direct-download-fixture') fail('fixture.kind must be direct-download-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');

// 2. Cross-reads: the canonical request and claim are the handoff
// fixture's own frozen ticket, field by field; the canonical notice's
// identity fields are the frozen manifest's own; the canonical offers
// are scoped to the manifest's own workspace and lead.
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
const ticket = handoff.ticket.claims;
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
for (const field of ['claim_id', 'workspace_id', 'owner_ref', 'artifact_id', 'bundle_sha256']) {
  if (fixture.canonical.request[field] !== ticket[field]) {
    fail('the canonical request\'s ' + field + ' must be the handoff ticket\'s own');
  }
}
for (const field of ['claim_id', 'workspace_id', 'lead_ref', 'owner_ref',
  'artifact_id', 'bundle_sha256', 'iat', 'exp']) {
  if (fixture.canonical.claim[field] !== ticket[field]) {
    fail('the canonical claim\'s ' + field + ' must be the handoff ticket\'s own');
  }
}
if (fixture.canonical.claim.tier !== ticket.tier || fixture.canonical.claim.state !== 'minted') {
  fail('the canonical claim must be the ticket\'s own tier and the minted state a sealed-at-G5 ticket is by the handoff contract\'s own table');
}
if (handoff.ticket.single_use !== true) {
  fail('the handoff fixture\'s own ticket must still be single use — the claim family\'s shared story');
}
for (const field of ['workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256']) {
  if (fixture.canonical.notice[field] !== manifest[field]) {
    fail('the canonical notice\'s ' + field + ' must be the claim-bundle manifest\'s own');
  }
}
for (const offer of [fixture.canonical.offers.available, fixture.canonical.offers.unavailable]) {
  if (offer.workspace_id !== manifest.workspace_id || offer.lead_ref !== manifest.lead_ref) {
    fail('the canonical offers must be scoped to the manifest\'s own workspace and lead');
  }
}

// 3. The cross-contract facts, imported and asserted against the
// owning contracts' own frozen text — never restated in the module.
const handoffDoc = fs.readFileSync(handoffDocPath, 'utf8');
const lifecycleSection = /## 5\. Lifecycle([\s\S]*?)(?=\nThe launch outcome event)/.exec(handoffDoc);
if (!lifecycleSection) fail('the handoff contract no longer carries its §5 lifecycle state table');
const handoffStates = Array.from(lifecycleSection[1].matchAll(/^\| `([a-z_]+)` \|/gm), (m) => m[1]);
const partitioned = DOWNLOADABLE_CLAIM_STATES.concat(DOWNLOAD_REFUSING_STATES).sort();
const docStatesSorted = handoffStates.slice().sort();
if (handoffStates.length !== 9
  || JSON.stringify(partitioned) !== JSON.stringify(docStatesSorted)) {
  fail('this module\'s state partition no longer covers the handoff contract\'s own §5 states exactly: '
    + JSON.stringify(docStatesSorted) + ' vs ' + JSON.stringify(partitioned));
}
if (!FREE_ROUTE_STEPS.includes('zip_download')) {
  fail('the claim CTA module\'s own FREE_ROUTE_STEPS no longer carries the zip_download step this gate completes');
}
// Doc prose wraps; markers are matched over collapsed whitespace.
const docIncludes = (text, marker) =>
  text.replace(/\s+/g, ' ').includes(marker.replace(/\s+/g, ' '));
for (const [file, marker] of [
  [ctaDocPath, 'M4 direct-download workstream'],
  [adrPath, 'downloadable without payment or a sales call'],
  [adrPath, 'optional L&O import or independent deployment'],
  [adrPath, 'Mandatory hosting subscription'],
  [adrPath, 'may host it anywhere'],
  [ownershipDocPath, 'The free claim is never gated'],
  [ownershipDocPath, 'No ownership loss'],
  [storageDocPath, 'claim-gated download'],
  [storageDocPath, 'LICENSES.txt']
]) {
  if (!docIncludes(fs.readFileSync(file, 'utf8'), marker)) {
    fail('a boundary this contract imports is gone from its owning document: ' + marker + ' (' + file + ')');
  }
}
const artifactLicenses = fs.readFileSync(artifactLicensesPath, 'utf8');
for (const marker of ['Rights pass through', 'No third-party']) {
  if (!docIncludes(artifactLicenses, marker)) {
    fail('the frozen artifact fixture\'s own LICENSES.txt no longer tells both documentation halves: ' + marker);
  }
}

// The canonical shapes pass their own rules.
const canonicalGate = authorizeDownload({
  request: fixture.canonical.request,
  claims: [fixture.canonical.claim]
});
if (!canonicalGate.ok) {
  fail('the canonical download refuses its own gate: ' + canonicalGate.refusal);
}
const canonicalNoticeVerdict = checkRightsNotice(fixture.canonical.notice);
if (!canonicalNoticeVerdict.ok) {
  fail('the canonical notice refuses its own check: ' + canonicalNoticeVerdict.refusal);
}
for (const offer of [fixture.canonical.offers.available, fixture.canonical.offers.unavailable]) {
  const verdict = checkHandoffOffer(offer);
  if (!verdict.ok) {
    fail('a canonical offer refuses its own check: ' + verdict.refusal);
  }
}
// The canonical notice statement carries every frozen marker, and the
// canonical fallback notes are instructions.
const lowerHas = (text, marker) => String(text ?? '').toLowerCase().includes(marker.toLowerCase());
for (const marker of RIGHTS_MARKERS.concat(LICENSE_MARKERS, NO_LOCK_IN_MARKERS)) {
  if (!lowerHas(fixture.canonical.notice.statement, marker)) {
    fail('the canonical notice statement must carry the frozen marker: ' + marker);
  }
}
for (const offer of [fixture.canonical.offers.available, fixture.canonical.offers.unavailable]) {
  if (!lowerHas(offer.fallback_note, FALLBACK_INSTRUCTION_MARKER)) {
    fail('the canonical ' + offer.mode + ' offer\'s fallback note must name the manual upload path');
  }
}

// 4. Module surface: pure, offline, no imports at all, and
// structurally unable to send, fetch, charge or provision anything.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^\n]*?from\s'[^']*';/g),
  (m) => m[0].trim());
if (importLines.length !== 0) {
  fail('the rules module must import nothing at all — the cross-contract reads are enforced by this check, not restated in the module');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'authorizeDownload', 'checkHandoffOffer', 'checkRightsNotice'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'CLAIM_ID_PATTERN', 'DIRECT_DOWNLOAD_RULES_VERSION', 'DOWNLOADABLE_CLAIM_STATES',
  'DOWNLOAD_REFUSING_STATES', 'DOWNLOAD_REQUEST_FIELDS', 'FALLBACK_INSTRUCTION_MARKER',
  'HANDOFF_OFFER_FIELDS', 'HANDOFF_OFFER_MODES', 'LICENSE_MARKERS', 'NO_LOCK_IN_MARKERS',
  'OWNER_REF_PATTERN', 'REFUSAL_CODES', 'RIGHTS_MARKERS', 'RIGHTS_NOTICE_FIELDS'
].sort())) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of exportedFunctions) {
  if (/(send|mail|deliver|dispatch|charge|checkout|purchase|book|schedule|fetch|provision)/i.test(name)) {
    fail('no send-, fetch-, charge- or provisioning-shaped export may exist in the module surface: ' + name);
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
const okCaseStates = new Set();
const refusedCaseStates = new Set();
const okOfferModes = new Set();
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
const claimStatesOf = (c) => (c.claims ?? []).map((entry) =>
  (entry === 'canonical' ? fixture.canonical.claim.state : entry.state));

// 5. The gate table: authorizeDownload over the built request and
// claim log. The string 'canonical' marks the canonical entry for a
// slot; anything else is spelled out in full.
const buildAuthorizationInput = (c) => ({
  request: c.request === 'canonical' ? fixture.canonical.request : c.request,
  claims: (c.claims ?? []).map((entry) =>
    (entry === 'canonical' ? fixture.canonical.claim : entry))
});
const runAuthorizationCase = (c) => {
  requireMarked(c, 'authorization case');
  return authorizeDownload(buildAuthorizationInput(c));
};

// 6. The notice table: checkRightsNotice over each frozen notice.
const runNoticeCase = (c) => {
  requireMarked(c, 'notice case');
  return checkRightsNotice(c.notice === 'canonical' ? fixture.canonical.notice : c.notice);
};

// 7. The offer table: checkHandoffOffer over each frozen offer.
// 'canonical' is the available offer, 'canonical_unavailable' the
// unavailable one.
const runOfferCase = (c) => {
  requireMarked(c, 'offer case');
  const offer = c.offer === 'canonical' ? fixture.canonical.offers.available
    : (c.offer === 'canonical_unavailable' ? fixture.canonical.offers.unavailable : c.offer);
  return { verdict: checkHandoffOffer(offer), offer };
};

const tables = [
  [fixture.authorization_cases, runAuthorizationCase, 'authorization'],
  [fixture.notice_cases, runNoticeCase, 'notice'],
  [fixture.offer_cases, runOfferCase, 'offer']
];

const outputs = [];
let authorizationOk = 0;
let noticeOk = 0;
let offerOk = 0;
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const result = run(c);
    const verdict = label === 'offer' ? result.verdict : result;
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      if (label === 'authorization') {
        authorizationOk += 1;
        for (const state of claimStatesOf(c)) okCaseStates.add(state);
        if (c.expected_delivery
          && stableStringify(verdict.delivery) !== stableStringify(c.expected_delivery)) {
          fail((c.name || 'authorization case') + ': delivery mismatch:\n'
            + '  produced: ' + stableStringify(verdict.delivery) + '\n'
            + '  expected: ' + stableStringify(c.expected_delivery));
        }
      }
      if (label === 'notice') {
        noticeOk += 1;
        if (c.expected_notice
          && stableStringify(verdict.notice) !== stableStringify(c.expected_notice)) {
          fail((c.name || 'notice case') + ': notice mismatch:\n'
            + '  produced: ' + stableStringify(verdict.notice) + '\n'
            + '  expected: ' + stableStringify(c.expected_notice));
        }
      }
      if (label === 'offer') {
        offerOk += 1;
        okOfferModes.add(result.offer.mode);
        if (c.expected_offer
          && stableStringify(verdict.offer) !== stableStringify(c.expected_offer)) {
          fail((c.name || 'offer case') + ': offer mismatch:\n'
            + '  produced: ' + stableStringify(verdict.offer) + '\n'
            + '  expected: ' + stableStringify(c.expected_offer));
        }
      }
    } else {
      expectRefusal(verdict, c, label + ' case');
      if (label === 'authorization') {
        for (const state of claimStatesOf(c)) refusedCaseStates.add(state);
      }
    }
    outputs.push(stableStringify(label === 'offer' ? result.verdict : verdict));
  }
}

// 8. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const result = run(c);
    secondPass.push(stableStringify(label === 'offer' ? result.verdict : result));
  }
}
for (let index = 0; index < outputs.length; index += 1) {
  if (outputs[index] !== secondPass[index]) {
    fail('case ' + index + ' is not replay-stable across two identical passes');
  }
}

// 9. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary
// the contract must not carry.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unrehearsedStates = DOWNLOADABLE_CLAIM_STATES.filter((state) => !okCaseStates.has(state));
if (unrehearsedStates.length > 0) {
  fail('downloadable claim states never rehearsed in an ok case: ' + unrehearsedStates.join(', ')
    + ' — no ownership loss is only real if every provider-journey state is proven to still download');
}
for (const state of DOWNLOAD_REFUSING_STATES) {
  if (!refusedCaseStates.has(state)) {
    fail('the refusing claim state ' + state + ' is never rehearsed — both ownership-ending states are load-bearing');
  }
}
const unrehearsedModes = HANDOFF_OFFER_MODES.filter((mode) => !okOfferModes.has(mode));
if (unrehearsedModes.length > 0) fail('offer modes never rehearsed in an ok case: ' + unrehearsedModes.join(', '));

console.log('PASS: ' + authorizationOk + ' download authorization(s) delivering the exact bound version — '
  + 'the handoff fixture\'s own minted claim twice (the re-download consumes nothing) and every provider-journey '
  + 'state from presented to replay_denied still downloading ('
  + (fixture.authorization_cases.length - authorizationOk) + ' refused — no log, a foreign workspace, a foreign '
  + 'claimant, a revoked and an expired claim, an invented state, another version, a tampered digest, a preview '
  + 'token and a bad pattern all rehearsed), '
  + noticeOk + ' rights notice(s) passing with every rights, license and no-lock-in marker said on the page ('
  + (fixture.notice_cases.length - noticeOk) + ' refused — each marker\'s absence, a tier riding the notice and '
  + 'shape failures all rehearsed), '
  + offerOk + ' handoff offer(s) passing — available and unavailable, the manual upload fallback named in both ('
  + (fixture.offer_cases.length - offerOk) + ' refused — a required offer, a missing, a non-instruction and an '
  + 'available-mode non-instruction fallback, an unknown mode and a provider prompt riding the offer), all '
  + REFUSAL_CODES.length + ' refusal codes, all ' + DOWNLOADABLE_CLAIM_STATES.length + ' downloadable states, both '
  + 'refusing states, every marker and both offer modes rehearsed across 2 identical passes; the handoff '
  + 'contract\'s nine states still partition exactly, the CTA route still carries the zip_download step this gate '
  + 'completes, and the frozen artifact fixture\'s own LICENSES.txt still tells both documentation halves; the '
  + 'module surface imports nothing and cannot send, fetch, charge or provision anything');
