// Shared fictional fixtures and builders for the M5 acceptance suites
// (workstream F, verification-first).
//
// The M5 acceptance lines are proved through the apps' public surfaces, but
// the expected values come from the contracts' own frozen fixtures — never
// from the modules under test. The builders here load
// `tests/fixtures/orders/orders.json` and
// `tests/fixtures/funnel/funnel-metrics.json` rather than re-typing their
// records, so the acceptance suite moves with the reviewed fixture.
//
// Everything here is fictional: the workspace ids, claim ids, order ids,
// transaction ids and operator names are the frozen fixtures' own, the hosts
// use the reserved `.invalid` TLD (RFC 2606), and no token here is issued to
// anyone. A green rehearsal charges nothing, contacts nobody and publishes
// nothing.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

const readJson = (relativePath) =>
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'));

export const ORDERS_FIXTURE = readJson('tests/fixtures/orders/orders.json');
export const FUNNEL_FIXTURE = readJson('tests/fixtures/funnel/funnel-metrics.json');

// The frozen fixture workspaces (the M1 fixture's own ids). B is only ever
// used for the cross-tenant refusal cases.
export const WORKSPACE_A = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41';
export const WORKSPACE_B = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52';

// The canonical story's own actors and instants.
export const OPERATOR_DANA = 'operator-dana';
export const OPERATOR_ELLIS = 'operator-ellis';
export const ACCEPTED_AT = '2026-12-02T18:00:00.000Z';
export const PAID_AT = '2026-12-02T18:20:00.000Z';
export const RECORDED_AT = '2026-12-02T18:22:00.000Z';
export const PAID_ACT_AT = '2026-12-02T18:25:00.000Z';
export const COHORT_FROM = '2026-11-20T00:00:00.000Z';
export const COHORT_TO = '2026-11-28T00:00:00.000Z';

const clone = (value) => structuredClone(value);

// The declared public surface this suite expects. The contracts freeze the
// behavior, not the paths; if a feature stream lands a different surface,
// adjust these constants and `apps/api/test/m5/README.md` first, then enable
// the skipped tests. The workspace and actor always come from the bearer
// token, never from a body.
export const ROUTES = Object.freeze({
  claims: '/v1/claims',
  pricingHistory: '/v1/pricing/history',
  serviceRequests: '/v1/orders/requests',
  consultations: '/v1/orders/consultations',
  orders: '/v1/orders',
  orderTransitions: '/v1/orders/transitions',
  payments: '/v1/orders/payments',
  revenue: '/v1/revenue',
  funnel: '/v1/funnel',
  order: (orderId) => `/v1/orders?order_id=${encodeURIComponent(orderId)}`,
  funnelCohort: ({ from = COHORT_FROM, to = COHORT_TO } = {}) =>
    `/v1/funnel?cohort_from=${encodeURIComponent(from)}&cohort_to=${encodeURIComponent(to)}`,
  dashboardFunnel: ({ from = COHORT_FROM, to = COHORT_TO } = {}) =>
    `/funnel?cohort_from=${encodeURIComponent(from)}&cohort_to=${encodeURIComponent(to)}`,
});

// --- orders fixture access ------------------------------------------------

export const CANONICAL = Object.freeze(ORDERS_FIXTURE.canonical);
export const ACCEPTANCE_RECORDS = Object.freeze(ORDERS_FIXTURE.acceptance_records);
export const PRICE_HISTORY = Object.freeze(CANONICAL.price_history);
export const REPRICED_PRICE_HISTORY = Object.freeze(ORDERS_FIXTURE.repriced_price_history);

export const CANONICAL_REQUEST = Object.freeze(CANONICAL.service_request);
export const CANONICAL_CONSULTATION = Object.freeze(CANONICAL.consultation_held);
export const CANONICAL_ORDER_OPEN = Object.freeze(CANONICAL.order_open);
export const CANONICAL_ORDER_PAID = Object.freeze(CANONICAL.order_paid);
export const CANONICAL_TRANSACTION = Object.freeze(CANONICAL.transaction);

export function buildClaim(overrides = {}) {
  return { ...clone(ACCEPTANCE_RECORDS.claims[0]), ...clone(overrides) };
}

export function buildServiceRequest(overrides = {}) {
  return { ...clone(CANONICAL_REQUEST), ...clone(overrides) };
}

export function buildConsultation(overrides = {}) {
  return { ...clone(CANONICAL_CONSULTATION), ...clone(overrides) };
}

export function buildOrder(overrides = {}) {
  return { ...clone(CANONICAL_ORDER_OPEN), ...clone(overrides) };
}

export function buildPaidOrder(overrides = {}) {
  return { ...clone(CANONICAL_ORDER_PAID), ...clone(overrides) };
}

export function buildTransaction(overrides = {}) {
  return { ...clone(CANONICAL_TRANSACTION), ...clone(overrides) };
}

export function buildPriceRow(overrides = {}) {
  return { ...clone(PRICE_HISTORY[PRICE_HISTORY.length - 1]), ...clone(overrides) };
}

export function buildPriceHistory() {
  return clone(PRICE_HISTORY);
}

export function buildRepricedHistory() {
  return clone(REPRICED_PRICE_HISTORY);
}

// The acceptance gate resolves the request and claim it names from the
// workspace's own logs; these are those frozen records.
export function buildAcceptanceRecords() {
  return {
    claims: clone(ACCEPTANCE_RECORDS.claims),
    requests: Object.entries(ACCEPTANCE_RECORDS.requests).map(([name, record]) =>
      typeof record === 'string' ? clone(CANONICAL[record]) : { name, ...clone(record) }),
  };
}

// The lifecycle-events contract's own canonical purchase root, read from the
// orders fixture's projection table rather than rebuilt by hand.
export function canonicalPurchaseRoot() {
  const projection = ORDERS_FIXTURE.projection_cases.find(
    (candidate) => candidate.expected_root && candidate.order === 'order_paid',
  );
  if (!projection) throw new Error('orders fixture has no canonical purchase root');
  return clone(projection.expected_root);
}

// --- funnel fixture access ------------------------------------------------

export const CANONICAL_COHORT = Object.freeze(FUNNEL_FIXTURE.canonical.cohort);

export function buildFunnelInput(overrides = {}) {
  return {
    workspace_id: FUNNEL_FIXTURE.workspace_id,
    cohort_from: CANONICAL_COHORT.cohort_from,
    cohort_to: CANONICAL_COHORT.cohort_to,
    entries: clone(FUNNEL_FIXTURE.canonical.entries),
    cost_observations: clone(FUNNEL_FIXTURE.canonical.cost_observations),
    ...clone(overrides),
  };
}

export function expectedFunnel() {
  return clone(FUNNEL_FIXTURE.canonical.expected);
}

export function buildFunnelEntry(overrides = {}) {
  return { ...clone(FUNNEL_FIXTURE.canonical.entries[0]), ...clone(overrides) };
}

export function buildCostObservation(overrides = {}) {
  return { ...clone(FUNNEL_FIXTURE.canonical.cost_observations[0]), ...clone(overrides) };
}

// --- fixture seeding for the live-store suites ----------------------------
export function seedClaimStore(db, claim = buildClaim()) {
  db.prepare(`
    INSERT OR REPLACE INTO claim_record
      (workspace_id, claim_id, lead_ref, owner_ref, tier, artifact_id,
       bundle_sha256, iat, exp, state, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    claim.workspace_id, claim.claim_id, claim.lead_ref, claim.owner_ref,
    claim.tier, claim.artifact_id, claim.bundle_sha256, claim.iat, claim.exp,
    claim.state, claim.created_at ?? new Date(claim.iat * 1000).toISOString(),
  );
  return claim;
}


/**
 * Declared persistence surface for the live-store funnel rehearsal.
 *
 * The funnel contract leaves where records persist to the platform
 * workstream; this suite's skipped live-store test needs a concrete place to
 * put the frozen fixture's own stage entries and cost observations before it
 * calls the public route. The feature stream may keep these tables or map
 * them onto its own storage — if it does, adjust this helper and the README
 * before enabling the test. The test itself still observes only the public
 * `GET /v1/funnel` response.
 */
export function seedFunnelStore(db, input = buildFunnelInput()) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS funnel_stage_entry (
      workspace_id TEXT NOT NULL,
      lead_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      root_ref TEXT NOT NULL,
      source_url TEXT,
      artifact_id TEXT,
      cost_micro_usd INTEGER,
      activity_type TEXT,
      claim_ref TEXT,
      verification_ref TEXT,
      order_id TEXT,
      service TEXT,
      PRIMARY KEY (workspace_id, lead_id, stage, root_ref)
    );
    CREATE TABLE IF NOT EXISTS funnel_cost_observation (
      workspace_id TEXT NOT NULL,
      observation_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      basis TEXT NOT NULL,
      amount_micro_usd INTEGER NOT NULL,
      observed_at TEXT NOT NULL,
      source_url TEXT,
      lead_id TEXT,
      PRIMARY KEY (workspace_id, observation_id)
    );
  `);
  const insertEntry = db.prepare(`
    INSERT OR REPLACE INTO funnel_stage_entry
      (workspace_id, lead_id, stage, occurred_at, root_ref, source_url,
       artifact_id, cost_micro_usd, activity_type, claim_ref,
       verification_ref, order_id, service)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const entry of input.entries) {
    insertEntry.run(
      entry.workspace_id, entry.lead_id, entry.stage, entry.occurred_at,
      entry.root_ref, entry.source_url ?? null, entry.artifact_id ?? null,
      entry.cost_micro_usd ?? null, entry.activity_type ?? null,
      entry.claim_ref ?? null, entry.verification_ref ?? null,
      entry.order_id ?? null, entry.service ?? null,
    );
  }
  const insertCost = db.prepare(`
    INSERT OR REPLACE INTO funnel_cost_observation
      (workspace_id, observation_id, scope, basis, amount_micro_usd,
       observed_at, source_url, lead_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const observation of input.cost_observations ?? []) {
    insertCost.run(
      observation.workspace_id, observation.observation_id, observation.scope,
      observation.basis, observation.amount_micro_usd, observation.observed_at,
      observation.source_url ?? null, observation.lead_id ?? null,
    );
  }
  return { entries: input.entries.length, observations: (input.cost_observations ?? []).length };
}

// --- dashboard stub API ---------------------------------------------------

function normalizeHost(address) {
  if (!address || address === '0.0.0.0' || address === '::') return '127.0.0.1';
  return address;
}

/**
 * A minimal recording JSON server for dashboard tests. The dashboard reaches
 * the API over HTTP and never imports API code (`.seos/bans.json`), so the
 * stub records exactly what the dashboard sent — path, method, bearer token
 * and body — and answers with the handler's JSON. A handler returning null
 * answers 404.
 */
export async function startRecordingApi(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = null;
        }
      }
      const url = new URL(req.url, 'http://stub.invalid');
      const request = {
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        token: (req.headers.authorization ?? '').replace(/^Bearer /, ''),
        body,
      };
      requests.push(request);
      const result = handler ? handler(request) : null;
      const status = result?.status ?? 404;
      const payload = JSON.stringify(result?.json ?? { error: 'not_found' });
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
      });
      res.end(payload);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return {
    base: `http://${normalizeHost(address.address)}:${address.port}`,
    requests,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

// --- independent value checks --------------------------------------------

// Names that would mean a payment could ride a record or a checkout had
// appeared. The contracts allow `payment_status`, `paid_at`,
// `paid_transaction_ref` and `pricing_config_version`; everything in this
// set is an invented field.
const CHECKOUT_SHAPED_NAMES = new Set([
  'checkout', 'checkout_url', 'checkout_id', 'checkout_session',
  'card', 'card_number', 'cardholder', 'cvv', 'cvc', 'expiry',
  'provider', 'provider_name', 'provider_token', 'payment_url',
  'payment_intent', 'payment_method', 'charge', 'charge_id',
  'stripe', 'paypal', 'session_id', 'client_secret', 'secret', 'token',
]);

/** Every checkout-, card- or provider-shaped key reachable in `value`. */
export function checkoutShapedKeys(value, found = new Set(), seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return [...found];
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) checkoutShapedKeys(item, found, seen);
    return [...found];
  }
  for (const [key, item] of Object.entries(value)) {
    if (CHECKOUT_SHAPED_NAMES.has(key.toLowerCase())) found.add(key);
    checkoutShapedKeys(item, found, seen);
  }
  return [...found];
}

export default {
  ORDERS_FIXTURE,
  FUNNEL_FIXTURE,
  WORKSPACE_A,
  WORKSPACE_B,
  OPERATOR_DANA,
  OPERATOR_ELLIS,
  ROUTES,
  buildClaim,
  buildServiceRequest,
  buildConsultation,
  buildOrder,
  buildPaidOrder,
  buildTransaction,
  buildPriceRow,
  buildPriceHistory,
  buildRepricedHistory,
  buildAcceptanceRecords,
  canonicalPurchaseRoot,
  buildFunnelInput,
  expectedFunnel,
  buildFunnelEntry,
  buildCostObservation,
  seedClaimStore,
  seedFunnelStore,
  startRecordingApi,
  checkoutShapedKeys,
};
