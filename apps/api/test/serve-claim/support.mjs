// Test harness for the claim CTA slice (M4 workstream A).
//
// The app is the shipped apps/api `createApp` over a real SQLite file; the
// slice's one wiring seam (`registerClaimCtaRoutes`) is mounted on the
// scaffold router exactly as the wiring stream will mount it. The scaffold's
// `scoped`/`withJson` helpers live inside `createApp` and are not exported, so
// the tiny mirror below reproduces the same bearer hash lookup, admin scope
// and JSON body reader. The production registration receives the scaffold's
// closures instead.
//
// Every identifier and artifact is the frozen fictional claim-bundle fixture;
// no real lead, contact, credential or price is used.

import { createHash, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../../src/server.mjs';
import { registerClaimCtaRoutes } from '../../src/serve-claim/routes.mjs';
import { frozenRules, testConfig, TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';
import {
  ARTIFACT_ID,
  CLAIM_MANIFEST,
  LEAD_REF,
  buildBoundZip,
  buildLeadItem,
  fixtureFiles,
} from '../../../../tests/helpers/m4-fixture.mjs';

export { ARTIFACT_ID, LEAD_REF, TOKENS, WORKSPACE, OTHER_WORKSPACE };

export const PRICING_VERSION = 'pricing-2026-12-v1';
export const PRICING_CONFIG = Object.freeze({
  schema_version: 1,
  kind: 'claim-pricing-config',
  workspaces: [{
    workspace_id: WORKSPACE,
    pricing_config_version: PRICING_VERSION,
    guided: { price_usd: 99 },
    done_for_you: { price_usd: 299, introductory: true, standard_price_usd: 399 },
  }],
});

export function pricingFor(overrides = {}) {
  return {
    schema_version: 1,
    kind: 'claim-pricing-config',
    workspaces: [{
      workspace_id: WORKSPACE,
      pricing_config_version: PRICING_VERSION,
      guided: { price_usd: 99 },
      done_for_you: { price_usd: 299, introductory: true, standard_price_usd: 399 },
      ...overrides,
    }],
  };
}

const sha256 = (value) => createHash('sha256').update(value).digest();

function mirrorEdge(config) {
  const authenticate = (req) => {
    const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    if (!match) return null;
    const presented = sha256(match[1]);
    return config.tokens.find((token) => timingSafeEqual(Buffer.from(token.sha256, 'hex'), presented)) ?? null;
  };
  const readJson = (req) => new Promise((resolve) => {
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
  const send = (res, status, body) => {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload),
    });
    res.end(payload);
  };
  const scoped = (scope, handler) => async (req, res, url) => {
    const token = authenticate(req);
    if (!token) return send(res, 401, { error: 'unauthorized' });
    if (token.scope !== scope) return send(res, 403, { error: 'forbidden' });
    const ctx = {
      workspaceId: token.workspace_id,
      actor: token.actor,
      now: () => '2026-12-02T13:00:00.000Z',
    };
    const { status, body } = await handler(ctx, req, url);
    send(res, status, body);
  };
  const withJson = (fn) => async (ctx, req) => {
    const { value, error } = await readJson(req);
    if (error) return { status: 400, body: { error } };
    return fn(ctx, value ?? {});
  };
  return { scoped, withJson };
}

/**
 * Write the frozen artifact version beside the store: `<root>/<artifact>/files`
 * plus `manifest.json` and the deterministic `bundle.zip`. The CTA only needs
 * the manifest, but the full layout keeps this harness honest.
 */
export function seedArtifact(artifactsDir, manifest = CLAIM_MANIFEST) {
  const versionDir = path.join(artifactsDir, manifest.artifact_id);
  for (const file of fixtureFiles()) {
    const target = path.join(versionDir, 'files', file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.bytes);
  }
  fs.writeFileSync(path.join(versionDir, 'bundle.zip'), buildBoundZip());
  fs.writeFileSync(path.join(versionDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return versionDir;
}

export async function seedLead(call, item = buildLeadItem(), token = TOKENS.ingest) {
  const response = await call('POST', '/v1/ingest/leads', {
    token,
    body: { schema_version: 1, items: [item] },
  });
  if (response.status !== 200 || response.body?.summary?.created !== 1) {
    throw new Error(`fictional lead did not seed: ${JSON.stringify(response.body)}`);
  }
  return response.body.results[0].lead_id;
}

/**
 * Start the API with the claim CTA routes mounted, a temporary artifact tree
 * and the frozen pricing configuration. `run` receives the HTTP client and
 * the seeded identities.
 */
export async function withClaimCtaApi(run, {
  pricing = PRICING_CONFIG,
  config = {},
  artifact = true,
  lead = true,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-claim-cta-'));
  const artifactsDir = path.join(dir, 'artifacts');
  fs.mkdirSync(artifactsDir, { recursive: true });
  const app = createApp(testConfig({
    databasePath: path.join(dir, 'store.sqlite'),
    artifactsDir,
    claimCtaPricing: pricing,
    ...config,
  }), { now: () => '2026-12-02T13:00:00.000Z', rules: frozenRules });
  const edge = mirrorEdge(testConfig());
  registerClaimCtaRoutes({
    add: (method, routePath, handler) => app.router.add(method, routePath, handler),
    scoped: edge.scoped,
    withJson: edge.withJson,
    db: app.db,
    config: {
      artifactsDir,
      claimCtaPricing: pricing,
      ...config,
    },
  });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  const call = async (method, pathname, { token, body, headers = {} } = {}) => {
    const response = await fetch(base + pathname, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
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
    if (artifact) seedArtifact(artifactsDir);
    const leadId = lead ? await seedLead(call) : null;
    return await run({ app, base, call, db: app.db, dir, artifactsDir, leadId });
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export const readCta = (call, { leadRef = LEAD_REF, artifactId = ARTIFACT_ID } = {}, token = TOKENS.admin) =>
  call('GET', `/v1/claim-cta?${new URLSearchParams({ lead_ref: leadRef, artifact_id: artifactId })}`, { token });

export const chooseTier = (call, choice, token = TOKENS.admin) =>
  call('POST', '/v1/claim-cta/tier-choice', { token, body: { choice } });

export const askForHelp = (call, assistance, token = TOKENS.admin) =>
  call('POST', '/v1/claim-cta/assistance', { token, body: { assistance } });

export function buildChoice(overrides = {}) {
  return {
    workspace_id: WORKSPACE,
    lead_ref: LEAD_REF,
    tier: 'free',
    chosen_at: '2026-12-02T13:05:00.000Z',
    ...overrides,
  };
}

export function buildAssistance(overrides = {}) {
  return {
    schema_version: 1,
    kind: 'assistance-request-record',
    assistance_id: `asr_${'a'.repeat(20)}`,
    workspace_id: WORKSPACE,
    lead_ref: LEAD_REF,
    requested_at: '2026-12-02T15:40:00.000Z',
    claim_ref: null,
    ...overrides,
  };
}
