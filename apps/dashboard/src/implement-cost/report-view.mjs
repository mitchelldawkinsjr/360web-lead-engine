// Cost and revenue report view (M5 reporting workstream D).
//
// The dashboard reads the API over HTTP (`.seos/bans.json`:
// apps-talk-over-http) and renders the API's own unit-economics rollup. It
// never imports API code, never recomputes a ratio and never turns a
// part-per-million or permyriad into an invented percentage: every number
// below is printed exactly as the API sent it.
//
// Every observed line says "observed"; the estimates block says "estimate";
// contribution margin says "mixed" and names the estimated component the API
// disclosed. Intent is never money, and this view offers no payment control.

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const int = (value) => (Number.isInteger(value) ? value.toLocaleString('en-US') : (value === null ? '—' : esc(value)));
const money = (value) => `${int(value)} µUSD`;

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

function sendHtml(res, status, html) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(html), ...SECURITY_HEADERS });
  res.end(html);
}

function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:2rem;color:#1f2933;background:#fff}
h1{font-size:1.4rem} h2{font-size:1.1rem;margin-top:1.75rem}
table{border-collapse:collapse;margin:.5rem 0 1rem} th,td{border:1px solid #cbd2d9;padding:.35rem .7rem;text-align:left}
th{background:#f5f7fa} .note{max-width:46rem;color:#52606d} .flag{border-left:4px solid #b44d12;padding:.5rem .75rem;background:#fff4e5}
.basis{font-weight:600} caption{text-align:left;font-weight:600;padding-bottom:.25rem}
</style>
</head>
<body>
${body}
</body>
</html>`;
}

function row(label, value) {
  return `<tr><th scope="row">${esc(label)}</th><td>${value}</td></tr>`;
}

export function economicsView(report) {
  if (!report || typeof report !== 'object') {
    return page('Cost and revenue report', '<h1>Cost and revenue report</h1><p class="flag">The API sent no report.</p>');
  }
  const period = report.period ?? {};
  const window = `${esc(period.from ?? 'start')} to ${esc(period.to ?? 'end')}`;
  const generation = report.generation ?? {};
  const outreach = report.outreach ?? {};
  const support = report.support ?? {};
  const revenue = report.revenue ?? {};
  const recurring = report.recurring_attachment ?? {};
  const estimates = report.estimates ?? {};
  const supportEstimate = estimates.support_cost_micro_usd ?? {};
  const outreachEstimate = estimates.outreach_cost_micro_usd ?? {};
  const margin = report.contribution_margin ?? {};

  return page('Cost and revenue report', `
<h1>Cost and revenue report</h1>
<p class="note">Workspace <code>${esc(report.workspace_id)}</code> · ${window}. Money is integer micro-USD (µUSD). Every line below carries the basis the API computed it from.</p>

<h2>Observed costs</h2>
<table>
<caption><span class="basis">Observed</span> spend, summed from records</caption>
<tbody>
${row('Generation attempts', int(generation.attempts))}
${row('Generation cost', money(generation.cost_micro_usd))}
${row('Outreach entries', int(outreach.entries))}
${row('Outreach corrections', int(outreach.corrections))}
${row('Outreach messages', int(outreach.messages))}
${row('Outreach cost', money(outreach.cost_micro_usd))}
${row('Support entries', int(support.entries))}
${row('Support corrections', int(support.corrections))}
${row('Support minutes', int(support.minutes))}
</tbody>
</table>

<h2>Revenue</h2>
<table>
<caption><span class="basis">Observed</span> money only — a settled paid order is the only source</caption>
<tbody>
${row('Paid orders', int(revenue.paid_orders))}
${row('Gross revenue', money(revenue.gross_micro_usd))}
${row('Refund count', int(revenue.refund_count))}
${row('Refunds', money(revenue.refunds_micro_usd))}
${row('Net revenue', money(revenue.net_micro_usd))}
</tbody>
</table>

<h2>Recurring attachment</h2>
<table>
<caption><span class="basis">Observed</span> agreements attached to paid orders</caption>
<tbody>
${row('Attached agreements', int(recurring.attached))}
${row('Attached orders', int(recurring.attached_orders))}
${row('Attached prior orders', int(recurring.attached_prior_orders))}
${row('Paid orders', int(recurring.paid_orders))}
${row('Attachment rate (per 10,000)', int(recurring.attachment_rate_permyriad))}
</tbody>
</table>

<h2>Estimates</h2>
<table>
<caption><span class="basis">Estimate</span> — the declared assumption set applied to observed quantities</caption>
<tbody>
${row('Assumption set', esc(estimates.assumptions_version))}
${row('Declared at', esc(estimates.declared_at))}
${row('Support minutes priced', int(supportEstimate.minutes))}
${row('Support rate (µUSD per minute)', int(supportEstimate.rate_micro_usd_per_minute))}
${row('Support cost estimate', money(supportEstimate.amount_micro_usd))}
${row('Outreach messages priced', int(outreachEstimate.messages))}
${row('Outreach rate (µUSD per message)', int(outreachEstimate.rate_micro_usd_per_message))}
${row('Outreach cost estimate', money(outreachEstimate.amount_micro_usd))}
</tbody>
</table>
<p class="note">Estimates are reported separately and never enter an observed line. The support-cost estimate is disclosed inside the margin, not hidden.</p>

<h2>Contribution margin</h2>
<table>
<caption><span class="basis">Mixed</span> — net observed revenue less observed costs and the disclosed support-cost estimate</caption>
<tbody>
${row('Net revenue', money(margin.net_revenue_micro_usd))}
${row('Generation cost', money(margin.generation_cost_micro_usd))}
${row('Outreach cost', money(margin.outreach_cost_micro_usd))}
${row('Support cost', money(margin.support_cost_micro_usd))}
${row('Direct costs', money(margin.direct_costs_micro_usd))}
${row('Margin', money(margin.margin_micro_usd))}
${row('Margin share (%)', int(margin.margin_share_pct))}
${row('Basis', esc(margin.basis))}
${row('Estimated components', esc((margin.estimated_components ?? []).join(', ')))}
</tbody>
</table>

<h2>Intent</h2>
<p class="note">A service request or a consultation is intent, not money. This report has no intent line because intent is never counted as revenue; only a paid order settlement reaches the revenue totals above.</p>
`);
}

/**
 * The route the wiring stream mounts. `api` is the dashboard's existing
 * authenticated API call helper (method, path) -> { status, body }, so the
 * route uses the same bearer token and error rendering as every other view.
 */
export function createEconomicsRoute(api) {
  return async (_req, res, url) => {
    const query = new URLSearchParams();
    for (const key of ['period_from', 'period_to', 'assumptions_version']) {
      const value = url.searchParams.get(key);
      if (value !== null) query.set(key, value);
    }
    const suffix = query.toString() ? `?${query.toString()}` : '';
    const result = await api('GET', `/v1/reports/economics${suffix}`);
    if (result.status !== 200) {
      const code = result.body?.error ?? 'report_unavailable';
      sendHtml(res, result.status === 404 ? 404 : 502, page('Cost and revenue report', `
<h1>Cost and revenue report</h1>
<p class="flag">The API refused this report: ${esc(code)}. Nothing was recomputed or widened.</p>`));
      return;
    }
    sendHtml(res, 200, economicsView(result.body.report));
  };
}

export default { economicsView, createEconomicsRoute };
