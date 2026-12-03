import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ORIGIN_SEPARATION_RULES_VERSION,
  CLAIM_CHROME_ID,
  FULL_PREVIEW_HEADERS,
  ORIGIN_KINDS,
  PERMISSIONS_POLICY,
  PREVIEW_BANNER_ID,
  PREVIEW_CSP,
  PREVIEW_PROJECTION_FIELDS,
  REFUSAL_CODES,
  SESSION_BY_ORIGIN,
  SESSION_KINDS,
  SESSION_SAMESITE,
  TRACKING_TOKENS,
  TRUST_CLASSES,
  checkAuthenticatedCookie,
  checkChromeSeparation,
  checkProjection,
  checkSessionScope,
  checkUntrustedResponse,
  servableAssetPath
} from '../src/origin/origin-separation-rules.mjs';
import { PREVIEW_CHROME, SERVE_HEADERS, safeFailureResponse, wrapServedPage } from '../src/preview/preview-link-rules.mjs';

// Freezes the origin separation and serve sandbox contract
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md) against its
// fictional fixture, tests/fixtures/origin/origin-separation.json. The
// rules live in src/origin/origin-separation-rules.mjs (pure, offline)
// so the serve-time origin flow and this check cannot drift apart. The
// check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. cross-reads the artifact storage contract's frozen versions for
//      the servable asset paths — every manifest entry of both frozen
//      versions must serve — and rehearses the path refusal table,
//   3. composes the frozen untrusted response (this contract's sandbox
//      headers + the preview contract's serve headers + the preview
//      contract's canonical wrap over the delivered fixture page) and
//      rehearses the response policy: no cookie, no claim control, a
//      byte-equal sandbox CSP, and no tracking in any header or byte,
//   4. rehearses the cookie, session-scope, and projection tables over
//      the preview contract's own frozen live-link record and the
//      artifacts fixture's own version projection,
//   5. rehearses the preview/claim chrome separation, cross-scans the
//      frozen delivered files for both chrome anchors (stored bytes
//      carry neither), and requires every frozen refusal code to be
//      rehearsed, so no dead vocabulary can accrete.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// origin, a deployment, a real browser, or a real handoff; the runtime
// halves (egress, credential scope, projection transport) are G7's
// evidence and the G1 review's, and a link visit is never treated as
// confirmed identity.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'origin', 'origin-separation.json');
const artifactsDir = path.join(root, 'tests', 'fixtures', 'artifacts');
const previewFixturePath = path.join(root, 'tests', 'fixtures', 'preview', 'preview-links.json');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '13a2f1b8eb3b798556cb892ca1423c9eef9528288050775e34f5603c6aff9fce';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (ORIGIN-SEPARATION-AND-SERVE-SANDBOX §1–§6).
if (ORIGIN_SEPARATION_RULES_VERSION !== 1) fail('origin-separation-rules ORIGIN_SEPARATION_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(ORIGIN_KINDS) !== JSON.stringify(['preview', 'claim', 'admin-api'])) {
  fail('ORIGIN_KINDS drifted from the frozen three-origin split');
}
if (JSON.stringify(TRUST_CLASSES) !== JSON.stringify({
  preview: 'untrusted', claim: 'authenticated', 'admin-api': 'authenticated'
})) fail('TRUST_CLASSES drifted from the frozen two-trust-class split');
if (JSON.stringify(SESSION_BY_ORIGIN) !== JSON.stringify({
  preview: null, claim: 'owner-claim', 'admin-api': 'operator'
})) fail('SESSION_BY_ORIGIN drifted from the frozen per-origin session kinds');
if (JSON.stringify(SESSION_KINDS) !== JSON.stringify(['operator', 'owner-claim'])) {
  fail('SESSION_KINDS drifted from the frozen session vocabulary');
}
if (PREVIEW_CSP !== "default-src 'none'; img-src 'self'; media-src 'self'; "
  + "style-src 'self' 'unsafe-inline'; script-src 'self'; "
  + "manifest-src 'self'; connect-src 'none'; worker-src 'none'; "
  + "form-action 'none'; frame-ancestors 'none'; base-uri 'none'; "
  + 'sandbox allow-scripts') {
  fail('PREVIEW_CSP drifted from the frozen serve sandbox');
}
if (PERMISSIONS_POLICY !== 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), '
  + 'serial=(), bluetooth=(), browsing-topics=()') {
  fail('PERMISSIONS_POLICY drifted from the frozen feature denylist');
}
if (PREVIEW_BANNER_ID !== 'unofficial-preview-banner') {
  fail('the preview banner anchor drifted from the preview contract\'s canonical bytes');
}
if (CLAIM_CHROME_ID !== 'claim-portal-chrome') {
  fail('CLAIM_CHROME_ID drifted from the frozen claim chrome anchor');
}
if (JSON.stringify(SESSION_SAMESITE) !== JSON.stringify({ 'owner-claim': 'Lax', operator: 'Strict' })) {
  fail('SESSION_SAMESITE drifted from the frozen per-kind SameSite rules');
}
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'malformed_path', 'unsafe_path', 'path_not_in_manifest',
  'cookie_on_untrusted_origin', 'claim_control_on_untrusted_origin',
  'sandbox_csp_missing', 'tracking_in_chrome', 'chrome_crossed_origins',
  'cookie_not_host_only', 'cookie_not_secure', 'cookie_not_http_only',
  'cookie_samesite_mismatch', 'session_wrong_origin',
  'projection_overprivileged'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');
// The full frozen header set composes the preview contract's serve
// headers (imported, never restated) with this contract's sandbox
// headers — the composition is itself frozen, so a drift on either
// side breaks here.
for (const [name, value] of Object.entries(SERVE_HEADERS)) {
  if (FULL_PREVIEW_HEADERS[name] !== value) {
    fail('FULL_PREVIEW_HEADERS must compose the preview contract\'s ' + name + ' header verbatim');
  }
}
if (Object.keys(FULL_PREVIEW_HEADERS).length !== Object.keys(SERVE_HEADERS).length + 4) {
  fail('FULL_PREVIEW_HEADERS drifted from the composed frozen header set');
}
for (const token of ['googletagmanager', 'google-analytics', 'gtag(', 'fbq(', 'sendbeacon',
  'utm_source=', 'utm_medium=', 'utm_campaign=']) {
  if (!TRACKING_TOKENS.includes(token)) {
    fail('TRACKING_TOKENS must at minimum mirror the storage contract denylist token ' + token);
  }
}

// 1. Fixture envelope. Fictional hosts only, and the workspace/lead are
// the artifacts fixture's own, so the cross-reads below are grounded.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'origin-separation-fixture') fail('fixture.kind must be origin-separation-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
for (const host of Object.values(fixture.hosts)) {
  if (!host.endsWith('.example.invalid')) fail('fixture hosts must stay fictional under example.invalid: ' + host);
}

// Cross-read: the artifact storage contract's frozen versions, and the
// preview links contract's frozen live-link record.
const stored = new Map();
for (const entry of fs.readdirSync(artifactsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const generation = JSON.parse(fs.readFileSync(path.join(artifactsDir, entry.name, 'generation.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(artifactsDir, entry.name, 'manifest.json'), 'utf8'));
  stored.set(generation.artifact_id, { generation, manifest });
  if (generation.artifact_id !== entry.name) fail('artifact fixture directory ' + entry.name + ' mismatches its artifact_id');
}
const approved = stored.get(fixture.artifact_id);
if (!approved) fail('the fixture pins a version the artifacts fixture does not store: ' + fixture.artifact_id);
if (approved.generation.workspace_id !== fixture.workspace_id
  || approved.generation.lead_ref !== fixture.lead_ref) {
  fail('fixture header must reuse the artifacts fixture workspace and lead');
}
if (approved.generation.approval_state !== 'approved') {
  fail('the fixture must pin the artifacts fixture\'s approved version');
}
const previewFixture = JSON.parse(fs.readFileSync(previewFixturePath, 'utf8'));
const liveLink = previewFixture.stored_links.find((entry) => entry.name === 'live-link')?.record;
if (!liveLink || liveLink.artifact_id !== fixture.artifact_id) {
  fail('the preview fixture\'s live link must pin the same approved version');
}

// 2. Safe asset paths: every manifest entry of both frozen versions
// serves over its own manifest, and the frozen refusal table fires.
const firedCodes = new Set();
let assetPathsServed = 0;
for (const { manifest } of stored.values()) {
  const manifestPaths = manifest.files.map((file) => file.path);
  for (const manifestPath of manifestPaths) {
    const verdict = servableAssetPath(manifestPath, manifestPaths);
    if (!verdict.ok) fail('manifest path ' + manifestPath + ' must be servable: ' + verdict.refusal);
    if (verdict.path !== manifestPath) fail('a served asset must keep its manifest spelling: ' + manifestPath);
    assetPathsServed += 1;
  }
}
const approvedPaths = approved.manifest.files.map((file) => file.path);
let pathRefusals = 0;
for (const c of fixture.asset_path_cases) {
  const verdict = servableAssetPath(c.request_path, approvedPaths);
  if (verdict.ok) fail((c.name || 'asset path case') + ': expected refusal ' + c.expected_refusal + ', got a serve');
  if (verdict.refusal !== c.expected_refusal) {
    fail((c.name || 'asset path case') + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
  }
  if (!REFUSAL_CODES.includes(verdict.refusal)) {
    fail((c.name || 'asset path case') + ': uncontracted refusal code ' + verdict.refusal);
  }
  firedCodes.add(verdict.refusal);
  pathRefusals += 1;
}

// 3. The composed frozen untrusted response, and its policy table. The
// canonical content is the preview contract's own wrap over the frozen
// delivered page (built here, never restated in the fixture).
const deliveredIndex = fs.readFileSync(path.join(artifactsDir, fixture.artifact_id, 'files', 'index.html'), 'utf8');
const canonicalWrap = wrapServedPage(deliveredIndex, { business_name: fixture.business_name });
if (!canonicalWrap.ok) fail('the preview contract\'s wrap must accept the delivered index.html: ' + canonicalWrap.refusal);
const canonicalContent = (kind, suffix) => {
  let html;
  if (kind === 'safe-failure') html = safeFailureResponse().html;
  else html = canonicalWrap.html;
  return typeof suffix === 'string' ? html + suffix : html;
};
const canonicalHeaders = (c) => {
  const headers = { ...FULL_PREVIEW_HEADERS };
  for (const name of c.remove_headers ?? []) delete headers[name];
  return { ...headers, ...(c.set_headers ?? {}) };
};
let responsesOk = 0, responseRefusals = 0;
for (const c of fixture.untrusted_response_cases) {
  const result = checkUntrustedResponse({
    method: c.method,
    headers: canonicalHeaders(c),
    set_cookies: c.set_cookies,
    content: canonicalContent(c.content_kind, c.content_suffix)
  });
  if (c.expected === 'ok') {
    if (!result.ok) fail((c.name || 'response case') + ': unexpected refusal ' + result.refusal);
    responsesOk += 1;
  } else {
    if (result.ok) fail((c.name || 'response case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (result.refusal !== c.expected_refusal) {
      fail((c.name || 'response case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
    }
    if (!REFUSAL_CODES.includes(result.refusal)) {
      fail((c.name || 'response case') + ': uncontracted refusal code ' + result.refusal);
    }
    firedCodes.add(result.refusal);
    responseRefusals += 1;
  }
}
// The passing responses carry the composed set exactly, and the frozen
// constants themselves carry no tracking token.
const okHeaders = canonicalHeaders({});
for (const [name, value] of Object.entries(FULL_PREVIEW_HEADERS)) {
  if (okHeaders[name] !== value) fail('the composed header set must be byte-equal the frozen one: ' + name);
}
const frozenSurfaces = Object.values(FULL_PREVIEW_HEADERS).join('\n') + '\n'
  + PREVIEW_CHROME.bannerHtml + '\n' + PREVIEW_CHROME.safeFailureHtml;
const loweredFrozen = frozenSurfaces.toLowerCase();
for (const token of TRACKING_TOKENS) {
  if (loweredFrozen.includes(token)) fail('the frozen serve surfaces carry the tracking token ' + token);
}

// 4. Cookies, session scope, and the projection over the frozen records.
let cookiesOk = 0, cookieRefusals = 0;
for (const c of fixture.cookie_cases) {
  const result = checkAuthenticatedCookie({ origin: c.origin, cookie: c.cookie });
  if (c.expected === 'ok') {
    if (!result.ok) fail((c.name || 'cookie case') + ': unexpected refusal ' + result.refusal);
    cookiesOk += 1;
  } else {
    if (result.ok) fail((c.name || 'cookie case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (result.refusal !== c.expected_refusal) {
      fail((c.name || 'cookie case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
    }
    if (!REFUSAL_CODES.includes(result.refusal)) {
      fail((c.name || 'cookie case') + ': uncontracted refusal code ' + result.refusal);
    }
    firedCodes.add(result.refusal);
    cookieRefusals += 1;
  }
}
let sessionsOk = 0, sessionRefusals = 0;
for (const c of fixture.session_scope_cases) {
  const result = checkSessionScope({ origin: c.origin, session: c.session });
  if (c.expected === 'ok') {
    if (!result.ok) fail((c.name || 'session case') + ': unexpected refusal ' + result.refusal);
    sessionsOk += 1;
  } else {
    if (result.ok) fail((c.name || 'session case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (result.refusal !== c.expected_refusal) {
      fail((c.name || 'session case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
    }
    if (!REFUSAL_CODES.includes(result.refusal)) {
      fail((c.name || 'session case') + ': uncontracted refusal code ' + result.refusal);
    }
    firedCodes.add(result.refusal);
    sessionRefusals += 1;
  }
}
// The canonical projection is the frozen live-link record pruned to the
// allowlist, the stored version's approval/QA projection, the
// suppression boolean, and the manifest's own file hashes.
const canonicalProjection = {
  link: Object.fromEntries(PREVIEW_PROJECTION_FIELDS.link.map((field) => [field, liveLink[field]])),
  version: { approval_state: approved.generation.approval_state, qa_result: approved.generation.qa.result },
  lead: { suppressed: false },
  files: approved.manifest.files.map((file) => ({ path: file.path, sha256: file.sha256 }))
};
if (!checkProjection(canonicalProjection).ok) {
  const verdict = checkProjection(canonicalProjection);
  fail('the frozen live-link and version records must project exactly: ' + verdict.refusal);
}
// Minimize-data proof: the stored record's revocation identity stays
// behind; only the boolean-ish half crosses to the untrusted origin.
for (const field of ['revoked_by', 'revoke_reason']) {
  if (field in canonicalProjection.link) {
    fail('the projection must prune the stored link\'s ' + field + ' — the untrusted origin needs whether, not who or why');
  }
}
let projectionsOk = 0, projectionRefusals = 0;
for (const c of fixture.projection_cases) {
  const projection = c.extra
    ? {
      ...canonicalProjection,
      ...Object.fromEntries(Object.entries(c.extra).map(([section, fields]) => [
        section,
        { ...(canonicalProjection[section] ?? {}), ...fields }
      ]))
    }
    : canonicalProjection;
  const result = checkProjection(projection);
  if (c.expected === 'ok') {
    if (!result.ok) fail((c.name || 'projection case') + ': unexpected refusal ' + result.refusal);
    projectionsOk += 1;
  } else {
    if (result.ok) fail((c.name || 'projection case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (result.refusal !== c.expected_refusal) {
      fail((c.name || 'projection case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
    }
    if (!REFUSAL_CODES.includes(result.refusal)) {
      fail((c.name || 'projection case') + ': uncontracted refusal code ' + result.refusal);
    }
    firedCodes.add(result.refusal);
    projectionRefusals += 1;
  }
}

// 5. Preview and claim chrome, served separately: the canonical preview
// chrome passes on its own origin, the structural claim chrome passes
// on its own, every crossing refuses, and neither anchor appears in
// any stored or exported byte of the frozen versions.
let chromeOk = 0, chromeRefusals = 0;
for (const c of fixture.chrome_cases) {
  const content = typeof c.content === 'string'
    ? c.content
    : canonicalContent(c.content_kind, c.content_suffix);
  const result = checkChromeSeparation({ served_by: c.served_by, chrome: c.chrome, content });
  if (c.expected === 'ok') {
    if (!result.ok) fail((c.name || 'chrome case') + ': unexpected refusal ' + result.refusal);
    chromeOk += 1;
  } else {
    if (result.ok) fail((c.name || 'chrome case') + ': expected refusal ' + c.expected_refusal + ', got a pass');
    if (result.refusal !== c.expected_refusal) {
      fail((c.name || 'chrome case') + ': expected refusal ' + c.expected_refusal + ', got ' + result.refusal);
    }
    if (!REFUSAL_CODES.includes(result.refusal)) {
      fail((c.name || 'chrome case') + ': uncontracted refusal code ' + result.refusal);
    }
    firedCodes.add(result.refusal);
    chromeRefusals += 1;
  }
}
// Export cleanliness over the frozen delivered bytes: neither chrome
// anchor appears in any stored file of any frozen version — the
// serve-time-only rule holds on the fixtures the ZIP side freezes.
let deliveredFilesScanned = 0;
for (const { manifest } of stored.values()) {
  for (const file of manifest.files) {
    const bytes = fs.readFileSync(path.join(artifactsDir, manifest.artifact_id, 'files', file.path), 'utf8');
    if (bytes.includes(PREVIEW_BANNER_ID) || bytes.includes(CLAIM_CHROME_ID)) {
      fail('delivered file ' + file.path + ' carries a chrome anchor — chrome must never be stored');
    }
    deliveredFilesScanned += 1;
  }
}

// Every frozen refusal code is rehearsed; an unrehearsed code is dead
// vocabulary the contract must not carry.
const unfired = REFUSAL_CODES.filter((code) => !firedCodes.has(code));
if (unfired.length > 0) fail('refusal codes never rehearsed: ' + unfired.join(', '));

console.log('PASS: ' + assetPathsServed + ' manifest asset path(s) servable across both frozen versions, '
  + pathRefusals + ' path refusal(s), '
  + responsesOk + ' untrusted response(s) passed the composed sandbox header set ('
  + responseRefusals + ' refused), '
  + (cookiesOk + sessionsOk + projectionsOk) + ' cookie/session/projection shape(s) passed ('
  + (cookieRefusals + sessionRefusals + projectionRefusals) + ' refused), '
  + chromeOk + ' chrome shape(s) on their own origins (' + chromeRefusals + ' refused), '
  + deliveredFilesScanned + ' delivered file(s) carry no chrome anchor, and all '
  + REFUSAL_CODES.length + ' refusal codes rehearsed; no cookie, session, claim control, or tracking reaches the untrusted origin');
