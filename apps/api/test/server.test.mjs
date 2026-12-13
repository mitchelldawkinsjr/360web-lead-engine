import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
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

// fetch cannot send these request targets as written, so use node:http.
function rawGet(base, path) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    http.get({ hostname, port, path }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
    }).on('error', reject);
  });
}

test('a malformed request target gets the uniform 404 and the server keeps serving', () =>
  withApp(async (base) => {
    for (const path of ['//', '//host/healthz']) {
      assert.deepEqual(await rawGet(base, path), { status: 404, body: { error: 'not_found' } }, path);
    }
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  }));
