import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../src/router.mjs';

test('router matches an exact method and path', () => {
  const router = createRouter();
  let called = 0;
  router.add('get', '/healthz', () => {
    called += 1;
  });

  const route = router.find('GET', '/healthz');
  assert.ok(route, 'registered route is found');
  route.handler();
  assert.equal(called, 1);
});

test('router does not match another path, method, or query string', () => {
  const router = createRouter();
  router.add('GET', '/healthz', () => {});

  assert.equal(router.find('GET', '/nope'), null, 'unknown path is not found');
  assert.equal(router.find('POST', '/healthz'), null, 'wrong method is not found');
  assert.equal(router.find('GET', '/healthz?probe=1'), null, 'query strings are not part of matching');
});

test('add returns the router and keeps registration order', () => {
  const router = createRouter();
  const returned = router.add('GET', '/a', () => {}).add('GET', '/b', () => {});
  assert.equal(returned, router, 'add is chainable');
  assert.deepEqual(router.routes.map((route) => route.path), ['/a', '/b']);
});
