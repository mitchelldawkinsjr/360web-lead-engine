// Funnel views dashboard slice (M5 workstream C).
//
// GET /funnel?cohort_from=&cohort_to= forwards the operator's window to the
// API's GET /v1/funnel with the admin bearer token and renders the returned
// projection verbatim. It never imports API code, never recomputes a count or
// ratio, never rounds a part-per-million and never invents a target: the API
// decides, this module renders. The route is read-only; it has no form, no
// checkout and no contact control.
//
// Wiring: stream G calls registerFunnelViews({ router, config }) once inside
// apps/dashboard/src/server.mjs. The server's HTTP Basic sign-in and CSP
// headers apply to the registered route like every other operator page.

import { esc, page } from '../leads/views.mjs';

export const FUNNEL_PATH = '/funnel';
const API_FUNNEL_PATH = '/v1/funnel';

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(html),
    ...SECURITY_HEADERS,
  });
  res.end(html);
}

// Deterministic comma grouping: the API's integer is shown as sent, never
// passed through an environment-dependent locale or a percentage conversion.
const group = (value) => {
  if (!Number.isInteger(value)) return '—';
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};
const text = (value) => (value === null || value === undefined ? '—' : esc(value));
const ppm = (value) => (value === null || value === undefined ? '—' : group(value));
const perLead = (row) => (row === null || row === undefined
  ? '—'
  : `${group(row.amount_micro_usd)} (+${group(row.remainder_micro_usd)} remainder)`);

function stageRows(funnel) {
  return Object.entries(funnel.stages).map(([stage, row]) => `<tr>
<td>${esc(stage)}</td>
<td>${group(row.lead_count)}</td>
<td>${group(row.entry_count)}</td>
<td>${ppm(row.of_denominator_ppm)}</td>
<td>${ppm(row.of_previous_ppm)}</td>
<td>${text(row.first_at_earliest)}</td>
<td>${text(row.first_at_latest)}</td>
<td>${row.step_ms_median === null ? '—' : group(row.step_ms_median)}</td>
</tr>`).join('\n');
}

function attributionRows(funnel) {
  return funnel.attribution.map((row) => `<tr>
<td>${esc(row.source_url)}</td>
<td>${group(row.denominator)}</td>
<td>${esc(Object.entries(row.stage_lead_counts).map(([stage, count]) => `${stage}=${count}`).join(', ') || '—')}</td>
<td>${group(row.paid_lead_count)}</td>
<td>${group(row.costs.discovery_micro_usd)}</td>
<td>${group(row.costs.generation_micro_usd)}</td>
<td>${group(row.costs.outreach_micro_usd)}</td>
<td>${perLead(row.costs.per_qualified_lead)}</td>
<td>${perLead(row.costs.per_generated_lead)}</td>
<td>${perLead(row.costs.per_paid_lead)}</td>
</tr>`).join('\n');
}

function leadRows(funnel) {
  return funnel.leads.map((lead) => {
    const stages = Object.entries(lead.stages)
      .map(([stage, at]) => `${stage} @ ${at}`).join('<br>');
    const paid = lead.paid === null
      ? '—'
      : `${lead.paid.order_count} order(s), ${esc(lead.paid.services.join(', '))} from ${esc(lead.paid.first_at)}`;
    return `<tr>
<td>${esc(lead.lead_id)}</td>
<td>${esc(lead.source_url)}</td>
<td>${stages}</td>
<td>${paid}</td>
</tr>`;
  }).join('\n');
}

function costsBlock(funnel) {
  const { costs } = funnel;
  return `<h2>Observed costs (micro USD)</h2>
<table><thead><tr><th>Discovery</th><th>Generation</th><th>Outreach</th><th>Total</th>
<th>Per qualified lead</th><th>Per generated lead</th><th>Per paid lead</th></tr></thead><tbody>
<tr><td>${group(costs.discovery_micro_usd)}</td><td>${group(costs.generation_micro_usd)}</td>
<td>${group(costs.outreach_micro_usd)}</td><td>${group(costs.total_micro_usd)}</td>
<td>${perLead(costs.per_qualified_lead)}</td><td>${perLead(costs.per_generated_lead)}</td>
<td>${perLead(costs.per_paid_lead)}</td></tr>
</tbody></table>`;
}

export function funnelView(funnel, notice = '') {
  const paid = funnel.parallel.paid_assistance;
  const services = Object.entries(paid.services).map(([kind, count]) => `${kind}=${count}`).join(', ') || '—';
  return page('Funnel', `
${notice ? `<p role="alert" class="flag">${esc(notice)}</p>` : ''}
<p>Workspace <code>${esc(funnel.workspace_id)}</code>, cohort
<code>${esc(funnel.cohort_from)}</code> to <code>${esc(funnel.cohort_to)}</code> (half-open).
Cohort denominator: <strong>${group(funnel.denominator)}</strong> discovered leads.
Every ratio below is the API's floored integer part-per-million of observed rows; no target or assumed ratio is computed here.</p>
<h2>Nine stages</h2>
<table><thead><tr><th>Stage</th><th>Leads</th><th>Entry roots</th><th>Of denominator (ppm)</th>
<th>Of previous (ppm)</th><th>First earliest</th><th>First latest</th><th>Median step (ms)</th></tr></thead>
<tbody>
${stageRows(funnel)}
</tbody></table>
<h2>Paid assistance (parallel branch)</h2>
<table><tbody>
<tr><th scope="row">paid_assistance leads</th><td>${group(paid.lead_count)}</td></tr>
<tr><th scope="row">paid_assistance orders (distinct order ids)</th><td>${group(paid.order_count)}</td></tr>
<tr><th scope="row">paid_assistance first / latest</th><td>${text(paid.first_at_earliest)} / ${text(paid.first_at_latest)}</td></tr>
<tr><th scope="row">paid_assistance services</th><td>${esc(services)}</td></tr>
<tr><th scope="row">free publications</th><td>${group(funnel.parallel.free_publications)}</td></tr>
<tr><th scope="row">paid without publication</th><td>${group(funnel.parallel.paid_without_publication)}</td></tr>
</tbody></table>
${costsBlock(funnel)}
<h2>Attribution by source</h2>
<table><thead><tr><th>Source</th><th>Denominator</th><th>Stage leads</th><th>Paid leads</th>
<th>Discovery (micro USD)</th><th>Generation (micro USD)</th><th>Outreach (micro USD)</th>
<th>Per qualified lead</th><th>Per generated lead</th><th>Per paid lead</th></tr></thead>
<tbody>
${attributionRows(funnel)}
</tbody></table>
<h2>Lead timelines</h2>
<p>Entry roots are deduplicated by their natural key; a lead is counted once per stage while regeneration roots still add cost. Event timestamps below are the first recorded instant for each stage.</p>
<table><thead><tr><th>Lead</th><th>Source</th><th>Stage timestamps</th><th>Paid assistance</th></tr></thead>
<tbody>
${leadRows(funnel)}
</tbody></table>`);
}

export function funnelNotice(message, status = 200) {
  return { status, html: page('Funnel', `<p role="alert" class="flag">${esc(message)}</p>`) };
}

export function createFunnelHandler({ config }) {
  return async (req, res, url) => {
    const cohortFrom = url.searchParams.get('cohort_from');
    const cohortTo = url.searchParams.get('cohort_to');
    if (!cohortFrom || !cohortTo) {
      sendHtml(res, 400, page('Funnel', '<p class="flag">A cohort_from and cohort_to window is required.</p>'));
      return;
    }
    const query = new URLSearchParams({ cohort_from: cohortFrom, cohort_to: cohortTo });
    try {
      const response = await fetch(new URL(`${API_FUNNEL_PATH}?${query}`, config.apiOrigin), {
        method: 'GET',
        headers: { authorization: `Bearer ${config.apiToken}` },
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (response.status !== 200) {
        const refusal = body && body.error ? body.error : 'unreadable_response';
        const { html } = funnelNotice(`API refused (${response.status}): ${refusal}`);
        sendHtml(res, 200, html);
        return;
      }
      if (!body || !body.funnel) {
        sendHtml(res, 502, page('Funnel', '<p class="flag">The API answered without a funnel projection.</p>'));
        return;
      }
      sendHtml(res, 200, funnelView(body.funnel));
    } catch {
      sendHtml(res, 502, page('Funnel', '<p class="flag">The API could not be reached.</p>'));
    }
  };
}

export function registerFunnelViews({ router, config }) {
  router.add('GET', FUNNEL_PATH, createFunnelHandler({ config }));
  return router;
}
