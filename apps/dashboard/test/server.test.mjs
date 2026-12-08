import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.mjs';

async function withApp(run) {
  const app = createApp({ host: '127.0.0.1', port: 0 });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  try {
    await run(base);
  } finally {
    await app.close();
  }
}

test('the scaffold starts and answers GET /healthz', () =>
  withApp(async (base) => {
    const response = await fetch(`${base}/healthz`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'dashboard');
  }));

test('the placeholder page serves and says no features exist yet', () =>
  withApp(async (base) => {
    const response = await fetch(`${base}/`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
    const page = await response.text();
    assert.match(page, /360Web Lead Engine/);
    assert.match(page, /dashboard scaffold/i);
  }));

test('unknown paths get a JSON 404, wrong methods too', () =>
  withApp(async (base) => {
    const notFound = await fetch(`${base}/no-such-route`);
    assert.equal(notFound.status, 404);
    assert.equal((await notFound.json()).error, 'not_found');

    const wrongMethod = await fetch(`${base}/`, { method: 'POST' });
    assert.equal(wrongMethod.status, 404);
  }));
