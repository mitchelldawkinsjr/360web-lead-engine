// Server-rendered operator views over the API's lead routes. Plain HTML with
// no client script: the UI framework is still open (ADR 0006), so nothing
// here commits to one. Every value is escaped before it reaches the page.

const QUEUES = ['needs_review', 'review', 'hold', 'follow_up'];

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const leadHref = (leadId) => `/lead?lead_id=${encodeURIComponent(leadId)}`;

export function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — 360Web Lead Engine</title>
<style>
body{font:15px/1.45 system-ui,sans-serif;margin:0 auto;max-width:72rem;padding:1rem;color:#1b1f24}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.35rem .5rem;border-bottom:1px solid #d0d7de;vertical-align:top}
nav a{margin-right:1rem}.flag{color:#a40e26;font-weight:600}form{margin:.75rem 0}textarea{width:100%;min-height:3rem}
</style>
</head>
<body>
<nav aria-label="Queues">${QUEUES.map((q) => `<a href="/?queue=${q}">${q}</a>`).join('')}</nav>
<main>
<h1>${esc(title)}</h1>
${body}
</main>
</body>
</html>`;
}

export function queueView(queue, leads) {
  const rows = leads.map((l) => `<tr>
<td><a href="${esc(leadHref(l.lead_id))}">${esc(l.business_name)}</a></td><td>${esc(l.city)}</td><td>${esc(l.industry)}</td>
<td>${esc(l.opportunity_score)}</td><td>${esc(l.segment)}</td><td>${esc(l.website_status)}</td>
<td>${l.suppression_reasons.length ? `<span class="flag">suppressed: ${esc(l.suppression_reasons.join(', '))}</span>` : ''}</td>
<td>${esc(l.updated_at)}</td></tr>`).join('\n');
  return page(`Queue: ${queue}`, leads.length
    ? `<table><thead><tr><th>Business</th><th>City</th><th>Industry</th><th>Opportunity score</th><th>Segment</th><th>Website</th><th>Suppression</th><th>Updated</th></tr></thead>
<tbody>${rows}</tbody></table>`
    : '<p>No leads in this queue.</p>');
}

export function leadView({ lead, evidence, timeline, suppression, allowed_next_transitions: next }, notice = '') {
  const id = esc(lead.lead_id);
  const facts = ['lead_id', 'state', 'segment', 'opportunity_score', 'engagement_score', 'city', 'registered_date', 'industry',
    'source_url', 'operating_verified', 'website_status', 'website_url', 'public_email', 'contact_url', 'contact_verified',
    'research_status', 'ai_note', 'offer'];
  return page(lead.business_name, `
${notice ? `<p role="alert" class="flag">${esc(notice)}</p>` : ''}
${suppression.length ? `<p class="flag">Do not contact: ${esc(suppression.map((s) => s.reason).join(', '))}</p>` : ''}
<table><tbody>${facts.map((f) => `<tr><th scope="row">${f}</th><td>${esc(lead[f] ?? 'null')}</td></tr>`).join('')}</tbody></table>
<h2>Qualify</h2>
${next.length ? `<form method="post" action="/lead/transition">
<input type="hidden" name="lead_id" value="${id}">
<label>Move to <select name="to_state">${next.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label>
<label>Reason (your recorded judgment)<textarea name="reason" required></textarea></label>
<button>Apply</button></form>` : '<p>Terminal state: no transitions.</p>'}
<h2>Suppress</h2>
<form method="post" action="/lead/suppress">
<input type="hidden" name="lead_id" value="${id}">
<label>Reason <select name="reason"><option>reply_opt_out</option><option>complaint</option><option>owner_objection</option><option>intake_do_not_contact</option><option>other</option></select></label>
<label>Note (required for other)<textarea name="note"></textarea></label>
<button>Record suppression</button></form>
<h2>Timeline</h2>
<table><thead><tr><th>When</th><th>From</th><th>To</th><th>Actor</th><th>Reason</th></tr></thead><tbody>
${timeline.map((t) => `<tr><td>${esc(t.occurred_at)}</td><td>${esc(t.from_state ?? '(created)')}</td><td>${esc(t.to_state)}</td><td>${esc(t.actor)}</td><td>${esc(t.reason)}</td></tr>`).join('')}
</tbody></table>
<h2>Evidence</h2>
<table><thead><tr><th>Observed</th><th>Kind</th><th>What</th><th>Source</th><th>Note</th></tr></thead><tbody>
${evidence.map((e) => `<tr><td>${esc(e.observed_at)}</td><td>${esc(e.kind)}</td><td>${esc(e.observed)}</td><td>${esc(e.source_url)}</td><td>${esc(e.note)}</td></tr>`).join('')}
</tbody></table>
<h2>Suppression rows</h2>
${suppression.length ? `<ul>${suppression.map((s) => `<li>${esc(s.reason)} — ${esc(s.suppressed_at)} by ${esc(s.suppressed_by)} ${esc(s.note)}</li>`).join('')}</ul>` : '<p>None.</p>'}`);
}

export { QUEUES };
