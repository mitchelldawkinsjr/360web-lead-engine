// AC-003 claim chrome slice tests (M4 workstream A).
//
// Acceptance line: "independent customer can complete free launch with no
// purchase once L&O gate is satisfied." The claim chrome presents the whole
// offer at the configured prices, names the $0 ZIP route with no payment and
// no call, and keeps the assistance request structurally separate from the
// tier choice.
//
// The milestone acceptance suite in apps/preview/test/m4 stays skipped until
// the M3 preview serving slice is wired; these tests drive this slice's claim
// surface over a real HTTP listener today. They also prove the negative the
// origin contract requires: no claim chrome on the untrusted preview path.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SESSION, SESSION_COOKIE, canonicalCta, ctaAtPrices, csrfFrom, withClaimSurface } from './support.mjs';

const formsOf = (html) => [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map((match) => match[0]);
const tierForms = (html) => formsOf(html).filter((form) => form.includes('action="/claim/tier-choice"'));
const assistanceForms = (html) => formsOf(html).filter((form) => form.includes('action="/claim/assistance"'));

test('AC-003: the claim chrome presents $0 ZIP ownership and both paid tiers at the configured prices', () =>
  withClaimSurface(async ({ get }) => {
    const response = await get('/claim');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i);
    const html = response.text;

    assert.match(html, /id="claim-portal-chrome"/, 'the page is anchored in the claim chrome');
    assert.ok(!html.includes('unofficial-preview-banner'), 'preview chrome never appears on the claim origin');
    assert.ok(!html.includes('preview-activity-notice'), 'the preview notice never appears here');

    for (const expected of ['$0', '$99', '$299', '$399', 'introductory', 'ZIP', 'no payment', 'no call']) {
      assert.ok(html.toLowerCase().includes(expected.toLowerCase()), `the page names ${expected}`);
    }
    assert.equal(tierForms(html).length, 3, 'one tier-choice control per offer');
    for (const tier of ['free', 'guided', 'done_for_you']) {
      assert.ok(tierForms(html).some((form) => form.includes(`name="tier" value="${tier}"`)), `${tier} is offered`);
    }

    const free = tierForms(html).find((form) => form.includes('name="tier" value="free"'));
    assert.ok(free.includes('data-preselected="true"'), 'free is the honest highlighted default');
    for (const paid of ['guided', 'done_for_you']) {
      const form = tierForms(html).find((entry) => entry.includes(`name="tier" value="${paid}"`));
      assert.ok(!form.includes('data-preselected'), `${paid} is never preselected`);
    }
  }));

test('AC-003: the free route shows verification → choice → download, with no payment or call step', () =>
  withClaimSurface(async ({ get }) => {
    const html = (await get('/claim')).text;
    const steps = [...html.matchAll(/data-step="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(steps, ['owner_verification', 'tier_choice', 'zip_download']);
    assert.ok(!/data-step="(payment|call_scheduling|consultation|assistance_request)"/.test(html));
    assert.doesNotMatch(html, /\bcheckout\b|\bpaypal\b|\bstripe\b|\bbuy now\b|\bcalendly\b|\bbook a call\b|\bschedule (?:a )?call\b/i);
  }));

test('AC-003: the assistance request is a separate control carrying no tier, price or contact channel', () =>
  withClaimSurface(async ({ get }) => {
    const html = (await get('/claim')).text;
    const assistance = assistanceForms(html);
    assert.equal(assistance.length, 1, 'one explicit assistance control');
    assert.match(assistance[0], /id="assistance-request"/, 'the control has its own anchor');
    assert.ok(!assistance[0].includes('name="tier"'), 'asking for help chooses no tier');
    assert.ok(!assistance[0].includes('price'), 'asking for help carries no price');
    assert.ok(!assistance[0].includes('email') && !assistance[0].includes('phone'),
      'the already-verified channel is never re-collected');
    for (const form of tierForms(html)) {
      assert.ok(!form.includes('assistance'), 'a tier choice carries no assistance note');
    }
  }));

test('AC-003: the claim chrome displays the prices it is given, not a hardcoded table', () =>
  withClaimSurface(async ({ get }) => {
    const html = (await get('/claim')).text;
    for (const expected of ['$149', '$349', '$449']) assert.ok(html.includes(expected), `configured ${expected}`);
    assert.ok(!html.includes('$99'), 'the old configured price is gone');
    assert.ok(!html.includes('$299'), 'the old introductory price is gone');
  }, {
    cta: ctaAtPrices({ guided: { price: 149 }, doneForYou: { price: 349, standard: 449 } }),
  }));

test('AC-003: no session and no CSRF means no CTA, no tier choice and no assistance record', () =>
  withClaimSurface(async ({ get, post, records }) => {
    const anonymous = await get('/claim', { headers: { cookie: '' } });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.text.includes('claim-portal-chrome'), false);

    const noCsrf = await post('/claim/tier-choice', 'tier=free');
    assert.equal(noCsrf.status, 403);
    assert.match(noCsrf.text, /csrf_invalid/);

    const wrongCsrf = await post('/claim/assistance', 'csrf_token=not-the-session-token');
    assert.equal(wrongCsrf.status, 403);
    assert.equal(records.choices.length, 0, 'no tier choice was recorded');
    assert.equal(records.assistance.length, 0, 'no assistance request was recorded');
  }));

test('AC-003: the tier choice is recorded from the session with the choice only', () =>
  withClaimSurface(async ({ get, post, records }) => {
    const html = (await get('/claim')).text;
    const csrf = csrfFrom(html);
    const response = await post('/claim/tier-choice', `csrf_token=${encodeURIComponent(csrf)}&tier=guided`);
    assert.equal(response.status, 200, response.text);
    assert.equal(records.choices.length, 1);
    const choice = records.choices[0];
    assert.deepEqual(Object.keys(choice).sort(), ['chosen_at', 'lead_ref', 'tier', 'workspace_id']);
    assert.equal(choice.workspace_id, SESSION.workspace_id, 'the workspace comes from the session');
    assert.equal(choice.lead_ref, SESSION.lead_ref);
    assert.equal(choice.tier, 'guided');
    assert.equal(choice.chosen_at, '2026-12-02T13:05:00.000Z');

    // A choice that bundles help refuses before the callback runs, whichever
    // name the bundle takes.
    for (const bundled of ['assistance_note=call+me', 'book_call=true', 'workspace_id=6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52']) {
      const refused = await post('/claim/tier-choice', `csrf_token=${encodeURIComponent(csrf)}&tier=free&${bundled}`);
      assert.equal(refused.status, 400, bundled);
      assert.match(refused.text, /claim_bundles_assistance/);
    }
    assert.equal(records.choices.length, 1, 'a refused bundle records nothing');
  }));

test('AC-003: the assistance request is recorded as its own record, and a tier cannot ride it', () =>
  withClaimSurface(async ({ get, post, records }) => {
    const csrf = csrfFrom((await get('/claim')).text);
    const response = await post('/claim/assistance', `csrf_token=${encodeURIComponent(csrf)}`);
    assert.equal(response.status, 200, response.text);
    assert.equal(records.assistance.length, 1);
    const record = records.assistance[0];
    assert.match(record.assistance_id, /^asr_[0-9a-f]{20}$/);
    assert.equal(record.kind, 'assistance-request-record');
    assert.equal(record.workspace_id, SESSION.workspace_id);
    assert.equal(record.lead_ref, SESSION.lead_ref);
    assert.equal(record.claim_ref, SESSION.claim_id);
    assert.equal('tier' in record, false);
    assert.equal('price_usd' in record, false);
    assert.equal('contact_email' in record, false);

    for (const overprivileged of ['tier=guided', 'price_usd=299', 'contact_email=owner%40example.invalid']) {
      const refused = await post('/claim/assistance', `csrf_token=${encodeURIComponent(csrf)}&${overprivileged}`);
      assert.equal(refused.status, 400, overprivileged);
      assert.match(refused.text, /assistance_request_overprivileged/);
    }
    assert.equal(records.assistance.length, 1, 'a refused overreach records nothing');
  }));

test('AC-003: a substituted CTA for another tenant, a paywalled route or a paid preselection never renders', async () => {
  const canonical = canonicalCta();
  const cases = [
    [{ ...canonical, workspace_id: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52' }, 'claim_cta_mismatch', 409, 'another workspace'],
    [{ ...canonical, lead_ref: 'mi:another business:elsewhere' }, 'claim_cta_mismatch', 409, 'another lead'],
    [{ ...canonical, artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f' }, 'claim_cta_mismatch', 409, 'another version'],
    [{
      ...canonical,
      free_route: [
        { kind: 'owner_verification' },
        { kind: 'tier_choice' },
        { kind: 'payment' },
        { kind: 'zip_download' },
      ],
    }, 'paywall_on_free_route', 422, 'paywalled free route'],
    [{ ...canonical, preselected_tier: 'done_for_you' }, 'paid_tier_preselected', 422, 'paid preselection'],
    [{ ...canonical, chrome_id: 'unofficial-preview-banner' }, 'chrome_crossed_origins', 422, 'preview chrome anchor'],
  ];
  for (const [cta, code, status, label] of cases) {
    await withClaimSurface(async ({ get }) => {
      const response = await get('/claim');
      assert.equal(response.status, status, label);
      assert.match(response.text, new RegExp(code), label);
      assert.equal(response.text.includes('claim-portal-chrome'), false, `${label}: no partial page`);
      assert.equal(response.text.includes('$0'), false, `${label}: no offer rendered`);
    }, { cta });
  }
});

test('AC-003: the claim surface is GET/HEAD plus two POSTs; it never intercepts the preview path', () =>
  withClaimSurface(async ({ base, get, post }) => {
    const head = await fetch(`${base}/claim`, { method: 'HEAD', headers: { cookie: SESSION_COOKIE } });
    assert.equal(head.status, 200);
    assert.equal((await head.text()), '');

    const postPage = await post('/claim', '');
    assert.equal(postPage.status, 405);
    assert.equal((await get('/claim/tier-choice')).status, 405);
    assert.equal((await get('/claim/assistance')).status, 405);
    assert.equal((await get('/claim/elsewhere')).status, 404);
    assert.equal((await get('/claim?lead_ref=other')).status, 400);

    const preview = await get('/p/M4ClaimBundlePreviewToken9xQ2');
    assert.equal(preview.status, 404, 'the preview path is not owned by the claim surface');
    assert.equal(preview.text.includes('claim-portal-chrome'), false);
  }));

test('AC-003: the claim page sets no cookie, is never cached and is sandboxed', () =>
  withClaimSurface(async ({ get }) => {
    const response = await get('/claim');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/i);
    assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    assert.match(response.headers.get('content-security-policy') ?? '', /form-action 'self'/);
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');

    const html = response.text;
    assert.ok(!/<script\b/i.test(html), 'no script in the chrome');
    assert.ok(!/<(?:img|iframe|object|embed|link)\b/i.test(html), 'no embedded or external asset');
    assert.ok(!/https?:\/\//i.test(html), 'no external URL');
    assert.ok(!html.includes('__Host-operator'), 'no operator session material');
  }));
