// Live-store half of verified business facts and licensed assets (M2).
//
// docs/contracts/BUSINESS-FACTS-AND-ASSETS.md governs what a generated site
// may assert: the verified public facts, hours, services and contact details
// the renderer consumes, and the licensed assets a bundle may ship. This
// module owns only what the contract leaves to a runtime: workspace-scoped,
// append-only persistence over the live SQLite store, the contract §6
// decision tables applied before any write, and the read model that returns
// accepted facts and assets with their provenance.
//
// Invariants this module keeps:
//
// - Every read and write is scoped by the token's workspace_id. The body's
//   workspace must equal it or the request is refused; a brief id from
//   another workspace reads as absent (404).
// - A brief belongs to an existing lead in the same workspace. Facts cannot
//   be attached to an unknown lead or a foreign workspace's key.
// - A prohibited or uncontracted fact kind refuses the whole brief, before
//   any row is written (`prohibited_kind`, `uncontracted_kind`). No partial
//   brief survives.
// - An unknown or unverifiable fact is an omission: its value is not stored,
//   not returned and never substituted. The omission row records only the
//   kind, the reason and the provenance that was reviewed.
// - An accepted fact carries an `https?` source URL, an observation date and
//   `verified: true`, and its value passes the contract's shape rules.
// - An asset outside the licensed kinds/licenses, without provenance, or
//   missing attribution/proof is refused and never materialized. An asset
//   path that is absolute, traversing, a URL or carries a query is a
//   malformed brief and refuses the whole request.
// - `business_name`/`city` may not silently rename the lead a brief is filed
//   under, and a channel fact is accepted only at the exact value the
//   ingestion contract stored as verified for that lead.
// - Briefs, facts and assets are append-only: migration 0004's triggers
//   abort UPDATE and DELETE. A regeneration writes a new brief.
//
// This module never fetches a URL, never writes asset bytes and never
// decides eligibility, scoring, rendering or outreach.

import { randomBytes } from 'node:crypto';

import { transaction } from '../store/db.mjs';
import { isHumanActor, validateBriefEnvelope, classifyAsset, classifyFact, validateFactValue } from './rules.mjs';
import { ensureVerifiedFactsSchema } from './schema.mjs';

const BRIEF_ID = /^brief_[0-9a-f]{20}$/;
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 100;

const nowIso = (ctx) => (typeof ctx?.now === 'function' ? ctx.now() : new Date().toISOString());
const newBriefId = () => `brief_${randomBytes(10).toString('hex')}`;

function loadLead(db, workspaceId, leadId) {
  return db.prepare(`
    SELECT business_name, city, public_email, contact_url, contact_verified
    FROM lead
    WHERE workspace_id = ? AND lead_id = ?
  `).get(workspaceId, leadId) ?? null;
}

function factRow(fact, decision, reason) {
  return {
    kind: fact.kind,
    decision,
    reason,
    valueJson: decision === 'accept_fact' ? JSON.stringify(fact.value) : null,
    sourceKind: typeof fact.source_kind === 'string' ? fact.source_kind : '',
    sourceUrl: typeof fact.source_url === 'string' ? fact.source_url : '',
    observedAt: typeof fact.observed_at === 'string' ? fact.observed_at : '',
    verified: fact.verified === true ? 1 : 0,
  };
}

function assetRow(asset, decision, reason) {
  return {
    path: asset.path,
    kind: typeof asset.kind === 'string' ? asset.kind : '',
    license: typeof asset.license === 'string' ? asset.license : '',
    sourceUrl: typeof asset.source_url === 'string' ? asset.source_url : '',
    observedAt: typeof asset.observed_at === 'string' ? asset.observed_at : '',
    verified: asset.verified === true ? 1 : 0,
    attribution: typeof asset.attribution === 'string' ? asset.attribution : '',
    proof: typeof asset.proof === 'string' ? asset.proof : '',
    decision,
    reason,
  };
}

function acceptedFact(row) {
  return {
    kind: row.kind,
    value: JSON.parse(row.value_json),
    source_kind: row.source_kind,
    source_url: row.source_url,
    observed_at: row.observed_at,
    verified: row.verified === 1,
  };
}

function acceptedAsset(row) {
  return {
    kind: row.kind,
    path: row.path,
    license: row.license,
    source_url: row.source_url,
    observed_at: row.observed_at,
    verified: row.verified === 1,
    ...(row.license === 'CC-BY-4.0' ? { attribution: row.attribution } : {}),
    ...(row.license === 'purchased-commercial' ? { proof: row.proof } : {}),
  };
}

// The read model. Accepted facts and assets are returned whole with
// provenance; omitted facts and refused assets return only what the audit
// needs and never a value or an asset byte.
function projectBrief(db, brief) {
  const facts = db.prepare(`
    SELECT kind, decision, decision_reason, value_json, source_kind, source_url, observed_at, verified
    FROM business_fact
    WHERE workspace_id = ? AND brief_id = ?
    ORDER BY ordinal
  `).all(brief.workspace_id, brief.brief_id);
  const assets = db.prepare(`
    SELECT path, kind, license, source_url, observed_at, verified, attribution, proof,
           decision, decision_reason
    FROM business_asset
    WHERE workspace_id = ? AND brief_id = ?
    ORDER BY ordinal
  `).all(brief.workspace_id, brief.brief_id);

  const accepted = facts.filter((row) => row.decision === 'accept_fact');
  const omitted = facts.filter((row) => row.decision === 'omit_fact');
  const acceptedAssets = assets.filter((row) => row.decision === 'accept_asset');
  const refusedAssets = assets.filter((row) => row.decision === 'refuse_asset');

  return {
    schema_version: 1,
    kind: 'verified-business-brief',
    workspace_id: brief.workspace_id,
    brief_id: brief.brief_id,
    lead_id: brief.lead_id,
    recorded_at: brief.recorded_at,
    recorded_by: brief.recorded_by,
    facts: accepted.map(acceptedFact),
    omitted: omitted.map((row) => ({ kind: row.kind, reason: row.decision_reason })),
    assets: acceptedAssets.map(acceptedAsset),
    refused_assets: refusedAssets.map((row) => ({
      kind: row.kind,
      path: row.path,
      license: row.license,
      reason: row.decision_reason,
    })),
    summary: {
      accepted_facts: accepted.length,
      omitted_facts: omitted.length,
      accepted_assets: acceptedAssets.length,
      refused_assets: refusedAssets.length,
    },
  };
}

function recordBrief(db, ctx, body) {
  if (!isHumanActor(ctx.actor)) {
    return {
      status: 403,
      body: {
        error: 'verification_requires_human',
        reason: 'a recorded verification belongs to a human operator, not a pipeline actor',
      },
    };
  }

  const workspaceId = ctx.workspaceId;
  const validation = validateBriefEnvelope(body, workspaceId);
  if (!validation.ok) {
    const { ok: _ok, ...refusal } = validation;
    return { status: refusal.status ?? 422, body: refusal };
  }

  const lead = loadLead(db, workspaceId, validation.body.lead_id);
  if (!lead) return { status: 404, body: { error: 'lead_not_found' } };
  const context = { lead, channel: lead };

  const facts = [];
  for (const [index, fact] of validation.facts.entries()) {
    const verdict = classifyFact(fact, context);
    if (verdict.decision === 'accept_fact') {
      const shape = validateFactValue(fact);
      if (!shape.ok) {
        return {
          status: 422,
          body: { error: 'brief_invalid', field: `facts[${index}].value`, reason: shape.reason },
        };
      }
    }
    facts.push(factRow(fact, verdict.decision, verdict.reason));
  }

  const assets = validation.assets.map((asset) => {
    const verdict = classifyAsset(asset);
    return assetRow(asset, verdict.decision, verdict.reason);
  });

  const briefId = newBriefId();
  const recordedAt = nowIso(ctx);

  transaction(db, () => {
    db.prepare(`
      INSERT INTO business_brief (workspace_id, brief_id, lead_id, schema_version, recorded_at, recorded_by)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run(workspaceId, briefId, validation.body.lead_id, recordedAt, ctx.actor);

    const insertFact = db.prepare(`
      INSERT INTO business_fact
        (workspace_id, brief_id, ordinal, kind, decision, decision_reason, value_json,
         source_kind, source_url, observed_at, verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    facts.forEach((row, index) => insertFact.run(
      workspaceId, briefId, index, row.kind, row.decision, row.reason, row.valueJson,
      row.sourceKind, row.sourceUrl, row.observedAt, row.verified,
    ));

    const insertAsset = db.prepare(`
      INSERT INTO business_asset
        (workspace_id, brief_id, ordinal, path, kind, license, source_url, observed_at,
         verified, attribution, proof, decision, decision_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    assets.forEach((row, index) => insertAsset.run(
      workspaceId, briefId, index, row.path, row.kind, row.license, row.sourceUrl,
      row.observedAt, row.verified, row.attribution, row.proof, row.decision, row.reason,
    ));
  });

  return { status: 200, body: readBrief(db, workspaceId, briefId) };
}

function readBrief(db, workspaceId, briefId) {
  if (typeof briefId !== 'string' || !BRIEF_ID.test(briefId)) return null;
  const brief = db.prepare(`
    SELECT workspace_id, brief_id, lead_id, recorded_at, recorded_by
    FROM business_brief
    WHERE workspace_id = ? AND brief_id = ?
  `).get(workspaceId, briefId);
  return brief ? projectBrief(db, brief) : null;
}

function latestBrief(db, workspaceId, leadId) {
  const brief = db.prepare(`
    SELECT workspace_id, brief_id, lead_id, recorded_at, recorded_by
    FROM business_brief
    WHERE workspace_id = ? AND lead_id = ?
    ORDER BY recorded_at DESC, rowid DESC
    LIMIT 1
  `).get(workspaceId, leadId);
  return brief ? projectBrief(db, brief) : null;
}

function listBriefs(db, workspaceId, searchParams) {
  const allowed = ['lead_id', 'limit'];
  for (const key of searchParams.keys()) {
    if (!allowed.includes(key)) {
      return { status: 422, body: { error: 'brief_query_invalid', field: key } };
    }
  }
  const leadValues = searchParams.getAll('lead_id');
  const limitValues = searchParams.getAll('limit');
  if (leadValues.length > 1) {
    return { status: 422, body: { error: 'brief_query_invalid', field: 'lead_id' } };
  }
  if (limitValues.length > 1) {
    return { status: 422, body: { error: 'brief_query_invalid', field: 'limit' } };
  }
  const leadId = leadValues[0];
  if (leadId !== undefined && !/^mi:.+:.+$/.test(leadId)) {
    return { status: 422, body: { error: 'brief_query_invalid', field: 'lead_id' } };
  }
  let limit = DEFAULT_LIST_LIMIT;
  if (limitValues[0] !== undefined) {
    const parsed = Number(limitValues[0]);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIST_LIMIT) {
      return { status: 422, body: { error: 'brief_query_invalid', field: 'limit' } };
    }
    limit = parsed;
  }

  const filter = leadId === undefined ? '' : 'AND b.lead_id = ?';
  const rows = db.prepare(`
    SELECT b.brief_id, b.lead_id, b.recorded_at, b.recorded_by,
      (SELECT count(*) FROM business_fact f
        WHERE f.workspace_id = b.workspace_id AND f.brief_id = b.brief_id AND f.decision = 'accept_fact') AS accepted_facts,
      (SELECT count(*) FROM business_fact f
        WHERE f.workspace_id = b.workspace_id AND f.brief_id = b.brief_id AND f.decision = 'omit_fact') AS omitted_facts,
      (SELECT count(*) FROM business_asset a
        WHERE a.workspace_id = b.workspace_id AND a.brief_id = b.brief_id AND a.decision = 'accept_asset') AS accepted_assets,
      (SELECT count(*) FROM business_asset a
        WHERE a.workspace_id = b.workspace_id AND a.brief_id = b.brief_id AND a.decision = 'refuse_asset') AS refused_assets
    FROM business_brief b
    WHERE b.workspace_id = ? ${filter}
    ORDER BY b.recorded_at DESC, b.rowid DESC
    LIMIT ?
  `).all(...(leadId === undefined ? [workspaceId, limit] : [workspaceId, leadId, limit]));

  return {
    status: 200,
    body: {
      schema_version: 1,
      kind: 'verified-business-brief-list',
      workspace_id: workspaceId,
      briefs: rows,
    },
  };
}

/**
 * Build the store surface for one live SQLite database. The wiring stream
 * calls `registerVerifiedFactsRoutes`, which builds this once; the generation
 * stream may also call `acceptedBrief`/`latestBrief` directly to read the
 * newest verified brief for a lead without an HTTP hop.
 */
export function createVerifiedFactsStore(db) {
  if (!db || typeof db.prepare !== 'function') {
    throw new Error('createVerifiedFactsStore needs the live SQLite store');
  }
  ensureVerifiedFactsSchema(db);

  return {
    recordBrief: (ctx, body) => recordBrief(db, ctx, body),
    readBrief: (workspaceId, briefId) => readBrief(db, workspaceId, briefId),
    latestBrief: (workspaceId, leadId) => latestBrief(db, workspaceId, leadId),
    listBriefs: (workspaceId, searchParams) => listBriefs(db, workspaceId, searchParams),
    /** The newest whole brief for a lead, or null. */
    acceptedBrief: (workspaceId, leadId) => latestBrief(db, workspaceId, leadId),
    /** Only the accepted facts of the newest brief, with provenance. */
    acceptedFacts: (workspaceId, leadId) => latestBrief(db, workspaceId, leadId)?.facts ?? null,
    /** Only the licensed, accepted assets of the newest brief. */
    acceptedAssets: (workspaceId, leadId) => latestBrief(db, workspaceId, leadId)?.assets ?? null,
  };
}
