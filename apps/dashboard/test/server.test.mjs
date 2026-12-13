import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createApp } from '../src/server.mjs';

async function withApp(config, run) {
  const app = createApp({ host: '127.0.0.1', port: 0, apiOrigin: 'http://127.0.0.1:9', apiToken: '', user: '', password: '', ...config });
  const address = await app.listen();
  try {
    await run(`http://${address.address}:${address.port}`);
  } finally {
    await app.close();
  }
}

test('GET /healthz answers without sign-in', () =>
  withApp({}, async (base) => {
    const response = await fetch(`${base}/healthz`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'dashboard');
  }));

test('with no credentials configured every page fails closed', () =>
  withApp({}, async (base) => {
    const anonymous = await fetch(`${base}/`);
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers.get('www-authenticate'), /^Basic/);
    const guessed = await fetch(`${base}/`, { headers: { authorization: `Basic ${Buffer.from(':').toString('base64')}` } });
    assert.equal(guessed.status, 401);
  }));

test('wrong credentials are refused', () =>
  withApp({ user: 'op', password: 'right' }, async (base) => {
    const response = await fetch(`${base}/`, { headers: { authorization: `Basic ${Buffer.from('op:wrong').toString('base64')}` } });
    assert.equal(response.status, 401);
  }));

test('unknown paths get a JSON 404', () =>
  withApp({}, async (base) => {
    const notFound = await fetch(`${base}/no-such-route`);
    assert.equal(notFound.status, 404);
    assert.equal((await notFound.json()).error, 'not_found');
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
  withApp({}, async (base) => {
    const response = await rawGet(base, '//[');
    assert.match(response, /^HTTP\/1\.1 404 /);
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  }));
