// Follow-up priority queue — the operator's dashboard surface for qualifying
// engagement (M3 workstream D).
//
// The API owns the priority order, the engagement score and suppression
// exclusion; this view asks the API for the queue and renders the answer. It
// never imports API code (.seos/bans.json: apps-talk-over-http) and never
// invents a lead: an empty answer stays empty.
//
// Wiring: stream G registers this route with
// `registerFollowUpQueueRoutes({ add, api })` inside apps/dashboard/src/server.mjs,
// next to the existing queue route, and links it from the queue navigation.

import { esc, page } from '../leads/views.mjs';

export const FOLLOW_UP_QUEUE = 'follow_up';
export const FOLLOW_UP_PATH = '/follow-up';
export const FOLLOW_UP_API_PATH = `/v1/leads?state=${FOLLOW_UP_QUEUE}&page_size=200`;

const tierOf = (lead) => lead.follow_up_tier ?? 'none';
const scoreOf = (lead) => lead.engagement_score ?? 0;

/** One server-rendered follow-up table; no client script, every value escaped. */
export function followUpQueueView(leads) {
  const rows = leads.map((lead) => `<tr>
<td><a href="/lead?lead_id=${encodeURIComponent(lead.lead_id)}">${esc(lead.business_name)}</a></td>
<td>${esc(lead.city)}</td>
<td>${esc(lead.industry)}</td>
<td>${esc(tierOf(lead))}</td>
<td>${esc(scoreOf(lead))}</td>
<td>${esc(lead.state)}</td>
<td>${esc(lead.updated_at)}</td>
<td>${Array.isArray(lead.suppression_reasons) && lead.suppression_reasons.length
    ? `<span class="flag">suppressed: ${esc(lead.suppression_reasons.join(', '))}</span>` : ''}</td>
</tr>`).join('\n');
  return page('Follow-up queue', leads.length
    ? `<table><thead><tr><th>Business</th><th>City</th><th>Industry</th><th>Follow-up tier</th><th>Engagement score</th><th>State</th><th>Updated</th><th>Suppression</th></tr></thead>
<tbody>${rows}</tbody></table>`
    : '<p>No leads in this queue.</p>');
}

/**
 * Register the queue route. `api(method, path)` is the dashboard's own HTTP
 * client over its configured API origin with the admin bearer token; the
 * workspace and the ordering come from the API, never from the query string.
 */
export function registerFollowUpQueueRoutes({ add, api } = {}) {
  if (typeof add !== 'function' || typeof api !== 'function') {
    throw new Error('registerFollowUpQueueRoutes needs the dashboard edge: add, api');
  }
  add('GET', FOLLOW_UP_PATH, async (_req, res) => {
    const result = await api('GET', FOLLOW_UP_API_PATH);
    if (result.status !== 200) {
      const status = result.status === 404 ? 404 : 502;
      res.writeHead(status, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        'x-content-type-options': 'nosniff',
      });
      res.end(page('Error', `<p class="flag">API answered ${esc(result.status)}: ${esc(result.body?.error)}</p>`));
      return;
    }
    const html = followUpQueueView(result.body.leads ?? []);
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': Buffer.byteLength(html),
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'x-content-type-options': 'nosniff',
    });
    res.end(html);
  });
}
