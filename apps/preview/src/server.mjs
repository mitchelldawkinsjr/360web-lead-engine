import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { createRouter } from './router.mjs';
import { registerPreviewRoutes } from './apps-preview/preview-routes.mjs';

// Entry point of the preview app (ADR 0006: a plain Node process on the VPS,
// on its own public subdomain apart from the admin dashboard). Feature slices
// add their area's routes here through the router. This scaffold serves no
// concept page, resolves no link, injects no chrome and calls no external
// service: the M3 preview-link and origin-separation contracts own that work.
//
// /healthz is liveness for the local process supervisor and CI only. The
// reverse proxy must not publish it: the public origin's route inventory is
// exactly what docs/contracts/PREVIEW-LINKS-AND-SAFETY.md §1 freezes.

const SERVICE = 'preview';
const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    ...SECURITY_HEADERS,
  });
  res.end(payload);
}

export function createApp(config = loadConfig()) {
  const router = createRouter();

  router.add('GET', '/healthz', (_req, res) => {
    sendJson(res, 200, { ok: true, service: SERVICE });
  });

  // The preview link surface is mounted only when its two knobs are present,
  // so a bare process still answers /healthz for the process supervisor. With
  // the knobs present, registration fails loud rather than serving unverified
  // bytes.
  if (config.preview) registerPreviewRoutes({ router, config, now: config.preview.now ?? undefined });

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
      console.log(`preview listening on http://${address.address}:${address.port} (service: ${SERVICE})`);
    },
    (error) => {
      console.error('preview failed to start:', error.message);
      process.exitCode = 1;
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
