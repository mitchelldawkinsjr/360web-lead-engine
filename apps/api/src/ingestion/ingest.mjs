import { createHash } from 'node:crypto';
import { transaction } from '../store/db.mjs';

// POST /v1/ingest/leads — docs/contracts/N8N-INGESTION-AND-CUTOVER.md §3,
// composed with the public contact contract (§3, §6). The decision table
// mirrors the reference in tests/ingestion-check.mjs; apps/api/test/ingestion
// replays that frozen fixture through this module over HTTP.

export const BATCH_LIMIT = 10;
const ALLOWED_CONTACT_KINDS = new Set(['business_website', 'public_directory', 'operator_verification']);
// Public contact contract §3: payloads carrying these are refused in full.
const PROHIBITED_KINDS = ['registered_agent_name', 'registered_agent_address', 'personal_email', 'personal_phone', 'personal_address'];
const FACT_FIELDS = ['business_name', 'city', 'registered_date', 'industry', 'source_url',
  'operating_verified', 'website_status', 'website_url', 'public_email', 'contact_url', 'contact_verified'];
const MAX_LINKS = 5;

const str = (v) => String(v ?? '').trim();
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const httpUrl = (v) => (/^https?:\/\/[^\s]+$/i.test(str(v)) ? str(v) : '');
const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Returns { status, body }. A request-level failure processes nothing.
export function ingestRequest(db, { workspaceId, actor, rules, now }, request) {
  if (!isObject(request) || request.schema_version !== 1)
    return { status: 422, body: { schema_version: 1, error: 'unsupported_schema_version' } };
  const items = request.items ?? [];
  if (!Array.isArray(items)) return { status: 422, body: { schema_version: 1, error: 'invalid_items' } };
  if (items.length > BATCH_LIMIT)
    return { status: 422, body: { schema_version: 1, error: 'batch_too_large', limit: BATCH_LIMIT } };
  const dryRun = request.dry_run === true;
  const ctx = { db, workspaceId, actor, rules, now: now(), dryRun };
  const results = items.map((item, index) => ingestItem(ctx, isObject(item) ? item : {}, index));
  const summary = { created: 0, unchanged: 0, suppressed: 0, rejected: 0, v1_match: 0, v1_mismatch: 0 };
  for (const r of results) {
    summary[r.outcome] += 1;
    if (r.v1_comparison?.client) summary[r.v1_comparison.match ? 'v1_match' : 'v1_mismatch'] += 1;
  }
  return { status: 200, body: { schema_version: 1, dry_run: dryRun, workspace_id: workspaceId, summary, results } };
}

function ingestItem(ctx, item, index) {
  const { db, workspaceId, rules, dryRun } = ctx;
  const intake = isObject(item.intake) ? item.intake : {};

  // 1. Fail-closed contact guard: prohibited kinds, then the source kind.
  //    Field names and kinds only; values are never echoed.
  const prohibited = PROHIBITED_KINDS.filter((k) => str(intake[k]) !== '' || str(item[k]) !== '');
  if (prohibited.length > 0)
    return { index, lead_id: null, outcome: 'rejected', reason: 'prohibited_kind', refusal: { fields: prohibited } };
  const fields = ['public_email', 'contact_url'].filter((f) => str(intake[f]) !== '');
  if (fields.length > 0) {
    const kind = str(item.contact_source_kind);
    if (!kind) return { index, lead_id: null, outcome: 'rejected', reason: 'contact_source_missing', refusal: { fields } };
    if (kind === 'state_filing')
      return { index, lead_id: null, outcome: 'rejected', reason: 'state_filing_channel', refusal: { fields, source_kind: kind } };
    if (!ALLOWED_CONTACT_KINDS.has(kind))
      return { index, lead_id: null, outcome: 'rejected', reason: 'contact_source_not_allowed', refusal: { fields, source_kind: kind } };
  }

  // 2. Server-side normalize: the client cannot bypass the rules.
  const facts = rules.normalize(intake);
  if (!facts) return { index, lead_id: null, outcome: 'rejected', reason: 'normalize_null' };
  const leadId = facts.lead_id;

  // 3. Suppression by the provisional key, before any write.
  if (facts.do_not_contact === 'yes') {
    const existing = db.prepare("SELECT 1 FROM suppression WHERE workspace_id = ? AND lead_id = ? AND reason = 'intake_do_not_contact'")
      .get(workspaceId, leadId);
    if (!dryRun && !existing)
      db.prepare("INSERT INTO suppression (workspace_id, lead_id, reason, suppressed_at, suppressed_by, note) VALUES (?, ?, 'intake_do_not_contact', ?, ?, 'V1 Intake do_not_contact')")
        .run(workspaceId, leadId, ctx.now, ctx.actor);
    return { index, lead_id: leadId, outcome: 'suppressed', suppression: { action: existing ? 'already_present' : 'recorded', reason: 'intake_do_not_contact' } };
  }
  const suppressed = db.prepare('SELECT reason FROM suppression WHERE workspace_id = ? AND lead_id = ? ORDER BY rowid LIMIT 1')
    .get(workspaceId, leadId);
  if (suppressed)
    return { index, lead_id: leadId, outcome: 'suppressed', suppression: { action: 'already_present', reason: suppressed.reason } };

  // 4. Qualification comparison: re-derived, compared, never trusted.
  const qualified = rules.qualify(facts);
  const server = { score: qualified.score, offer: qualified.offer, status: qualified.status };
  const q = isObject(item.qualification) ? item.qualification : null;
  const client = q ? { score: q.score, offer: q.offer, status: q.status } : null;
  const comparison = { client, server, match: true };
  if (client) {
    const differs = ['score', 'offer', 'status'].filter((f) => String(client[f]) !== String(server[f]));
    if (differs.length > 0) {
      comparison.match = false;
      return { index, lead_id: leadId, outcome: 'rejected', reason: 'qualification_mismatch', differs, v1_comparison: comparison };
    }
  }

  // 5. Existing lead: ingestion never mutates it.
  const stored = db.prepare('SELECT * FROM lead WHERE workspace_id = ? AND lead_id = ?').get(workspaceId, leadId);
  if (stored) {
    const creation = db.prepare('SELECT reason FROM lead_lifecycle WHERE workspace_id = ? AND lead_id = ? AND from_state IS NULL')
      .get(workspaceId, leadId);
    const storedStatus = /status (\S+)$/.exec(creation?.reason ?? '')?.[1];
    const storedV1 = { score: stored.opportunity_score, offer: stored.offer, status: storedStatus };
    const differs = [
      ...FACT_FIELDS.filter((f) => stored[f] !== facts[f]),
      ...['score', 'offer', 'status'].filter((f) => String(storedV1[f]) !== String(qualified[f])),
    ];
    if (differs.length > 0)
      return { index, lead_id: leadId, outcome: 'rejected', reason: 'existing_lead_differs', differs, v1_comparison: comparison };
    return {
      index, lead_id: leadId, outcome: 'unchanged',
      lead: { state: stored.state, opportunity_score: stored.opportunity_score, offer: stored.offer, research_status: stored.research_status },
      v1_comparison: comparison,
    };
  }

  // 6/7. Create at needs_review; ingestion never promotes into review.
  const research = isObject(item.research) ? item.research : {};
  const researchStatus = str(research.status);
  if (!dryRun) createLead(ctx, facts, qualified, research);
  return {
    index, lead_id: leadId, outcome: 'created',
    lead: { state: 'needs_review', opportunity_score: qualified.score, offer: qualified.offer, research_status: researchStatus },
    v1_comparison: comparison,
  };
}

function createLead({ db, workspaceId, actor, now }, facts, qualified, research) {
  const leadId = facts.lead_id;
  const links = (Array.isArray(research.links) ? research.links : []).slice(0, MAX_LINKS);
  transaction(db, () => {
    // The store only admits a lead as discovered (lead store §2); the walk to
    // needs_review follows the seeded rules and is audited as one creation row.
    db.prepare(`INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, industry, source_url,
        operating_verified, website_status, website_url, public_email, contact_url, contact_verified,
        opportunity_score, segment, state, research_status, ai_note, offer, draft_subject, draft_body, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', ?, ?, ?, ?, ?, ?, ?)`).run(
      workspaceId, leadId, facts.business_name, facts.city, facts.registered_date, facts.industry, facts.source_url,
      facts.operating_verified, facts.website_status, facts.website_url, facts.public_email, facts.contact_url,
      facts.contact_verified, qualified.score, facts.website_status === 'existing' ? 'hold' : 'no_site',
      str(research.status), str(research.note).slice(0, 500), qualified.offer,
      qualified.draft_subject, qualified.draft_body, now, now);
    const step = db.prepare('UPDATE lead SET state = ? WHERE workspace_id = ? AND lead_id = ?');
    for (const state of ['intake', 'researched', 'needs_review']) step.run(state, workspaceId, leadId);

    const evidence = db.prepare(`INSERT OR IGNORE INTO lead_evidence
      (workspace_id, evidence_id, lead_id, kind, observed, source_url, observed_at, recorded_by, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const add = (kind, observed, sourceUrl = '', note = '') =>
      evidence.run(workspaceId, 'ev_' + digest(workspaceId, leadId, kind, observed, sourceUrl), leadId, kind, observed, sourceUrl, now, actor, note);
    add('registration_check', `registered_date ${facts.registered_date}; operating_verified ${facts.operating_verified}`, facts.source_url);
    add('website_check', `website_status ${facts.website_status}`, facts.website_url);
    // Verified channels only (contract §3.6): normalize already blanked unverified ones.
    if (facts.public_email || facts.contact_url)
      add('contact_channel', JSON.stringify({ public_email: facts.public_email, contact_url: facts.contact_url, contact_verified: facts.contact_verified }));
    for (const link of links) {
      const l = isObject(link) ? link : {};
      add('research_link', str(l.title).slice(0, 200) || '(untitled)', httpUrl(l.url), str(l.snippet).slice(0, 700));
    }

    db.prepare(`INSERT INTO lead_lifecycle (workspace_id, transition_id, lead_id, from_state, to_state, reason, actor, occurred_at)
      VALUES (?, ?, ?, NULL, 'needs_review', ?, ?, ?)`).run(
      workspaceId, 'tr_' + digest(workspaceId, leadId, 'created'), leadId,
      `v1 qualification: score ${qualified.score}, offer ${qualified.offer}, status ${qualified.status}`, actor, now);
  });
}
