// Test harness for verified business facts and licensed assets (M2).
//
// The real apps/api server and the real SQLite store are started through
// `createApp`, exactly as the wiring stream will, and the slice is mounted
// with its one registration call on the returned router. The scaffold's own
// `scoped`/`withJson` live inside `createApp` and are not exported, so the
// small mirror below reproduces the bearer/scope edge exactly (the M1 server
// tests own the edge's own behavior); the routes, store, migration and clock
// are all production code.
//
// Fixtures are the frozen contract data: tests/fixtures/facts holds the three
// fictional briefs, and the leads are seeded through the existing ingestion
// entry point so channel facts can inherit a real verified channel. Nothing
// here is a real contact, credential or token.

import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerVerifiedFactsRoutes } from '../../src/implement-verified/routes.mjs';
import { provisionWorkspace } from '../../src/store/db.mjs';
import { FIXTURE, OTHER_WORKSPACE, TOKENS, WORKSPACE, frozenRules, testConfig } from '../helpers.mjs';

const readJson = (relative) => JSON.parse(fs.readFileSync(new URL(relative, import.meta.url)));

export const FACTS_FIXTURE = readJson('../../../../tests/fixtures/facts/business-facts.json');
export const CONTACT_FIXTURE = readJson('../../../../tests/fixtures/public-contact-suppression.json');

export { OTHER_WORKSPACE, TOKENS, WORKSPACE };

const sha256 = (value) => createHash('sha256').update(value).digest();

function mirrorEdge(config, now) {
  const authenticate = (req) => {
    const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    if (!match) return null;
    const presented = sha256(match[1]);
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
    const ctx = { workspaceId: token.workspace_id, actor: token.actor, now };
    const { status, body } = await handler(ctx, req, url);
    const payload = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) });
    res.end(payload);
  };
  const readJsonBody = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve({ value: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch {
        resolve({ error: 'invalid_json' });
      }
    });
  });
  const withJson = (fn) => async (ctx, req) => {
    const { value, error } = await readJsonBody(req);
    if (error) return { status: 400, body: { error } };
    return fn(ctx, value ?? {});
  };
  return { scoped, withJson };
}

/**
 * Start the app on an ephemeral port with the verified-facts routes mounted.
 * Pass `databasePath` to reopen the same store across a restart.
 */
export async function withVerifiedFactsApi(run, { databasePath, config: overrides = {} } = {}) {
  const dir = databasePath ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'm2-verified-facts-'));
  const file = databasePath ?? path.join(dir, 'store.sqlite');
  const frozenAt = Date.parse(FIXTURE.frozen_at);
  let tick = 0;
  const now = () => new Date(frozenAt + tick++).toISOString();
  const config = testConfig({ databasePath: file, ...overrides });
  const app = createApp(config, { now, rules: frozenRules });
  const { scoped, withJson } = mirrorEdge(config, now);
  const store = registerVerifiedFactsRoutes({
    add: (method, routePath, handler) => app.router.add(method, routePath, handler),
    scoped,
    withJson,
    db: app.db,
  });

  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  const call = async (method, routePath, { token, body } = {}) => {
    const res = await fetch(base + routePath, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, body: json, text };
  };
  try {
    await run({ app, base, call, db: app.db, config, store });
  } finally {
    await app.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

const clone = (value) => structuredClone(value);

/** The contract §1 envelope for one frozen fixture brief. */
export function briefEnvelope(brief, { workspaceId = WORKSPACE, facts, assets } = {}) {
  return {
    schema_version: 1,
    kind: 'business-brief',
    workspace_id: workspaceId,
    lead_id: brief.lead_id,
    facts: clone(facts ?? brief.facts),
    assets: clone(assets ?? brief.assets),
  };
}

export function postBrief(call, body, token = TOKENS.admin) {
  return call('POST', '/v1/business/briefs', { token, body });
}

const ingest = (call, item) => call('POST', '/v1/ingest/leads', {
  token: TOKENS.ingest,
  body: { schema_version: 1, items: [item] },
});

/**
 * Seed the three frozen facts-fixture leads through the real ingestion route.
 * Demo Lawn Care is the ingestion fixture's verified-email case; Demo Cleaning
 * Co is its unverified-email case; Demo Auto Detailing gets an ordinary
 * intake row (it has no channel fact in the facts fixture).
 */
export async function seedFactsLeads(call) {
  const verified = CONTACT_FIXTURE.ingestion_cases[0];
  const unverified = CONTACT_FIXTURE.ingestion_cases[1];
  for (const rowCase of [verified, unverified]) {
    const response = await ingest(call, { intake: rowCase.row, contact_source_kind: 'business_website' });
    if (response.status !== 200 || !['created', 'unchanged'].includes(response.body.results[0].outcome)) {
      throw new Error(`fixture lead did not seed: ${JSON.stringify(response.body)}`);
    }
  }
  const auto = await ingest(call, {
    intake: {
      business_name: 'Demo Auto Detailing',
      city: 'Byron Center',
      registered_date: '2026-11-15',
      industry: 'auto detailing',
      source_url: 'https://lara.example.invalid/filings/2026-demo-auto-detailing',
      operating_verified: 'yes',
      website_status: 'not_found_after_review',
      do_not_contact: 'no',
    },
  });
  if (auto.status !== 200 || auto.body.results[0].outcome !== 'created') {
    throw new Error(`auto-detailing fixture lead did not seed: ${JSON.stringify(auto.body)}`);
  }
  return FACTS_FIXTURE.briefs.map((brief) => brief.lead_id);
}

/** Copy one seeded lead row into a fresh key with the requested contact state. */
export function insertLeadVariant(db, {
  leadId,
  businessName,
  city,
  publicEmail = '',
  contactUrl = '',
  contactVerified = 'no',
  sourceLeadId = FACTS_FIXTURE.briefs[0].lead_id,
}) {
  db.prepare(`
    INSERT INTO lead (
      workspace_id, lead_id, business_name, city, registered_date, industry, source_url,
      operating_verified, website_status, website_url, public_email, contact_url,
      contact_verified, opportunity_score, segment, state, created_at, updated_at
    )
    SELECT workspace_id, ?, ?, ?, registered_date, industry, source_url,
      operating_verified, website_status, website_url, ?, ?,
      ?, opportunity_score, segment, 'discovered', created_at, updated_at
    FROM lead
    WHERE workspace_id = ? AND lead_id = ?
  `).run(leadId, businessName, city, publicEmail, contactUrl, contactVerified, WORKSPACE, sourceLeadId);
}

/** Provision the second fictional workspace with one lead of its own. */
export function seedOtherWorkspace(db) {
  provisionWorkspace(db, { workspaceId: OTHER_WORKSPACE, slug: 'other-workspace' });
  db.prepare(`
    INSERT INTO lead (
      workspace_id, lead_id, business_name, city, registered_date, industry, source_url,
      operating_verified, website_status, contact_verified, opportunity_score, segment, state,
      created_at, updated_at
    ) VALUES (?, 'mi:other workspace co:othertown', 'Other Workspace Co', 'Othertown',
      '2026-11-20', 'landscaping', 'https://lara.example.invalid/filings/2026-other',
      'yes', 'not_found_after_review', 'no', 75, 'no_site', 'discovered',
      '2026-12-02T12:00:00.000Z', '2026-12-02T12:00:00.000Z')
  `).run(OTHER_WORKSPACE);
}

export const leadRows = (db) => db.prepare('SELECT count(*) AS n FROM lead').get().n;
export const briefRows = (db) => db.prepare('SELECT count(*) AS n FROM business_brief').get().n;
export const factRows = (db) => db.prepare('SELECT count(*) AS n FROM business_fact').get().n;
export const assetRows = (db) => db.prepare('SELECT count(*) AS n FROM business_asset').get().n;
