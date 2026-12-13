// M3 workstream A slice tests — opaque preview links served by apps/preview.
//
// These drive the real preview HTTP edge: the scaffold server from
// `src/server.mjs` plus this slice's one wiring seam
// (`registerPreviewRoutes({ router, config })`), exactly as the wiring stream
// will mount it. The assertions are the signed-off contract behaviour:
// AC-001 (live link on phone and desktop, one indistinguishable safe failure
// for every refusal), expiry/revocation at read time, serve-time byte
// verification, and the projection's hash-only, allowlisted contents.
//
// The apps/preview/test/m3 acceptance files carry the same assertions but
// stay skipped until `src/server.mjs` and `src/config.mjs` are wired (they are
// scaffold-owned, not this slice's). This file proves the slice today.
//
// Everything is fictional: the preview links contract's frozen tokens, hosts
// and bytes via tests/helpers/m3-fixture.mjs; never contact.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { createApp } from '../../src/server.mjs';
import { loadConfig } from '../../src/config.mjs';
import {
  PREVIEW_ENTRY_PATH,
  PREVIEW_LINK_PREFIX,
  PREVIEW_ROBOTS_PATH,
  registerPreviewRoutes,
} from '../../src/apps-preview/preview-routes.mjs';
import { readResolutionProjection } from '../../src/apps-preview/projection.mjs';
import {
  PREVIEW_CHROME,
  ROBOTS_TXT,
  issueLink,
  revokeLink,
  safeFailureResponse,
  tokenSha256,
} from '../../../../src/preview/preview-link-rules.mjs';
import {
  FULL_PREVIEW_HEADERS,
  PREVIEW_CSP,
} from '../../../../src/origin/origin-separation-rules.mjs';
import {
  ARTIFACTS_ROOT,
  ELIGIBLE_VERSION,
  PREVIEW,
  buildLinkRecord,
  buildPreviewProjection,
  createPreviewFixtureDir,
  deviceHeaders,
  previewConfigEnv,
} from '../../../../tests/helpers/m3-fixture.mjs';
import { httpFetch, withHttpApp } from '../../../../tests/helpers/http-app.mjs';

// The config surface the wiring stream adds to src/config.mjs (README):
// `config.preview.{projectionFile, artifactRoot, now}`.
function previewTestConfig(env) {
  return {
    ...loadConfig(env),
    preview: {
      projectionFile: env.PREVIEW_PROJECTION_FILE,
      artifactRoot: env.PREVIEW_ARTIFACT_ROOT,
      now: env.PREVIEW_NOW ?? null,
    },
  };
}

async function withPreview(run, { fixture = createPreviewFixtureDir(), config, env = {} } = {}) {
  const settings = { ...previewConfigEnv(fixture), ...env };
  const built = config ? config(settings, fixture) : previewTestConfig(settings);
  // This slice suite mounts the seam itself so it can capture the internal
  // refusal log. The scaffold's own preview registration is skipped here.
  const { preview: _preview, ...scaffold } = built;
  const app = createApp(scaffold);
  const refusals = [];
  registerPreviewRoutes({ router: app.router, config: built, log: (line) => refusals.push(line) });
  try {
    return await withHttpApp(app, (base) => run(base, { fixture, config: built, refusals, app }));
  } finally {
    fixture.cleanup();
  }
}

function fixtureWithProjection(projection) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-preview-slice-'));
  const projectionPath = path.join(dir, 'projection.json');
  fs.writeFileSync(projectionPath, `${JSON.stringify(projection, null, 2)}\n`);
  return {
    dir,
    projectionPath,
    artifactRoot: ARTIFACTS_ROOT,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function assertSafeFailure(response, label) {
  const expected = safeFailureResponse();
  assert.equal(response.status, expected.status, `${label}: status`);
  assert.equal(response.text, expected.html, `${label}: byte-identical safe-failure page`);
  for (const [name, value] of Object.entries({ ...expected.headers, ...FULL_PREVIEW_HEADERS })) {
    assert.equal(response.headers.get(name.toLowerCase()), value, `${label}: ${name}`);
  }
  assert.equal(response.headers.get('set-cookie'), null, `${label}: no cookie on the untrusted origin`);
  assert.ok(!response.text.includes(PREVIEW.business_name), `${label}: no business name`);
  assert.ok(!response.text.includes('preview-activity-notice'), `${label}: no activity notice`);
  assert.ok(!response.text.includes('unofficial-preview-banner'), `${label}: no preview banner`);
  assert.match(response.text, /This preview link is not available\./, `${label}: frozen sentence`);
}

const load = (fixture) => JSON.parse(fs.readFileSync(fixture.projectionPath, 'utf8'));
const save = (fixture, projection) => fs.writeFileSync(fixture.projectionPath, `${JSON.stringify(projection, null, 2)}\n`);

test('AC-001: a live preview link serves the concept page on phone and desktop', async () => {
  await withPreview(async (base) => {
    const phone = await httpFetch(base, `/p/${PREVIEW.live_token}`, { headers: deviceHeaders('phone') });
    const desktop = await httpFetch(base, `/p/${PREVIEW.live_token}`, { headers: deviceHeaders('desktop') });

    for (const [label, response] of [['phone', phone], ['desktop', desktop]]) {
      assert.equal(response.status, 200, `${label}: the live link resolves`);
      assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i, `${label}: HTML`);
      assert.equal(response.headers.get('content-security-policy'), PREVIEW_CSP, `${label}: frozen CSP`);
      assert.equal(response.headers.get('set-cookie'), null, `${label}: no cookie`);
      for (const [name, value] of Object.entries({ ...FULL_PREVIEW_HEADERS })) {
        assert.equal(response.headers.get(name.toLowerCase()), value, `${label}: ${name}`);
      }
      assert.match(response.text, /<meta\s+name="viewport"[^>]*width=device-width/i, `${label}: viewport meta`);
      assert.ok(response.text.includes('id="unofficial-preview-banner"'), `${label}: unofficial banner`);
      assert.ok(response.text.includes('id="preview-activity-notice"'), `${label}: activity notice`);
      assert.ok(response.text.includes('<meta name="robots" content="noindex, noarchive">'), `${label}: robots meta`);
      assert.doesNotMatch(response.text, /<form\b[^>]*\bmethod\s*=\s*["']?\s*post/i, `${label}: no POST form`);
      assert.doesNotMatch(response.text, /paypal\.com|stripe\.com|venmo\.com|cash\.app|squareup\.com/i, `${label}: no payment mechanism`);
      // The banner is the first content in <body>, then the notice.
      const bodyAt = response.text.search(/<body\b[^>]*>/i);
      assert.ok(response.text.indexOf('id="unofficial-preview-banner"') > bodyAt, `${label}: banner in body`);
      assert.ok(response.text.indexOf('id="preview-activity-notice"') > response.text.indexOf('id="unofficial-preview-banner"'), `${label}: notice follows banner`);
    }

    // Device-independent bytes: the link is not device-specific, and no user
    // agent is persisted or echoed.
    assert.equal(phone.text, desktop.text, 'the served bytes are device-independent');
    assert.ok(!phone.text.includes(PREVIEW.live_token), 'the served page never echoes the token');
    assert.ok(!phone.text.includes(PREVIEW.phone_user_agent), 'no user agent is persisted');

    const robots = await httpFetch(base, PREVIEW_ROBOTS_PATH);
    assert.equal(robots.status, 200, 'robots.txt exists at the origin root');
    assert.equal(robots.text, ROBOTS_TXT, 'robots.txt is disallow-all');
    assert.match(robots.headers.get('content-type') ?? '', /^text\/plain\b/i);
    assert.equal(robots.headers.get('content-security-policy'), PREVIEW_CSP, 'robots.txt carries the sandbox CSP');
  });
});

test('AC-001: every refused preview answers the one indistinguishable safe failure', async () => {
  await withPreview(async (base) => {
    const refused = [
      ['revoked', PREVIEW.revoked_token],
      ['superseded', PREVIEW.superseded_token],
      ['expired', PREVIEW.expired_token],
      ['unknown', PREVIEW.unknown_token],
      ['malformed', PREVIEW.malformed_token],
      ['stale approval after issuance', PREVIEW.stale_approval_token],
      ['suppressed after issuance', PREVIEW.suppressed_token],
      ['hash mismatch', PREVIEW.hash_mismatch_token],
    ];

    const bodies = new Set();
    for (const [label, token] of refused) {
      const response = await httpFetch(base, `/p/${token}`, { headers: deviceHeaders('desktop') });
      assertSafeFailure(response, label);
      assert.ok(!response.text.includes(token), `${label}: no token echo`);
      assert.ok(!response.text.includes('revoked'), `${label}: no refusal reason`);
      bodies.add(response.text);
    }
    assert.equal(bodies.size, 1, 'every refusal is the same bytes');

    // A revoked link stays dead through an explicit rotation: the replaced
    // link fails and the replacement resolves, so revocation is not a global
    // outage and supersession is not a resurrection.
    const replacement = await httpFetch(base, `/p/${PREVIEW.live_token}`, { headers: deviceHeaders('desktop') });
    assert.equal(replacement.status, 200, 'the replacement link still resolves');

    // The origin handles no form or payment method: POST receives the same
    // safe failure as a dead token, never a handler.
    const post = await httpFetch(base, `/p/${PREVIEW.live_token}`, { method: 'POST', body: { claim: true } });
    assertSafeFailure(post, 'POST');
    assert.equal(post.text, safeFailureResponse().html, 'the safe failure is identical for a wrong method');

    // HEAD answers the same status and headers with no body.
    const head = await httpFetch(base, `/p/${PREVIEW.revoked_token}`, { method: 'HEAD' });
    assert.equal(head.status, 404, 'HEAD on a revoked link is refused');
    assert.equal(head.text, '', 'HEAD carries no body');
    assert.equal(head.headers.get('cache-control'), safeFailureResponse().headers['Cache-Control']);
  });
});

test('AC-001: the safe-failure page carries no banner or business name', async () => {
  await withPreview(async (base) => {
    const response = await httpFetch(base, `/p/${PREVIEW.unknown_token}`);
    assertSafeFailure(response, 'unknown token');
    assert.ok(!response.text.includes(PREVIEW_CHROME.bannerHtml.slice(0, 40)), 'no preview banner on the failure page');
  });
});

test('expiry and revocation take effect on the next request without a restart', async () => {
  let clock = PREVIEW.now;
  await withPreview(async (base) => {
    const live = await httpFetch(base, `/p/${PREVIEW.live_token}`);
    assert.equal(live.status, 200, 'the link is live at the pinned instant');

    // The clock moves past expiry: the projection is unchanged, the answer is not.
    clock = '2027-02-01T00:00:00.000Z';
    assertSafeFailure(await httpFetch(base, `/p/${PREVIEW.live_token}`), 'expired by clock');
    clock = PREVIEW.now;
  }, {
    config: (env) => {
      const config = previewTestConfig(env);
      return { ...config, preview: { ...config.preview, now: () => clock } };
    },
  });

  // Revocation, written by the control plane into the projection.
  const fixture = createPreviewFixtureDir();
  try {
    await withPreview(async (base) => {
      assert.equal((await httpFetch(base, `/p/${PREVIEW.live_token}`)).status, 200, 'live before revocation');
      const projection = load(fixture);
      projection.links[0].link.revoked_at = PREVIEW.now;
      save(fixture, projection);
      assertSafeFailure(await httpFetch(base, `/p/${PREVIEW.live_token}`), 'revoked at read time');
      projection.links[0].link.revoked_at = null;
      save(fixture, projection);
      assert.equal((await httpFetch(base, `/p/${PREVIEW.live_token}`)).status, 200, 'un-revoked record serves again');
    }, { fixture });
  } finally {
    fixture.cleanup();
  }
});

test('a stale or substituted artifact is refused before any byte is served', async () => {
  const artifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-preview-artifacts-'));
  fs.cpSync(ARTIFACTS_ROOT, artifactRoot, { recursive: true });
  const fixture = createPreviewFixtureDir();
  fixture.artifactRoot = artifactRoot;
  const entryFile = path.join(artifactRoot, PREVIEW.artifact_id, 'files', PREVIEW_ENTRY_PATH);
  const styleFile = path.join(artifactRoot, PREVIEW.artifact_id, 'files', 'css', 'site.css');
  try {
    await withPreview(async (base) => {
      assert.equal((await httpFetch(base, `/p/${PREVIEW.live_token}`)).status, 200, 'verified bytes serve');
      const projectionBefore = fs.readFileSync(fixture.projectionPath);
      const entryBefore = fs.readFileSync(entryFile);

      // Bytes on disk that no manifest entry vouches for are never served.
      fs.appendFileSync(entryFile, '<!-- substituted evidence -->');
      const substituted = await httpFetch(base, `/p/${PREVIEW.live_token}`);
      assertSafeFailure(substituted, 'substituted entry bytes');
      assert.ok(!substituted.text.includes('substituted evidence'), 'the substituted bytes never reach the wire');

      // Per-file verification: a changed file the entry does not serve does
      // not poison a serve whose own bytes still verify.
      fs.writeFileSync(entryFile, entryBefore);
      fs.appendFileSync(styleFile, '/* changed */');
      assert.equal((await httpFetch(base, `/p/${PREVIEW.live_token}`)).status, 200, 'only the served file is verified');

      // The untrusted origin is read-only: serving mutates neither the
      // projection nor the artifact.
      assert.deepEqual(fs.readFileSync(fixture.projectionPath), projectionBefore, 'no write to the projection');
      assert.deepEqual(fs.readFileSync(entryFile), entryBefore, 'no write to the artifact');
    }, { fixture });
  } finally {
    fixture.cleanup();
    fs.rmSync(artifactRoot, { recursive: true, force: true });
  }
});

// A live link whose pinned manifest carries extra HTML pages beside the
// frozen fixture's: a second top-level page, a nested index and a page that
// fails the served-page checks. The frozen artifact is copied, never edited.
function withExtraPages(pages) {
  const artifactRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-preview-pages-'));
  fs.cpSync(ARTIFACTS_ROOT, artifactRoot, { recursive: true });
  const projection = buildPreviewProjection();
  for (const [pagePath, html] of Object.entries(pages)) {
    const target = path.join(artifactRoot, PREVIEW.artifact_id, 'files', pagePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, html);
    const sha256 = createHash('sha256').update(html).digest('hex');
    projection.links[0].files.push({ path: pagePath, sha256 });
  }
  const fixture = fixtureWithProjection(projection);
  fixture.artifactRoot = artifactRoot;
  const cleanup = fixture.cleanup;
  fixture.cleanup = () => {
    cleanup();
    fs.rmSync(artifactRoot, { recursive: true, force: true });
  };
  return fixture;
}

const page = (title, body) => `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${title}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;

test('F-001: every manifest HTML page is served with the unofficial chrome; a failing page gets the safe failure', async () => {
  const fixture = withExtraPages({
    'services.html': page('Services', '<h1>Services</h1>'),
    'about/index.html': page('About', '<h1>About</h1>'),
    'legacy.htm': page('Legacy', '<h1>Legacy</h1>'),
    'contact.html': page('Contact', '<form method="post" action="/x"><button>Send</button></form>'),
  });
  await withPreview(async (base, { refusals }) => {
    const manifest = load(fixture).links[0].files.map((file) => file.path);
    const htmlPaths = manifest.filter((p) => /\.html?$/i.test(p) && p !== 'contact.html');
    assert.ok(htmlPaths.length >= 4, `the manifest carries several HTML pages: ${htmlPaths}`);
    for (const pagePath of htmlPaths) {
      const response = await httpFetch(base, `/p/${PREVIEW.live_token}/${pagePath}`);
      assert.equal(response.status, 200, `${pagePath}: served`);
      assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i, `${pagePath}: HTML`);
      assert.ok(response.text.includes('id="unofficial-preview-banner"'), `${pagePath}: unofficial banner`);
      assert.ok(response.text.includes('id="preview-activity-notice"'), `${pagePath}: activity notice`);
      assert.ok(response.text.includes('<meta name="robots" content="noindex, noarchive">'), `${pagePath}: robots meta`);
    }
    // A page failing checkServedPage never reaches the wire.
    const failing = await httpFetch(base, `/p/${PREVIEW.live_token}/contact.html`);
    assertSafeFailure(failing, 'page failing the served-page checks');
    assert.ok(refusals.some((line) => line.includes('form_method_post')), refusals.join(', '));
    // Non-HTML assets stay byte-identical and unwrapped.
    const css = await httpFetch(base, `/p/${PREVIEW.live_token}/css/site.css`);
    assert.equal(css.status, 200);
    assert.equal(css.text, fs.readFileSync(path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id, 'files', 'css', 'site.css'), 'utf8'));
  }, { fixture });
});

test('F-002: /p/{token} redirects to /p/{token}/ and every relative reference of the entry page resolves', async () => {
  await withPreview(async (base) => {
    // The redirect is decided before lookup: live and unknown tokens answer it identically.
    for (const token of [PREVIEW.live_token, PREVIEW.unknown_token]) {
      const redirect = await fetch(`${base}/p/${token}`, { redirect: 'manual' });
      assert.equal(redirect.status, 308, `${token}: 308`);
      assert.equal(redirect.headers.get('location'), `/p/${token}/`, `${token}: Location adds only the slash`);
      assert.equal(redirect.headers.get('set-cookie'), null, `${token}: no cookie`);
      for (const [name, value] of Object.entries(FULL_PREVIEW_HEADERS)) {
        assert.equal(redirect.headers.get(name.toLowerCase()), value, `${token}: ${name}`);
      }
    }
    // A path that is not token-shaped is never echoed into a Location.
    assertSafeFailure(await httpFetch(base, '/p/%5C%5Cevil.example'), 'non-token segment');

    const entry = await fetch(`${base}/p/${PREVIEW.live_token}`);
    assert.equal(entry.status, 200);
    assert.equal(entry.url, `${base}/p/${PREVIEW.live_token}/`, 'the entry is served under the token directory');
    const html = await entry.text();
    assert.ok(html.includes('id="unofficial-preview-banner"'), 'the entry keeps its chrome');
    const refs = [...html.matchAll(/\b(?:href|src)="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((ref) => !/^(?:[a-z]+:|#)/i.test(ref));
    assert.ok(refs.length >= 4, `the fixture entry carries relative refs: ${refs}`);
    for (const ref of refs) {
      const resolved = new URL(ref, entry.url);
      assert.ok(resolved.pathname.startsWith(`/p/${PREVIEW.live_token}/`), `${ref} resolves under the token`);
      const asset = await fetch(resolved);
      assert.equal(asset.status, 200, `${ref} → ${resolved.pathname}`);
      await asset.arrayBuffer();
    }
  });
});

test('an over-privileged projection fails closed for every link', async () => {
  const projection = buildPreviewProjection();
  projection.links[0].lead.contact_email = 'leak@example.invalid';
  const fixture = fixtureWithProjection(projection);
  await withPreview(async (base, { refusals }) => {
    assertSafeFailure(await httpFetch(base, `/p/${PREVIEW.live_token}`), 'over-privileged projection');
    assertSafeFailure(await httpFetch(base, `/p/${PREVIEW.unknown_token}`), 'unknown token under a bad projection');
    assert.ok(
      refusals.some((line) => line.includes('projection_overprivileged')),
      `the internal log carries the code: ${refusals.join(', ')}`,
    );
  }, { fixture });
});

test('the projection is pruned to the origin allowlist before it is used', async () => {
  const projection = buildPreviewProjection();
  const live = projection.links[0];
  // The stored link record carries revocation identity the origin must never
  // hold or reveal. It is dropped on read, not used, and not served.
  live.link.revoke_reason = 'sentinel-revocation-reason';
  live.link.revoked_by = 'operator:sentinel';
  live.link.supersedes = 'f'.repeat(64);
  const fixture = fixtureWithProjection(projection);
  try {
    const read = readResolutionProjection(fixture.projectionPath);
    assert.equal(read.ok, true, 'the stored record shape still reads');
    const pruned = read.links.get(tokenSha256(PREVIEW.live_token));
    assert.ok(pruned, 'the live link is indexed by its hash');
    for (const field of ['revoked_by', 'revoke_reason', 'supersedes']) {
      assert.equal(field in pruned.link, false, `${field} never enters the origin's projection`);
    }
    await withPreview(async (base) => {
      const response = await httpFetch(base, `/p/${PREVIEW.live_token}`);
      assert.equal(response.status, 200, 'the pruned record serves');
      assert.ok(!response.text.includes('sentinel'), 'the dropped identity is not served');
    }, { fixture });
  } finally {
    fixture.cleanup();
  }
});

test('malformed link paths and query strings answer the one safe failure', async () => {
  await withPreview(async (base) => {
    for (const target of [
      '/p',
      '/p/',
      `/p/${PREVIEW.live_token}/extra`,
      `/p/${PREVIEW.live_token}?utm_source=email`,
      '/p/short-token',
    ]) {
      assertSafeFailure(await httpFetch(base, target), target);
    }
    // The listing-ish paths this slice does not own stay outside the link
    // family; no directory, index or search route exists on this surface.
    assert.equal((await httpFetch(base, '/')).status, 404, 'no listing at the root');
    assert.equal((await httpFetch(base, '/p/../etc/passwd')).status, 404, 'no traversal');
  });
});

test('the preview origin makes no network call while serving', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => {
    calls += 1;
    throw new Error('the untrusted origin must not call out');
  };
  try {
    await withPreview(async (base) => {
      assert.equal((await httpFetch(base, `/p/${PREVIEW.live_token}`)).status, 200, 'serving never fetches');
      assertSafeFailure(await httpFetch(base, `/p/${PREVIEW.unknown_token}`), 'refusing never fetches');
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(calls, 0, 'no outbound call was attempted');
});

test('registration fails closed when a required knob is missing', () => {
  const router = { add() {}, find: () => null };
  assert.throws(
    () => registerPreviewRoutes({ router, config: { preview: { artifactRoot: ARTIFACTS_ROOT } } }),
    /projectionFile/,
  );
  assert.throws(
    () => registerPreviewRoutes({ router, config: { preview: { projectionFile: '/tmp/x.json' } } }),
    /artifactRoot/,
  );
});

test('the projection stores only SHA-256 token hashes and keeps one live link per prospect', () => {
  const fixture = createPreviewFixtureDir();
  try {
    const text = fs.readFileSync(fixture.projectionPath, 'utf8');
    for (const token of [PREVIEW.live_token, PREVIEW.revoked_token, PREVIEW.expired_token, PREVIEW.hash_mismatch_token]) {
      assert.ok(!text.includes(token), `the projection never stores the cleartext token ${token}`);
    }
    const read = readResolutionProjection(fixture.projectionPath);
    assert.equal(read.ok, true);
    for (const hash of read.links.keys()) assert.match(hash, /^[a-f0-9]{64}$/);

    // Issuance keeps at most one live link per prospect: a second live link
    // must name the one it supersedes, and revocation is additive.
    const identifiers = {
      workspace_id: PREVIEW.workspace_id,
      lead_ref: PREVIEW.lead_ref,
      artifact_id: PREVIEW.artifact_id,
      business_name: PREVIEW.business_name,
      city: PREVIEW.city,
    };
    const live = buildLinkRecord({ token: PREVIEW.live_token });
    const second = issueLink({
      token: 'N4wQ8rT2xF7qB6mD1sVgKc8u',
      identifiers,
      version: ELIGIBLE_VERSION,
      issued_at: live.issued_at,
      expires_at: live.expires_at,
      live_link: live.token_sha256,
    });
    assert.deepEqual(second, { ok: false, refusal: 'live_link_exists' });
    const rotation = issueLink({
      token: 'N4wQ8rT2xF7qB6mD1sVgKc8u',
      identifiers,
      version: ELIGIBLE_VERSION,
      issued_at: live.issued_at,
      expires_at: live.expires_at,
      live_link: live.token_sha256,
      supersedes: live.token_sha256,
    });
    assert.equal(rotation.ok, true, 'an explicit supersession rotates the one live link');
    assert.equal(rotation.record.supersedes, live.token_sha256);
    assert.equal(revokeLink(rotation.record).ok, true, 'a fresh record is revocable');
  } finally {
    fixture.cleanup();
  }
});

test('the surface claims the link family and the frozen robots route only', () => {
  const added = [];
  const router = {
    add(method, routePath, handler) {
      added.push({ method, routePath, handler });
    },
    find: () => null,
  };
  const config = {
    preview: { projectionFile: '/nonexistent/projection.json', artifactRoot: ARTIFACTS_ROOT },
  };
  const host = registerPreviewRoutes({ router, config, log: () => {} });
  assert.deepEqual(added.map((route) => `${route.method} ${route.routePath}`), [
    `GET ${PREVIEW_ROBOTS_PATH}`,
    `HEAD ${PREVIEW_ROBOTS_PATH}`,
  ]);
  assert.equal(host.matches('/p'), true);
  assert.equal(host.matches(PREVIEW_LINK_PREFIX), true);
  assert.equal(host.matches('/p/token'), true);
  assert.equal(host.matches('/healthz'), false);
  assert.equal(host.matches('/'), false);
});

test('a missing projection file fails closed at request time', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-preview-empty-'));
  const fixture = {
    dir,
    projectionPath: path.join(dir, 'missing.json'),
    artifactRoot: ARTIFACTS_ROOT,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
  try {
    await withPreview(async (base, { refusals }) => {
      assertSafeFailure(await httpFetch(base, `/p/${PREVIEW.live_token}`), 'missing projection');
      assert.ok(refusals.some((line) => line.includes('projection_unreadable')), refusals.join(', '));
      assert.equal((await httpFetch(base, PREVIEW_ROBOTS_PATH)).text, ROBOTS_TXT, 'robots.txt is static');
    }, { fixture });
  } finally {
    fixture.cleanup();
  }
});
