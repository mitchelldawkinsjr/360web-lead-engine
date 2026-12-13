// Pricing configuration for the claim CTA (M4 workstream A).
//
// docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md §1: the CTA is a projection of
// the workspace's versioned pricing config onto one frozen artifact. Prices
// are configuration (ADR 0003 decision 5), so this module owns the read and
// validation of that configuration and nothing else. The offer rules in
// src/claim/claim-cta-rules.mjs still judge the composed offer set; this module
// refuses a config it cannot attribute to a version before a price is ever
// displayed.
//
// Two sources are supported, both configuration by definition:
//
//   config.claimCtaPricing / config.claimPricing / config.claimCta.pricing
//       already-loaded JSON (a `claim-pricing-config` record)
//   config.claimCta.pricingFile
//       a JSON file carrying the same record (read per request so a config
//       change re-renders the CTA rather than editing it)
//
// `loadClaimPricingConfig(env)` is the small environment reader the wiring
// stream may call from src/config.mjs; feature code itself never reads
// process.env.
//
// The record:
//
//   {
//     "schema_version": 1,
//     "kind": "claim-pricing-config",
//     "workspaces": [{
//       "workspace_id": "<uuid>",
//       "pricing_config_version": "pricing-2026-12-v1",
//       "free": { "price_usd": 0 },                       // optional, must be 0
//       "guided": { "price_usd": 99, "statement": "..." }, // statement optional
//       "done_for_you": {
//         "price_usd": 299,
//         "introductory": true,
//         "standard_price_usd": 399,
//         "statement": "..."
//       },
//       "statements": { "free": "...", "guided": "...", "done_for_you": "..." }
//     }]
//   }
//
// A single workspace entry may also be written without the `workspaces`
// wrapper. The free claim is never priced: a config that gives it a non-zero
// price refuses `free_tier_priced` (the contract's own code). Missing or
// malformed configuration refuses `pricing_unavailable` /
// `pricing_config_malformed`; neither silently falls back to a hardcoded
// price.

import fs from 'node:fs';

export const CLAIM_PRICING_SCHEMA_VERSION = 1;
export const CLAIM_PRICING_KIND = 'claim-pricing-config';

export const CLAIM_PRICING_ENV = 'CLAIM_CTA_PRICING_CONFIG';
export const CLAIM_PRICING_FILE_ENV = 'CLAIM_CTA_PRICING_FILE';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;

function parseSource(source) {
  if (source === undefined || source === null) return { ok: false, refusal: 'pricing_unavailable' };
  if (typeof source === 'string') {
    if (source.trim() === '') return { ok: false, refusal: 'pricing_unavailable' };
    try {
      return { ok: true, value: JSON.parse(source) };
    } catch {
      return { ok: false, refusal: 'pricing_config_malformed' };
    }
  }
  if (isPlainObject(source)) return { ok: true, value: source };
  return { ok: false, refusal: 'pricing_config_malformed' };
}

function readFileSource(file) {
  if (typeof file !== 'string' || file === '') return { ok: false, refusal: 'pricing_unavailable' };
  try {
    return parseSource(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, refusal: 'pricing_unavailable' };
  }
}

function normalizeEntry(raw) {
  if (!isPlainObject(raw)) return { ok: false, refusal: 'pricing_config_malformed' };
  if (!isNonEmptyString(raw.workspace_id) || !isNonEmptyString(raw.pricing_config_version)) {
    return { ok: false, refusal: 'pricing_config_malformed' };
  }
  if (raw.free !== undefined) {
    if (!isPlainObject(raw.free)) return { ok: false, refusal: 'pricing_config_malformed' };
    if (raw.free.price_usd !== 0) return { ok: false, refusal: 'free_tier_priced' };
  }
  const guided = raw.guided;
  if (!isPlainObject(guided) || !isPositiveInteger(guided.price_usd)) {
    return { ok: false, refusal: 'price_not_configured' };
  }
  const doneForYou = raw.done_for_you;
  if (!isPlainObject(doneForYou) || !isPositiveInteger(doneForYou.price_usd)) {
    return { ok: false, refusal: 'price_not_configured' };
  }
  if (doneForYou.introductory !== undefined) {
    if (doneForYou.introductory !== true
      || !isPositiveInteger(doneForYou.standard_price_usd)
      || doneForYou.standard_price_usd <= doneForYou.price_usd) {
      return { ok: false, refusal: 'pricing_config_malformed' };
    }
  } else if ('standard_price_usd' in doneForYou) {
    return { ok: false, refusal: 'pricing_config_malformed' };
  }
  const statements = isPlainObject(raw.statements) ? { ...raw.statements } : {};
  for (const tier of ['free', 'guided', 'done_for_you']) {
    const own = raw[tier];
    if (isPlainObject(own) && typeof own.statement === 'string' && own.statement !== '') {
      statements[tier] = own.statement;
    }
  }
  return {
    ok: true,
    entry: {
      workspace_id: raw.workspace_id,
      pricing_config_version: raw.pricing_config_version,
      guided: {
        price_usd: guided.price_usd,
        statement: typeof guided.statement === 'string' && guided.statement !== '' ? guided.statement : undefined,
      },
      done_for_you: {
        price_usd: doneForYou.price_usd,
        introductory: doneForYou.introductory === true,
        standard_price_usd: doneForYou.introductory === true ? doneForYou.standard_price_usd : undefined,
        statement: typeof doneForYou.statement === 'string' && doneForYou.statement !== '' ? doneForYou.statement : undefined,
      },
      statements,
    },
  };
}

/**
 * Resolve one workspace's pricing entry from the configuration source.
 * Returns `{ ok: true, entry }` or `{ ok: false, refusal }`. The source is
 * read per call, so a file-backed config change is visible on the next CTA.
 */
export function pricingEntryFor(source, workspaceId) {
  if (!isNonEmptyString(workspaceId)) return { ok: false, refusal: 'pricing_config_malformed' };
  let parsed;
  if (isPlainObject(source) && typeof source.file === 'string') {
    parsed = readFileSource(source.file);
  } else if (isPlainObject(source) || typeof source === 'string') {
    parsed = parseSource(source);
  } else {
    parsed = { ok: false, refusal: 'pricing_unavailable' };
  }
  if (!parsed.ok) return parsed;
  const value = parsed.value;
  if (!isPlainObject(value)
    || value.schema_version !== CLAIM_PRICING_SCHEMA_VERSION
    || value.kind !== CLAIM_PRICING_KIND) {
    return { ok: false, refusal: 'pricing_config_malformed' };
  }
  const rawEntries = Array.isArray(value.workspaces)
    ? value.workspaces
    : (isNonEmptyString(value.workspace_id) ? [value] : null);
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
    return { ok: false, refusal: 'pricing_config_malformed' };
  }
  const seen = new Set();
  for (const raw of rawEntries) {
    const normalized = normalizeEntry(raw);
    if (!normalized.ok) return normalized;
    if (seen.has(normalized.entry.workspace_id)) {
      return { ok: false, refusal: 'pricing_config_malformed' };
    }
    seen.add(normalized.entry.workspace_id);
    if (normalized.entry.workspace_id === workspaceId) return normalized;
  }
  return { ok: false, refusal: 'pricing_unavailable' };
}

/** The pricing source an app config already carries, or a file reference. */
export function pricingSourceFromConfig(config = {}) {
  const claimCta = isPlainObject(config.claimCta) ? config.claimCta : {};
  if (config.claimCtaPricing !== undefined) return config.claimCtaPricing;
  if (config.claimPricing !== undefined) return config.claimPricing;
  if (claimCta.pricing !== undefined) return claimCta.pricing;
  if (isNonEmptyString(claimCta.pricingFile)) return { file: claimCta.pricingFile };
  if (isNonEmptyString(config.claimCtaPricingFile)) return { file: config.claimCtaPricingFile };
  return null;
}

/**
 * Read a pricing record from the environment, for src/config.mjs to pass into
 * `createApp`. An inline JSON record wins over a file path; neither present
 * returns null so a bare process still starts for a health probe.
 */
export function loadClaimPricingConfig(env = process.env) {
  if (isNonEmptyString(env[CLAIM_PRICING_ENV])) return env[CLAIM_PRICING_ENV];
  if (isNonEmptyString(env[CLAIM_PRICING_FILE_ENV])) return { file: env[CLAIM_PRICING_FILE_ENV] };
  return null;
}
