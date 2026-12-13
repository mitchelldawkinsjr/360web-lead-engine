import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createApp } from '../src/server.mjs';
import { loadLeadRules } from '../src/store/lead-rules.mjs';

// Shared test harness: fictional fixture workspaces, throwaway tokens, and
// the n8n-ingestion fixture's frozen clock. Nothing here is a real credential.

export const FIXTURE = JSON.parse(fs.readFileSync(new URL('../../../tests/fixtures/n8n-ingestion.json', import.meta.url)));
export const WORKSPACE = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41'; // fictional fixture workspace
export const OTHER_WORKSPACE = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52'; // fictional second workspace
export const TOKENS = {
  ingest: 'test-ingest-token',
  admin: 'test-admin-token',
  otherAdmin: 'test-other-admin-token',
  otherIngest: 'test-other-ingest-token',
};
const hash = (t) => createHash('sha256').update(t).digest('hex');

const frozenAt = Date.parse(FIXTURE.frozen_at);
class FrozenDate extends Date {
  constructor(...args) { super(...(args.length ? args : [frozenAt])); }
  static now() { return frozenAt; }
}
export const frozenRules = loadLeadRules(FrozenDate);

export function testConfig(overrides = {}) {
  return {
    host: '127.0.0.1',
    port: 0,
    databasePath: ':memory:',
    workspace: { workspaceId: WORKSPACE, slug: 'fixture-workspace' },
    tokens: [
      { sha256: hash(TOKENS.ingest), scope: 'ingest', actor: 'n8n:02-research', workspace_id: WORKSPACE },
      { sha256: hash(TOKENS.admin), scope: 'admin', actor: 'operator:fixture', workspace_id: WORKSPACE },
      { sha256: hash(TOKENS.otherAdmin), scope: 'admin', actor: 'operator:other', workspace_id: OTHER_WORKSPACE },
      { sha256: hash(TOKENS.otherIngest), scope: 'ingest', actor: 'n8n:other', workspace_id: OTHER_WORKSPACE },
    ],
    ...overrides,
  };
}

// Starts the API with the frozen clock and passes a small client to run().
export async function withApi(run, configOverrides) {
  let tick = 0; // the store clock advances 1 ms per write so timelines order deterministically
  const now = () => new Date(frozenAt + tick++).toISOString();
  const app = createApp(testConfig(configOverrides), { now, rules: frozenRules });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    await run({ app, base, call, db: app.db });
  } finally {
    await app.close();
  }
}

export const count = (db, table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
