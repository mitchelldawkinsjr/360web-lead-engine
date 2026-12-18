-- Reporting persistence for the M5 unit-economics rollup (workstream D).
--
-- The rollup's verdicts are the frozen rules in
-- src/economics/unit-economics-rules.mjs (docs/contracts/UNIT-ECONOMICS.md).
-- This file is the storage the rules leave to the platform: every family is
-- workspace-scoped and append-only, and a row is the contract's own record
-- verbatim. Nothing here mutates an order, a payment, a claim or a site;
-- settlements are read from the orders module's own `service_order` table,
-- never re-recorded here.
--
-- The shared migrations/ directory belongs to the platform stream, so this
-- DDL lives beside the module and is applied idempotently by
-- ensureReportingSchema().

CREATE TABLE IF NOT EXISTS reporting_generation_cost (
  workspace_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  generated_at_ms INTEGER NOT NULL,
  record TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) > 0),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, artifact_id)
);

CREATE TABLE IF NOT EXISTS reporting_outreach_cost (
  workspace_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  occurred_at_ms INTEGER NOT NULL,
  record TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) > 0),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, revision_id)
);

CREATE TABLE IF NOT EXISTS reporting_support_time (
  workspace_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  occurred_at_ms INTEGER NOT NULL,
  record TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) > 0),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, revision_id)
);

CREATE TABLE IF NOT EXISTS reporting_refund (
  workspace_id TEXT NOT NULL,
  refund_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  refunded_at_ms INTEGER NOT NULL,
  record TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) > 0),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, refund_id)
);

CREATE TABLE IF NOT EXISTS reporting_recurring_attachment (
  workspace_id TEXT NOT NULL,
  agreement_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  attached_at_ms INTEGER NOT NULL,
  record TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) > 0),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, agreement_id)
);

CREATE TABLE IF NOT EXISTS reporting_assumption_set (
  workspace_id TEXT NOT NULL,
  assumptions_version TEXT NOT NULL,
  declared_at_ms INTEGER NOT NULL,
  record TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (length(actor) > 0),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, assumptions_version)
);

CREATE INDEX IF NOT EXISTS reporting_generation_cost_window
  ON reporting_generation_cost (workspace_id, generated_at_ms);
CREATE INDEX IF NOT EXISTS reporting_outreach_cost_entry
  ON reporting_outreach_cost (workspace_id, entry_id);
CREATE INDEX IF NOT EXISTS reporting_support_time_entry
  ON reporting_support_time (workspace_id, entry_id);
CREATE INDEX IF NOT EXISTS reporting_refund_window
  ON reporting_refund (workspace_id, refunded_at_ms);
CREATE INDEX IF NOT EXISTS reporting_recurring_attachment_window
  ON reporting_recurring_attachment (workspace_id, attached_at_ms);
CREATE INDEX IF NOT EXISTS reporting_assumption_set_window
  ON reporting_assumption_set (workspace_id, declared_at_ms);

CREATE TRIGGER IF NOT EXISTS reporting_generation_cost_append_only
  BEFORE UPDATE ON reporting_generation_cost
  BEGIN SELECT RAISE(ABORT, 'generation costs are append-only'); END;
CREATE TRIGGER IF NOT EXISTS reporting_generation_cost_never_deleted
  BEFORE DELETE ON reporting_generation_cost
  BEGIN SELECT RAISE(ABORT, 'generation costs are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS reporting_outreach_cost_append_only
  BEFORE UPDATE ON reporting_outreach_cost
  BEGIN SELECT RAISE(ABORT, 'outreach costs are append-only'); END;
CREATE TRIGGER IF NOT EXISTS reporting_outreach_cost_never_deleted
  BEFORE DELETE ON reporting_outreach_cost
  BEGIN SELECT RAISE(ABORT, 'outreach costs are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS reporting_support_time_append_only
  BEFORE UPDATE ON reporting_support_time
  BEGIN SELECT RAISE(ABORT, 'support time is append-only'); END;
CREATE TRIGGER IF NOT EXISTS reporting_support_time_never_deleted
  BEFORE DELETE ON reporting_support_time
  BEGIN SELECT RAISE(ABORT, 'support time is never deleted'); END;

CREATE TRIGGER IF NOT EXISTS reporting_refund_append_only
  BEFORE UPDATE ON reporting_refund
  BEGIN SELECT RAISE(ABORT, 'refunds are append-only'); END;
CREATE TRIGGER IF NOT EXISTS reporting_refund_never_deleted
  BEFORE DELETE ON reporting_refund
  BEGIN SELECT RAISE(ABORT, 'refunds are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS reporting_recurring_attachment_append_only
  BEFORE UPDATE ON reporting_recurring_attachment
  BEGIN SELECT RAISE(ABORT, 'recurring attachments are append-only'); END;
CREATE TRIGGER IF NOT EXISTS reporting_recurring_attachment_never_deleted
  BEFORE DELETE ON reporting_recurring_attachment
  BEGIN SELECT RAISE(ABORT, 'recurring attachments are never deleted'); END;

CREATE TRIGGER IF NOT EXISTS reporting_assumption_set_append_only
  BEFORE UPDATE ON reporting_assumption_set
  BEGIN SELECT RAISE(ABORT, 'assumption sets are append-only'); END;
CREATE TRIGGER IF NOT EXISTS reporting_assumption_set_never_deleted
  BEFORE DELETE ON reporting_assumption_set
  BEGIN SELECT RAISE(ABORT, 'assumption sets are never deleted'); END;
