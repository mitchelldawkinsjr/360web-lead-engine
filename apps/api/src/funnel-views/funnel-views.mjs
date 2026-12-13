// Funnel views API slice (M5 workstream C).
//
// GET /v1/funnel?cohort_from=&cohort_to= projects one workspace's cohort over
// the live SQLite store. The cohort is selected before projection: only the
// window's discovered leads, their stage entries and their cost observations
// reach src/funnel/funnel-rules.mjs. That pure module owns every count, ratio,
// median, dedupe and cost division; this slice owns only the store read, the
// HTTP edge and the token's workspace scope. It never writes a row, fetches,
// renders or contacts anything.
//
// Wiring: stream G calls registerFunnelViews({ router, db, config }) once
// inside apps/api/src/server.mjs. The registration mirrors the server's
// scoped('admin', ...) edge: the workspace and actor come from the bearer
// token, never from the query string or body.

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  FUNNEL_STAGES,
  PARALLEL_BRANCH,
  STAGE_BINDING_FIELDS,
  INSTANT_PATTERN,
  projectCohort,
} from '../../../../src/funnel/funnel-rules.mjs';

export const FUNNEL_PATH = '/v1/funnel';
export const FUNNEL_ENTRY_TABLE = 'funnel_stage_entry';
export const FUNNEL_COST_TABLE = 'funnel_cost_observation';

const STORE_INSTANT_PATTERN = INSTANT_PATTERN;
const ENTRY_COLUMNS = [
  'workspace_id', 'lead_id', 'stage', 'occurred_at', 'root_ref', 'source_url',
  'artifact_id', 'cost_micro_usd', 'activity_type', 'claim_ref',
  'verification_ref', 'order_id', 'service',
];
const COST_COLUMNS = [
  'workspace_id', 'observation_id', 'scope', 'basis', 'amount_micro_usd',
  'observed_at', 'source_url', 'lead_id',
];

const isInstant = (value) =>
  typeof value === 'string' && STORE_INSTANT_PATTERN.test(value)
  && Number.isFinite(Date.parse(value));

const sendJson = (res, status, body) => {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
};

// The declared persistence surface from tests/helpers/m5-fixture.mjs. The
// schema is created idempotently so the slice runs on a fresh store; storage
// remains the platform stream's concern and a later migration may replace
// this with the same shape.
export function ensureFunnelSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${FUNNEL_ENTRY_TABLE} (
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
    CREATE TABLE IF NOT EXISTS ${FUNNEL_COST_TABLE} (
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
}

function toEntry(row) {
  const entry = {
    schema_version: 1,
    kind: 'funnel-stage-entry',
    workspace_id: row.workspace_id,
    lead_id: row.lead_id,
    stage: row.stage,
    occurred_at: row.occurred_at,
    root_ref: row.root_ref,
  };
  for (const field of STAGE_BINDING_FIELDS[row.stage] ?? []) {
    if (row[field] !== null && row[field] !== undefined) entry[field] = row[field];
  }
  return entry;
}

function toObservation(row) {
  const observation = {
    schema_version: 1,
    kind: 'funnel-cost-observation',
    workspace_id: row.workspace_id,
    observation_id: row.observation_id,
    scope: row.scope,
    basis: row.basis,
    amount_micro_usd: row.amount_micro_usd,
    observed_at: row.observed_at,
  };
  // The storage table is denormalized: both optional bindings exist as
  // columns. The contract record carries only its scope's own binding, the
  // same allowlist discipline toEntry applies to a stage. A missing required
  // binding still reaches the gate as malformed.
  if (row.scope === 'discovery'
    && row.source_url !== null && row.source_url !== undefined) {
    observation.source_url = row.source_url;
  }
  if (row.scope === 'outreach'
    && row.lead_id !== null && row.lead_id !== undefined) {
    observation.lead_id = row.lead_id;
  }
  return observation;
}

// One workspace's stage roots. The lead store already records two stages
// (contract §1): its creation audit row is `discovered` and its admission into
// review is `qualified`. They are projected from the store, never copied; the
// other stages are read from the entry table.
const COHORT_ROOTS = `
  WITH roots AS (
    SELECT ${ENTRY_COLUMNS.join(', ')} FROM ${FUNNEL_ENTRY_TABLE}
    WHERE workspace_id = :workspace
    UNION ALL
    SELECT t.workspace_id, t.lead_id, 'discovered', t.occurred_at, t.transition_id, lead.source_url,
      NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM lead_lifecycle t JOIN lead USING (workspace_id, lead_id)
    WHERE t.workspace_id = :workspace AND t.from_state IS NULL
    UNION ALL
    SELECT workspace_id, lead_id, 'qualified', occurred_at, transition_id,
      NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
    FROM lead_lifecycle
    WHERE workspace_id = :workspace AND to_state = 'review'
  ), cohort AS (
    SELECT DISTINCT lead_id FROM roots
    WHERE stage = 'discovered' AND occurred_at >= :from AND occurred_at < :to
  )`;

// The cohort SELECT is the route's only job before projection. SQLite's
// RETURNING-less read is deterministic: entries and observations are ordered
// by their recorded instants and natural keys, and the projection itself is
// order-independent for these rows.
export function readFunnelInput(db, workspaceId, cohortFrom, cohortTo) {
  const params = { workspace: workspaceId, from: cohortFrom, to: cohortTo };
  const entries = db.prepare(`${COHORT_ROOTS}
    SELECT ${ENTRY_COLUMNS.join(', ')}
    FROM roots
    WHERE lead_id IN (SELECT lead_id FROM cohort)
    ORDER BY occurred_at ASC, lead_id ASC, stage ASC, root_ref ASC
  `).all(params).map(toEntry);

  const observations = db.prepare(`${COHORT_ROOTS}
    SELECT ${COST_COLUMNS.join(', ')}
    FROM ${FUNNEL_COST_TABLE}
    WHERE workspace_id = :workspace
      AND (
        (scope = 'discovery' AND observed_at >= :from AND observed_at < :to)
        OR (scope <> 'discovery' AND lead_id IN (SELECT lead_id FROM cohort))
      )
    ORDER BY observed_at ASC, observation_id ASC
  `).all(params).map(toObservation);

  return {
    workspace_id: workspaceId,
    cohort_from: cohortFrom,
    cohort_to: cohortTo,
    entries,
    cost_observations: observations,
  };
}

// Pure-of-writes request handler body: validate the cohort window, read the
// cohort, delegate every decision to the frozen rules. A refusal carries the
// contract's own code and the offending index, never an invented percentage.
export function funnelCohort(db, { workspaceId, cohortFrom, cohortTo }) {
  if (typeof workspaceId !== 'string' || workspaceId.length === 0
    || workspaceId !== workspaceId.toLowerCase()) {
    return { status: 400, body: { error: 'cohort_malformed' } };
  }
  if (!isInstant(cohortFrom) || !isInstant(cohortTo)
    || !(Date.parse(cohortFrom) < Date.parse(cohortTo))) {
    return { status: 400, body: { error: 'cohort_malformed' } };
  }
  const result = projectCohort(readFunnelInput(db, workspaceId, cohortFrom, cohortTo));
  if (!result.ok) {
    const body = { error: result.refusal };
    if (result.entry_index !== undefined) body.entry_index = result.entry_index;
    if (result.cost_index !== undefined) body.cost_index = result.cost_index;
    return { status: 422, body };
  }
  return { status: 200, body: { funnel: result.funnel } };
}

const sha256 = (value) => createHash('sha256').update(value).digest();

// Same bearer contract as apps/api/src/server.mjs: the token's configured
// workspace and actor are the request's only tenancy inputs.
function authenticate(tokens, req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  if (!match) return null;
  const presented = sha256(match[1]);
  return tokens.find((t) => timingSafeEqual(Buffer.from(t.sha256, 'hex'), presented)) ?? null;
}

export function createFunnelHandler({ db, config }) {
  // async so a store error rejects into the server's 500 path instead of
  // throwing out of the request listener and ending the process.
  return async (req, res, url) => {
    const token = authenticate(config.tokens ?? [], req);
    if (!token) {
      sendJson(res, 401, { error: 'unauthorized' });
      return;
    }
    if (token.scope !== 'admin') {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }
    const { status, body } = funnelCohort(db, {
      workspaceId: token.workspace_id,
      cohortFrom: url.searchParams.get('cohort_from'),
      cohortTo: url.searchParams.get('cohort_to'),
    });
    sendJson(res, status, body);
  };
}

export function registerFunnelViews({ router, db, config }) {
  ensureFunnelSchema(db);
  router.add('GET', FUNNEL_PATH, createFunnelHandler({ db, config }));
  return router;
}

export { FUNNEL_STAGES, PARALLEL_BRANCH };
