import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { createRouter } from './router.mjs';
import { openStore, provisionWorkspace } from './store/db.mjs';
import { loadLeadRules } from './store/lead-rules.mjs';
import { ingestRequest } from './ingestion/ingest.mjs';
import { listLeads, getLead, transitionLead, addSuppression } from './leads/leads.mjs';
import { registerClaimCtaRoutes } from './serve-claim/routes.mjs';
import { registerOwnerClaimRoutes } from './implement-owner/routes.mjs';
import { registerDirectDownloadRoutes } from './implement-direct/routes.mjs';
import { registerVersionedClaimExchangeRoutes } from './implement-versioned/routes.mjs';
import { registerLaunchAndOwnRoutes } from './implement-l/routes.mjs';
import { registerConsentedLifecycleRoutes } from './implement-consented/routes.mjs';
import { registerOutreachRoutes } from './implement-outreach/routes.mjs';
import { registerPreviewActivityRoutes } from './implement-preview/routes.mjs';
import { registerPreviewLinkRoutes } from './implement-preview/link-routes.mjs';
import { createPreviewActivityStore, engagementScore } from './implement-preview/store.mjs';
import { registerNotificationRoutes } from './implement-notifications/routes.mjs';
import { followUpPriority } from '../../../src/notifications/notification-rules.mjs';

// Entry point of the API (ADR 0006: a plain Node process on the VPS with a
// SQLite store). Routes are path-versioned; authentication and workspace
// scoping happen once here at the HTTP edge: the workspace and the actor
// come from the bearer token, never from the request body.

const SERVICE = 'api';
const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

const sha256 = (value) => createHash('sha256').update(value).digest();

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

export function createApp(config = loadConfig(), { now = () => new Date().toISOString(), rules = loadLeadRules() } = {}) {
  const db = openStore(config.databasePath);
  if (config.workspace) provisionWorkspace(db, config.workspace);
  const router = createRouter();
  // The preview activity store is also the read seam the lead query exposes:
  // engagement_score and follow_up_tier are derived from the same stored,
  // deduped events, never a second event path.
  const previewActivity = createPreviewActivityStore(db);
  const engagement = {
    storedEvents: previewActivity.storedEvents,
    score: engagementScore,
    tier: followUpPriority,
  };

  router.add('GET', '/healthz', (_req, res) => {
    sendJson(res, 200, { ok: true, service: SERVICE });
  });

  // Wraps a handler with bearer auth for one scope. handler(ctx, req, url)
  // returns { status, body } or a promise of one.
  const scoped = (scope, handler) => async (req, res, url) => {
    const token = authenticate(config.tokens, req);
    if (!token) return sendJson(res, 401, { error: 'unauthorized' });
    if (token.scope !== scope) return sendJson(res, 403, { error: 'forbidden' });
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now };
    const { status, body } = await handler(ctx, req, url);
    sendJson(res, status, body);
  };
  const withJson = (fn) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: error === 'body_too_large' ? 413 : 400, body: { error } };
    return fn(ctx, value ?? {});
  };

  router.add('POST', '/v1/ingest/leads', scoped('ingest', withJson((ctx, body) =>
    ingestRequest(db, { ...ctx, rules }, body))));
  router.add('GET', '/v1/leads', scoped('admin', (ctx, _req, url) => listLeads(db, ctx.workspaceId, url.searchParams, engagement)));
  router.add('GET', '/v1/lead', scoped('admin', (ctx, _req, url) => getLead(db, ctx.workspaceId, url.searchParams.get('lead_id') ?? '', engagement)));
  router.add('POST', '/v1/lead/transitions', scoped('admin', withJson((ctx, body) => transitionLead(db, ctx, body))));
  router.add('POST', '/v1/suppression', scoped('admin', withJson((ctx, body) => addSuppression(db, ctx, body))));

  // M4 claim and L&O surfaces. Each feature slice exposes one registration
  // seam; this is the one place they join the scaffold's authenticated edge,
  // so bearer authentication and workspace scoping stay in this file. The CTA
  // registers first because the claim binding reads its recorded tier; the
  // schedule/lifecycle slices read the same claim log the verification slice
  // writes.
  const add = (method, path, handler) => router.add(method, path, handler);

  // M3 preview, engagement and outreach surfaces. The issuance and activity
  // routes share the store created above (and the lead read model reads it);
  // notifications are decided from the activity batch, and the dashboard
  // follow-up queue reaches them over the same admin edge.
  registerPreviewLinkRoutes({ add, scoped, withJson, db, config });
  registerPreviewActivityRoutes({ add, scoped, withJson, db, store: previewActivity });
  registerNotificationRoutes({ add, scoped, db, config });
  registerOutreachRoutes({ add, scoped, withJson, db, config });

  registerClaimCtaRoutes({ add, scoped, withJson, db, config });

  const recordedTier = ({ workspaceId, leadRef } = {}) => {
    if (!workspaceId || !leadRef) return undefined;
    const row = db.prepare(`
      SELECT tier FROM claim_tier_choice
      WHERE workspace_id = ? AND lead_ref = ?
      ORDER BY chosen_at DESC, rowid DESC
      LIMIT 1
    `).get(workspaceId, leadRef);
    return row?.tier;
  };
  const claimTierChoice = typeof config.claimTierChoice === 'function'
    ? config.claimTierChoice
    : recordedTier;
  registerOwnerClaimRoutes({ add, scoped, withJson, db, config, tierChoice: claimTierChoice });

  registerDirectDownloadRoutes({ router, db, config, now });
  registerVersionedClaimExchangeRoutes({ add, db, config, now });
  registerLaunchAndOwnRoutes({ add, scoped, withJson, db, config, now });
  const lifecycleEvents = registerConsentedLifecycleRoutes({
    add,
    scoped,
    db,
    config,
    adapter: config.lifecycleAdapter,
    now,
  });

  const server = http.createServer((req, res) => {
    // Match the raw path: new URL() throws on '//' and reads '//host/x' as '/x'.
    const route = router.find(req.method, req.url.split('?', 1)[0]);
    if (!route) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    Promise.resolve(route.handler(req, res, url)).catch((error) => {
      console.error('request failed:', error.message);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
    });
  });

  return {
    router,
    server,
    db,
    lifecycleEvents,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => resolve(server.address()));
      });
    },
    close() {
      return new Promise((resolve, reject) =>
        server.close((error) => {
          db.close();
          return error ? reject(error) : resolve();
        }));
    },
  };
}

export function main() {
  const app = createApp();
  app.listen().then(
    (address) => {
      console.log(`api listening on http://${address.address}:${address.port} (service: ${SERVICE})`);
    },
    (error) => {
      console.error('api failed to start:', error.message);
      process.exitCode = 1;
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
