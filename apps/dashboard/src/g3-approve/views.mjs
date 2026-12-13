// Server-rendered G3 operator views (M2, sixth bullet).
//
// The dashboard never imports API code (.seos/bans.json:
// apps-talk-over-http). These views render only what the API's artifact
// routes return, and the decision forms relay the signed-in operator's
// judgment. There is deliberately no outreach, send, publish or contact
// action anywhere on these pages: G3 approves a site, G4 is a separate gate.
//
// `approval_state` is the API's derived state. A rejected or revoked version
// gets no approve control and no preview link, so rejected output cannot be
// nudged back toward contact from this surface.

import { esc, page } from '../leads/views.mjs';

export const PENDING_STATES = Object.freeze(['draft', 'qa_failed']);
export const OPEN_STATES = Object.freeze(['draft', 'qa_failed']);

const qaOf = (record) => record.qa ?? record.generation?.qa ?? {};
const stateOf = (record) => String(record.approval_state ?? 'unknown');
const hashOf = (record) => record.bundle_zip_sha256 ?? record.generation?.bundle_zip_sha256 ?? '';

const noticeHtml = (notice) => (notice
  ? `<p role="alert" class="flag">${esc(notice)}</p>`
  : '');

function nav() {
  return '<p><a href="/artifacts?queue=pending">G3 approvals</a> · <a href="/?queue=review">Lead queues</a></p>';
}

export function artifactQueueView(artifacts, notice = '') {
  const pending = artifacts.filter((record) => PENDING_STATES.includes(stateOf(record)));
  const rows = pending.map((record) => {
    const qa = qaOf(record);
    return `<tr>
<td><a href="/artifact?artifact_id=${encodeURIComponent(record.artifact_id)}">${esc(record.lead_ref)}</a></td>
<td>${esc(record.template_id)}</td>
<td>${esc(stateOf(record))}</td>
<td>${esc(qa.result ?? 'unknown')}</td>
<td>${esc(record.generated_at)}</td>
<td><code>${esc(hashOf(record))}</code></td>
</tr>`;
  }).join('\n');

  return page('G3 approvals', `
${nav()}
${noticeHtml(notice)}
<p>Approve, reject or regenerate generated site versions. A version is outreach-eligible only after a human approves it and its QA result is a pass.</p>
${pending.length
    ? `<table><thead><tr><th>Lead</th><th>Template</th><th>State</th><th>QA</th><th>Generated</th><th>Bundle SHA-256</th></tr></thead>
<tbody>${rows}</tbody></table>`
    : '<p>No versions are waiting for G3.</p>'}`);
}

function qaTable(qa) {
  const checks = Array.isArray(qa.checks) ? qa.checks : [];
  if (checks.length === 0) return '<p>No QA checks recorded.</p>';
  return `<table><thead><tr><th>Check</th><th>Result</th></tr></thead><tbody>
${checks.map((check) => `<tr><td>${esc(check.id)}</td><td>${esc(check.result)}</td></tr>`).join('\n')}
</tbody></table>`;
}

function decisionTable(decisions) {
  if (!Array.isArray(decisions) || decisions.length === 0) return '<p>No decisions recorded.</p>';
  return `<table><thead><tr><th>When</th><th>Decision</th><th>Reviewer</th><th>Reason</th><th>Authorized attempt</th></tr></thead><tbody>
${decisions.map((decision) => `<tr>
<td>${esc(decision.decided_at)}</td>
<td>${esc(decision.decision)}</td>
<td>${esc(decision.reviewer)}</td>
<td>${esc(decision.reason ?? '')}</td>
<td>${esc(decision.authorizes_attempt ?? '')}</td>
</tr>`).join('\n')}
</tbody></table>`;
}

function approveForm(record) {
  return `<form method="post" action="/artifact/decision">
<input type="hidden" name="artifact_id" value="${esc(record.artifact_id)}">
<input type="hidden" name="decision" value="approve">
<input type="hidden" name="bundle_zip_sha256" value="${esc(hashOf(record))}">
<label>Approval note (optional)<textarea name="reason"></textarea></label>
<button type="submit">Approve this version</button>
</form>`;
}

function rejectForm(record) {
  return `<form method="post" action="/artifact/decision">
<input type="hidden" name="artifact_id" value="${esc(record.artifact_id)}">
<input type="hidden" name="decision" value="reject">
<label>Reason (required)<textarea name="reason" required></textarea></label>
<button type="submit">Reject this version</button>
</form>`;
}

function regenerateForm(record) {
  return `<form method="post" action="/artifact/decision">
<input type="hidden" name="artifact_id" value="${esc(record.artifact_id)}">
<input type="hidden" name="decision" value="regenerate">
<label>Reason (required)<textarea name="reason" required></textarea></label>
<button type="submit">Regenerate</button>
</form>`;
}

export function artifactView(record, notice = '') {
  const state = stateOf(record);
  const qa = qaOf(record);
  const decisions = Array.isArray(record.decisions) ? record.decisions : [];
  const open = OPEN_STATES.includes(state);
  const canApprove = open && qa.result === 'pass';
  const canReject = open;
  const canRegenerate = open || state === 'approved';
  const canPreview = state === 'draft' || state === 'approved';

  const preview = canPreview
    ? `<p><a href="/artifact/preview?artifact_id=${encodeURIComponent(record.artifact_id)}&amp;path=index.html">preview</a></p>`
    : '<p>Preview unavailable for a decided version.</p>';

  return page(`G3 review — ${record.lead_ref}`, `
${nav()}
${noticeHtml(notice)}
<p><a href="/artifacts?queue=pending">Back to the G3 queue</a></p>
<table><tbody>
<tr><th scope="row">Lead</th><td>${esc(record.lead_ref)}</td></tr>
<tr><th scope="row">Artifact</th><td><code>${esc(record.artifact_id)}</code></td></tr>
<tr><th scope="row">Template</th><td>${esc(record.template_id)} ${esc(record.template_version)}</td></tr>
<tr><th scope="row">Lineage ordinal</th><td>${esc(record.lineage_ordinal)}</td></tr>
<tr><th scope="row">State</th><td>${esc(state)}</td></tr>
<tr><th scope="row">QA result</th><td>${esc(qa.result ?? 'unknown')}</td></tr>
<tr><th scope="row">Outreach eligible</th><td>${record.outreach_eligible === true ? 'yes' : 'no'}</td></tr>
<tr><th scope="row">Bundle SHA-256</th><td><code>${esc(hashOf(record))}</code></td></tr>
</tbody></table>
<h2>Preview</h2>
${preview}
<h2>QA evidence</h2>
${qaTable(qa)}
<h2>Approve</h2>
${canApprove ? approveForm(record) : '<p>Approval is unavailable: only an open version with a QA pass can be approved.</p>'}
<h2>Reject</h2>
${canReject ? rejectForm(record) : '<p>This version is already decided; rejection is closed.</p>'}
<h2>Regenerate</h2>
${canRegenerate ? regenerateForm(record) : '<p>Regeneration is unavailable in this state.</p>'}
<h2>Decision log</h2>
${decisionTable(decisions)}`);
}

export { stateOf, qaOf, hashOf };
export default { artifactQueueView, artifactView };
