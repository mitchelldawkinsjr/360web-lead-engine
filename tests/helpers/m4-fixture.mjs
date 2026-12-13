// Shared fictional fixtures and builders for the M4 acceptance suites
// (workstream H, verification-first).
//
// The M4 acceptance lines are proved through the apps' public surfaces, but
// the expected values come from the contracts' own frozen fixtures — never
// from the modules under test. Builders load `tests/fixtures/claim/*.json`,
// `tests/fixtures/events/lifecycle-events.json` and the frozen claim bundle
// `tests/fixtures/claim-bundle/` rather than re-typing their records, so the
// acceptance suite moves with the reviewed fixture.
//
// Everything here is fictional: the workspace ids, claim ids, owner refs,
// artifact ids, order ids and operator names are the frozen fixtures' own,
// the hosts use the reserved `.invalid` TLD (RFC 2606), and the exchange key
// is a rehearsal constant — never an environment key. A green rehearsal
// charges nothing, contacts nobody and publishes nothing.
//
// The declared public surface lives in `ROUTES`; `apps/api/test/m4/README.md`
// names each route, body and config knob. If a feature stream lands a
// different surface, adjust `ROUTES`/the README first, then enable the
// skipped tests.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { issueLink } from '../../src/preview/preview-link-rules.mjs';
import {
  bundleDigest,
  buildDeterministicZip,
  parseDeterministicZip,
  sha256Hex,
} from './zip.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

const readJson = (relativePath) =>
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'));

export const OWNER_VERIFICATION_FIXTURE = readJson('tests/fixtures/claim/owner-verification.json');
export const DIRECT_DOWNLOAD_FIXTURE = readJson('tests/fixtures/claim/direct-download.json');
export const CLAIM_EXCHANGE_FIXTURE = readJson('tests/fixtures/claim/claim-exchange.json');
export const LO_IMPORT_FIXTURE = readJson('tests/fixtures/claim/lo-import.json');
export const CLAIM_CTA_FIXTURE = readJson('tests/fixtures/claim/claim-cta.json');
export const LIFECYCLE_EVENTS_FIXTURE = readJson('tests/fixtures/events/lifecycle-events.json');
export const CLAIM_HANDOFF_FIXTURE = readJson('tests/fixtures/claim-bundle/claim-handoff.json');
export const CLAIM_MANIFEST = readJson('tests/fixtures/claim-bundle/manifest.json');

export const CLAIM_BUNDLE_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'claim-bundle');
export const CLAIM_SITE_DIR = path.join(CLAIM_BUNDLE_DIR, 'site');

// The M1/frozen fixture workspaces. B is only ever used for cross-tenant
// refusal cases.
export const WORKSPACE_A = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41';
export const WORKSPACE_B = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52';

// The canonical story's own identity and moments.
export const CLAIM = Object.freeze(OWNER_VERIFICATION_FIXTURE.canonical.claim);
export const VERIFICATION = Object.freeze(OWNER_VERIFICATION_FIXTURE.canonical.verification);
export const CLAIM_ATTEMPT = Object.freeze(OWNER_VERIFICATION_FIXTURE.canonical.attempt);
export const CLAIM_ID = CLAIM.claim_id;
export const OWNER_REF = CLAIM.owner_ref;
export const LEAD_REF = CLAIM.lead_ref;
export const ARTIFACT_ID = CLAIM.artifact_id;
export const BUNDLE_SHA256 = CLAIM.bundle_sha256;
export const TICKET = Object.freeze(CLAIM_HANDOFF_FIXTURE.ticket.claims);

export const FROZEN_AT = OWNER_VERIFICATION_FIXTURE.frozen_at;
export const EXCHANGE_NOW = CLAIM_EXCHANGE_FIXTURE.canonical.now;
export const DOWNLOAD_NOW_MS = Date.parse('2026-12-02T12:20:00.000Z');
export const EXCHANGE_NOW_MS = EXCHANGE_NOW * 1000;

// A rehearsal-only AES-256-GCM key for the exchange seals. It is deliberately
// not the mock-adapter handoff key and never comes from the environment.
export const EXCHANGE_KEY_HEX = '8f4c2a9e7d1b6035c8e2f4a6b9d0e3c5a7f1b2d4e6c8a0f3b5d7e9c1a2f4b6d8';

// The frozen exchange AADs (contract §2/§3).
export const EXCHANGE_REQUEST_AAD = 'lead-engine-claim-exchange-request:v1';
export const EXCHANGE_TOKEN_AAD = 'lead-engine-claim-exchange-token:v1';
export const TICKET_AAD = 'lead-engine-claim-ticket:v1';

const clone = (value) => structuredClone(value);

function deepMerge(base, overrides) {
  if (overrides === undefined) return clone(base);
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) {
    return clone(overrides);
  }
  const out = base && typeof base === 'object' && !Array.isArray(base) ? clone(base) : {};
  for (const [key, value] of Object.entries(overrides)) {
    if (value && typeof value === 'object' && !Array.isArray(value)
      && out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = clone(value);
    }
  }
  return out;
}

// --- frozen bundle bytes --------------------------------------------------

/** The frozen site's file set as `{ path, bytes: Buffer }`, ascending by path. */
export function fixtureFiles() {
  const files = fs.readdirSync(CLAIM_SITE_DIR, { recursive: true })
    .map(String)
    .filter((name) => {
      const absolute = path.join(CLAIM_SITE_DIR, name);
      return fs.statSync(absolute).isFile();
    })
    .sort()
    .map((name) => ({ path: name.split(path.sep).join('/'), bytes: fs.readFileSync(path.join(CLAIM_SITE_DIR, name)) }));
  return files.map((file) => ({ ...file, sha256: sha256Hex(file.bytes) }));
}

/** The manifest's file entries paired with their frozen bytes. */
export function fixtureManifestFiles() {
  return fixtureFiles().map((file) => ({
    path: file.path,
    bytes: file.bytes.byteLength,
    sha256: file.sha256,
  }));
}

/** A deterministic rebuild of the bound version's `bundle.zip`. */
export function buildBoundZip(files = fixtureFiles()) {
  return buildDeterministicZip(files);
}

// --- deterministic ZIP re-exports (one implementation for every suite) ----

export { buildDeterministicZip, parseDeterministicZip, sha256Hex, bundleDigest } from './zip.mjs';

/** Parse a served archive into manifest-shaped entries plus both digests. */
export function describeZip(zip) {
  const entries = parseDeterministicZip(zip);
  const files = entries.map((entry) => ({
    path: entry.path,
    bytes: entry.bytes.byteLength,
    sha256: sha256Hex(entry.bytes),
  }));
  return {
    files,
    bundleSha256: bundleDigest(files),
    bundleZipSha256: sha256Hex(zip),
  };
}

// --- owner verification and claim binding --------------------------------

export function buildVerification(overrides = {}) {
  return deepMerge(VERIFICATION, overrides);
}

export function buildManualReview(overrides = {}) {
  const record = OWNER_VERIFICATION_FIXTURE.verification_cases
    .find((entry) => entry.expected === 'ok' && entry.record.method === 'manual_review')
    ?.record;
  if (!record) throw new Error('owner-verification fixture has no passing manual_review record');
  return deepMerge(record, overrides);
}

export function buildLinkVisitVerification(overrides = {}) {
  const record = OWNER_VERIFICATION_FIXTURE.verification_cases
    .find((entry) => entry.expected_refusal === 'verification_method_unknown')
    ?.record;
  if (!record) throw new Error('owner-verification fixture has no link_visit record');
  return deepMerge(record, overrides);
}

export function buildClaimAttempt(overrides = {}) {
  return deepMerge(CLAIM_ATTEMPT, overrides);
}

/** A claim record shaped by the frozen download fixture (state defaults minted). */
export function buildClaimRecord(overrides = {}) {
  return deepMerge(DIRECT_DOWNLOAD_FIXTURE.canonical.claim, overrides);
}

/** A second immutable artifact version: same claim, different version id. */
export function buildNextArtifactVersion() {
  return {
    artifact_id: 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f',
    bundle_sha256: '9b1d3f5a7c9e0b2d4f6a8c1e3b5d7f9a2c4e6b8d0f1a3c5e7b9d2f4a6c8e0b1d',
  };
}

// --- direct download, rights notice and handoff offer ---------------------

export function buildDownloadRequest(overrides = {}) {
  return deepMerge(DIRECT_DOWNLOAD_FIXTURE.canonical.request, overrides);
}

export function buildRightsNotice(overrides = {}) {
  return deepMerge(DIRECT_DOWNLOAD_FIXTURE.canonical.notice, overrides);
}

export function buildHandoffOffer(mode = 'available', overrides = {}) {
  const offer = DIRECT_DOWNLOAD_FIXTURE.canonical.offers[mode];
  if (!offer) throw new Error(`direct-download fixture has no ${mode} offer`);
  return deepMerge(offer, overrides);
}

// --- claim exchange -------------------------------------------------------

export function buildMintRequest(overrides = {}) {
  return deepMerge(CLAIM_EXCHANGE_FIXTURE.canonical.request, overrides);
}

export function buildExchangeToken(overrides = {}) {
  return deepMerge(CLAIM_EXCHANGE_FIXTURE.canonical.token, overrides);
}

export function buildExchangeRecord(overrides = {}) {
  return deepMerge(CLAIM_EXCHANGE_FIXTURE.canonical.exchange, overrides);
}

export function buildExchangeArtifact(overrides = {}) {
  return deepMerge(CLAIM_EXCHANGE_FIXTURE.canonical.artifact, overrides);
}

export function buildExchangeClaim(overrides = {}) {
  return deepMerge(CLAIM_EXCHANGE_FIXTURE.canonical.claim, overrides);
}

/** The no-change retry: the same token's live-window re-presentation. */
export function buildRetryExchange(overrides = {}) {
  return buildExchangeToken(overrides);
}

/**
 * Seal a record under a per-purpose AAD, using the shipped sealed-ticket
 * pattern (handoff §4 / exchange §2): AES-256-GCM under a per-environment
 * 64-hex key, one base64url blob of `iv | ciphertext | tag`. The tests use
 * this to present malformed/foreign-purpose blobs the mint would never issue;
 * the runtime and L&O's mock adapter produce the same shape.
 */
export function sealRecord(record, aad, keyHex = EXCHANGE_KEY_HEX) {
  const key = Buffer.from(keyHex, 'hex');
  if (key.byteLength !== 32) throw new Error('sealRecord: key must be 32 bytes (64 hex chars)');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const sealed = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(record), 'utf8')),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return Buffer.concat([iv, sealed]).toString('base64url');
}

/** Open a seal with the fixture key; throws when the purpose/tag is wrong. */
export function openRecord(sealed, aad, keyHex = EXCHANGE_KEY_HEX) {
  const raw = Buffer.from(String(sealed), 'base64url');
  if (raw.byteLength < 12 + 16) throw new Error('openRecord: not a sealed blob');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(raw.subarray(raw.byteLength - 16));
  const plaintext = Buffer.concat([
    decipher.update(raw.subarray(12, raw.byteLength - 16)),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString('utf8'));
}

// --- L&O import and publication ------------------------------------------

export function buildManualImportAttempt(overrides = {}) {
  return deepMerge(LO_IMPORT_FIXTURE.canonical.manual_attempt, overrides);
}

export function buildExchangeImportAttempt(overrides = {}) {
  return deepMerge(LO_IMPORT_FIXTURE.canonical.import_attempt, overrides);
}

export function buildStagedImport(overrides = {}) {
  return deepMerge(LO_IMPORT_FIXTURE.canonical.staged, overrides);
}

export function buildPrivatePreview(stage = 'draft', overrides = {}) {
  const preview = LO_IMPORT_FIXTURE.canonical[stage === 'approved' ? 'approved_preview' : 'preview'];
  return deepMerge(preview, overrides);
}

export function buildConnections(overrides = {}) {
  return deepMerge(LO_IMPORT_FIXTURE.canonical.connections, overrides);
}

export function buildApproval(overrides = {}) {
  return deepMerge(LO_IMPORT_FIXTURE.canonical.approval, overrides);
}

export function buildPublicationAttempt(overrides = {}) {
  return deepMerge({
    v: 1,
    kind: 'lo-publication-attempt',
    staged: LO_IMPORT_FIXTURE.canonical.staged,
    preview: LO_IMPORT_FIXTURE.canonical.preview,
    connections: LO_IMPORT_FIXTURE.canonical.connections,
    approval: LO_IMPORT_FIXTURE.canonical.approval,
  }, overrides);
}

/** The imported file set of a served archive, for the manual-upload door. */
export function importFilesFromZip(zip) {
  return parseDeterministicZip(zip).map((entry) => ({
    path: entry.path,
    bytes: entry.bytes.byteLength,
    sha256: sha256Hex(entry.bytes),
  }));
}

// --- claim CTA ------------------------------------------------------------

export const OFFER_SET = Object.freeze(CLAIM_CTA_FIXTURE.canonical.offer_set);
export const FREE_ROUTE_WITH_HANDOFF = Object.freeze(CLAIM_CTA_FIXTURE.canonical.routes.with_handoff);
export const FREE_ROUTE_WITHOUT_HANDOFF = Object.freeze(CLAIM_CTA_FIXTURE.canonical.routes.without_handoff);
export const PRICING_CONFIG_VERSION = CLAIM_CTA_FIXTURE.canonical.pricing_config_version;

export function buildOfferSet(overrides = {}) {
  return deepMerge(OFFER_SET, overrides);
}

export function buildTierChoice(overrides = {}) {
  const request = CLAIM_CTA_FIXTURE.tier_choice_cases
    .find((entry) => entry.expected === 'ok')
    ?.request;
  if (!request) throw new Error('claim-cta fixture has no passing tier choice');
  return deepMerge(request, overrides);
}

export function buildAssistanceRequest(overrides = {}) {
  const record = CLAIM_CTA_FIXTURE.assistance_cases
    .find((entry) => entry.expected === 'ok')
    ?.record;
  if (!record) throw new Error('claim-cta fixture has no passing assistance request');
  return deepMerge(record, overrides);
}

export function buildFreeRoute(withHandoff = false, overrides = {}) {
  return deepMerge(withHandoff ? FREE_ROUTE_WITH_HANDOFF : FREE_ROUTE_WITHOUT_HANDOFF, overrides);
}

export function buildClaimCta(overrides = {}) {
  return deepMerge({
    offer_set: buildOfferSet(),
    free_route: buildFreeRoute(),
    preselected_tier: 'free',
    controls: { tier_choice: true, assistance_request: true },
  }, overrides);
}

// --- preview-origin projection --------------------------------------------

// A high-entropy rehearsal token, not derived from the business name or city.
export const M4_PREVIEW_TOKEN = 'M4ClaimBundlePreviewToken9xQ2';
export const M4_PREVIEW_NOW = '2026-12-02T12:20:00.000Z';
export const ELIGIBLE_VERSION = Object.freeze({ approval_state: 'approved', qa_result: 'pass' });

/**
 * A private artifact root and a preview projection for the frozen claim
 * bundle, so the preview origin serves the exact bytes the ZIP carries. The
 * projection shape is the M3 preview contract's own (hash-only, read per
 * request); the origin's artifact read is `<root>/<artifact_id>/files/<path>`.
 */
export function createClaimPreviewFixtureDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm4-preview-'));
  const artifactRoot = path.join(dir, 'artifacts');
  const versionDir = path.join(artifactRoot, ARTIFACT_ID);
  for (const file of fixtureFiles()) {
    const target = path.join(versionDir, 'files', file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.bytes);
  }
  fs.writeFileSync(path.join(versionDir, 'manifest.json'), `${JSON.stringify(CLAIM_MANIFEST, null, 2)}\n`);

  const issued = issueLink({
    token: M4_PREVIEW_TOKEN,
    identifiers: {
      workspace_id: WORKSPACE_A,
      lead_ref: LEAD_REF,
      artifact_id: ARTIFACT_ID,
      business_name: 'Harbor Light Repair',
      city: 'Hastings',
    },
    version: ELIGIBLE_VERSION,
    issued_at: FROZEN_AT,
    expires_at: '2026-12-04T12:00:00.000Z',
  });
  if (!issued.ok) throw new Error(`preview link fixture refused: ${issued.refusal}`);

  const projectionPath = path.join(dir, 'projection.json');
  fs.writeFileSync(projectionPath, `${JSON.stringify({
    schema_version: 1,
    kind: 'preview-resolution-projection',
    links: [{
      link: issued.record,
      version: { ...ELIGIBLE_VERSION },
      lead: { suppressed: false },
      files: CLAIM_MANIFEST.files.map((file) => ({ path: file.path, sha256: file.sha256 })),
    }],
  }, null, 2)}\n`);

  return {
    dir,
    projectionPath,
    artifactRoot,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export function previewConfigEnv(fixture) {
  return {
    PORT: '0',
    PREVIEW_PROJECTION_FILE: fixture.projectionPath,
    PREVIEW_ARTIFACT_ROOT: fixture.artifactRoot,
    PREVIEW_NOW: M4_PREVIEW_NOW,
  };
}

// --- lead seeding ---------------------------------------------------------
/**
 * The frozen lead-query fixture's Harbor Light Repair row as an n8n ingestion
 * item. Its normalized key is the claim fixtures' `mi:harbor light repair:
 * hastings`, so the seeded lead is the lead every claim record names.
 */
export function buildLeadItem(overrides = {}) {
  return deepMerge({
    intake: {
      business_name: 'Harbor Light Repair',
      city: 'Hastings',
      registered_date: '2026-11-18',
      industry: 'Auto Repair',
      source_url: 'https://registry.example.invalid/filing/harbor-light-repair',
      operating_verified: 'yes',
      website_status: 'not_found_after_review',
      website_url: '',
      public_email: 'crew@harborlightrepair.example.invalid',
      contact_url: '',
      contact_verified: 'yes',
      do_not_contact: 'no',
    },
    contact_source_kind: 'operator_verification',
    qualification: { score: 100, offer: '$299', status: 'review' },
    research: {
      status: 'search_complete_manual_verification_required',
      links: [],
      note: 'Fictional fixture; never contact.',
    },
  }, overrides);
}

// --- lifecycle events -----------------------------------------------------

export const LIFECYCLE_CANONICAL = Object.freeze(LIFECYCLE_EVENTS_FIXTURE.canonical);
export const LIFECYCLE_EVENTS = Object.freeze(LIFECYCLE_EVENTS_FIXTURE.canonical.expected_events);
export const LIFECYCLE_BINDING = Object.freeze(LIFECYCLE_EVENTS_FIXTURE.canonical.binding);

// --- the declared public surface -----------------------------------------

/**
 * The surface this suite expects. The contracts freeze the behavior, not the
 * paths (except the two exchange literals and the lifecycle delivery literal,
 * which are contract-frozen). The workspace and actor come from the bearer
 * token, never a body. If a feature stream lands a different surface, adjust
 * these constants and `apps/api/test/m4/README.md` first, then enable the
 * skipped tests.
 */
export const ROUTES = Object.freeze({
  verifications: '/v1/claims/verifications',
  authorizeClaim: '/v1/claims/authorize',
  claimNotice: (claimId) => `/v1/claims/${encodeURIComponent(claimId)}/download`,
  claimZip: (claimId, request = buildDownloadRequest()) => {
    const query = new URLSearchParams({
      owner_ref: request.owner_ref,
      artifact_id: request.artifact_id,
      bundle_sha256: request.bundle_sha256,
    });
    return `/v1/claims/${encodeURIComponent(claimId)}/zip?${query.toString()}`;
  },
  claimCta: '/v1/claim-cta',
  claimTierChoice: '/v1/claim-cta/tier-choice',
  claimAssistance: '/v1/claim-cta/assistance',
  mint: '/v1/claim-exchange/mint',
  redeem: '/v1/claim-exchange/redeem',
  loImports: '/v1/launch-and-own/imports',
  loPublications: '/v1/launch-and-own/publications',
  lifecycleDelivery: '/v1/lifecycle-events/deliver',
  lifecycleEvents: (claimId) => `/v1/lifecycle-events?claim_id=${encodeURIComponent(claimId)}`,
});

/** The config knobs the skipped suites pass through `createApp(testConfig(...))`. */
export const M4_CONFIG = Object.freeze({
  claimExchangeKeyHex: EXCHANGE_KEY_HEX,
  launchAdapterMode: 'mock',
});

// --- independent purchase-shape checks -----------------------------------

// Names that would mean a purchase, price, checkout or payment rode a free
// launch record. The L&O import and publication allowlists have no such field;
// a free launch must not grow one.
const PURCHASE_SHAPED_NAMES = new Set([
  'purchase', 'purchased', 'purchased_at', 'purchase_id',
  'payment', 'payment_status', 'paid', 'paid_at', 'paid_transaction_ref',
  'price', 'price_usd', 'pricing', 'pricing_config_version',
  'checkout', 'checkout_url', 'checkout_id', 'checkout_session',
  'order', 'order_id', 'orders', 'invoice', 'invoice_id',
  'subscription', 'subscription_id', 'card', 'card_number',
  'charge', 'charge_id', 'stripe', 'paypal', 'session_id', 'client_secret',
]);

/** Every purchase-, price-, checkout- or payment-shaped key reachable in `value`. */
export function purchaseShapedKeys(value, found = new Set(), seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return [...found];
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) purchaseShapedKeys(item, found, seen);
    return [...found];
  }
  for (const [key, item] of Object.entries(value)) {
    if (PURCHASE_SHAPED_NAMES.has(key.toLowerCase())) found.add(key);
    purchaseShapedKeys(item, found, seen);
  }
  return [...found];
}

/** The frozen manifest identity is the one content identity every door carries. */
export function assertManifestIdentity(files, label = 'file set') {
  if (JSON.stringify(files) !== JSON.stringify(fixtureManifestFiles())) {
    throw new Error(`${label}: file set differs from the frozen manifest`);
  }
  return true;
}

export default {
  OWNER_VERIFICATION_FIXTURE,
  DIRECT_DOWNLOAD_FIXTURE,
  CLAIM_EXCHANGE_FIXTURE,
  LO_IMPORT_FIXTURE,
  CLAIM_CTA_FIXTURE,
  LIFECYCLE_EVENTS_FIXTURE,
  CLAIM_HANDOFF_FIXTURE,
  CLAIM_MANIFEST,
  CLAIM_BUNDLE_DIR,
  CLAIM_SITE_DIR,
  WORKSPACE_A,
  WORKSPACE_B,
  CLAIM,
  VERIFICATION,
  CLAIM_ATTEMPT,
  CLAIM_ID,
  OWNER_REF,
  LEAD_REF,
  ARTIFACT_ID,
  BUNDLE_SHA256,
  TICKET,
  FROZEN_AT,
  EXCHANGE_NOW,
  DOWNLOAD_NOW_MS,
  EXCHANGE_NOW_MS,
  EXCHANGE_KEY_HEX,
  EXCHANGE_REQUEST_AAD,
  EXCHANGE_TOKEN_AAD,
  TICKET_AAD,
  fixtureFiles,
  fixtureManifestFiles,
  buildBoundZip,
  buildDeterministicZip,
  parseDeterministicZip,
  sha256Hex,
  bundleDigest,
  describeZip,
  buildVerification,
  buildManualReview,
  buildLinkVisitVerification,
  buildClaimAttempt,
  buildClaimRecord,
  buildNextArtifactVersion,
  buildDownloadRequest,
  buildRightsNotice,
  buildHandoffOffer,
  buildMintRequest,
  buildExchangeToken,
  buildExchangeRecord,
  buildExchangeArtifact,
  buildExchangeClaim,
  buildRetryExchange,
  sealRecord,
  openRecord,
  buildManualImportAttempt,
  buildExchangeImportAttempt,
  buildStagedImport,
  buildPrivatePreview,
  buildConnections,
  buildApproval,
  buildPublicationAttempt,
  importFilesFromZip,
  OFFER_SET,
  FREE_ROUTE_WITH_HANDOFF,
  FREE_ROUTE_WITHOUT_HANDOFF,
  PRICING_CONFIG_VERSION,
  buildOfferSet,
  buildFreeRoute,
  buildClaimCta,
  buildTierChoice,
  buildAssistanceRequest,
  buildLeadItem,
  M4_PREVIEW_TOKEN,
  M4_PREVIEW_NOW,
  ELIGIBLE_VERSION,
  createClaimPreviewFixtureDir,
  previewConfigEnv,
  LIFECYCLE_CANONICAL,
  LIFECYCLE_EVENTS,
  LIFECYCLE_BINDING,
  ROUTES,
  M4_CONFIG,
  purchaseShapedKeys,
  assertManifestIdentity,
};
