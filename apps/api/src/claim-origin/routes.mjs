// HTTP surface of claim invites and the claim origin's server-to-server calls.
//
//   POST /v1/claims/invites                admin  prepare one invite email (never sent)
//   POST /v1/claim-origin/entries/resolve  claim  is this entry link live?
//   POST /v1/claim-origin/entries/complete claim  code -> verification -> claim
//   GET  /v1/claim-origin/cta              claim  the CTA for a held claim
//   POST /v1/claim-origin/tier-choice      claim  record the tier choice
//   POST /v1/claim-origin/assistance       claim  record the assistance request
//
// The `claim` scope is the claim origin's own service identity: it reaches
// these routes and the claim-bound ZIP download only, never an admin route,
// and an admin token never reaches these. The workspace comes from the token.

import { createClaimOriginService } from './invites.mjs';

export const CLAIM_ORIGIN_PATHS = Object.freeze({
  invites: '/v1/claims/invites',
  resolve: '/v1/claim-origin/entries/resolve',
  complete: '/v1/claim-origin/entries/complete',
  cta: '/v1/claim-origin/cta',
  tierChoice: '/v1/claim-origin/tier-choice',
  assistance: '/v1/claim-origin/assistance',
});

export const CLAIM_ORIGIN_ROUTES = Object.freeze([
  { method: 'POST', path: CLAIM_ORIGIN_PATHS.invites, scope: 'admin' },
  { method: 'POST', path: CLAIM_ORIGIN_PATHS.resolve, scope: 'claim' },
  { method: 'POST', path: CLAIM_ORIGIN_PATHS.complete, scope: 'claim' },
  { method: 'GET', path: CLAIM_ORIGIN_PATHS.cta, scope: 'claim' },
  { method: 'POST', path: CLAIM_ORIGIN_PATHS.tierChoice, scope: 'claim' },
  { method: 'POST', path: CLAIM_ORIGIN_PATHS.assistance, scope: 'claim' },
]);

export function registerClaimOriginRoutes({ add, scoped, withJson, ...options } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerClaimOriginRoutes needs the scaffold edge: add, scoped, withJson');
  }
  const service = createClaimOriginService(options);
  add('POST', CLAIM_ORIGIN_PATHS.invites, scoped('admin', withJson((ctx, body) => service.createInvite(ctx, body))));
  add('POST', CLAIM_ORIGIN_PATHS.resolve, scoped('claim', withJson((ctx, body) => service.resolveEntry(ctx, body))));
  add('POST', CLAIM_ORIGIN_PATHS.complete, scoped('claim', withJson((ctx, body) => service.completeEntry(ctx, body))));
  add('GET', CLAIM_ORIGIN_PATHS.cta, scoped('claim', (ctx, _req, url) => service.readCta(ctx, url.searchParams)));
  add('POST', CLAIM_ORIGIN_PATHS.tierChoice, scoped('claim', withJson((ctx, body) => service.recordTierChoice(ctx, body))));
  add('POST', CLAIM_ORIGIN_PATHS.assistance, scoped('claim', withJson((ctx, body) => service.recordAssistance(ctx, body))));
  return service;
}
