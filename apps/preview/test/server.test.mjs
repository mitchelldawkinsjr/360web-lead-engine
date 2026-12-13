import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createApp } from '../src/server.mjs';

async function withApp(run) {
  const app = createApp({ host: '127.0.0.1', port: 0 });
  const address = await app.listen();
  try {
    await run(`http://${address.address}:${address.port}`);
  } finally {
    await app.close();
  }
}

test('the server starts and answers GET /healthz', () =>
  withApp(async (base) => {
    const response = await fetch(`${base}/healthz`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'preview');
  }));

test('unknown paths and wrong methods get one uniform JSON 404', () =>
  withApp(async (base) => {
    const unknown = await fetch(`${base}/no-such-route?probe=1`);
    assert.equal(unknown.status, 404);
    assert.deepEqual(await unknown.json(), { error: 'not_found' });

    const wrongMethod = await fetch(`${base}/healthz`, { method: 'POST' });
    assert.equal(wrongMethod.status, 404);
    assert.deepEqual(await wrongMethod.json(), { error: 'not_found' });
  }));

test('the scaffold origin sets no cookie and requires no sign-in', () =>
  withApp(async (base) => {
    for (const path of ['/healthz', '/no-such-route']) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.headers.get('set-cookie'), null, `${path} must not set a cookie`);
    }
    assert.equal((await fetch(`${base}/healthz`)).status, 200, 'liveness needs no credentials');
  }));

// fetch normalizes the request target, so send the raw line over a socket.
function rawGet(base, target) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), hostname, () => {
      socket.end(`GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
    });
    let data = '';
    socket.on('data', (chunk) => { data += chunk; });
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
  });
}

test('an unparseable request target gets a 404 and the process stays up', () =>
  withApp(async (base) => {
    for (const target of ['//[', '//', '//host/healthz']) {
      const response = await rawGet(base, target);
      assert.match(response, /^HTTP\/1\.1 404 /, target);
      assert.ok(response.endsWith('{"error":"not_found"}'), target);
    }
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  }));
