// HTTP test helpers for M1 acceptance tests (workstream AZ).
//
// Acceptance tests exercise behavior through public entry points — the
// apps' HTTP surfaces started on ephemeral ports — never through internals.
// These helpers work with the app shape the M1 scaffold established
// (`createApp()` → `{ listen(), close() }`), so the feature streams' apps
// are testable without any test-specific hooks.
//
// `startStubServer` exists for dashboard-level tests: the dashboard calls
// its API over HTTP and never imports API code (`.seos/bans.json`:
// apps-talk-over-http), so a dashboard test stands in a stub API that
// records what the dashboard actually sends — that is the observable the
// dashboard owns.
//
// The driver transport: `jsonFetch` drives the apps through a reference
// to the global fetch captured ONCE at module load — before any outbound
// guard (tests/helpers/no-external-calls.mjs) can patch it. The guard
// therefore observes the app's own egress only, never the test's own
// requests to the app under test: with one process-wide patched fetch
// for both roles, every guarded qualification test would fail on its own
// driver requests before the app's action handler even runs (review BH,
// finding on the shared transport).

import http from 'node:http';

function normalizeHost(address) {
  if (!address || address === '0.0.0.0' || address === '::') return '127.0.0.1';
  return address;
}

// The pristine driver transport (undici keeps its own sockets and never
// touches the surfaces the guard patches — verified on Node 22/24).
const driverFetch = globalThis.fetch;

/**
 * Start an app (scaffold shape: `listen()` → address, `close()` → promise)
 * on an ephemeral port and run `run(base)`. The app is always closed, even
 * when `run` throws.
 */
export async function withHttpApp(app, run) {
  const address = await app.listen();
  const base = `http://${normalizeHost(address.address)}:${address.port}`;
  try {
    return await run(base);
  } finally {
    await app.close();
  }
}

/**
 * Fetch `base + path` over the driver transport (the module-load-captured
 * fetch, deliberately outside the outbound guard) and never throw on an
 * HTTP error status: tests assert statuses explicitly. JSON bodies are
 * parsed when the response is JSON-shaped, so a 401 with a JSON body
 * still yields `{ status, json }`.
 */
export async function jsonFetch(base, pathname, { method = 'GET', headers = {}, body } = {}) {
  const response = await driverFetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: response.status, headers: response.headers, text, json };
}

/**
 * A minimal recording JSON server for tests that need a controllable
 * stand-in for another service (for example the API, seen from the
 * dashboard). `handler({ method, path, body })` returns `{ status, json }`
 * or null for a 404. Every request is recorded with method, path and the
 * parsed JSON body.
 */
export async function startStubServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = null;
        }
      }
      requests.push({ method: req.method, path: pathname, body });
      const result = handler ? handler({ method: req.method, path: pathname, body }) : null;
      const status = result?.status ?? 404;
      const payload = JSON.stringify(result?.json ?? { error: 'not_found' });
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
      });
      res.end(payload);
    });
  });
  const listen = () =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        resolve({ address: normalizeHost(address.address), port: address.port });
      });
    });
  const close = () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  const address = await listen();
  return { base: `http://${address.address}:${address.port}`, requests, close };
}

export default { withHttpApp, jsonFetch, startStubServer };
