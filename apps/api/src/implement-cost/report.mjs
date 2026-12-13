// Cost and revenue report (M5 reporting workstream D).
//
// The seven measures and the estimate/observed separation are frozen by
// docs/contracts/UNIT-ECONOMICS.md and implemented by the pure rules in
// src/economics/unit-economics-rules.mjs. This module is the small adapter
// between what the store persists and that contract:
//
// - a paid order is projected onto the contract's own
//   `paid-order-settlement-record` (the orders module owns the order; this
//   module only reads its paid snapshot);
// - the report is the contract's `rollupEconomics` verdict, never a second
//   arithmetic. Revenue is observed money only; the margin is `mixed` and
//   names its estimated support-cost component.
//
// Nothing here fetches, sends, charges, publishes or assumes a conversion
// rate. Every figure is an integer and every line carries its basis.

import {
  UNIT_ECONOMICS_RULES_VERSION,
  rollupEconomics,
} from '../../../../src/economics/unit-economics-rules.mjs';

export const REPORT_RULES_VERSION = UNIT_ECONOMICS_RULES_VERSION;
export const SETTLEMENT_KIND = 'paid-order-settlement-record';
export const MICRO_USD_PER_USD = 1_000_000;

/**
 * Project the orders module's paid snapshot onto the reporting contract's
 * settlement record. An unpaid, pending, free or zero-amount order projects
 * nothing: only a settled, paid, positive amount is revenue.
 *
 * `order` is the latest `service_order` snapshot (its own record, already
 * validated by the orders module). Never a request body.
 */
export function projectSettlement(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) return null;
  if (order.payment_status !== 'paid') return null;
  if (typeof order.paid_at !== 'string' || order.paid_at === '') return null;
  if (!Number.isSafeInteger(order.accepted_price_usd) || order.accepted_price_usd < 1) return null;
  const amountMicroUsd = order.accepted_price_usd * MICRO_USD_PER_USD;
  if (!Number.isSafeInteger(amountMicroUsd)) return null;
  return {
    kind: SETTLEMENT_KIND,
    order_id: order.order_id,
    workspace_id: order.workspace_id,
    claim_ref: order.claim_ref,
    service: order.service,
    amount_micro_usd: amountMicroUsd,
    status: 'settled',
    settled_at: order.paid_at,
  };
}

/**
 * The contract's rollup. Kept as one seam so the store and its tests read
 * the same function the offline check rehearses.
 */
export function buildEconomicsReport(input) {
  return rollupEconomics(input);
}

export default {
  REPORT_RULES_VERSION,
  SETTLEMENT_KIND,
  MICRO_USD_PER_USD,
  projectSettlement,
  buildEconomicsReport,
};
