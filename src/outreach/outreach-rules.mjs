// Executable rules for docs/contracts/OUTREACH-DRAFTS-AND-COMPLIANCE.md
// (schema_version: 1). The fifth M3 bullet: preserve manually approved
// Gmail drafts and suppression on every outreach/follow-up — accurate
// sender and subject, a valid business postal address, the opt-out line,
// and applicable compliance — with no automated bulk send in the MVP:
// one draft per manual execution, prepared by the system, approved by a
// human at G4, sent manually by a human.
//
// Pure and offline by design: no imports at all — no filesystem, no
// network, no clock, no crypto. The draft id is the external Gmail
// draft id, recorded never computed (V1 wrote it back after the
// create), and this module has no send path in its frozen export
// surface. tests/outreach-check.mjs imports this same module and
// asserts that surface, so the contract cannot drift from its
// enforcement — the role src/notifications/notification-rules.mjs
// plays for the fourth M3 bullet.
//
// Layering: the public contact and lead store contracts own the
// suppression rows re-read here — never edited, never bypassed; the
// notifications contract owns follow-up eligibility (a qualifying
// offer may enter this path; this module adds no second eligibility);
// the generation approval contract owns G3 site approval; the preview
// links contract owns link issuance and revocation (a body may carry
// the prospect's own link as text; it fails safe under that contract's
// resolution); the outreach lifecycle owns G4's human approval and the
// manual send this module never touches.

export const OUTREACH_RULES_VERSION = 1;

// §1 The draft statuses: prepared → approved (G4) → superseded. There
// is no 'sent' status — sending is a human act outside the system,
// recorded on the lead lifecycle, never a state a draft may claim.
export const DRAFT_STATUSES = ['prepared', 'approved', 'superseded'];

// §3 Liveness: while a prepared or approved draft is live, the lead
// refuses re-drafting — V1's no-draft_id guard. Supersession is the
// only way liveness ends, and it is append-only.
export const LIVE_DRAFT_STATUSES = ['prepared', 'approved'];

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'draft_record_malformed', 'draft_record_overprivileged',
  'suppressed_no_draft', 'lead_already_drafted',
  'recipient_channel_unverified', 'sender_inaccurate', 'sender_deceptive',
  'subject_deceptive', 'subject_inaccurate', 'postal_address_invalid',
  'opt_out_missing', 'draft_not_prepared', 'draft_not_live',
  'approved_draft_immutable', 'bulk_send_forbidden'
];

// §1 The record allowlist: the outreach draft is the message itself —
// one verified public channel, the wording G4 reads, the sender's own
// identity, and the G4 record. Anything else (a second channel, a
// preview token as a structured field, scoring internals, operator
// session data) is refused by absence of membership, not by a
// denylist that could forget a field.
export const DRAFT_RECORD_FIELDS = [
  'schema_version', 'kind', 'draft_id', 'workspace_id', 'lead_ref',
  'recipient_email', 'subject', 'body', 'sender_business', 'status',
  'prepared_at', 'approved_at', 'approved_by'
];

// §5 The preserved V1 compliance markers: the postal-address
// placeholder an unfilled template carried (V1 refuses to draft a
// body that still contains it), and the opt-out line every body must
// carry.
export const POSTAL_PLACEHOLDER = '[INSERT VALID BUSINESS POSTAL ADDRESS]';
export const OPT_OUT_MARKER = 'unsubscribe';

// §5 A subject may never fake a reply thread.
export const DECEPTIVE_SUBJECT_PREFIXES = ['re:', 'fwd:', 'fw:'];

// §2 The V1 channel syntax check, preserved verbatim.
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

// The V1 name normalization (norm), reused so a sender that merely
// re-cases or re-punctuates the recipient's business name cannot
// slip the impersonation check.
const normalizeName = (value) => String(value ?? '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Deterministic comparison for the preservation check.
const stableStringify = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return JSON.stringify(value);
  }
  const sorted = {};
  for (const key of Object.keys(value).sort()) sorted[key] = value[key];
  return JSON.stringify(sorted);
};

// Any suppression row for the key — matched by the provisional key,
// never by lead state, and never editable from here.
const isSuppressed = (rows, workspaceId, leadRef) =>
  (Array.isArray(rows) ? rows : []).some((row) => row && typeof row === 'object'
    && row.workspace_id === workspaceId && row.lead_id === leadRef);

// §1 A draft record is exactly the allowlist, whole and consistent:
// the G4 record (approved_at / approved_by) exists exactly when the
// draft is approved, and is retained — never edited — through
// supersession. A draft that claims to be 'sent' refuses by
// vocabulary: sending is a human act outside the system.
export function checkOutreachDraftRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return { ok: false, refusal: 'draft_record_malformed' };
  }
  if (record.schema_version !== 1 || record.kind !== 'outreach-draft-record') {
    return { ok: false, refusal: 'draft_record_malformed' };
  }
  for (const field of ['draft_id', 'workspace_id', 'lead_ref',
    'recipient_email', 'subject', 'body', 'sender_business']) {
    if (!isNonEmptyString(record[field])) {
      return { ok: false, refusal: 'draft_record_malformed' };
    }
  }
  if (!isoInstant(record.prepared_at)) {
    return { ok: false, refusal: 'draft_record_malformed' };
  }
  if (!DRAFT_STATUSES.includes(record.status)) {
    return { ok: false, refusal: 'draft_record_malformed' };
  }
  // The allowlist is the whole of it — the teeth are membership.
  for (const field of Object.keys(record)) {
    if (!DRAFT_RECORD_FIELDS.includes(field)) {
      return { ok: false, refusal: 'draft_record_overprivileged' };
    }
  }
  for (const field of DRAFT_RECORD_FIELDS) {
    if (field === 'approved_at' || field === 'approved_by') continue;
    if (!(field in record)) return { ok: false, refusal: 'draft_record_malformed' };
  }
  if (record.status === 'approved') {
    if (!isoInstant(record.approved_at) || !isNonEmptyString(record.approved_by)) {
      return { ok: false, refusal: 'draft_record_malformed' };
    }
  } else if (record.status === 'prepared') {
    if ('approved_at' in record || 'approved_by' in record) {
      return { ok: false, refusal: 'draft_record_malformed' };
    }
  } else if (record.status === 'superseded') {
    // A superseded record retains its G4 record iff it was approved —
    // the pair is all or nothing, and valid when present.
    if (('approved_at' in record) !== ('approved_by' in record)) {
      return { ok: false, refusal: 'draft_record_malformed' };
    }
    if ('approved_at' in record
      && (!isoInstant(record.approved_at) || !isNonEmptyString(record.approved_by))) {
      return { ok: false, refusal: 'draft_record_malformed' };
    }
  }
  return { ok: true };
}

// §2 Preparation: the ordered verdict table — the first verdict wins.
// Suppression is read fail-closed before the one-draft guard and
// every compliance judgment: opt-out blocks outreach whatever else is
// true, first message or follow-up. The one-live-draft guard is V1's
// no-draft_id rule; the channel, sender, subject, postal and opt-out
// teeth are §5. A prepared record carries no G4 record — approval is
// a human act recorded at G4, never a preparation output.
export function prepareOutreachDraft(request = {}) {
  const {
    workspace_id, lead_ref, business_name, draft_id, recipient_email,
    subject, body, sender_business, postal_address, contact_verified,
    suppression_rows, live_drafts, prepared_at
  } = request;
  // 1. Shape: the request names one workspace, one lead, the lead's
  //    verified business name, the external draft id, the channel,
  //    the wording and a replay-stable preparation instant.
  for (const field of [workspace_id, lead_ref, business_name, draft_id,
    recipient_email, subject, body]) {
    if (!isNonEmptyString(field)) return { ok: false, refusal: 'draft_record_malformed' };
  }
  if (!isoInstant(prepared_at)) return { ok: false, refusal: 'draft_record_malformed' };
  // 2. Suppression first, fail-closed: any row for the key refuses
  //    before the one-draft guard or any compliance judgment runs.
  if (isSuppressed(suppression_rows, workspace_id, lead_ref)) {
    return { ok: false, refusal: 'suppressed_no_draft' };
  }
  // 3. The one-live-draft guard: a lead with a live (prepared or
  //    approved) draft is never re-drafted. Fail-closed on shape: a
  //    live row blocks even if it is otherwise malformed — never risk
  //    two live drafts.
  for (const draft of Array.isArray(live_drafts) ? live_drafts : []) {
    if (draft && typeof draft === 'object'
      && draft.workspace_id === workspace_id && draft.lead_ref === lead_ref
      && LIVE_DRAFT_STATUSES.includes(draft.status)) {
      return { ok: false, refusal: 'lead_already_drafted' };
    }
  }
  // 4. The channel is a verified public channel — the human judgment
  //    plus the V1 syntax. (V1's example.* refusal stays in the V1
  //    layer where it shipped; the check asserts the workflow file
  //    still carries it.)
  if (contact_verified !== true || !EMAIL_PATTERN.test(recipient_email)) {
    return { ok: false, refusal: 'recipient_channel_unverified' };
  }
  // 5. Accurate sender: the sender's own business identity exists and
  //    never impersonates the recipient's business.
  if (!isNonEmptyString(sender_business)) {
    return { ok: false, refusal: 'sender_inaccurate' };
  }
  if (normalizeName(sender_business) === normalizeName(business_name)) {
    return { ok: false, refusal: 'sender_deceptive' };
  }
  // 6. Accurate subject: no fake reply threading, and it names the
  //    recipient's own verified business.
  const loweredSubject = subject.trim().toLowerCase();
  if (DECEPTIVE_SUBJECT_PREFIXES.some((prefix) => loweredSubject.startsWith(prefix))) {
    return { ok: false, refusal: 'subject_deceptive' };
  }
  if (!subject.includes(business_name)) {
    return { ok: false, refusal: 'subject_inaccurate' };
  }
  // 7. Valid business postal address: the workspace's recorded sender
  //    address, carried verbatim in every body. The V1 placeholder
  //    refuses — an unfilled template never drafts.
  if (!isNonEmptyString(postal_address)
    || body.includes(POSTAL_PLACEHOLDER)
    || !body.includes(postal_address)) {
    return { ok: false, refusal: 'postal_address_invalid' };
  }
  // 8. Opt-out: every body carries the unsubscribe line.
  if (!body.toLowerCase().includes(OPT_OUT_MARKER)) {
    return { ok: false, refusal: 'opt_out_missing' };
  }
  return {
    ok: true,
    draft: {
      schema_version: 1,
      kind: 'outreach-draft-record',
      draft_id,
      workspace_id,
      lead_ref,
      recipient_email,
      subject,
      body,
      sender_business,
      status: 'prepared',
      prepared_at
    }
  };
}

// §4 G4 — the outreach approval gate. A human reads recipient,
// subject, body, sender and suppression; the system re-reads the
// store so a row that appeared after preparation refuses here, at
// the last system look before the human sends. Approval records who
// and when; it changes nothing else — an agent may prepare this
// evidence, never the approval itself.
export function approveOutreachDraft(draft, { suppression_rows, approved_at, approved_by } = {}) {
  const verdict = checkOutreachDraftRecord(draft);
  if (!verdict.ok) return { ok: false, refusal: verdict.refusal };
  if (draft.status !== 'prepared') {
    return { ok: false, refusal: 'draft_not_prepared' };
  }
  if (isSuppressed(suppression_rows, draft.workspace_id, draft.lead_ref)) {
    return { ok: false, refusal: 'suppressed_no_draft' };
  }
  if (!isoInstant(approved_at) || !isNonEmptyString(approved_by)) {
    return { ok: false, refusal: 'draft_record_malformed' };
  }
  return {
    ok: true,
    draft: { ...draft, status: 'approved', approved_at, approved_by }
  };
}

// §3 Supersession: the only way a live draft stops being live, and it
// is append-only — the record persists, still addressable, its G4
// record retained. The follow-up path opens through here and through
// nothing else: a follow-up draft is a new draft that enters
// preparation with every check re-run, suppression first.
export function supersedeOutreachDraft(draft) {
  const verdict = checkOutreachDraftRecord(draft);
  if (!verdict.ok) return { ok: false, refusal: verdict.refusal };
  if (draft.status === 'superseded') {
    return { ok: false, refusal: 'draft_not_live' };
  }
  return { ok: true, draft: { ...draft, status: 'superseded' } };
}

// §3 Preservation: the words the human approved are the words that
// exist. Any difference — wording, recipient, sender, or the G4
// record itself — is a different draft, which must supersede this one
// and enter its own gates. There is no edit path.
export function checkApprovedDraftPreserved(approved, candidate) {
  const verdict = checkOutreachDraftRecord(approved);
  if (!verdict.ok) return { ok: false, refusal: verdict.refusal };
  if (approved.status !== 'approved') {
    return { ok: false, refusal: 'draft_record_malformed' };
  }
  const candidateVerdict = checkOutreachDraftRecord(candidate);
  if (!candidateVerdict.ok) return { ok: false, refusal: candidateVerdict.refusal };
  if (stableStringify(approved) !== stableStringify(candidate)) {
    return { ok: false, refusal: 'approved_draft_immutable' };
  }
  return { ok: true };
}

// §6 No automated bulk send in the MVP: a manual execution prepares
// one draft, for one lead, once. A request naming two leads — or the
// same lead twice — refuses; nothing is silently truncated.
export function checkPreparationBatch(leads) {
  if (!Array.isArray(leads) || leads.length === 0) {
    return { ok: false, refusal: 'draft_record_malformed' };
  }
  for (const lead of leads) {
    if (!isNonEmptyString(lead)) return { ok: false, refusal: 'draft_record_malformed' };
  }
  if (leads.length > 1) {
    return { ok: false, refusal: 'bulk_send_forbidden' };
  }
  return { ok: true };
}
