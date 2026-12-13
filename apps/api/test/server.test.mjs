import { test } from 'node:test';
import assert from 'node:assert/strict';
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
