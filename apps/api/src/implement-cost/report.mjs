// Cost and revenue report (M5 reporting workstream D).
//
// Pure projection from the reporting ledger's own append-only facts to one
// workspace report. The milestone's reporting bullet names the measures:
// generation and outreach costs, support time, revenue, refunds, recurring
// attachment and contribution margin — always labelled estimate vs observed.
//
// The two governing contracts say what those measures may and may not do:
//
// - FUNNEL-METRICS.md §4: the cost ledger belongs to this workstream; an
//   estimate never divides or joins an observed total. The report therefore
//   keeps observed and estimated costs in separate, labelled blocks and
//   computes contribution margin from observed facts only.
// - SERVICE-ORDERS-AND-PAID-TRACKING.md §5: actual money lives on the
//   payment transaction. Revenue here is only ever an observed fact bound to
//   a transaction reference; an intent (a service request or a consultation)
//   has no path into revenue at all.
//
// Integers only. Costs are micro-USD because generation records already are
// (FUNNEL-METRICS.md §4); revenue and refunds are whole USD because the
// orders contract's prices are whole USD. A margin is micro-USD; its ratio is
// a floored integer part-per-million of observed gross revenue, never a
// rounded percentage and never an assumed conversion.

export const REPORT_RULES_VERSION = 1;
export const COST_SCOPES = ['generation', 'outreach', 'support'];
export const BASIS_VALUES = ['observed', 'estimated'];

const ZERO_COSTS = () => ({
  generation_micro_usd: 0,
  outreach_micro_usd: 0,
  support_micro_usd: 0,
  support_minutes: 0,
  total_micro_usd: 0,
});

const inWindow = (instant, from, to) => {
  const at = Date.parse(instant);
  if (from !== null && at < Date.parse(from)) return false;
  if (to !== null && at >= Date.parse(to)) return false;
  return true;
};

const distinct = (values) => new Set(values).size;

function addCost(block, row) {
  block[`${row.scope}_micro_usd`] += row.amount_micro_usd;
  block.total_micro_usd += row.amount_micro_usd;
  if (row.scope === 'support') block.support_minutes += row.support_minutes ?? 0;
}

/**
 * Project one workspace's report.
 *
 * `costRows`, `revenueRows`, `refundRows` and `recurringRows` are the rows the
 * store read for this workspace; the window is `[period_from, period_to)` and
 * either bound may be null for "unbounded". Nothing is fetched, rounded or
 * inferred: every number below is a sum of stored facts.
 */
export function buildEconomicsReport({
  workspaceId,
  periodFrom = null,
  periodTo = null,
  costRows = [],
  revenueRows = [],
  refundRows = [],
  recurringRows = [],
}) {
  const costs = { observed: ZERO_COSTS(), estimated: ZERO_COSTS() };
  for (const row of costRows) {
    if (!inWindow(row.observed_at, periodFrom, periodTo)) continue;
    const block = costs[row.basis];
    if (!block) continue; // a basis outside the closed pair is never read
    addCost(block, row);
  }

  const revenueInWindow = revenueRows.filter((row) => inWindow(row.paid_at, periodFrom, periodTo));
  const revenueById = new Map(revenueInWindow.map((row) => [row.revenue_id, row]));
  const refundsInWindow = refundRows
    .filter((row) => inWindow(row.refunded_at, periodFrom, periodTo))
    // A refund only counts against revenue this report actually shows; a
    // refund for an out-of-window purchase is that window's business.
    .filter((row) => revenueById.has(row.revenue_id));

  const grossUsd = revenueInWindow.reduce((sum, row) => sum + row.amount_usd, 0);
  const refundsUsd = refundsInWindow.reduce((sum, row) => sum + row.amount_usd, 0);
  const netUsd = grossUsd - refundsUsd;

  const recurringInWindow = recurringRows.filter((row) => inWindow(row.effective_from, periodFrom, periodTo));
  const activeRecurring = recurringInWindow.filter((row) => row.status !== 'cancelled');
  const activeMonthlyUsd = activeRecurring.reduce((sum, row) => sum + row.monthly_amount_usd, 0);

  const marginMicroUsd = netUsd * 1_000_000 - costs.observed.total_micro_usd;
  const marginPerGrossPpm = grossUsd === 0 ? null : Math.floor(marginMicroUsd / grossUsd);

  return {
    rules_version: REPORT_RULES_VERSION,
    workspace_id: workspaceId,
    period: { from: periodFrom, to: periodTo },
    labels: {
      observed: 'observed',
      estimated: 'estimate',
      margin_basis: 'observed only; estimates are reported separately and never enter the margin',
    },
    costs: {
      observed: costs.observed,
      estimated: costs.estimated,
      estimate_excluded_from_margin: true,
    },
    revenue: {
      basis: 'observed',
      gross_usd: grossUsd,
      paid_orders: distinct(revenueInWindow.map((row) => row.order_ref)),
      refunds_usd: refundsUsd,
      net_usd: netUsd,
    },
    refunds: {
      basis: 'observed',
      count: refundsInWindow.length,
      total_usd: refundsUsd,
    },
    recurring: {
      basis: 'observed',
      attached_orders: distinct(activeRecurring.map((row) => row.order_ref)),
      active_monthly_usd: activeMonthlyUsd,
    },
    contribution_margin: {
      basis: 'observed',
      gross_revenue_usd: grossUsd,
      refunds_usd: refundsUsd,
      net_revenue_usd: netUsd,
      variable_costs_micro_usd: costs.observed.total_micro_usd,
      margin_micro_usd: marginMicroUsd,
      margin_per_gross_revenue_ppm: marginPerGrossPpm,
      estimate_excluded: true,
    },
    intent: {
      // The intent family (service requests, consultations) is never revenue.
      // No input to this report can add an intent to the money totals.
      counted_as_revenue: false,
      counted_usd: 0,
    },
  };
}

export default { REPORT_RULES_VERSION, COST_SCOPES, BASIS_VALUES, buildEconomicsReport };
