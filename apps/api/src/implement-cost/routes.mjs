// HTTP surface for the M5 cost and revenue report (workstream D).
//
// The shared entry point (apps/api/src/server.mjs) is owned by the wiring
// stream, so this module exposes one registration function it can call:
//
//   registerCostReportingRoutes(app.router, { db: app.db, config });
//
// Authentication mirrors the API edge exactly: a bearer token from
// config.tokens, digested and compared in constant time, admin scope only,
// with the workspace and actor taken from the token and never from a body.
// Keeping the wrapper here means the wiring stream adds one call and no
// route-specific auth of its own.
//
// Revenue has no write route here. A settlement is read from the orders
// module's own paid snapshots (`service_order`), so a reporting call can
// never mark an order paid and intent can never become money.

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  appendAssumptionSet,
  appendGenerationCost,
  appendOutreachCost,
  appendRecurringAttachment,
  appendRefund,
  appendSupportTime,
  ensureReportingSchema,
  readEconomicsReport,
} from './store.mjs';

export const ROUTES = Object.freeze({
  generationCosts: '/v1/reports/generation-costs',
  outreachCosts: '/v1/reports/outreach-costs',
  supportTime: '/v1/reports/support-time',
  refunds: '/v1/reports/refunds',
  recurringAttachments: '/v1/reports/recurring-attachments',
  assumptionSets: '/v1/reports/assumption-sets',
  economics: '/v1/reports/economics',
});

// The declared surface, for the wiring stream and for the scope probe in
// test/implement-cost: every entry is one admin-scope route.
export const ROUTES_SURFACE = Object.freeze([
  { method: 'POST', path: ROUTES.generationCosts, body: true },
  { method: 'POST', path: ROUTES.outreachCosts, body: true },
  { method: 'POST', path: ROUTES.supportTime, body: true },
  { method: 'POST', path: ROUTES.refunds, body: true },
  { method: 'POST', path: ROUTES.recurringAttachments, body: true },
  { method: 'POST', path: ROUTES.assumptionSets, body: true },
  { method: 'GET', path: ROUTES.economics, body: false },
]);

const MAX_BODY_BYTES = 1024 * 1024;
const sha256 = (value) => createHash('sha256').update(value).digest();

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function authenticate(tokens, req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match) return null;
  const presented = sha256(match[1]);
  return tokens.find((t) => timingSafeEqual(Buffer.from(t.sha256, 'hex'), presented)) ?? null;
}

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        resolve({ error: 'body_too_large' });
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        resolve({ error: 'invalid_json' });
      }
    });
  });
}

export function registerCostReportingRoutes(router, {
  db,
  config,
  now = () => new Date().toISOString(),
}) {
  ensureReportingSchema(db);
  const tokens = config.tokens ?? [];

  const scoped = (handler) => async (req, res, url) => {
    const token = authenticate(tokens, req);
    if (!token) return sendJson(res, 401, { error: 'unauthorized' });
    if (token.scope !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now };
    const { status, body } = await handler(ctx, req, url);
    sendJson(res, status, body);
  };

  const withJson = (wrap) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: error === 'body_too_large' ? 413 : 400, body: { error } };
    return wrap(ctx, value ?? {});
  };

  router.add('POST', ROUTES.generationCosts, scoped(withJson((ctx, body) =>
    appendGenerationCost(db, ctx, body))));
  router.add('POST', ROUTES.outreachCosts, scoped(withJson((ctx, body) =>
    appendOutreachCost(db, ctx, body))));
  router.add('POST', ROUTES.supportTime, scoped(withJson((ctx, body) =>
    appendSupportTime(db, ctx, body))));
  router.add('POST', ROUTES.refunds, scoped(withJson((ctx, body) =>
    appendRefund(db, ctx, body))));
  router.add('POST', ROUTES.recurringAttachments, scoped(withJson((ctx, body) =>
    appendRecurringAttachment(db, ctx, body))));
  router.add('POST', ROUTES.assumptionSets, scoped(withJson((ctx, body) =>
    appendAssumptionSet(db, ctx, body))));
  router.add('GET', ROUTES.economics, scoped((ctx, _req, url) =>
    readEconomicsReport(db, ctx.workspaceId, {
      from: url.searchParams.get('period_from'),
      to: url.searchParams.get('period_to'),
      assumptionsVersion: url.searchParams.get('assumptions_version'),
    })));

  return router;
}

export default { ROUTES, ROUTES_SURFACE, registerCostReportingRoutes };
