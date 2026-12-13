// Outreach and follow-up drafts over the live SQLite store (M3, fifth bullet;
// docs/contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md, schema_version 1).
//
// The frozen verdicts — suppression first, the one-live-draft guard, the
// accurate sender/subject, the business postal address, the opt-out line, the
// G4 re-read and the immutability check — live in
// src/outreach/outreach-rules.mjs and are imported here, never restated.
//
// Invariants this module keeps:
//
// - Every read and write is scoped by the token's workspace_id. The workspace
//   and the authenticated actor come from the bearer token, never the body.
// - The recipient is the lead's stored verified public channel. A body may not
//   supply a recipient, a verification judgment, suppression rows, live drafts,
//   a sender, a postal address or an approval.
// - Suppression and live drafts are re-read from the store at preparation;
//   suppression is re-read again at G4. A caller's empty arrays change nothing.
// - One draft per manual execution: a body naming two leads, or the same lead
//   twice, refuses `bulk_send_forbidden`; nothing is silently truncated.
// - Every draft snapshot is append-only. There is no edit path: approval adds
//   who/when to a new snapshot, supersession changes only liveness, and the
//   triggers in ./schema.mjs abort an UPDATE or DELETE outright.
// - There is no send path here. The module never calls Gmail, SMTP or any
//   provider; a human remains the only sender there is (ADR 0004).

import {
  LIVE_DRAFT_STATUSES,
  approveOutreachDraft,
  checkOutreachDraftRecord,
  checkPreparationBatch,
  prepareOutreachDraft,
  supersedeOutreachDraft,
} from '../../../../src/outreach/outreach-rules.mjs';
import { transaction } from '../store/db.mjs';
import { OUTREACH_DRAFT_TABLE, ensureOutreachSchema } from './schema.mjs';

// A refusal that conflicts with durable state answers 409; a bad or
// non-compliant request answers 422. Both carry the contract's frozen code
// under `error` (the acceptance suite accepts `error` or `refusal`).
const CONFLICT_REFUSALS = new Set([
  'suppressed_no_draft',
  'lead_already_drafted',
  'draft_not_prepared',
  'draft_not_live',
  'approved_draft_immutable',
]);

const refusal = (code, status) => ({
  status: status ?? (CONFLICT_REFUSALS.has(code) ? 409 : 422),
  body: { error: code },
});

const str = (value) => String(value ?? '').trim();

// The authenticated actor is the edge's own fact. A write with none is
// refused before anything is read or stored.
const actorOf = (ctx) => (typeof ctx?.actor === 'string' && ctx.actor.length > 0 ? ctx.actor : null);
const ACTOR_REQUIRED = { status: 403, body: { error: 'actor_required' } };

const parse = (row) => JSON.parse(row.record);

// V1 drafts only operating-verified, no-website leads that are not on hold or
// finished. needs_review is the store's ingestion entry state.
const ELIGIBLE_STATES = new Set(['needs_review', 'review', 'site_approved', 'outreach_ready', 'approved', 'sent', 'engaged']);
const eligible = (lead) => ELIGIBLE_STATES.has(lead.state)
  && lead.website_status === 'not_found_after_review'
  && !str(lead.website_url)
  && lead.operating_verified === 'yes';
// The contract's refusal vocabulary is frozen, so ineligibility reuses its
// "no draft for this lead" code and says why in `reason`.
const INELIGIBLE = { status: 409, body: { error: 'suppressed_no_draft', reason: 'lead_not_eligible' } };

export function createOutreachStore(db, { config = {} } = {}) {
  ensureOutreachSchema(db);

  const sender = config?.sender && typeof config.sender === 'object' ? config.sender : {};
  const senderBusiness = str(sender.business_name);
  const postalAddress = str(sender.postal_address);

  const leadInWorkspace = (workspaceId, leadId) => db
    .prepare('SELECT * FROM lead WHERE workspace_id = ? AND lead_id = ?')
    .get(workspaceId, leadId);

  const suppressionRows = (workspaceId, leadId) => db
    .prepare('SELECT workspace_id, lead_id, reason, suppressed_at, suppressed_by, note FROM suppression WHERE workspace_id = ? AND lead_id = ? ORDER BY suppressed_at, reason')
    .all(workspaceId, leadId);

  const latestForDraft = (workspaceId, draftId) => {
    const row = db.prepare(
      `SELECT * FROM ${OUTREACH_DRAFT_TABLE}
       WHERE workspace_id = ? AND draft_id = ?
       ORDER BY id DESC LIMIT 1`,
    ).get(workspaceId, draftId);
    return row ? parse(row) : null;
  };

  const latestForLead = (workspaceId, leadId) => db.prepare(
    `SELECT d.* FROM ${OUTREACH_DRAFT_TABLE} d
     WHERE d.workspace_id = ? AND d.lead_ref = ?
       AND d.id = (
         SELECT max(x.id) FROM ${OUTREACH_DRAFT_TABLE} x
         WHERE x.workspace_id = d.workspace_id AND x.draft_id = d.draft_id
       )
     ORDER BY d.id ASC`,
  ).all(workspaceId, leadId).map(parse);

  // At registration time the edge has no single workspace yet (one process
  // serves every token), so an omitted workspace lists the distinct ids
  // across all tenants; every handler still reads and writes only the
  // bearer token's workspace.
  const draftIds = (workspaceId) => (workspaceId
    ? db.prepare(`SELECT DISTINCT draft_id FROM ${OUTREACH_DRAFT_TABLE} WHERE workspace_id = ? ORDER BY draft_id`).all(workspaceId)
    : db.prepare(`SELECT DISTINCT draft_id FROM ${OUTREACH_DRAFT_TABLE} ORDER BY draft_id`).all())
    .map((row) => row.draft_id);

  const insertSnapshot = (workspaceId, actor, record, at) => {
    const verdict = checkOutreachDraftRecord(record);
    if (!verdict.ok) return verdict;
    db.prepare(
      `INSERT INTO ${OUTREACH_DRAFT_TABLE}
        (workspace_id, draft_id, lead_ref, status, status_at, record, actor)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(workspaceId, record.draft_id, record.lead_ref, record.status, at, JSON.stringify(record), actor);
    return { ok: true };
  };

  /**
   * Prepare at most one draft. The body may carry only the lead and the
   * draft's own content; everything else is read here, from the store and the
   * workspace's recorded sender. `dry_run: true` runs every verdict without a
   * Gmail draft id and stores nothing: the workflow's check before Gmail.
   */
  function prepare(ctx, body = {}) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const workspaceId = ctx.workspaceId;

    // §6 One draft per manual execution. A batch-shaped body is judged before
    // any lead is read; two leads (or one twice) refuse, never truncate.
    let leadId = str(body.lead_id);
    const batch = body.lead_ids ?? body.leads;
    if (batch !== undefined) {
      const verdict = checkPreparationBatch(batch);
      if (!verdict.ok) return refusal(verdict.refusal);
      leadId = str(batch[0]);
    }
    if (!leadId) return refusal('draft_record_malformed');

    // Suppression is keyed by the provisional lead key and survives before a
    // lead row exists (lead store §2). Read it fail-closed first, so an
    // opt-out refuses even when there is no lead to compose a draft from.
    const storedSuppression = suppressionRows(workspaceId, leadId);
    if (storedSuppression.length > 0) return refusal('suppressed_no_draft');

    const lead = leadInWorkspace(workspaceId, leadId);
    if (!lead) return { status: 404, body: { error: 'not_found' } };

    // The lead's stored human judgment and public channel — never the body.
    const contactVerified = lead.contact_verified === 'yes' && str(lead.public_email) !== '';
    const liveDrafts = latestForLead(workspaceId, leadId)
      .filter((draft) => LIVE_DRAFT_STATUSES.includes(draft.status));

    const verdict = prepareOutreachDraft({
      workspace_id: workspaceId,
      lead_ref: leadId,
      business_name: lead.business_name,
      draft_id: body.dry_run === true ? 'preflight' : body.draft_id,
      recipient_email: contactVerified ? lead.public_email : '',
      subject: body.subject,
      body: body.body,
      sender_business: senderBusiness,
      postal_address: postalAddress,
      contact_verified: contactVerified,
      suppression_rows: storedSuppression,
      live_drafts: liveDrafts,
      prepared_at: ctx.now(),
    });
    if (!verdict.ok) return refusal(verdict.refusal);
    if (!eligible(lead)) return INELIGIBLE;
    if (body.dry_run === true) {
      const { draft_id: _placeholder, ...draft } = verdict.draft;
      return { status: 200, body: { dry_run: true, draft } };
    }

    // The external draft id is the preservation anchor: it is recorded once
    // per workspace and never reused for another draft.
    const reused = db.prepare(
      `SELECT 1 AS one FROM ${OUTREACH_DRAFT_TABLE} WHERE workspace_id = ? AND draft_id = ? LIMIT 1`,
    ).get(workspaceId, verdict.draft.draft_id);
    if (reused) return refusal('draft_record_malformed');

    transaction(db, () => {
      insertSnapshot(workspaceId, actor, verdict.draft, verdict.draft.prepared_at);
    });
    return { status: 200, body: { draft: verdict.draft } };
  }

  /**
   * G4 — the outreach approval gate. Only a prepared draft approves, the
   * store's suppression rows are re-read at this last system look, and who
   * and when are recorded while nothing else changes.
   */
  function approve(ctx, draftId, body = {}) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const workspaceId = ctx.workspaceId;
    const id = str(draftId ?? body.draft_id);
    if (!id) return refusal('draft_record_malformed');

    const draft = latestForDraft(workspaceId, id);
    if (!draft) return { status: 404, body: { error: 'not_found' } };

    const verdict = approveOutreachDraft(draft, {
      suppression_rows: suppressionRows(workspaceId, draft.lead_ref),
      approved_at: ctx.now(),
      // The G4 record is the human's declaration; the authenticated actor is
      // kept beside it in the append-only row for the audit trail.
      approved_by: str(body.approved_by) || actor,
    });
    if (!verdict.ok) return refusal(verdict.refusal);
    const lead = leadInWorkspace(workspaceId, draft.lead_ref);
    if (!lead || !eligible(lead)) return INELIGIBLE;
    if (lead.contact_verified !== 'yes' || lead.public_email !== draft.recipient_email) {
      return refusal('recipient_channel_unverified');
    }

    transaction(db, () => {
      insertSnapshot(workspaceId, actor, verdict.draft, verdict.draft.approved_at);
    });
    return { status: 200, body: { draft: verdict.draft } };
  }

  /**
   * Supersession — the only way liveness ends, append-only, retaining every
   * word and the G4 record. A follow-up is then a new draft through prepare,
   * with suppression first again.
   */
  function supersede(ctx, draftId) {
    const actor = actorOf(ctx);
    if (!actor) return ACTOR_REQUIRED;
    const workspaceId = ctx.workspaceId;
    const id = str(draftId);
    if (!id) return refusal('draft_record_malformed');

    const draft = latestForDraft(workspaceId, id);
    if (!draft) return { status: 404, body: { error: 'not_found' } };

    const verdict = supersedeOutreachDraft(draft);
    if (!verdict.ok) return refusal(verdict.refusal);

    transaction(db, () => {
      insertSnapshot(workspaceId, actor, verdict.draft, ctx.now());
    });
    return { status: 200, body: { draft: verdict.draft } };
  }

  /**
   * GET /v1/outreach/drafts?lead_id= — one lead's current draft records,
   * oldest first. Another workspace's lead is not found, never read.
   */
  function readDrafts(ctx, params) {
    const leadId = str(params?.get?.('lead_id'));
    if (!leadId) return refusal('draft_record_malformed');
    if (!leadInWorkspace(ctx.workspaceId, leadId)) return { status: 404, body: { error: 'not_found' } };
    return { status: 200, body: { drafts: latestForLead(ctx.workspaceId, leadId) } };
  }

  return {
    prepare,
    approve,
    supersede,
    readDrafts,
    latestForDraft,
    latestForLead,
    draftIds,
    suppressionRows,
  };
}
