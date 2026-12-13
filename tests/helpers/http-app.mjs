// HTTP helpers for the M3 acceptance suites.
//
// Acceptance behavior is observed through the apps' public HTTP surfaces,
// started on ephemeral ports. The scaffold shape is `createApp(config)` →
// `{ listen(), close() }`; these helpers add nothing to the apps.
//
// `driverFetch` is captured once at module load so a test's requests to the
// app under test stay on their own transport. A stub server records the exact
// method, path, query and JSON body another app sends, which is the observable
// the caller owns when two apps talk over HTTP.

import http from 'node:http';

const driverFetch = globalThis.fetch;

function normalizeHost(address) {
  if (!address || address === '0.0.0.0' || address === '::') return '127.0.0.1';
  return address;
}

export async function withHttpApp(app, run) {
  const address = await app.listen();
  const base = `http://${normalizeHost(address.address)}:${address.port}`;
  try {
    return await run(base);
  } finally {
    await app.close();
  }
}

export async function httpFetch(base, pathname, { method = 'GET', headers = {}, body } = {}) {
  const response = await driverFetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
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

export const jsonFetch = httpFetch;

export async function startStubServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://stub.invalid');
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
      const record = {
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        url: req.url,
        body,
      };
      requests.push(record);
      const result = handler ? handler(record) : null;
      const status = result?.status ?? 404;
      const payload = JSON.stringify(result?.json ?? { error: 'not_found' });
      res.writeHead(status, {
        'content-type': result?.contentType ?? 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
      });
      res.end(payload);
    });
  });
  const address = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address()));
  });
  return {
    base: `http://${normalizeHost(address.address)}:${address.port}`,
    requests,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

export default { httpFetch, jsonFetch, startStubServer, withHttpApp };
