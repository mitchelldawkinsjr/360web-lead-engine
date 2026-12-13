// Cost and revenue report view (M5 reporting workstream D).
//
// The dashboard reads the API over HTTP (`.seos/bans.json`:
// apps-talk-over-http) and renders the API's own report. It never imports API
// code, never recomputes a ratio and never turns a part-per-million into a
// percentage: every number below is printed exactly as the API sent it.
//
// Every amount is labelled observed or estimate. Contribution margin is shown
// with its own "observed" label because the API computes it from observed
// facts only; the estimate block stays beside it, never inside it.

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const int = (value) => (Number.isInteger(value) ? value.toLocaleString('en-US') : esc(value));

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

function costRow(label, observed, estimate, suffix = '') {
  return `<tr><th scope="row">${esc(label)}</th><td>${int(observed)}${suffix}</td><td>${int(estimate)}${suffix}</td></tr>`;
}

export function economicsView(report) {
  if (!report || typeof report !== 'object') {
    return page('Cost and revenue report', '<h1>Cost and revenue report</h1><p class="flag">The API sent no report.</p>');
  }
  const observed = report.costs?.observed ?? {};
  const estimated = report.costs?.estimated ?? {};
  const margin = report.contribution_margin ?? {};
  const period = report.period ?? {};
  const window = period.from || period.to
    ? `${esc(period.from ?? 'start')} to ${esc(period.to ?? 'end')}`
    : 'all recorded instants';

  return page('Cost and revenue report', `
<h1>Cost and revenue report</h1>
<p class="note">Workspace <code>${esc(report.workspace_id)}</code> · ${window}. Costs are whole micro-USD; revenue and refunds are whole USD.</p>

<h2>Costs</h2>
<table>
<caption>Observed spend beside the separately labelled estimate</caption>
<thead><tr><th scope="col">Measure</th><th scope="col">Observed</th><th scope="col">Estimate</th></tr></thead>
<tbody>
${costRow('Generation', observed.generation_micro_usd, estimated.generation_micro_usd, ' µUSD')}
${costRow('Outreach', observed.outreach_micro_usd, estimated.outreach_micro_usd, ' µUSD')}
${costRow('Support time', observed.support_minutes, estimated.support_minutes, ' min')}
${costRow('Support cost', observed.support_micro_usd, estimated.support_micro_usd, ' µUSD')}
${costRow('Total', observed.total_micro_usd, estimated.total_micro_usd, ' µUSD')}
</tbody>
</table>
<p class="note">Estimates are reported separately and never enter contribution margin.</p>

<h2>Revenue</h2>
<table>
<caption><span class="basis">Observed</span> money only — a paid transaction is the only source</caption>
<tbody>
<tr><th scope="row">Gross revenue</th><td>${int(report.revenue?.gross_usd)} USD</td></tr>
<tr><th scope="row">Paid orders</th><td>${int(report.revenue?.paid_orders)}</td></tr>
<tr><th scope="row">Refunds</th><td>${int(report.revenue?.refunds_usd)} USD</td></tr>
<tr><th scope="row">Net revenue</th><td>${int(report.revenue?.net_usd)} USD</td></tr>
</tbody>
</table>

<h2>Recurring attachment</h2>
<table>
<caption><span class="basis">Observed</span> recurring revenue on paid orders</caption>
<tbody>
<tr><th scope="row">Attached orders</th><td>${int(report.recurring?.attached_orders)}</td></tr>
<tr><th scope="row">Active monthly amount</th><td>${int(report.recurring?.active_monthly_usd)} USD</td></tr>
</tbody>
</table>

<h2>Contribution margin</h2>
<table>
<caption><span class="basis">Observed</span> only — net revenue less observed variable cost</caption>
<tbody>
<tr><th scope="row">Gross revenue</th><td>${int(margin.gross_revenue_usd)} USD</td></tr>
<tr><th scope="row">Refunds</th><td>${int(margin.refunds_usd)} USD</td></tr>
<tr><th scope="row">Net revenue</th><td>${int(margin.net_revenue_usd)} USD</td></tr>
<tr><th scope="row">Variable cost</th><td>${int(margin.variable_costs_micro_usd)} µUSD</td></tr>
<tr><th scope="row">Margin</th><td>${int(margin.margin_micro_usd)} µUSD</td></tr>
<tr><th scope="row">Margin parts per million of gross revenue</th><td>${int(margin.margin_per_gross_revenue_ppm)}</td></tr>
</tbody>
</table>

<h2>Intent</h2>
<p class="note">A service request or a consultation is intent, not money: intent is never counted as revenue (counted here: ${int(report.intent?.counted_usd)} USD).</p>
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
    for (const key of ['period_from', 'period_to']) {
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
