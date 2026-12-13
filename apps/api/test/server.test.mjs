import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createApp } from '../src/server.mjs';

async function withApp(run) {
  const app = createApp({ host: '127.0.0.1', port: 0, databasePath: ':memory:', workspace: null, tokens: [] });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  try {
    await run(base);
  } finally {
    await app.close();
  }
}

test('the server starts and answers GET /healthz', () =>
  withApp(async (base) => {
    const response = await fetch(`${base}/healthz`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'api');
  }));

test('unknown paths get a JSON 404, wrong methods too', () =>
  withApp(async (base) => {
    const notFound = await fetch(`${base}/no-such-route`);
    assert.equal(notFound.status, 404);
    assert.equal((await notFound.json()).error, 'not_found');

    const wrongMethod = await fetch(`${base}/healthz`, { method: 'POST' });
    assert.equal(wrongMethod.status, 404);
  }));

test('with no tokens configured every business route fails closed', () =>
  withApp(async (base) => {
    assert.equal((await fetch(`${base}/v1/leads`)).status, 401);
    assert.equal((await fetch(`${base}/v1/ingest/leads`, { method: 'POST', body: '{}' })).status, 401);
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
