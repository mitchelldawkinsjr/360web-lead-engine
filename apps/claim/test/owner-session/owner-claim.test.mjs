// The owner's claim journey end to end: the shipped API and the shipped claim
// app, each on its own listener, talking over HTTP with the claim origin's own
// service token. The lead, artifact and business are the frozen fictional
// fixtures; nothing is sent, published or deployed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { createApp as createClaimApp } from '../../src/server.mjs';
import { SESSION_COOKIE } from '../../src/owner-session/session.mjs';
import { seedArtifact, seedLead, withM4Api } from '../../../api/test/m4/m4-api.mjs';
import { testConfig, TOKENS, WORKSPACE } from '../../../api/test/helpers.mjs';
import { buildLeadItem } from '../../../../tests/helpers/m4-fixture.mjs';

const CLAIM_TOKEN = 'test-claim-origin-token';
const ORIGIN = 'https://claim.fixture.invalid';
const SESSION_KEY = '3c'.repeat(32);
const sha = (value) => createHash('sha256').update(value).digest('hex');

const API_CONFIG = {
  tokens: [
    ...testConfig().tokens,
    { sha256: sha(CLAIM_TOKEN), scope: 'claim', actor: 'service:claim-origin', workspace_id: WORKSPACE },
  ],
  claimOrigin: ORIGIN,
  claimInviteEligibility: () => true,
};

async function withClaimJourney(run) {
  return withM4Api(async (api) => {
    const artifact = seedArtifact(api.artifactsDir);
    const leadRef = await seedLead(api.call, buildLeadItem());
    const claim = createClaimApp({
      host: '127.0.0.1',
      port: 0,
      claim: { origin: ORIGIN, apiOrigin: api.base, apiToken: CLAIM_TOKEN, sessionKeyHex: SESSION_KEY },
    }, { now: api.clock.now });
    const address = await claim.listen();
    const base = `http://${address.address}:${address.port}`;
    const browse = (pathname, { method = 'GET', cookie, form, headers = {} } = {}) => fetch(base + pathname, {
      method,
      redirect: 'manual',
      headers: {
        accept: 'text/html',
        ...(cookie ? { cookie } : {}),
        ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        ...headers,
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
    });
    const invite = async () => {
      const response = await api.call('POST', '/v1/claims/invites', {
        token: TOKENS.admin,
        body: { invite: { lead_ref: leadRef, artifact_id: artifact.artifactId } },
      });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      const text = response.body.prepared_message.body;
      const link = new URL(/https:\/\/\S+/.exec(text)[0]);
      assert.equal(link.origin, ORIGIN);
      return { path: link.pathname, code: /enter (\d{6})/.exec(text)[1] };
    };
    try {
      return await run({ api, base, browse, invite, artifact, leadRef });
    } finally {
      await claim.close();
    }
  }, { config: API_CONFIG });
}

const cookieOf = (response) => (response.headers.get('set-cookie') ?? '').split(';')[0];
const wrongCode = (code) => (code === '000000' ? '111111' : '000000');

test('an owner signs in with the emailed link and code, sees the claim page and downloads the exact ZIP', () =>
  withClaimJourney(async ({ browse, invite, artifact }) => {
    const { path, code } = await invite();

    const page = await browse(path);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('set-cookie'), null, 'opening the link alone opens no session');
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    const html = await page.text();
    assert.match(html, /claim-portal-chrome/);
    assert.match(html, /name="code"/);
    assert.ok(!/<script/i.test(html), 'no script');

    const malformed = await browse(path, { method: 'POST', form: { code: '12' } });
    assert.equal(malformed.status, 400);
    const wrong = await browse(path, { method: 'POST', form: { code: wrongCode(code) } });
    assert.equal(wrong.status, 403);
    assert.match(await wrong.text(), /4 tries left/, 'only the wrong code spent an attempt');
    assert.equal(wrong.headers.get('set-cookie'), null);

    const crossSite = await browse(path, { method: 'POST', form: { code }, headers: { origin: 'https://elsewhere.invalid' } });
    assert.equal(crossSite.status, 403, 'a cross-site post never reaches the API');

    const signedIn = await browse(path, { method: 'POST', form: { code: `${code.slice(0, 3)} ${code.slice(3)}` } });
    assert.equal(signedIn.status, 303);
    assert.equal(signedIn.headers.get('location'), '/claim');
    const setCookie = signedIn.headers.get('set-cookie');
    assert.ok(setCookie.startsWith(`${SESSION_COOKIE}=`));
    for (const attribute of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax']) assert.ok(setCookie.includes(attribute), attribute);
    assert.ok(!/domain=/i.test(setCookie));
    const cookie = cookieOf(signedIn);

    const claimPage = await browse('/claim', { cookie });
    assert.equal(claimPage.status, 200);
    const claimHtml = await claimPage.text();
    assert.match(claimHtml, /id="claim-portal-chrome"/);
    assert.match(claimHtml, /href="\/claim\/download"/);
    assert.match(claimHtml, /action="\/claim\/tier-choice"/);
    assert.match(claimHtml, /action="\/claim\/assistance"/);
    assert.match(claimHtml, /action="\/claim\/sign-out"/);
    assert.ok(!claimHtml.includes('/v1/'), 'the page names no API route');

    const zip = await browse('/claim/download', { cookie });
    assert.equal(zip.status, 200);
    assert.equal(zip.headers.get('content-type'), 'application/zip');
    assert.match(zip.headers.get('content-disposition'), /attachment/);
    const bytes = Buffer.from(await zip.arrayBuffer());
    assert.ok(bytes.equals(artifact.zip), 'the owner receives the exact stored bundle');

    const reused = await browse(path, { method: 'POST', form: { code } });
    assert.equal(reused.status, 409, 'the link signs in once');
  }));

test('the owner\'s tier choice and help request are recorded from the page\'s own forms', () =>
  withClaimJourney(async ({ api, browse, invite }) => {
    const { path, code } = await invite();
    const cookie = cookieOf(await browse(path, { method: 'POST', form: { code } }));
    const claimHtml = await (await browse('/claim', { cookie })).text();
    const csrf = /name="csrf_token" value="([^"]+)"/.exec(claimHtml)[1];

    const noCsrf = await browse('/claim/tier-choice', { method: 'POST', cookie, form: { tier: 'free' } });
    assert.equal(noCsrf.status, 403);
    const crossSite = await browse('/claim/tier-choice', {
      method: 'POST', cookie, form: { csrf_token: csrf, tier: 'free' }, headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(crossSite.status, 403);

    const chose = await browse('/claim/tier-choice', { method: 'POST', cookie, form: { csrf_token: csrf, tier: 'guided' } });
    assert.equal(chose.status, 200, await chose.clone().text());
    assert.match(await chose.text(), /Your choice is saved/);
    const recorded = api.db.prepare('SELECT tier FROM claim_tier_choice').all();
    assert.deepEqual(recorded.map((row) => row.tier), ['guided']);

    const help = await browse('/claim/assistance', { method: 'POST', cookie, form: { csrf_token: csrf } });
    assert.equal(help.status, 200);
    assert.match(await help.text(), /request for help is in/);
    const asked = api.db.prepare('SELECT count(*) AS n FROM claim_assistance_record').get();
    assert.equal(asked.n, 1);

    const signedOut = await browse('/claim/sign-out', { method: 'POST', cookie, form: { csrf_token: csrf } });
    assert.equal(signedOut.status, 200);
    assert.match(signedOut.headers.get('set-cookie'), /Max-Age=0/);
  }));

test('without a session the claim page and download ask the owner to sign in again', () =>
  withClaimJourney(async ({ base, browse }) => {
    const page = await browse('/claim');
    assert.equal(page.status, 401);
    assert.match(await page.text(), /Please sign in again/);
    const json = await fetch(`${base}/claim`, { headers: { accept: 'application/json' } });
    assert.equal(json.status, 401);
    assert.equal((await json.json()).error, 'claim_session_required');
    assert.equal((await browse('/claim/download')).status, 401);
    assert.equal((await browse('/claim', { cookie: `${SESSION_COOKIE}=forged` })).status, 401);
  }));

test('an ended claim closes the page even while the cookie is held', () =>
  withClaimJourney(async ({ api, browse, invite }) => {
    const { path, code } = await invite();
    const cookie = cookieOf(await browse(path, { method: 'POST', form: { code } }));
    api.clock.advanceSeconds(24 * 60 * 60 + 1);
    const page = await browse('/claim', { cookie });
    assert.equal(page.status, 401, 'the session ends with the claim lifetime');
  }));

test('bad, unknown and expired links answer a plain page and never a session', () =>
  withClaimJourney(async ({ api, browse, invite }) => {
    const unknown = await browse(`/c/cle_${'Z'.repeat(43)}`);
    assert.equal(unknown.status, 404);
    assert.match(await unknown.text(), /This link does not work/);
    assert.equal((await browse('/c/not-a-token')).status, 404);
    const { path } = await invite();
    assert.equal((await browse(`${path}?utm=1`)).status, 404, 'no query string on an entry link');
    api.clock.advanceSeconds(8 * 24 * 60 * 60);
    const expired = await browse(path);
    assert.equal(expired.status, 410);
    assert.match(await expired.text(), /expired/);
  }));

test('five wrong codes close the link', () =>
  withClaimJourney(async ({ browse, invite }) => {
    const { path, code } = await invite();
    for (let i = 0; i < 4; i += 1) {
      assert.equal((await browse(path, { method: 'POST', form: { code: wrongCode(code) } })).status, 403);
    }
    const locked = await browse(path, { method: 'POST', form: { code: wrongCode(code) } });
    assert.equal(locked.status, 409);
    assert.match(await locked.text(), /Too many wrong codes/);
    assert.equal((await browse(path, { method: 'POST', form: { code } })).status, 409, 'the right code no longer works');
  }));
