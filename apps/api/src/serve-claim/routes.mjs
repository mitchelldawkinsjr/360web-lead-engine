// HTTP surface of the claim CTA and its two controls (M4 workstream A).
//
// The scaffold owns the HTTP edge (apps/api/src/server.mjs): bearer
// authentication, token scope and workspace scoping happen once there, and a
// feature area registers its routes through the router. This module exposes
// exactly that one seam — `registerClaimCtaRoutes({ add, scoped, withJson,
// db, config })` — so the wiring stream adds a single call inside `createApp`
// and no CTA route exists outside the admin scope.
//
// Routes:
//
//   GET  /v1/claim-cta                 the composed CTA for one lead + artifact
//   POST /v1/claim-cta/tier-choice     record the tier choice (choice only)
//   POST /v1/claim-cta/assistance      record the separate assistance request
//
// The workspace comes from the bearer token, never the body or query. The two
// controls are distinct routes with distinct allowlists; a tier choice that
// bundles help is refused by the contract's own `claim_bundles_assistance`,
// and an assistance request carrying a tier, price or contact channel is
// refused `assistance_request_overprivileged`. Nothing here charges, books,
// calls or sends.

import { createClaimCtaService } from './claim-cta.mjs';

export const CLAIM_CTA_PATHS = Object.freeze({
  cta: '/v1/claim-cta',
  tierChoice: '/v1/claim-cta/tier-choice',
  assistance: '/v1/claim-cta/assistance',
});

// The declared surface, for the wiring stream and the scope probe.
export const CLAIM_CTA_ROUTES = Object.freeze([
  { method: 'GET', path: CLAIM_CTA_PATHS.cta, scope: 'admin' },
  { method: 'POST', path: CLAIM_CTA_PATHS.tierChoice, scope: 'admin' },
  { method: 'POST', path: CLAIM_CTA_PATHS.assistance, scope: 'admin' },
]);

/**
 * Register the area's routes on the scaffold router.
 *
 * `add`, `scoped` and `withJson` are the scaffold edge's own helpers, passed
 * in by src/server.mjs. `config` supplies the artifact root and the pricing
 * source; the service reads both per request, so a config change re-renders
 * the CTA rather than editing a record.
 */
export function registerClaimCtaRoutes({ add, scoped, withJson, db, config = {} } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerClaimCtaRoutes needs the scaffold edge: add, scoped, withJson');
  }
  if (!db) throw new Error('registerClaimCtaRoutes needs the live SQLite store');

  const service = createClaimCtaService({ db, config });

  add('GET', CLAIM_CTA_PATHS.cta,
    scoped('admin', (ctx, _req, url) => service.readCta(ctx, url.searchParams)));
  add('POST', CLAIM_CTA_PATHS.tierChoice,
    scoped('admin', withJson((ctx, body) => service.recordTierChoice(ctx, body))));
  add('POST', CLAIM_CTA_PATHS.assistance,
    scoped('admin', withJson((ctx, body) => service.recordAssistance(ctx, body))));

  return service;
}
