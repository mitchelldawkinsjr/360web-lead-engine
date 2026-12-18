// Config for the API app. Every knob is read from the environment; nothing
// an operator may need to change per environment is hardcoded, and no
// credential ever lives here (AGENTS.md: read credentials from the
// environment, never commit them). See .env.example at the repo root.

import { loadClaimPricingConfig } from './serve-claim/pricing-config.mjs';
import { loadLaunchAdapterConfig } from './implement-l/adapter-registry.mjs';

const DEFAULT_HOST = '127.0.0.1'; // loopback: the VPS reverse proxy or n8n's private network reaches it
const DEFAULT_PORT = 8781;
const DEFAULT_DATABASE_PATH = 'data/lead-engine.sqlite';
// `claim` is the claim origin's service identity (docs/architecture/CLAIM-ORIGIN.md).
const SCOPES = new Set(['ingest', 'admin', 'claim']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64 = /^[0-9a-f]{64}$/;

function positiveInteger(value, label) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${label} must be a positive integer`);
  return parsed;
}

export function loadConfig(env = process.env) {
  const host = env.HOST ?? DEFAULT_HOST;
  const port = Number(env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got: ${env.PORT}`);
  }
  const databasePath = env.DATABASE_PATH ?? DEFAULT_DATABASE_PATH;

  // The one workspace this process provisions at startup (MVP: one internal
  // workspace). Optional so the bare process can start for a health probe.
  let workspace = null;
  if (env.WORKSPACE_ID) {
    if (!UUID.test(env.WORKSPACE_ID)) throw new Error('WORKSPACE_ID must be a lowercase UUID');
    const slug = env.WORKSPACE_SLUG ?? '';
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('WORKSPACE_SLUG must be lowercase letters, digits or dashes');
    workspace = { workspaceId: env.WORKSPACE_ID, slug };
  }

  // API_TOKENS: JSON array of { sha256, scope, actor, workspace_id }. Only the
  // SHA-256 of each bearer token is configured here; the token itself lives in
  // n8n's Header Auth credential or the dashboard's environment.
  let tokens = [];
  if (env.API_TOKENS) {
    try {
      tokens = JSON.parse(env.API_TOKENS);
    } catch {
      throw new Error('API_TOKENS must be a JSON array');
    }
    if (!Array.isArray(tokens)) throw new Error('API_TOKENS must be a JSON array');
    for (const t of tokens) {
      if (!/^[0-9a-f]{64}$/.test(t?.sha256 ?? '')) throw new Error('API_TOKENS: sha256 must be 64 lowercase hex chars');
      if (!SCOPES.has(t.scope)) throw new Error('API_TOKENS: scope must be ingest, admin or claim');
      if (!String(t.actor ?? '').trim()) throw new Error('API_TOKENS: actor is required');
      if (!UUID.test(t.workspace_id ?? '')) throw new Error('API_TOKENS: workspace_id must be a lowercase UUID');
    }
  }
  // The sender every outreach draft is checked against. Blank refuses drafts.
  const sender = {
    business_name: env.SENDER_BUSINESS_NAME ?? '',
    postal_address: env.SENDER_POSTAL_ADDRESS ?? '',
  };
  const configured = env.SENDER_BUSINESS_NAME || env.SENDER_POSTAL_ADDRESS;

  // M4 knobs. They stay absent until configured so a bare process still
  // starts for a health probe and every claim surface fails closed rather
  // than inventing a key, an artifact root or a price.
  const m4 = {};
  const artifactsDir = env.ARTIFACTS_DIR ?? env.ARTIFACT_ROOT;
  if (artifactsDir !== undefined) {
    if (typeof artifactsDir !== 'string' || artifactsDir.trim() === '') {
      throw new Error('ARTIFACTS_DIR must be a non-empty path');
    }
    m4.artifactsDir = artifactsDir;
  }
  if (env.CLAIM_EXCHANGE_KEY_HEX !== undefined) {
    if (!HEX64.test(env.CLAIM_EXCHANGE_KEY_HEX)) {
      throw new Error('CLAIM_EXCHANGE_KEY_HEX must be 64 lowercase hex characters');
    }
    m4.claimExchangeKeyHex = env.CLAIM_EXCHANGE_KEY_HEX;
  }
  const claimCtaPricing = loadClaimPricingConfig(env);
  if (claimCtaPricing !== null) m4.claimCtaPricing = claimCtaPricing;
  if (env.LAUNCH_ADAPTER_MODE !== undefined || env.LAUNCH_HANDOFF_KEY_HEX !== undefined) {
    Object.assign(m4, loadLaunchAdapterConfig(env));
  }
  if (env.LIFECYCLE_CREDENTIALS !== undefined) {
    let credentials;
    try {
      credentials = JSON.parse(env.LIFECYCLE_CREDENTIALS);
    } catch {
      throw new Error('LIFECYCLE_CREDENTIALS must be a JSON array');
    }
    if (!Array.isArray(credentials)) throw new Error('LIFECYCLE_CREDENTIALS must be a JSON array');
    m4.lifecycleCredentials = credentials;
  }
  const challengeTtl = env.OWNER_VERIFICATION_TTL_SECONDS;
  const challengeAttempts = env.OWNER_VERIFICATION_MAX_ATTEMPTS;
  if (challengeTtl !== undefined || challengeAttempts !== undefined) {
    m4.ownerVerification = {
      ...(challengeTtl !== undefined
        ? { challengeTtlSeconds: positiveInteger(challengeTtl, 'OWNER_VERIFICATION_TTL_SECONDS') }
        : {}),
      ...(challengeAttempts !== undefined
        ? { maxAttempts: positiveInteger(challengeAttempts, 'OWNER_VERIFICATION_MAX_ATTEMPTS') }
        : {}),
    };
  }
  // The claim origin (docs/architecture/CLAIM-ORIGIN.md). Absent, invites are
  // refused, because the prepared email would have no link to carry.
  if (env.CLAIM_ORIGIN !== undefined) {
    let origin;
    try {
      origin = new URL(env.CLAIM_ORIGIN);
    } catch {
      throw new Error('CLAIM_ORIGIN must be an absolute https origin');
    }
    const local = origin.hostname === 'localhost' || origin.hostname === '127.0.0.1';
    if ((origin.protocol !== 'https:' && !(local && origin.protocol === 'http:'))
      || origin.origin !== env.CLAIM_ORIGIN.replace(/\/$/, '')) {
      throw new Error('CLAIM_ORIGIN must be an absolute https origin with no path');
    }
    m4.claimOrigin = origin.origin;
  }
  if (env.CLAIM_INVITE_TTL_SECONDS !== undefined) {
    m4.claimInviteTtlSeconds = positiveInteger(env.CLAIM_INVITE_TTL_SECONDS, 'CLAIM_INVITE_TTL_SECONDS');
  }
  if (env.RIGHTS_NOTICE_STATEMENT !== undefined) {
    if (typeof env.RIGHTS_NOTICE_STATEMENT !== 'string' || env.RIGHTS_NOTICE_STATEMENT.trim() === '') {
      throw new Error('RIGHTS_NOTICE_STATEMENT must be a non-empty string');
    }
    m4.rightsNoticeStatement = env.RIGHTS_NOTICE_STATEMENT;
  }

  return { host, port, databasePath, workspace, tokens, ...(configured && { sender }), ...m4 };
}
