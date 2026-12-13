import { randomUUID } from 'node:crypto';
import { PRIORITY_TIERS } from '../../../../src/notifications/notification-rules.mjs';
import { transaction } from '../store/db.mjs';

// Operator reads and actions over the lead store (lead store contract §2,
// §4, §5). Every query is scoped by workspace_id. No action here performs an
// external call or leads to a send.

export const STATES = ['discovered', 'intake', 'researched', 'needs_review', 'review', 'hold', 'site_approved',
  'outreach_ready', 'approved', 'sent', 'engaged', 'claim', 'launched', 'converted', 'declined', 'service',
  'closed', 'opted_out', 'suppressed'];
export const SUPPRESSION_REASONS = ['intake_do_not_contact', 'reply_opt_out', 'complaint', 'owner_objection', 'other'];
const MAX_PAGE_SIZE = 200;
const str = (v) => String(v ?? '').trim();
const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

// The engagement read model is the M3 additive change reserved by the lead
// query contract §1. `engagement` is the preview activity slice's read seam
// ({ storedEvents, score, tier }); the owner of that slice injects it from the
// server, so this module never imports a feature slice's runtime.
const engagementView = (engagement, workspaceId, leadId) => {
  if (!engagement || typeof engagement.storedEvents !== 'function') return null;
  const events = engagement.storedEvents(workspaceId, leadId);
  return {
    events,
    score: typeof engagement.score === 'function' ? engagement.score(events) : 0,
    tier: typeof engagement.tier === 'function' ? engagement.tier(events) : 'none',
  };
};

const LEAD_ROW = `SELECT workspace_id, lead_id, business_name, city, industry, state, segment, website_status,
      opportunity_score, operating_verified, contact_verified, updated_at,
      (SELECT json_group_array(reason) FROM suppression s WHERE s.workspace_id = lead.workspace_id AND s.lead_id = lead.lead_id) AS suppression_reasons
    FROM lead WHERE workspace_id = ?`;

// The follow-up queue is ordered by the notification contract's frozen tier
// order, never gated: suppression excludes a row, a raw-visit-only lead has
// tier `none` and is excluded, and every value is read-time derived.
function listFollowUpLeads(db, workspaceId, page, pageSize, engagement) {
  const rows = db.prepare(`${LEAD_ROW} ORDER BY updated_at DESC, lead_id ASC`).all(workspaceId);
  const tierRank = (tier) => {
    const index = PRIORITY_TIERS.indexOf(tier);
    return index === -1 ? PRIORITY_TIERS.length : index;
  };
  const leads = rows
    .map((row) => {
      const suppressionReasons = JSON.parse(row.suppression_reasons);
      const view = engagementView(engagement, workspaceId, row.lead_id);
      return {
        ...row,
        engagement_score: view?.score ?? 0,
        follow_up_tier: suppressionReasons.length ? 'none' : (view?.tier ?? 'none'),
        suppression_reasons: suppressionReasons,
      };
    })
    .filter((lead) => lead.suppression_reasons.length === 0 && lead.follow_up_tier !== 'none')
    .sort((a, b) => tierRank(a.follow_up_tier) - tierRank(b.follow_up_tier)
      || b.engagement_score - a.engagement_score
      || String(b.updated_at).localeCompare(String(a.updated_at))
      || String(a.lead_id).localeCompare(String(b.lead_id)));
  return { status: 200, body: { page, page_size: pageSize, leads: leads.slice((page - 1) * pageSize, page * pageSize) } };
}

// shortcut: state filter + paging only; the full search/filter/queue/batch
// surface waits for LEAD-QUERY-AND-OPERATOR-VIEWS.md to pass G1.
export function listLeads(db, workspaceId, params, engagement = null) {
  const state = params.get('state');
  if (state && state !== 'follow_up' && !STATES.includes(state)) return fail(422, 'invalid_state');
  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('page_size') ?? 50);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE)
    return fail(422, 'invalid_page');
  if (state === 'follow_up' && engagement) return listFollowUpLeads(db, workspaceId, page, pageSize, engagement);
  const rows = db.prepare(`${LEAD_ROW} AND (? IS NULL OR state = ?)
    ORDER BY opportunity_score DESC, updated_at DESC, lead_id ASC LIMIT ? OFFSET ?`)
    .all(workspaceId, state, state, pageSize, (page - 1) * pageSize);
  const leads = rows.map((r) => ({ ...r, engagement_score: null, suppression_reasons: JSON.parse(r.suppression_reasons) }));
  return { status: 200, body: { page, page_size: pageSize, leads } };
}

export function getLead(db, workspaceId, leadId, engagement = null) {
  const lead = db.prepare('SELECT * FROM lead WHERE workspace_id = ? AND lead_id = ?').get(workspaceId, leadId);
  if (!lead) return fail(404, 'not_found');
  const args = [workspaceId, leadId];
  const suppression = db.prepare('SELECT reason, suppressed_at, suppressed_by, note FROM suppression WHERE workspace_id = ? AND lead_id = ? ORDER BY suppressed_at').all(...args);
  const view = engagementView(engagement, workspaceId, leadId);
  const payloadLead = { ...lead, engagement_score: null };
  if (view) {
    // The slot stays null until there is activity; that preserves the
    // contract's reserved null for a lead no event has touched while the M3
    // additive read exposes the derived value once one has.
    if (view.events.length > 0) payloadLead.engagement_score = view.score;
    payloadLead.follow_up_tier = suppression.length ? 'none' : view.tier;
  }
  return {
    status: 200,
    body: {
      lead: payloadLead,
      evidence: db.prepare('SELECT evidence_id, kind, observed, source_url, observed_at, recorded_by, note FROM lead_evidence WHERE workspace_id = ? AND lead_id = ? ORDER BY observed_at DESC, evidence_id').all(...args),
      timeline: db.prepare('SELECT transition_id, from_state, to_state, reason, actor, occurred_at FROM lead_lifecycle WHERE workspace_id = ? AND lead_id = ? ORDER BY occurred_at ASC, transition_id ASC').all(...args),
      suppression,
      allowed_next_transitions: allowedNext(db, workspaceId, lead.state),
    },
  };
}

function allowedNext(db, workspaceId, state) {
  return db.prepare('SELECT to_state FROM lead_lifecycle_rule WHERE workspace_id = ? AND from_state = ? ORDER BY to_state')
    .all(workspaceId, state).map((r) => r.to_state);
}

// Manual qualification: the rule is re-asserted first so the operator sees
// the rule error, not a trigger failure; the state UPDATE and its audit row
// land in one transaction (lead store §4).
export function transitionLead(db, { workspaceId, actor, now }, body) {
  const leadId = str(body.lead_id);
  const toState = str(body.to_state);
  const reason = str(body.reason);
  if (!reason) return fail(422, 'reason_required');
  if (!STATES.includes(toState)) return fail(422, 'invalid_state');
  const lead = db.prepare('SELECT state FROM lead WHERE workspace_id = ? AND lead_id = ?').get(workspaceId, leadId);
  if (!lead) return fail(404, 'not_found');
  if (!allowedNext(db, workspaceId, lead.state).includes(toState))
    return fail(409, 'transition_not_allowed', { from_state: lead.state, to_state: toState });
  const at = now();
  const transitionId = randomUUID();
  transaction(db, () => {
    db.prepare('UPDATE lead SET state = ?, updated_at = ? WHERE workspace_id = ? AND lead_id = ?').run(toState, at, workspaceId, leadId);
    db.prepare('INSERT INTO lead_lifecycle (workspace_id, transition_id, lead_id, from_state, to_state, reason, actor, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(workspaceId, transitionId, leadId, lead.state, toState, reason, actor, at);
  });
  return { status: 200, body: { lead_id: leadId, from_state: lead.state, to_state: toState, transition_id: transitionId } };
}

// Suppression is insert-once and keyed by the provisional key, so it applies
// even before a lead row exists (lead store §2, §5).
export function addSuppression(db, { workspaceId, actor, now }, body) {
  const leadId = str(body.lead_id);
  const reason = str(body.reason);
  const note = str(body.note);
  if (!/^mi:.*:.*$/s.test(leadId)) return fail(422, 'invalid_lead_id');
  if (!SUPPRESSION_REASONS.includes(reason)) return fail(422, 'invalid_reason');
  if (reason === 'other' && !note) return fail(422, 'note_required');
  const { changes } = db.prepare('INSERT OR IGNORE INTO suppression (workspace_id, lead_id, reason, suppressed_at, suppressed_by, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(workspaceId, leadId, reason, now(), actor, note);
  return { status: 200, body: { lead_id: leadId, reason, action: changes ? 'recorded' : 'already_present' } };
}
