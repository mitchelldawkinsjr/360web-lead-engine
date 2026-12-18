// Test harness for the claim chrome slice (M4 workstream A).
//
// The claim surface is started on a real ephemeral HTTP listener, the way the
// claim origin will mount it. The session and the API callbacks are injected
// fictional doubles: this slice owns the chrome and its two-act separation,
// while the platform owns the owner-claim session and the call to apps/api.
//
// Every value comes from the frozen claim-cta fixture; never contact.

import http from 'node:http';

import { composeClaimCta } from '../../../../src/claim/claim-cta-rules.mjs';
import { buildClaimCta, buildOfferSet } from '../../../../tests/helpers/m4-fixture.mjs';
import { createClaimCtaSurface } from '../../src/serve-claim/surface.mjs';

export const SESSION = Object.freeze({
  workspace_id: '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41',
  lead_ref: 'mi:harbor light repair:hastings',
  artifact_id: 'b7d4e6a1-2c59-4f83-9d0a-6e1b3c5d7f92',
  claim_id: 'claim_4f9c1e2b7a6d5f0e3c8b',
  csrf_token: 'fictional-claim-csrf-token',
});

export const SESSION_COOKIE = '__Host-ownerclaim=fictional-session';

export function canonicalCta() {
  const composed = composeClaimCta(buildClaimCta());
  if (!composed.ok) throw new Error(`canonical CTA refused: ${composed.refusal}`);
  return composed.cta;
}

export function ctaAtPrices({ guided, doneForYou }) {
  const offerSet = buildOfferSet({
    offers: [
      {
        tier: 'free',
        price_usd: 0,
        statement: 'Your completed website ZIP for Harbor Light Repair is yours for $0 — download it, keep it, host it anywhere. No payment and no call are required to claim it.',
      },
      {
        tier: 'guided',
        price_usd: guided.price,
        statement: `Guided launch for $${guided.price} — we assist while you launch the same website ZIP on your own accounts, at your pace.`,
      },
      {
        tier: 'done_for_you',
        price_usd: doneForYou.price,
        introductory: true,
        standard_price_usd: doneForYou.standard,
        statement: `Introductory professional done-for-you launch for $${doneForYou.price} — we handle the hands-on launch end to end (our standard price is $${doneForYou.standard} after the introductory period), and your website ZIP stays yours to keep.`,
      },
    ],
  });
  const composed = composeClaimCta(buildClaimCta({ offer_set: offerSet }));
  if (!composed.ok) throw new Error(`configured CTA refused: ${composed.refusal}`);
  return composed.cta;
}

async function request(base, pathname, { method = 'GET', headers = {}, body } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body } : {}),
  });
  return {
    status: response.status,
    headers: response.headers,
    text: await response.text(),
  };
}

/**
 * Start the claim surface. `run` receives `{ base, get, post, records,
 * surface }`; `loadCta` can be replaced to prove a stale/substituted CTA is
 * refused with no partial page.
 */
export async function withClaimSurface(run, { cta = canonicalCta(), loadCta, authorize } = {}) {
  const records = { choices: [], assistance: [] };
  const surface = createClaimCtaSurface({
    authorize: authorize ?? ((req) => (String(req.headers.cookie ?? '') === SESSION_COOKIE ? SESSION : null)),
    loadCta: loadCta ?? (() => ({ ok: true, cta })),
    recordTierChoice: ({ choice }) => {
      records.choices.push(choice);
      return { ok: true, choice };
    },
    recordAssistance: ({ record }) => {
      records.assistance.push(record);
      return { ok: true, record };
    },
    now: () => '2026-12-02T13:05:00.000Z',
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://claim.invalid');
    surface.handle(req, res, url).then((owned) => {
      if (!owned && !res.headersSent) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'not_found' }));
      }
    }).catch((error) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'internal_error', detail: error.message }));
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const get = (pathname, options = {}) => request(base, pathname, {
    ...options,
    headers: { cookie: SESSION_COOKIE, ...(options.headers ?? {}) },
  });
  const post = (pathname, body, options = {}) => request(base, pathname, {
    method: 'POST',
    body,
    headers: { cookie: SESSION_COOKIE, ...(options.headers ?? {}) },
  });
  try {
    return await run({ base, get, post, records, surface });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

export function csrfFrom(html) {
  const match = /name="csrf_token" value="([^"]+)"/.exec(html);
  if (!match) throw new Error('the page carries no CSRF token');
  return match[1];
}
