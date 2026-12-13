// Test harness for the consented lifecycle events slice (M4).
//
// The store is the real file-backed SQLite database the app opens (ADR 0006),
// never an in-memory imitation. The HTTP edge is mounted the way the wiring
// stream will mount it: `registerConsentedLifecycleRoutes` on the scaffold
// router. The scaffold's own `scoped` closure lives inside `createApp` and is
// not exported, so the small mirror below reproduces the bearer/scope edge
// exactly (the M1 server tests own the edge's own behavior).
//
// The clock is controllable: expiry, retry and replay-window cases advance it
// instead of sleeping. The credentials are fictional rehearsal keys from the
// frozen lifecycle fixture, never provisioned anywhere.

import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerConsentedLifecycleRoutes } from '../../src/implement-consented/routes.mjs';
import { FIXTURE, frozenRules, testConfig } from '../helpers.mjs';
import { OTHER_WORKSPACE, TOKENS, WORKSPACE } from '../helpers.mjs';
import { LIFECYCLE_EVENTS_FIXTURE } from '../../../../tests/helpers/m4-fixture.mjs';

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');

export const CANONICAL = LIFECYCLE_EVENTS_FIXTURE.canonical;
export const REHEARSAL = LIFECYCLE_EVENTS_FIXTURE.rehearsal;
export const EXPECTED_BY_TYPE = Object.fromEntries(
  CANONICAL.expected_events.map((event) => [event.type, event]),
);

export const DELIVERY_TOKENS = Object.freeze({
  leadEngineToLo: 'fictional-lead-engine-to-lo-delivery-token',
  loToLeadEngine: 'fictional-lo-to-lead-engine-delivery-token',
  otherWorkspaceLo: 'fictional-other-workspace-lo-delivery-token',
});

export const CREDENTIALS = Object.freeze([
  {
    direction: 'lead-engine-to-lo',
    workspace_id: WORKSPACE,
    key: REHEARSAL.key_lead_engine_to_lo,
    token_sha256: sha256(DELIVERY_TOKENS.leadEngineToLo),
  },
  {
    direction: 'lo-to-lead-engine',
    workspace_id: WORKSPACE,
    key: REHEARSAL.key_lo_to_lead_engine,
    token_sha256: sha256(DELIVERY_TOKENS.loToLeadEngine),
  },
  {
    direction: 'lo-to-lead-engine',
    workspace_id: OTHER_WORKSPACE,
    key: 'a'.repeat(64),
    token_sha256: sha256(DELIVERY_TOKENS.otherWorkspaceLo),
  },
]);

export const CLAIM_REF = CANONICAL.claim.claim_id;

/** A clock the tests can move; the app reads ISO instants from it. */
export function createClock(initial = '2026-12-02T12:20:30.000Z') {
  let current = typeof initial === 'number' ? initial : Date.parse(initial);
  if (!Number.isFinite(current)) throw new Error(`invalid test clock: ${initial}`);
  return {
    now: () => new Date(current).toISOString(),
    nowMs: () => current,
    advanceSeconds(seconds) {
      current += seconds * 1000;
      return current;
    },
    set(instant) {
      current = typeof instant === 'number' ? instant : Date.parse(instant);
      return current;
    },
  };
}

function mirrorEdge(config) {
  const authenticate = (req) => {
    const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    if (!match) return null;
    const presented = createHash('sha256').update(match[1]).digest();
    return config.tokens.find((token) => timingSafeEqual(Buffer.from(token.sha256, 'hex'), presented)) ?? null;
  };
  const scoped = (scope, handler) => async (req, res, url) => {
    const token = authenticate(req);
    if (!token) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'unauthorized' }));
    }
    if (token.scope !== scope) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'forbidden' }));
    }
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now: () => new Date().toISOString() };
    const { status, body } = await handler(ctx, req, url);
    const payload = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) });
    res.end(payload);
  };
  return { scoped };
}

/** Start the API with the lifecycle routes mounted and a JSON client. */
export async function withConsentedApi(run, {
  databasePath,
  clock = createClock(),
  credentials = CREDENTIALS,
  adapter,
} = {}) {
  const dir = databasePath ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'm4-consented-events-'));
  const file = databasePath ?? path.join(dir, 'store.sqlite');
  const config = testConfig({
    databasePath: file,
    launchAdapterMode: 'mock',
    lifecycleCredentials: credentials,
    ...(adapter ? { lifecycleAdapter: adapter } : {}),
  });
  const app = createApp(config, { now: clock.now, rules: frozenRules });
  const { scoped } = mirrorEdge(config);
  const service = registerConsentedLifecycleRoutes({
    add: (method, routePath, handler) => app.router.add(method, routePath, handler),
    scoped,
    db: app.db,
    credentials,
    adapter,
    now: clock.now,
  });

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  const call = async (method, routePath, { token, body, headers = {} } = {}) => {
    const response = await fetch(base + routePath, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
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
    return { status: response.status, headers: response.headers, text, body: json };
  };

  try {
    await run({ app, base, call, db: app.db, service, clock, config, credentials });
  } finally {
    await app.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The seven frozen emission roots, each the owning fixture's own record. The
 * runtime emits them through `projectEvent`; the expected event is the frozen
 * fixture's own.
 */
export function emissionInputs() {
  return [
    {
      type: 'claim.completed',
      claim: CANONICAL.claim,
      verification: CANONICAL.verification,
      delivery: CANONICAL.delivery_evidence,
    },
    {
      type: 'site.imported',
      staged: CANONICAL.staged,
      binding: CANONICAL.binding,
      occurred_at: CANONICAL.moments.imported_at,
    },
    {
      type: 'onboarding.started',
      binding: CANONICAL.binding,
      occurred_at: CANONICAL.moments.onboarding_started_at,
    },
    {
      type: 'assistance.requested',
      record: CANONICAL.assistance,
    },
    {
      type: 'launch.approved',
      approval: CANONICAL.approval,
      binding: CANONICAL.binding,
      occurred_at: CANONICAL.moments.approved_at,
    },
    {
      type: 'site.published',
      launch: CANONICAL.launch,
      binding: CANONICAL.binding,
      occurred_at: CANONICAL.moments.published_at,
    },
    {
      type: 'service.purchased',
      order: CANONICAL.order,
    },
  ];
}

/** Emit all seven and return `{ type: verdict }`, asserting each root holds. */
export function emitAll(service) {
  const results = {};
  for (const input of emissionInputs()) {
    results[input.type] = service.emit(input);
  }
  return results;
}

export { FIXTURE, TOKENS, WORKSPACE, OTHER_WORKSPACE };
