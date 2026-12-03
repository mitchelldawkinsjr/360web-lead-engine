import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLAIM_EXCHANGE_RULES_VERSION,
  EXCHANGE_REQUEST_AAD,
  EXCHANGE_TOKEN_AAD,
  EXCHANGE_REQUEST_AUDIENCE,
  EXCHANGE_TOKEN_AUDIENCE,
  EXCHANGE_TOKEN_LIFETIME_SECONDS,
  EXCHANGE_ROUTES,
  EXCHANGE_REQUEST_FIELDS,
  EXCHANGE_TOKEN_FIELDS,
  REDEEM_REQUEST_FIELDS,
  EXCHANGE_ID_PATTERN,
  CLAIM_ID_PATTERN,
  OWNER_REF_PATTERN,
  EXCHANGEABLE_CLAIM_STATES,
  EXCHANGE_REFUSING_STATES,
  DELIVERY_FIELDS,
  DELIVERY_MANIFEST_FIELDS,
  DELIVERY_MANIFEST_FILE_FIELDS,
  REFUSAL_CODES,
  authorizeMint,
  authorizeRedemption,
  checkExchangeToken,
  checkDeliveryEnvelope
} from '../src/claim/claim-exchange-rules.mjs';
import {
  DOWNLOADABLE_CLAIM_STATES,
  DOWNLOAD_REFUSING_STATES
} from '../src/claim/direct-download-rules.mjs';
import { FREE_ROUTE_STEPS } from '../src/claim/claim-cta-rules.mjs';

// Freezes the versioned claim exchange contract
// (docs/contracts/VERSIONED-CLAIM-EXCHANGE.md) against its fictional
// fixture, tests/fixtures/claim/claim-exchange.json. The rules live in
// src/claim/claim-exchange-rules.mjs (pure, offline, no imports at all)
// so the contract cannot drift from its enforcement — the role
// src/claim/direct-download-rules.mjs plays for the third M4 bullet.
// The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the canonical
//      bridge request and claim are the claim-bundle fixture's own
//      frozen ticket (field by field, in the presented state that
//      ticket has by the handoff lifecycle after the claimer's
//      redirect), the canonical token binds the same record's own
//      values, and the canonical delivery's manifest is that fixture's
//      own frozen manifest,
//   3. imports the cross-contract facts instead of trusting them: the
//      handoff contract's §5 state table must still partition exactly
//      into this module's two exported sets and still equal the
//      direct-download module's own partition, the handoff contract
//      must still carry its server-to-server fetch, re-mint lifetime
//      and publication-gate lines, the records contract must still
//      carry its re-mint lifetime row, the direct-download contract
//      must still terminate its offer at the handoff presentation,
//      ADR 0003 must still carry the optional L&O import, the
//      ownership boundaries must still carry no-ownership-loss, the
//      CTA module's own FREE_ROUTE_STEPS must still carry the
//      lo_handoff step that leads here, and the two exchange AADs
//      must differ from the owner-facing ticket's own AAD,
//   4. replays the mint, redemption and envelope tables and requires
//      every verdict to reproduce exactly — the retry inside the
//      window must return the identical delivery (retry-safe
//      consumption), the replay after it and the expired token must
//      each refuse with their own code, both ownership-ending states
//      must refuse at both counters and revocation must outrank the
//      retry, a minted or presented claim past its own exp must refuse
//      expired at both counters (handoff §5: expiry is exp passing
//      before the exchange, so a later-state claim still exchanges), a
//      token presented before its own iat must refuse, a client-supplied artifact id, a url and a deploy
//      or account grant must each refuse by shape at the counter they
//      try to enter — the manifest's own fields included — and the
//      missing store must refuse before anything is consumed, while a
//      store read whose recomputed digests disagree with the recorded
//      ones (a tampered file, a missing or an extra file, a wrong
//      archive digest) must refuse mismatch without consuming,
//   5. verifies the module's export surface: exactly the frozen
//      names, no imports at all, and no fetch-, send-, provisioning-
//      or deployment-shaped export — the one delivery-shaped name is
//      the envelope's own frozen noun and only checks its shape; the
//      module structurally cannot move a byte, only decide who may
//      receive one,
//   6. requires every frozen refusal code and exchangeable claim
//      state to be rehearsed, so no dead vocabulary can accrete, and
//      replays every table a second time requiring byte-identical
//      output.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// bridge, a real shared key, R2, or L&O's importer; per-deploy evidence
// is G7's job — and it fetches nothing, provisions nobody, and
// deploys nothing.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'claim-exchange.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const handoffPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'claim-handoff.json');
const handoffDocPath = path.join(root, 'docs', 'contracts', 'SITE-BUNDLE-AND-CLAIM-HANDOFF.md');
const recordsDocPath = path.join(root, 'docs', 'contracts', 'ARTIFACT-AND-CLAIM-RECORDS.md');
const directDownloadDocPath = path.join(root, 'docs', 'contracts', 'DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md');
const adrPath = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const ownershipDocPath = path.join(root, 'docs', 'architecture', 'OWNERSHIP-BOUNDARIES.md');
const modulePath = path.join(root, 'src', 'claim', 'claim-exchange-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '6ccae5b9e983b4ee7c86595a93a95b986774f770300e7856b007155fcf5e69a5';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (VERSIONED-CLAIM-EXCHANGE §1–§7).
if (CLAIM_EXCHANGE_RULES_VERSION !== 1) fail('claim-exchange-rules CLAIM_EXCHANGE_RULES_VERSION drifted from the contract revision');
if (EXCHANGE_REQUEST_AAD !== 'lead-engine-claim-exchange-request:v1') {
  fail('EXCHANGE_REQUEST_AAD drifted from the frozen request seal purpose');
}
if (EXCHANGE_TOKEN_AAD !== 'lead-engine-claim-exchange-token:v1') {
  fail('EXCHANGE_TOKEN_AAD drifted from the frozen token seal purpose');
}
if (EXCHANGE_REQUEST_AAD === EXCHANGE_TOKEN_AAD) {
  fail('the two exchange AADs must be distinct — per-purpose seals are the cross-purpose replay tooth');
}
if (EXCHANGE_REQUEST_AUDIENCE !== 'lead-engine') {
  fail('EXCHANGE_REQUEST_AUDIENCE drifted from the frozen bridge-request audience');
}
if (EXCHANGE_TOKEN_AUDIENCE !== 'launch-and-own') {
  fail('EXCHANGE_TOKEN_AUDIENCE drifted from the frozen token audience');
}
if (EXCHANGE_TOKEN_LIFETIME_SECONDS !== 60) {
  fail('EXCHANGE_TOKEN_LIFETIME_SECONDS drifted from the 60-second bridge lifetime the handoff contract named');
}
if (EXCHANGE_ROUTES.mint !== '/v1/claim-exchange/mint'
  || EXCHANGE_ROUTES.redeem !== '/v1/claim-exchange/redeem') {
  fail('EXCHANGE_ROUTES drifted from the frozen two-literal route pair');
}
for (const [name, route] of Object.entries(EXCHANGE_ROUTES)) {
  if (route.includes('?')) {
    fail('the ' + name + ' route may never carry a query string: ' + route);
  }
}
if (JSON.stringify(EXCHANGE_REQUEST_FIELDS) !== JSON.stringify([
  'aad', 'v', 'kind', 'aud', 'claim_id', 'workspace_id', 'owner_ref',
  'artifact_id', 'bundle_sha256', 'iat', 'exp'
])) fail('EXCHANGE_REQUEST_FIELDS drifted from the frozen bridge-request allowlist');
if (JSON.stringify(EXCHANGE_TOKEN_FIELDS) !== JSON.stringify([
  'aad', 'v', 'kind', 'aud', 'exchange_id', 'claim_id', 'workspace_id',
  'artifact_id', 'bundle_sha256', 'iat', 'exp'
])) fail('EXCHANGE_TOKEN_FIELDS drifted from the frozen token allowlist');
if (JSON.stringify(REDEEM_REQUEST_FIELDS) !== JSON.stringify(['token'])) {
  fail('REDEEM_REQUEST_FIELDS drifted from the frozen body-is-the-blob-alone allowlist');
}
if (String(EXCHANGE_ID_PATTERN) !== String(/^xch_[0-9a-f]{20}$/)) {
  fail('EXCHANGE_ID_PATTERN drifted from the frozen exchange-id pattern');
}
if (String(CLAIM_ID_PATTERN) !== String(/^claim_[0-9a-f]{20}$/)) {
  fail('CLAIM_ID_PATTERN drifted from the claim record\'s own frozen pattern');
}
if (String(OWNER_REF_PATTERN) !== String(/^ovr_[0-9a-f]{20}$/)) {
  fail('OWNER_REF_PATTERN drifted from the verification record\'s own frozen pattern');
}
if (JSON.stringify(EXCHANGEABLE_CLAIM_STATES) !== JSON.stringify([
  'minted', 'presented', 'exchanged', 'delivered', 'launched', 'abandoned', 'replay_denied'
])) fail('EXCHANGEABLE_CLAIM_STATES drifted from the frozen partition');
if (JSON.stringify(EXCHANGE_REFUSING_STATES) !== JSON.stringify(['revoked', 'expired'])) {
  fail('EXCHANGE_REFUSING_STATES drifted from the frozen partition');
}
if (JSON.stringify(DELIVERY_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'exchange_id', 'manifest', 'bundle_zip_sha256'
])) fail('DELIVERY_FIELDS drifted from the frozen delivery-envelope allowlist');
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'exchange_route_forbidden',
  'exchange_request_malformed', 'exchange_request_invalid', 'exchange_audience_mismatch',
  'claim_unauthorized', 'artifact_version_mismatch', 'claim_revoked', 'claim_expired',
  'exchange_redeem_malformed', 'exchange_token_malformed', 'exchange_token_invalid',
  'exchange_token_expired', 'exchange_replay_denied',
  'bundle_unavailable', 'bundle_mismatch',
  'exchange_delivery_malformed', 'exchange_delivery_overprivileged'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// The no-PII and no-URL teeth, asserted structurally over the frozen
// allowlists themselves: the sealed exchange shapes carry no lead
// identity and no channel value, and no field of the exchange can name
// anywhere to fetch from. The delivered manifest is scanned for
// url-shaped fields too but not for lead_ref: it is the owning
// manifest's own and carries its lead_ref by design — §7's
// no-lead-identity claim covers the two sealed shapes.
for (const [name, allowlist] of [
  ['EXCHANGE_REQUEST_FIELDS', EXCHANGE_REQUEST_FIELDS],
  ['EXCHANGE_TOKEN_FIELDS', EXCHANGE_TOKEN_FIELDS],
  ['REDEEM_REQUEST_FIELDS', REDEEM_REQUEST_FIELDS],
  ['DELIVERY_FIELDS', DELIVERY_FIELDS]
]) {
  if (allowlist.includes('lead_ref')) {
    fail(name + ' must never carry lead_ref — the exchange shapes carry binding only, never lead identity');
  }
  for (const field of allowlist) {
    if (/(url|uri|href|link|address|email|phone|channel|session|cookie)/i.test(field)) {
      fail(name + ' must never carry a url- or channel-shaped field: ' + field);
    }
  }
}
for (const [name, allowlist] of [
  ['DELIVERY_MANIFEST_FIELDS', DELIVERY_MANIFEST_FIELDS],
  ['DELIVERY_MANIFEST_FILE_FIELDS', DELIVERY_MANIFEST_FILE_FIELDS]
]) {
  for (const field of allowlist) {
    if (/(url|uri|href|link|address|email|phone|channel|session|cookie)/i.test(field)) {
      fail(name + ' must never carry a url- or channel-shaped field: ' + field);
    }
  }
}

// 1. Fixture envelope. The workspace is the claim-bundle fixture's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'claim-exchange-fixture') fail('fixture.kind must be claim-exchange-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');

// 2. Cross-reads: the canonical request and claim are the handoff
// fixture's own frozen ticket, field by field, in the presented state
// that ticket has by the handoff contract's own lifecycle after the
// claimer's redirect and before the exchange; the canonical token binds
// the same record's own values; the canonical delivery's manifest is
// the frozen manifest's own.
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
const ticket = handoff.ticket.claims;
const canonical = fixture.canonical;
// The manifest allowlists are the frozen manifest's own field sets, in
// the fixture's own order — checked rather than restated, so a new
// field on the owning manifest fails here until this contract is
// re-frozen.
if (JSON.stringify(DELIVERY_MANIFEST_FIELDS) !== JSON.stringify(Object.keys(manifest))) {
  fail('DELIVERY_MANIFEST_FIELDS must be the frozen manifest\'s own exact field set, in its own order');
}
if (JSON.stringify(DELIVERY_MANIFEST_FILE_FIELDS) !== JSON.stringify(Object.keys(manifest.files[0]))) {
  fail('DELIVERY_MANIFEST_FILE_FIELDS must be the frozen manifest\'s own file-entry field set, in its own order');
}
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
for (const field of ['claim_id', 'workspace_id', 'owner_ref', 'artifact_id', 'bundle_sha256']) {
  if (canonical.request[field] !== ticket[field]) {
    fail('the canonical bridge request\'s ' + field + ' must be the handoff ticket\'s own');
  }
}
for (const field of ['claim_id', 'workspace_id', 'lead_ref', 'owner_ref', 'tier',
  'artifact_id', 'bundle_sha256', 'iat', 'exp']) {
  if (canonical.claim[field] !== ticket[field]) {
    fail('the canonical claim\'s ' + field + ' must be the handoff ticket\'s own');
  }
}
if (canonical.claim.state !== 'presented') {
  fail('the canonical claim must be in the presented state the handoff lifecycle gives a redirected, not-yet-exchanged ticket');
}
if (handoff.ticket.single_use !== true) {
  fail('the handoff fixture\'s own ticket must still be single use — the claim family\'s shared story');
}
for (const field of ['claim_id', 'workspace_id', 'artifact_id', 'bundle_sha256']) {
  if (canonical.token[field] !== ticket[field]) {
    fail('the canonical token\'s ' + field + ' must be the handoff ticket\'s own binding');
  }
}
if (canonical.request.aad !== EXCHANGE_REQUEST_AAD
  || canonical.request.v !== 1
  || canonical.request.kind !== 'claim-exchange-request'
  || canonical.request.aud !== EXCHANGE_REQUEST_AUDIENCE) {
  fail('the canonical bridge request must carry the frozen seal purpose, kind and audience');
}
if (canonical.token.aad !== EXCHANGE_TOKEN_AAD
  || canonical.token.v !== 1
  || canonical.token.kind !== 'claim-exchange-token'
  || canonical.token.aud !== EXCHANGE_TOKEN_AUDIENCE) {
  fail('the canonical token must carry the frozen seal purpose, kind and audience');
}
if (!EXCHANGE_ID_PATTERN.test(canonical.token.exchange_id)) {
  fail('the canonical token\'s exchange_id must match the frozen pattern');
}
// The 60-second windows, and the frozen clock inside both.
for (const [name, shape] of [['request', canonical.request], ['token', canonical.token]]) {
  if (shape.exp - shape.iat !== EXCHANGE_TOKEN_LIFETIME_SECONDS) {
    fail('the canonical ' + name + '\'s window must be exactly the 60-second bridge lifetime');
  }
  if (!(canonical.now >= shape.iat && canonical.now < shape.exp)) {
    fail('the canonical clock must sit inside the canonical ' + name + '\'s live window');
  }
}
// The owner-facing ticket's own AAD must stay distinct from both
// exchange AADs — the per-purpose teeth, checked rather than assumed.
if (handoff.ticket.aad === EXCHANGE_REQUEST_AAD || handoff.ticket.aad === EXCHANGE_TOKEN_AAD) {
  fail('the owner-facing ticket\'s AAD must never equal an exchange AAD — a seal for one purpose can never open as another');
}
// The canonical delivery's manifest is the frozen manifest's own, and
// the delivery is exactly what the redemption builds from it.
const stableStringify = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
};
if (stableStringify(canonical.artifact.manifest) !== stableStringify(manifest)) {
  fail('the canonical artifact\'s manifest must be the claim-bundle fixture\'s own frozen manifest, field for field');
}
// The canonical store read is the frozen manifest's own digests: the
// stored files are the manifest's files field for field, the
// recomputed bundle digest is the manifest's own, and the computed
// archive digest is the recorded one.
if (stableStringify(canonical.artifact.stored.files) !== stableStringify(manifest.files)) {
  fail('the canonical store read\'s files must be the frozen manifest\'s own, field for field');
}
if (canonical.artifact.stored.bundle_sha256 !== manifest.bundle_sha256
  || canonical.artifact.stored.bundle_zip_sha256 !== canonical.artifact.bundle_zip_sha256) {
  fail('the canonical store read\'s recomputed digests must be the manifest\'s own bundle digest and the recorded archive digest');
}
if (stableStringify(canonical.delivery.manifest) !== stableStringify(manifest)) {
  fail('the canonical delivery\'s manifest must be the claim-bundle fixture\'s own frozen manifest, field for field');
}
if (canonical.delivery.exchange_id !== canonical.token.exchange_id
  || canonical.delivery.bundle_zip_sha256 !== canonical.artifact.bundle_zip_sha256
  || canonical.delivery.schema_version !== 1
  || canonical.delivery.kind !== 'claim-exchange-delivery') {
  fail('the canonical delivery must be exactly the envelope the redemption builds from the canonical token and store');
}
// The canonical consumed-exchange record binds the canonical token's own
// values — the retry and replay cases read it.
for (const field of ['exchange_id', 'claim_id', 'workspace_id', 'artifact_id', 'bundle_sha256', 'iat', 'exp']) {
  if (canonical.exchange[field] !== canonical.token[field]) {
    fail('the canonical exchange record\'s ' + field + ' must be the canonical token\'s own');
  }
}
if (canonical.expected_mint.aud !== EXCHANGE_TOKEN_AUDIENCE
  || canonical.expected_mint.lifetime_seconds !== EXCHANGE_TOKEN_LIFETIME_SECONDS
  || canonical.expected_mint.kind !== 'claim-exchange-token') {
  fail('the canonical mint projection must carry the frozen token kind, audience and lifetime');
}
for (const field of ['claim_id', 'workspace_id', 'artifact_id', 'bundle_sha256']) {
  if (canonical.expected_mint[field] !== ticket[field]) {
    fail('the canonical mint projection\'s ' + field + ' must be the handoff ticket\'s own binding — projected from the record, never echoed from the request');
  }
}

// 3. The cross-contract facts, imported and asserted against the owning
// contracts' own frozen text — never restated in the module.
const handoffDoc = fs.readFileSync(handoffDocPath, 'utf8');
const lifecycleSection = /## 5\. Lifecycle([\s\S]*?)(?=\nThe launch outcome event)/.exec(handoffDoc);
if (!lifecycleSection) fail('the handoff contract no longer carries its §5 lifecycle state table');
const handoffStates = Array.from(lifecycleSection[1].matchAll(/^\| `([a-z_]+)` \|/gm), (m) => m[1]);
const partitioned = EXCHANGEABLE_CLAIM_STATES.concat(EXCHANGE_REFUSING_STATES).sort();
const docStatesSorted = handoffStates.slice().sort();
if (handoffStates.length !== 9
  || JSON.stringify(partitioned) !== JSON.stringify(docStatesSorted)) {
  fail('this module\'s state partition no longer covers the handoff contract\'s own §5 states exactly: '
    + JSON.stringify(docStatesSorted) + ' vs ' + JSON.stringify(partitioned));
}
// The partition is the direct-download contract's own; the two modules
// must not drift apart either.
if (JSON.stringify(EXCHANGEABLE_CLAIM_STATES) !== JSON.stringify(DOWNLOADABLE_CLAIM_STATES)
  || JSON.stringify(EXCHANGE_REFUSING_STATES) !== JSON.stringify(DOWNLOAD_REFUSING_STATES)) {
  fail('the exchangeable/refusing partition must still equal the direct-download module\'s own — one partition, two gates');
}
if (!FREE_ROUTE_STEPS.includes('lo_handoff')) {
  fail('the claim CTA module\'s own FREE_ROUTE_STEPS no longer carries the lo_handoff step that leads to this exchange');
}
// Doc prose wraps; markers are matched over collapsed whitespace.
const docIncludes = (text, marker) =>
  text.replace(/\s+/g, ' ').includes(marker.replace(/\s+/g, ' '));
for (const [file, marker] of [
  [handoffDocPath, 'fetches the bundle server-to-server'],
  [handoffDocPath, "60-second bridge-ticket lifetime"],
  [handoffDocPath, 'lead-engine-claim-ticket:v1'],
  [handoffDocPath, "publication happens only at L&O's own gate"],
  [handoffDocPath, 'Hosting configuration is rejected'],
  [handoffDocPath, 'exp` passed before exchange'],
  [recordsDocPath, 'a server-to-server re-mint uses the 60-second bridge lifetime'],
  [directDownloadDocPath, "terminates at that contract's presentation"],
  [adrPath, 'optional L&O import'],
  [ownershipDocPath, 'No ownership loss']
]) {
  if (!docIncludes(fs.readFileSync(file, 'utf8'), marker)) {
    fail('a boundary this contract imports is gone from its owning document: ' + marker + ' (' + file + ')');
  }
}

// The canonical shapes pass their own rules, and the canonical mint
// projection is exactly what the gate returns on the canonical input.
const canonicalTokenVerdict = checkExchangeToken(canonical.token);
if (!canonicalTokenVerdict.ok) {
  fail('the canonical token refuses its own shape check: ' + canonicalTokenVerdict.refusal);
}
const canonicalMintInput = {
  method: 'POST',
  route: EXCHANGE_ROUTES.mint,
  now: canonical.now,
  presented: canonical.request,
  claims: [canonical.claim]
};
const canonicalMint = authorizeMint(canonicalMintInput);
if (!canonicalMint.ok) {
  fail('the canonical bridge request refuses its own gate: ' + canonicalMint.refusal);
}
if (stableStringify(canonicalMint.mint) !== stableStringify(canonical.expected_mint)) {
  fail('the canonical mint projection is not exactly the expected template:\n'
    + '  produced: ' + stableStringify(canonicalMint.mint) + '\n'
    + '  expected: ' + stableStringify(canonical.expected_mint));
}
const canonicalEnvelopeVerdict = checkDeliveryEnvelope(canonical.delivery);
if (!canonicalEnvelopeVerdict.ok) {
  fail('the canonical delivery envelope refuses its own check: ' + canonicalEnvelopeVerdict.refusal);
}

// 4. Module surface: pure, offline, no imports at all, and
// structurally unable to fetch, send, provision or deploy anything.
// The one delivery-shaped export name is the envelope's own frozen
// noun (claim-exchange-delivery) and it only checks the envelope's
// shape — the module decides and projects, it never moves a byte.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^\n]*?from\s'[^']*';/g),
  (m) => m[0].trim());
if (importLines.length !== 0) {
  fail('the rules module must import nothing at all — the cross-contract reads are enforced by this check, not restated in the module');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'authorizeMint', 'authorizeRedemption', 'checkDeliveryEnvelope', 'checkExchangeToken'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'CLAIM_EXCHANGE_RULES_VERSION', 'CLAIM_ID_PATTERN', 'DELIVERY_FIELDS',
  'DELIVERY_MANIFEST_FIELDS', 'DELIVERY_MANIFEST_FILE_FIELDS', 'EXCHANGE_ID_PATTERN',
  'EXCHANGE_REFUSING_STATES', 'EXCHANGE_REQUEST_AAD', 'EXCHANGE_REQUEST_AUDIENCE',
  'EXCHANGE_REQUEST_FIELDS', 'EXCHANGE_ROUTES', 'EXCHANGE_TOKEN_AUDIENCE', 'EXCHANGE_TOKEN_AAD',
  'EXCHANGE_TOKEN_FIELDS', 'EXCHANGE_TOKEN_LIFETIME_SECONDS', 'EXCHANGEABLE_CLAIM_STATES',
  'OWNER_REF_PATTERN', 'REDEEM_REQUEST_FIELDS', 'REFUSAL_CODES'
].sort())) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of exportedFunctions.concat(exportedConstants)) {
  if (/(fetch|send|mail|dispatch|charge|checkout|purchase|book|provision|deploy|publish|repo|account|signup|callback)/i.test(name)) {
    fail('no fetch-, send-, provisioning- or deployment-shaped export may exist in the module surface: ' + name);
  }
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const firedRefusals = new Set();
const okCaseStates = new Set();
const refusedCaseStates = new Set();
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
  (entry === 'canonical' ? canonical.claim.state : entry.state));

// 5. The mint table: authorizeMint over the built presented request and
// claim log. The string 'canonical' marks the canonical entry for a
// slot; anything else is spelled out in full.
const buildMintInput = (c) => ({
  method: c.method ?? 'POST',
  route: c.route ?? EXCHANGE_ROUTES.mint,
  now: c.now ?? canonical.now,
  presented: c.presented === 'canonical' ? canonical.request : c.presented,
  claims: (c.claims ?? ['canonical']).map((entry) =>
    (entry === 'canonical' ? canonical.claim : entry))
});
const runMintCase = (c) => {
  requireMarked(c, 'mint case');
  return authorizeMint(buildMintInput(c));
};

// 6. The redemption table: authorizeRedemption over the built body,
// unsealed token, claim log, store and exchange log. 'canonical' marks
// the canonical entry for a slot, 'unsealed-failed' a blob that does
// not open, 'canonical_exchange' the canonical consumed record, an
// exchanges value of 'absent' a log that was never loaded,
// 'canonical_manifest' the canonical artifact's own manifest, and
// 'absent' a missing store.
const resolveArtifact = (value) => {
  if (value === 'absent') return undefined;
  if (value === 'canonical') return canonical.artifact;
  if (value && typeof value === 'object' && value.manifest === 'canonical_manifest') {
    return { ...value, manifest: canonical.artifact.manifest };
  }
  return value;
};
const buildRedemptionInput = (c) => ({
  method: c.method ?? 'POST',
  route: c.route ?? EXCHANGE_ROUTES.redeem,
  now: c.now ?? canonical.now,
  body: c.body ?? { token: 'opaque-sealed-blob' },
  token: c.token === 'canonical' ? canonical.token
    : (c.token === 'unsealed-failed' ? null : c.token),
  claims: (c.claims ?? ['canonical']).map((entry) =>
    (entry === 'canonical' ? canonical.claim : entry)),
  artifact: resolveArtifact(c.artifact ?? 'canonical'),
  exchanges: c.exchanges === 'absent' ? undefined : (c.exchanges ?? []).map((entry) =>
    (entry === 'canonical_exchange' ? canonical.exchange : entry))
});
const runRedemptionCase = (c) => {
  requireMarked(c, 'redemption case');
  return authorizeRedemption(buildRedemptionInput(c));
};

// 7. The envelope table: checkDeliveryEnvelope over each frozen delivery.
const runEnvelopeCase = (c) => {
  requireMarked(c, 'envelope case');
  const envelope = c.envelope === 'canonical' ? canonical.delivery
    : (c.envelope && c.envelope.manifest === 'canonical_manifest'
      ? { ...c.envelope, manifest: canonical.artifact.manifest } : c.envelope);
  return { verdict: checkDeliveryEnvelope(envelope), envelope };
};

const tables = [
  [fixture.mint_cases, runMintCase, 'mint'],
  [fixture.redemption_cases, runRedemptionCase, 'redemption'],
  [fixture.envelope_cases, runEnvelopeCase, 'envelope']
];

const outputs = [];
let mintOk = 0;
let redemptionOk = 0;
let envelopeOk = 0;
const okDeliveries = [];
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const result = run(c);
    const verdict = label === 'envelope' ? result.verdict : result;
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      if (label === 'mint') {
        mintOk += 1;
        for (const state of claimStatesOf(c)) okCaseStates.add(state);
        const expectedMint = c.expected_mint === 'canonical_expected_mint'
          ? canonical.expected_mint : c.expected_mint;
        if (stableStringify(verdict.mint) !== stableStringify(expectedMint)) {
          fail((c.name || 'mint case') + ': mint projection mismatch:\n'
            + '  produced: ' + stableStringify(verdict.mint) + '\n'
            + '  expected: ' + stableStringify(expectedMint));
        }
      }
      if (label === 'redemption') {
        redemptionOk += 1;
        for (const state of claimStatesOf(c)) okCaseStates.add(state);
        if (typeof c.expected_first === 'boolean' && verdict.first !== c.expected_first) {
          fail((c.name || 'redemption case') + ': expected first=' + c.expected_first
            + ', got first=' + verdict.first);
        }
        const expectedDelivery = c.expected_delivery === 'canonical_delivery'
          ? canonical.delivery : c.expected_delivery;
        if (stableStringify(verdict.delivery) !== stableStringify(expectedDelivery)) {
          fail((c.name || 'redemption case') + ': delivery mismatch:\n'
            + '  produced: ' + stableStringify(verdict.delivery) + '\n'
            + '  expected: ' + stableStringify(expectedDelivery));
        }
        okDeliveries.push(stableStringify(verdict.delivery));
      }
      if (label === 'envelope') envelopeOk += 1;
    } else {
      expectRefusal(verdict, c, label + ' case');
      if (label !== 'envelope') {
        for (const state of claimStatesOf(c)) refusedCaseStates.add(state);
      }
    }
    outputs.push(stableStringify(label === 'envelope' ? result.verdict : verdict));
  }
}

// The retry-safety proof, stated once where it lives: the canonical
// first redemption and the in-window retry must produce byte-identical
// deliveries — consumption is recorded once, delivery is idempotent
// for the token's whole life.
if (okDeliveries.length < 2 || okDeliveries[0] !== okDeliveries[1]) {
  fail('the canonical redemption and its in-window retry must return byte-identical deliveries — retry-safe consumption');
}

// 8. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const result = run(c);
    secondPass.push(stableStringify(label === 'envelope' ? result.verdict : result));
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
const unrehearsedStates = EXCHANGEABLE_CLAIM_STATES.filter((state) => !okCaseStates.has(state));
if (unrehearsedStates.length > 0) {
  fail('exchangeable claim states never rehearsed in an ok case: ' + unrehearsedStates.join(', ')
    + ' — no ownership ends at the provider boundary, and every live, outcome or security state must still exchange');
}
for (const state of EXCHANGE_REFUSING_STATES) {
  if (!refusedCaseStates.has(state)) {
    fail('the refusing claim state ' + state + ' is never rehearsed — both ownership-ending states refuse at both counters');
  }
}

console.log('PASS: ' + mintOk + ' bridge request(s) minting a 60-second single-use token projected from the record\'s own binding ('
  + (fixture.mint_cases.length - mintOk) + ' refused — a GET, a query string, a wrong route, the owner-facing ticket\'s AAD and claims, '
  + 'a token AAD, a url riding the request, a foreign audience, a stale and an early and an overlong window, a bad pattern, no log, '
  + 'a foreign workspace, a tampered claimant, artifact and digest, a revoked claim, an expired state, a minted and a presented claim '
  + 'past their own owner-facing lifetime and one whose lifetime cannot be read, and an invented state all rehearsed), '
  + redemptionOk + ' redemption(s) delivering the frozen manifest and digests — the first consumption byte-identical to the in-window '
  + 'retry ('
  + (fixture.redemption_cases.length - redemptionOk) + ' refused — a GET and a query string, an artifact id and a url riding the body, '
  + 'an unopenable blob, the ticket and request AADs, an owner reference riding the token, a foreign audience, an overlong life, no log, '
  + 'a foreign workspace, a tampered version, a claim revoked between mint and redemption, revocation outranking the retry, an expired '
  + 'state and a presented claim past its own lifetime at the counter, a token presented before its own iat, a missing store refusing '
  + 'before anything is consumed, a manifest that does not verify, a non-digest archive checksum, a tampered stored file, a missing and '
  + 'an extra stored file, a recomputed bundle digest and a computed archive digest that disagree with the recorded ones, a corrupted '
  + 'empty manifest with a zero archive digest, and a url riding the store\'s manifest), '
  + envelopeOk + ' delivery envelope(s) passing with manifest and digests alone ('
  + (fixture.envelope_cases.length - envelopeOk) + ' refused — a url, a deploy authorization and a provider account riding the envelope, '
  + 'a url and a provider account riding the manifest and one inside a file entry, a manifest missing its files, '
  + 'and four shape failures), all '
  + REFUSAL_CODES.length + ' refusal codes and all ' + EXCHANGEABLE_CLAIM_STATES.length + ' exchangeable states rehearsed across '
  + '2 identical passes; the handoff contract\'s nine states still partition exactly and still equal the direct-download module\'s own '
  + 'partition, its expiry line (exp passed before exchange) still carries the clock rule both counters read, the manifest and '
  + 'file-entry allowlists still equal the frozen manifest\'s own field sets, the CTA route still carries the lo_handoff step that leads here, '
  + 'the two exchange AADs stay distinct from the '
  + 'owner-facing ticket\'s own, and the module surface imports nothing and cannot fetch, send, provision or deploy anything');
