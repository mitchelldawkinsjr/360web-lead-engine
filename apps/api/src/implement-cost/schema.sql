-- Reporting ledger for the M5 cost and revenue report (workstream D).
--
-- The funnel contract (docs/contracts/FUNNEL-METRICS.md §4) assigns the
-- cost ledger to the cost-reporting workstream, and the orders contract
-- (docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §5) keeps actual money
-- on the payment-transaction record alone. The tables here are the reporting
-- workstream's own append-only facts: they never mutate an order, a payment
-- status or a claim. Every amount carries a basis so an estimate can never be
-- read as an observation.
--
-- The shared migrations/ directory is owned by the platform stream, so this
-- DDL lives beside the module and is applied idempotently by ensureSchema().

CREATE TABLE IF NOT EXISTS reporting_cost_observation (
  workspace_id TEXT NOT NULL,
  observation_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('generation', 'outreach', 'support')),
  basis TEXT NOT NULL CHECK (basis IN ('observed', 'estimated')),
  amount_micro_usd INTEGER NOT NULL CHECK (amount_micro_usd >= 0),
  support_minutes INTEGER CHECK (support_minutes IS NULL OR support_minutes >= 0),
  observed_at TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  lead_ref TEXT,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, observation_id)
);

CREATE TABLE IF NOT EXISTS reporting_revenue_fact (
  workspace_id TEXT NOT NULL,
  revenue_id TEXT NOT NULL,
  order_ref TEXT NOT NULL,
  transaction_ref TEXT NOT NULL,
  service TEXT NOT NULL CHECK (service IN ('guided', 'done_for_you')),
  amount_usd INTEGER NOT NULL CHECK (amount_usd > 0),
  paid_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, revenue_id),
  UNIQUE (workspace_id, transaction_ref)
);

CREATE TABLE IF NOT EXISTS reporting_refund_fact (
  workspace_id TEXT NOT NULL,
  refund_id TEXT NOT NULL,
  revenue_id TEXT NOT NULL,
  amount_usd INTEGER NOT NULL CHECK (amount_usd > 0),
  refunded_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, refund_id),
  FOREIGN KEY (workspace_id, revenue_id)
    REFERENCES reporting_revenue_fact (workspace_id, revenue_id)
);

CREATE TABLE IF NOT EXISTS reporting_recurring_attachment (
  workspace_id TEXT NOT NULL,
  attachment_id TEXT NOT NULL,
  order_ref TEXT NOT NULL,
  service TEXT NOT NULL CHECK (service IN ('guided', 'done_for_you')),
  monthly_amount_usd INTEGER NOT NULL CHECK (monthly_amount_usd > 0),
  effective_from TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, attachment_id)
);

CREATE INDEX IF NOT EXISTS reporting_cost_observation_window
  ON reporting_cost_observation (workspace_id, observed_at);
CREATE INDEX IF NOT EXISTS reporting_revenue_fact_window
  ON reporting_revenue_fact (workspace_id, paid_at);
CREATE INDEX IF NOT EXISTS reporting_refund_fact_window
  ON reporting_refund_fact (workspace_id, refunded_at);
