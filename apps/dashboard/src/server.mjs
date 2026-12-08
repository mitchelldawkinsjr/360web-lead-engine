import http from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { createRouter } from './router.mjs';

// Entry point of the dashboard scaffold. The only routes are the operational
// liveness probe GET /healthz and a placeholder page at GET / — neither is a
// business contract (docs/architecture/V2-ARCHITECTURE.md: no contract is
// invented in code before it is documented). M1 feature slices register
// their areas' operator views here, behind their signed-off contracts in
// docs/contracts/.

const SERVICE = 'dashboard';
const INDEX_PATH = new URL('../public/index.html', import.meta.url);

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

export function createApp(config = loadConfig()) {
  const router = createRouter();

  router.add('GET', '/', (_req, res) => {
    let page;
    try {
      page = fs.readFileSync(INDEX_PATH);
    } catch (error) {
      sendJson(res, 500, { error: 'index_unreadable', detail: error.message });
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': page.length,
      'cache-control': 'no-store',
    });
    res.end(page);
  });

  router.add('GET', '/healthz', (_req, res) => {
    sendJson(res, 200, { ok: true, service: SERVICE });
  });

  const server = http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    const route = router.find(req.method, pathname);
    if (!route) {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    route.handler(req, res);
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
      console.log(
        `dashboard scaffold listening on http://${address.address}:${address.port} (service: ${SERVICE})`,
      );
    },
    (error) => {
      console.error('dashboard scaffold failed to start:', error.message);
      process.exitCode = 1;
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
