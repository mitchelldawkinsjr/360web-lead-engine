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
// finished. needs_review is the store's ingestion entry state. A stored
// lifecycle state is a human judgment: it refuses whether or not the sheet
// says otherwise.
const ELIGIBLE_STATES = new Set(['needs_review', 'review', 'site_approved', 'outreach_ready', 'approved', 'sent', 'engaged']);
const stateEligible = (lead) => ELIGIBLE_STATES.has(lead.state);
// The V1 eligibility facts: no website found after review, and operation
// confirmed. They are read from the store when it holds the lead, and from
// the sheet on a dry-run preflight only (see `sheetFacts`).
const factsEligible = (facts) => str(facts.website_status) === 'not_found_after_review'
  && str(facts.website_url) === ''
  && str(facts.operating_verified) === 'yes';
const eligible = (lead) => stateEligible(lead) && factsEligible(lead);

// The Sheets bridge (ingestion contract §5/§6): until a reviewed cutover the
// Leads sheet is the human's record of verification, and `02-research` writes
// to the sheet rather than to the store. A dry-run preflight may therefore
// carry the sheet's own verified facts, and they are judged by the same rules
// the store's facts are. They never authorize a stored draft: the recording
// call still needs the lead in the store.
const sheetFacts = (body) => {
  const sheet = body?.sheet;
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return null;
  return {
    business_name: str(sheet.business_name),
    recipient_email: str(sheet.recipient_email),
    contact_verified: str(sheet.contact_verified) === 'yes',
    operating_verified: str(sheet.operating_verified),
    website_status: str(sheet.website_status),
    website_url: str(sheet.website_url),
  };
};

// The contract's refusal vocabulary is frozen, so ineligibility reuses its
// "no draft for this lead" code and says why in `reason`.
const INELIGIBLE = { status: 409, body: { error: 'suppressed_no_draft', reason: 'lead_not_eligible' } };
// A lead this store has never seen answers distinctly from the scaffold's own
// 404 for an unknown path: the workflow may keep drafting from a verified
// sheet row, but a missing route must never read as a missing lead.
const NOT_IN_STORE = { status: 404, body: { error: 'lead_not_in_store' } };
// G3 keeps rejected output un-contactable (generation approval §4; this
// contract's §1: "a draft presupposes a G3-approved artifact"). A lead the
// generation pipeline has produced versions for may be drafted only while one
// of them is outreach-eligible; a lead with no version keeps the V1 path.
const NO_ELIGIBLE_ARTIFACT = { status: 409, body: { error: 'suppressed_no_draft', reason: 'no_outreach_eligible_artifact' } };

// `artifactEligibility(workspaceId, leadRef)` is the G3 service's derived
// view: `{ versions, eligible }` counts. It is injected by the server; with
// none (a store without the generation pipeline) no lead has versions.
// A gate that throws or answers malformed refuses — fail closed.
const artifactGateRefuses = (gate, workspaceId, leadRef) => {
  if (typeof gate !== 'function') return false;
  let view;
  try {
    view = gate(workspaceId, leadRef);
  } catch {
    return true;
  }
  if (!view || !Number.isInteger(view.versions) || !Number.isInteger(view.eligible)) return true;
  return view.versions > 0 && view.eligible < 1;
};

export function createOutreachStore(db, { config = {}, artifactEligibility } = {}) {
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
   * Gmail draft id and stores nothing: the workflow's check before Gmail. A
   * dry run may carry the V1 sheet's own verified facts when the store cannot
   * confirm them; that bridged clearance never stores a draft.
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
    const liveDrafts = latestForLead(workspaceId, leadId)
      .filter((draft) => LIVE_DRAFT_STATUSES.includes(draft.status));
    const dryRun = body.dry_run === true;

    // A state the store holds is a lifecycle judgment and never bridged.
    if (lead && !stateEligible(lead)) return INELIGIBLE;
    // Rejected (or otherwise ineligible) output refuses before any verdict
    // or write, dry run included.
    if (artifactGateRefuses(artifactEligibility, workspaceId, leadId)) return NO_ELIGIBLE_ARTIFACT;

    // The facts the draft is judged on. The store's own record decides while
    // it holds a verified lead; otherwise a dry run may use the sheet's, and
    // anything else refuses exactly as before.
    const sheet = dryRun ? sheetFacts(body) : null;
    const storeConfirms = lead
      && lead.contact_verified === 'yes'
      && str(lead.public_email) !== ''
      && factsEligible(lead);
    let source;
    if (storeConfirms) {
      source = {
        business_name: lead.business_name,
        recipient_email: lead.public_email,
        contact_verified: true,
        operating_verified: lead.operating_verified,
        website_status: lead.website_status,
        website_url: lead.website_url,
        bridged: false,
      };
    } else if (sheet) {
      source = { ...sheet, bridged: true };
    } else if (lead) {
      source = {
        business_name: lead.business_name,
        recipient_email: lead.public_email,
        contact_verified: lead.contact_verified === 'yes',
        operating_verified: lead.operating_verified,
        website_status: lead.website_status,
        website_url: lead.website_url,
        bridged: false,
      };
    } else {
      return NOT_IN_STORE;
    }

    const verdict = prepareOutreachDraft({
      workspace_id: workspaceId,
      lead_ref: leadId,
      business_name: source.business_name,
      draft_id: dryRun ? 'preflight' : body.draft_id,
      recipient_email: source.contact_verified ? source.recipient_email : '',
      subject: body.subject,
      body: body.body,
      sender_business: senderBusiness,
      postal_address: postalAddress,
      contact_verified: source.contact_verified,
      suppression_rows: storedSuppression,
      live_drafts: liveDrafts,
      prepared_at: ctx.now(),
    });
    if (!verdict.ok) return refusal(verdict.refusal);
    if (!factsEligible(source)) return INELIGIBLE;
    if (dryRun) {
      const { draft_id: _placeholder, ...draft } = verdict.draft;
      return { status: 200, body: { dry_run: true, bridge: source.bridged, storable: !source.bridged, draft } };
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
    // A version rejected or revoked after preparation closes G4 as well.
    if (artifactGateRefuses(artifactEligibility, workspaceId, draft.lead_ref)) return NO_ELIGIBLE_ARTIFACT;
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
