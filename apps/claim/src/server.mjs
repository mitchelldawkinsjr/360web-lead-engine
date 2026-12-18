import http from 'node:http';
import { pathToFileURL } from 'node:url';

import { loadConfig } from './config.mjs';
import { createRouter } from './router.mjs';
import { createApiClient } from './api-client.mjs';
import { registerClaimCtaRoutes } from './serve-claim/surface.mjs';
import { createSessionStore } from './owner-session/session.mjs';
import {
  DOWNLOAD_PATH,
  ENTRY_PREFIX,
  SIGN_OUT_PATH,
  createOwnerEntry,
  sameOrigin,
  sendHtml,
} from './owner-session/entry.mjs';
import { actResultPage, landingPage, refusalPage } from './owner-session/pages.mjs';

// Entry point of the claim app: the authenticated claim origin
// (docs/architecture/CLAIM-ORIGIN.md, ADR 0006: a plain Node process on the
// VPS, on its own public subdomain). It serves the owner's claim page and
// nothing else: the sign-in link from the invite email, the code step, the
// CTA with its two separate controls, the ZIP download and sign-out. It talks
// to the API over HTTP under its own `claim` service token.
//
// /healthz is liveness for the local process supervisor and CI only; the
// reverse proxy must not publish it.

const SERVICE = 'claim';

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

export function createApp(config = loadConfig(), { now = () => new Date().toISOString(), fetchImpl } = {}) {
  const router = createRouter();
  const prefixed = [];

  router.add('GET', '/healthz', (_req, res) => {
    sendJson(res, 200, { ok: true, service: SERVICE });
  });

  // The owner surface is mounted only when its four knobs are present, so a
  // bare process still answers /healthz; config refuses a half configuration.
  if (config.claim) {
    const { origin } = config.claim;
    const api = createApiClient({ ...config.claim, ...(fetchImpl ? { fetchImpl } : {}) });
    const sessions = createSessionStore({ sessionKeyHex: config.claim.sessionKeyHex, now });
    const owner = createOwnerEntry({ api, sessions, origin });

    const landing = (req, res) => sendHtml(res, 200, landingPage());
    router.add('GET', '/', landing);
    router.add('HEAD', '/', landing);

    // The CTA surface. Its POSTs are refused from any other origin before the
    // surface's own session-bound CSRF check runs.
    const add = (method, path, handler) => router.add(method, path, method === 'POST'
      ? (req, res, url) => (sameOrigin(req, origin)
        ? handler(req, res, url)
        : sendHtml(res, 403, refusalPage(403, 'csrf_invalid')))
      : handler);
    registerClaimCtaRoutes({
      add,
      now,
      authorize: (req) => sessions.read(req),
      loadCta: async ({ session }) => {
        const result = await api.readCta(session);
        return result.status === 200 ? { ok: true, cta: result.body.cta } : result;
      },
      recordTierChoice: ({ session, choice }) => api.recordTierChoice(session, choice),
      recordAssistance: ({ session, record }) => api.recordAssistance(session, record),
      pageOptions: ({ session }) => ({
        businessName: session.business_name,
        downloadPath: DOWNLOAD_PATH,
        signOutPath: SIGN_OUT_PATH,
      }),
      renderResult: actResultPage,
    });

    router.add('GET', DOWNLOAD_PATH, owner.download);
    router.add('HEAD', DOWNLOAD_PATH, owner.download);
    router.add('POST', SIGN_OUT_PATH, owner.signOut);
    prefixed.push({ prefix: ENTRY_PREFIX, handler: owner.entry });
  }

  const server = http.createServer((req, res) => {
    // Match the raw path: new URL() throws on '//' and reads '//host/x' as '/x'.
    const rawPath = req.url.split('?', 1)[0];
    const route = router.find(req.method, rawPath);
    const handler = route?.handler
      ?? prefixed.find(({ prefix }) => rawPath.startsWith(prefix) && !rawPath.includes('//'))?.handler;
    if (!handler) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    Promise.resolve(handler(req, res, url)).catch((error) => {
      console.error('request failed:', error.message);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
    });
  });

  return {
    router,
    server,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => resolve(server.address()));
      });
    },
    close() {
      return new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

export function main() {
  const app = createApp();
  app.listen().then(
    (address) => {
      console.log(`claim listening on http://${address.address}:${address.port} (service: ${SERVICE})`);
    },
    (error) => {
      console.error(`claim failed to start: ${error.message}`);
      process.exit(1);
    },
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
