import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PREVIEW_LINK_RULES_VERSION,
  BANNER_MARKERS,
  DEFAULT_TTL_DAYS,
  MAX_TTL_DAYS,
  PAYMENT_DENYLIST,
  PREVIEW_CHROME,
  REFUSAL_CODES,
  ROBOTS_TXT,
  SERVE_HEADERS,
  TOKEN_MIN_ENTROPY_BITS,
  TOKEN_PATTERN,
  checkServedPage,
  issueLink,
  resolveLink,
  revokeLink,
  safeFailureResponse,
  tokenSha256,
  wrapServedPage
} from '../src/preview/preview-link-rules.mjs';
import { outreachEligible } from '../src/approval/approval-rules.mjs';

// Freezes the preview links and safety contract
// (docs/contracts/PREVIEW-LINKS-AND-SAFETY.md) against its fictional
// fixture, tests/fixtures/preview/preview-links.json. The rules live in
// src/preview/preview-link-rules.mjs (pure, offline) so the serve-time
// preview flow and this check cannot drift apart. The check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. replays the frozen issuance and revocation log and requires the
//      replay to reproduce every stored link record exactly — over the
//      artifact storage contract's own frozen versions
//      (tests/fixtures/artifacts/), and only an outreach-eligible one —
//      so the two contracts cannot drift apart silently,
//   3. rehearses the fail-closed resolution table, including the
//      indistinguishable safe failure every refusal shares and the
//      serve-time byte re-verification against the artifacts fixture's
//      own manifest hash,
//   4. proves the canonical serve-time chrome passes its own rules over
//      the artifacts fixture's delivered index.html, and rehearses every
//      banner, robots, form and payment violation on frozen bad pages,
//   5. refuses every fail-closed shape with its stable code, and
//      requires every frozen refusal code to be rehearsed, so no dead
//      vocabulary can accrete.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// preview origin, R2, a real prospect, a sent link, or a real browser;
// the G3/G4 judgments stay human (ADR 0004), and a link visit is never
// treated as confirmed identity.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'preview', 'preview-links.json');
const artifactsDir = path.join(root, 'tests', 'fixtures', 'artifacts');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '04bcbc0ac7e3ecab3959c97a99e519139998ee76f01bc02f1a1a7f7ac1cdff69';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract numbers (PREVIEW-LINKS-AND-SAFETY §1/§2/§5).
if (PREVIEW_LINK_RULES_VERSION !== 1) fail('preview-link-rules PREVIEW_LINK_RULES_VERSION drifted from the contract revision');
if (DEFAULT_TTL_DAYS !== 30 || MAX_TTL_DAYS !== 30) fail('the TTL drifted from the frozen 30-day default and maximum');
if (TOKEN_MIN_ENTROPY_BITS !== 128) fail('TOKEN_MIN_ENTROPY_BITS drifted from the frozen 128-bit minimum');
if (!TOKEN_PATTERN.test('8kM2vQ7pXwLzR4nT9bYsHa3e') || TOKEN_PATTERN.test('preview-1')) {
  fail('TOKEN_PATTERN drifted from the frozen 22–64 char URL-safe shape');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'malformed_token', 'derived_token', 'invalid_expiry', 'ttl_exceeds_max',
  'version_not_eligible', 'live_link_exists', 'unknown_supersedes',
  'method_not_handled', 'unknown_token', 'link_revoked', 'link_expired',
  'lead_suppressed', 'hash_mismatch', 'business_name_required',
  'not_html_page', 'banner_missing', 'banner_hidden', 'banner_wording',
  'banner_not_text', 'robots_meta_missing', 'form_method_post',
  'formaction_attribute', 'payment_mechanism'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');
if (JSON.stringify(SERVE_HEADERS) !== JSON.stringify({ 'X-Robots-Tag': 'noindex, noarchive', 'Cache-Control': 'private, no-store' })) {
  fail('SERVE_HEADERS drifted from the frozen robots and cache controls');
}
if (ROBOTS_TXT !== 'User-agent: *\nDisallow: /\n') fail('ROBOTS_TXT drifted from the frozen disallow-all robots.txt');
if (!PAYMENT_DENYLIST.includes('paypal.com') || !PAYMENT_DENYLIST.includes('stripe.com')) {
  fail('PAYMENT_DENYLIST must at minimum refuse paypal.com and stripe.com');
}
if (JSON.stringify(BANNER_MARKERS) !== JSON.stringify(['unofficial', 'unsolicited', 'not affiliated'])) {
  fail('BANNER_MARKERS drifted from the frozen unofficial-banner markers');
}
if (!PREVIEW_CHROME.bannerHtml.includes('id="unofficial-preview-banner"')
  || !PREVIEW_CHROME.bannerHtml.includes('{business_name}')) {
  fail('the canonical banner lost its anchor id or business-name slot');
}

// Link records carry the link, never contact or eligibility — eligibility
// is derived at serve, mirroring the storage and approval contracts'
// no-contact-fields discipline.
const forbiddenRecordFields = ['contact_email', 'contact_phone', 'recipient',
  'preview_url', 'outreach_eligible', 'contactable', 'eligible'];

// Cross-read: the artifact storage contract's frozen versions of the same
// fictional lead — the pinned version's stored approval state, QA result
// and manifest hashes all come from there.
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
if (fixture.kind !== 'preview-links-fixture') fail('fixture.kind must be preview-links-fixture');
const frozenAt = Date.parse(fixture.frozen_at);
if (!Number.isFinite(frozenAt)) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
for (const entry of fixture.issuance_log) {
  const instant = entry.action === 'revoke'
    ? Date.parse(entry.revocation.revoked_at)
    : Date.parse(entry.input.issued_at);
  if (instant > frozenAt) fail(entry.name + ': an issuance-log instant is dated after the fixture freeze');
}
const identifiers = {
  workspace_id: fixture.workspace_id,
  lead_ref: fixture.lead_ref,
  business_name: fixture.business_name,
  city: fixture.city
};
if (fixture.workspace_id !== [...stored.values()][0].workspace_id
  || fixture.lead_ref !== [...stored.values()][0].lead_ref) {
  fail('fixture header must reuse the artifacts fixture workspace and lead');
}
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

// 2. Replay the issuance and revocation log over the frozen versions.
const storedByName = new Map(fixture.stored_links.map((entry) => [entry.name, entry.record]));
const replayed = new Map();
for (const entry of fixture.issuance_log) {
  if (entry.action === 'issue') {
    const version = stored.get(entry.input.artifact_id);
    if (!version) fail(entry.name + ': issuance pins a version the artifacts fixture does not store: ' + entry.input.artifact_id);
    // Eligibility is the approval contract's derivation; a link may only
    // pin an eligible version, so rejected output cannot be previewed.
    if (!outreachEligible({ approval_state: version.approval_state, qa_result: version.qa.result })) {
      fail(entry.name + ': the frozen log issues on a version that is not outreach-eligible');
    }
    const result = issueLink({ ...entry.input, identifiers: { ...identifiers, artifact_id: entry.input.artifact_id } });
    if (!result.ok) fail(entry.name + ': the frozen issuance was refused: ' + result.refusal);
    // The replayed record must be the stored record it names — full
    // equality is proven against the final replayed state below, once
    // later log entries have applied supersessions and revocations.
    const expected = storedByName.get(entry.expected.record);
    if (!expected) fail(entry.name + ': issuance names an unstored link record: ' + entry.expected.record);
    if (result.record.token_sha256 !== expected.token_sha256) {
      fail(entry.name + ': the replayed record does not name the stored record ' + entry.expected.record);
    }
    if (result.record.token_sha256 !== tokenSha256(entry.input.token)) {
      fail(entry.name + ': the stored token hash does not pin the issued token');
    }
    replayed.set(result.record.token_sha256, JSON.parse(JSON.stringify(result.record)));
    // A supersession revokes the named link at the same instant.
    if (result.record.supersedes) {
      const previous = replayed.get(result.record.supersedes);
      if (!previous) fail(entry.name + ': supersedes names a link the replay has not issued');
      previous.revoked_at = result.record.issued_at;
      previous.revoked_by = 'preview-link-issuance';
      previous.revoke_reason = 'superseded by ' + result.record.token_sha256;
    }
  } else if (entry.action === 'revoke') {
    const target = replayed.get(tokenSha256(entry.token));
    if (!target) fail(entry.name + ': revocation targets a link the replay has not issued');
    const result = revokeLink(target);
    if (!result.ok) fail(entry.name + ': the frozen revocation was refused: ' + result.refusal);
    if (!isoInstant(entry.revocation.revoked_at) || !entry.revocation.revoked_by.trim() || !entry.revocation.revoke_reason.trim()) {
      fail(entry.name + ': a revocation must carry a valid instant, a non-empty identity and a reason');
    }
    Object.assign(target, entry.revocation);
  } else {
    fail(entry.name + ': uncontracted issuance-log action ' + entry.action);
  }
}
// Every stored record was reproduced exactly, and nothing else was issued.
for (const [name, record] of storedByName) {
  const replay = replayed.get(record.token_sha256);
  if (!replay) fail('stored link ' + name + ' was never produced by the replay');
  if (JSON.stringify(replay) !== JSON.stringify(record)) {
    fail('stored link ' + name + ': replay produced a different final record');
  }
  for (const field of forbiddenRecordFields) {
    if (field in record) fail('stored link ' + name + ': a link record must not carry the contact/eligibility field ' + field);
  }
  if (!stored.has(record.artifact_id)) fail('stored link ' + name + ' pins an unknown artifact: ' + record.artifact_id);
  if (stored.get(record.artifact_id).approval_state !== 'approved') {
    fail('stored link ' + name + ' must pin an approved version');
  }
}
if (replayed.size !== storedByName.size) fail('the replay issued links the fixture does not store');

// The manifest hash the served bytes must re-verify against: the
// artifacts fixture's own entry for files/index.html.
const manifest = JSON.parse(fs.readFileSync(path.join(artifactsDir, 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', 'manifest.json'), 'utf8'));
const indexEntry = manifest.files.find((file) => file.path === 'index.html');
if (!indexEntry) fail('the artifacts fixture manifest carries no files/index.html to serve');

// 3. Resolution table: every case over the frozen records, fail closed.
const firedCodes = new Set();
let served = 0, refusals = 0;
for (const c of fixture.resolution_cases) {
  const link = c.stored_link ? storedByName.get(c.stored_link) : c.link;
  const token = c.stored_link
    ? fixture.issuance_log.find((entry) => entry.action === 'issue' && tokenSha256(entry.input.token) === link.token_sha256)?.input.token
    : c.token;
  if (!token) fail((c.name || 'resolution case') + ': no token for the link under test');
  // A case that serves must project the stored version's own state — a
  // serve decision is grounded in storage, so resolution and storage
  // cannot drift apart silently. Refusal cases may project hypothetical
  // states (a G3 revoke after issuance, a bypassed issuance) by design.
  if (c.stored_link && c.expected === 'serve') {
    const pinned = stored.get(link.artifact_id);
    if (JSON.stringify(c.version) !== JSON.stringify({ approval_state: pinned.approval_state, qa_result: pinned.qa.result })) {
      fail((c.name || 'resolution case') + ': the version projection must match the stored version');
    }
    if (outreachEligible(c.version) !== outreachEligible({ approval_state: pinned.approval_state, qa_result: pinned.qa.result })) {
      fail((c.name || 'resolution case') + ': the mirrored eligibility drifted from the approval contract\'s derivation');
    }
  }
  const manifest_sha256 = indexEntry.sha256;
  const file_sha256 = c.file_sha256_override ?? manifest_sha256;
  const result = resolveLink(
    { method: c.method, token, link, version: c.version, suppressed: c.suppressed, file_sha256, manifest_sha256 },
    c.now
  );
  if (c.expected === 'serve') {
    if (!result.ok) fail((c.name || 'resolution case') + ': unexpected refusal ' + result.refusal);
    if (JSON.stringify(result.headers) !== JSON.stringify(SERVE_HEADERS)) {
      fail((c.name || 'resolution case') + ': a served page must carry the frozen robots and cache headers');
    }
    served += 1;
  } else {
    if (result.ok) fail((c.name || 'resolution case') + ': expected refusal ' + c.expected_refusal + ', got a serve');
    if (result.refusal !== c.expected_refusal) {
      fail((c.name || 'resolution case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
    }
    if (!REFUSAL_CODES.includes(result.refusal)) {
      fail((c.name || 'resolution case') + ': uncontracted refusal code ' + result.refusal);
    }
    firedCodes.add(result.refusal);
    refusals += 1;
  }
}
// Every resolution refusal answers with the one indistinguishable safe
// failure: 404, no version bytes, no business name, same headers.
const safeFailure = safeFailureResponse();
if (safeFailure.status !== 404) fail('the safe failure must be a 404');
if (JSON.stringify(safeFailure.headers) !== JSON.stringify(SERVE_HEADERS)) {
  fail('the safe failure must carry the frozen robots and cache headers');
}
if (!safeFailure.html.includes(PREVIEW_CHROME.robotsMetaHtml)) {
  fail('the safe failure page must carry the noindex/noarchive meta');
}
if (safeFailure.html.includes('unofficial-preview-banner')) {
  fail('the safe failure page must not carry the concept banner — nothing is being previewed');
}
if (safeFailure.html.toLowerCase().includes(fixture.business_name.toLowerCase())) {
  fail('the safe failure page must not name the prospect');
}

// 4. The canonical chrome passes its own rules over the artifacts
// fixture's delivered index.html; the wrap never edits delivered bytes.
const deliveredIndex = fs.readFileSync(path.join(artifactsDir, 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', 'files', 'index.html'), 'utf8');
const wrapped = wrapServedPage(deliveredIndex, { business_name: fixture.business_name });
if (!wrapped.ok) fail('the canonical wrap must accept the delivered index.html: ' + wrapped.refusal);
if (wrapped.html.includes('{business_name}')) fail('the wrap must substitute the business name');
if (!checkServedPage(wrapped.html).ok) {
  const verdict = checkServedPage(wrapped.html);
  fail('the canonical serve-time chrome must pass its own rules: ' + verdict.refusal);
}
// The banner is the first content in <body>, visible without any stylesheet.
const bannerMatch = /<div\b[^>]*\bid="unofficial-preview-banner"[^>]*>/i.exec(wrapped.html);
const bodyAt = /<body\b[^>]*>/i.exec(wrapped.html);
if (!bannerMatch || !bodyAt
  || !/^\s*$/.test(wrapped.html.slice(bodyAt.index + bodyAt[0].length, bannerMatch.index))) {
  fail('the wrap must inject the banner as the first content in <body>');
}
// The wrap adds chrome and touches nothing else: stripped of the banner
// and meta, the delivered bytes come back verbatim.
const stripped = wrapped.html
  .replace(PREVIEW_CHROME.bannerHtml.replaceAll('{business_name}', fixture.business_name), '')
  .replace(PREVIEW_CHROME.robotsMetaHtml, '');
if (stripped !== deliveredIndex) fail('the wrap must not edit any delivered byte');
// Wrapping refuses what is not a wrappable HTML page.
const notHtml = wrapServedPage('<p>plain text, no page structure</p>', { business_name: fixture.business_name });
if (notHtml.ok || notHtml.refusal !== 'not_html_page') fail('wrapping a non-page must refuse not_html_page');
firedCodes.add('not_html_page');
const noName = wrapServedPage(deliveredIndex, { business_name: '' });
if (noName.ok || noName.refusal !== 'business_name_required') fail('wrapping without a business name must refuse business_name_required');
firedCodes.add('business_name_required');

// Every frozen bad page fires its one violation.
let pageViolations = 0;
for (const c of fixture.served_page_cases) {
  const verdict = checkServedPage(c.html);
  if (verdict.ok) fail((c.name || 'served page case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
  if (verdict.refusal !== c.expected_refusal) {
    fail((c.name || 'served page case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
  }
  if (!REFUSAL_CODES.includes(verdict.refusal)) {
    fail((c.name || 'served page case') + ': uncontracted refusal code ' + verdict.refusal);
  }
  firedCodes.add(verdict.refusal);
  pageViolations += 1;
}

// 5. Fail-closed issuance rehearsals: every refusal fires on a shape that
// carries only the mistake being rehearsed.
let issuanceRefusals = 0;
for (const c of fixture.issuance_refusal_cases) {
  const result = issueLink({ ...c.input, identifiers: { ...identifiers, artifact_id: c.input.artifact_id } });
  if (result.ok) fail((c.name || 'issuance refusal case') + ': expected refusal ' + c.expected_refusal + ', got an issued link');
  if (result.refusal !== c.expected_refusal) {
    fail((c.name || 'issuance refusal case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
  }
  if (!REFUSAL_CODES.includes(result.refusal)) {
    fail((c.name || 'issuance refusal case') + ': uncontracted refusal code ' + result.refusal);
  }
  firedCodes.add(result.refusal);
  issuanceRefusals += 1;
}

// Every frozen refusal code is rehearsed; an unrehearsed code is dead
// vocabulary the contract must not carry. ('unknown_token' and
// 'link_revoked' also fire through revokeLink on edge shapes.)
if (!firedCodes.has('unknown_token')) {
  const unknownRevoke = revokeLink(null);
  if (unknownRevoke.ok || unknownRevoke.refusal !== 'unknown_token') fail('revoking an unknown link must refuse unknown_token');
  firedCodes.add('unknown_token');
}
if (!firedCodes.has('link_revoked')) {
  const reRevoke = revokeLink({ token_sha256: tokenSha256('8kM2vQ7pXwLzR4nT9bYsHa3e'), revoked_at: '2026-12-02T16:45:00.000Z' });
  if (reRevoke.ok || reRevoke.refusal !== 'link_revoked') fail('re-revoking a revoked link must refuse link_revoked');
  firedCodes.add('link_revoked');
}
const unfired = REFUSAL_CODES.filter((code) => !firedCodes.has(code));
if (unfired.length > 0) fail('refusal codes never rehearsed: ' + unfired.join(', '));

console.log('PASS: ' + fixture.issuance_log.length + ' frozen issuance/revocation record(s) replayed onto '
  + storedByName.size + ' stored link record(s) pinning only approved versions, '
  + served + ' resolution(s) served with byte re-verification against the artifacts manifest, '
  + (refusals + issuanceRefusals + pageViolations + 2) + ' fail-closed refusal(s) across all '
  + REFUSAL_CODES.length + ' codes; every refusal shares one indistinguishable '
  + safeFailure.status + ' safe failure, the unofficial banner leads every served page, and no form, payment, or tracking can ride the chrome');
