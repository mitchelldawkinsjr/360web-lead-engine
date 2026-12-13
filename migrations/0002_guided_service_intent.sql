-- 360web-lead-engine guided service intent, migration 0002 (schema_version 1).
-- Contract: docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §1–§2.
--
-- The first M5 bullet's own schema: guided/done-for-you service requests (§1)
-- and consultation tracking on the closed status table (§2). Both are
-- intent-only records. There is deliberately no price, no payment, no
-- checkout, no contact channel and no free-text note column anywhere below:
-- an intent carries no field money could ride, which is the contract's
-- separation stated at the intake. The paid order, price-history and payment
-- transaction tables are the M5 orders stream's own migration; nothing here
-- can reach them, and v1 has no checkout of any kind.
--
-- Append-only: a status change is a new consultation snapshot with the same
-- consultation_id and a strictly later status_at (the trigger below enforces
-- the frozen table at the store, beside the API's validator); rows are never
-- edited or deleted. Every table is scoped by workspace_id from day one
-- (ADR 0001).

-- 1. Service request (§1). One row per explicit ask for a paid launch; the
--    service vocabulary is the claim CTA contract's own paid tiers, imported
--    in the API validator — the free claim is the product, never a request.
--    claim_ref is nullable by design: an owner may ask before, during or
--    after claiming.
CREATE TABLE service_request (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  request_id TEXT NOT NULL CONSTRAINT service_request_id_shape
    CHECK (length(request_id) = 24 AND request_id GLOB 'srq_[0-9a-f]*'),
  lead_ref TEXT NOT NULL CONSTRAINT service_request_lead_shape
    CHECK (lead_ref GLOB 'mi:*:*'),
  service TEXT NOT NULL CONSTRAINT service_request_service_domain
    CHECK (service IN ('guided','done_for_you')),
  requested_at TEXT NOT NULL CONSTRAINT service_request_requested_at_instant
    CHECK (datetime(requested_at) IS NOT NULL),
  claim_ref TEXT CONSTRAINT service_request_claim_ref_shape
    CHECK (claim_ref IS NULL OR (length(claim_ref) = 26 AND claim_ref GLOB 'claim_[0-9a-f]*')),
  PRIMARY KEY (workspace_id, request_id)
);

-- 2. Consultation (§2). Append-only snapshots of one tracked conversation.
--    The status vocabulary is closed and the appointment time lives on the
--    scheduled snapshot and nowhere else. The conversation itself — note,
--    transcript, quoted price — has no column: what tracking learns is the
--    status and its instants.
CREATE TABLE consultation (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  consultation_id TEXT NOT NULL CONSTRAINT consultation_id_shape
    CHECK (length(consultation_id) = 24 AND consultation_id GLOB 'con_[0-9a-f]*'),
  lead_ref TEXT NOT NULL CONSTRAINT consultation_lead_shape
    CHECK (lead_ref GLOB 'mi:*:*'),
  claim_ref TEXT CONSTRAINT consultation_claim_ref_shape
    CHECK (claim_ref IS NULL OR (length(claim_ref) = 26 AND claim_ref GLOB 'claim_[0-9a-f]*')),
  assistance_ref TEXT CONSTRAINT consultation_assistance_ref_shape
    CHECK (assistance_ref IS NULL OR (length(assistance_ref) = 24 AND assistance_ref GLOB 'asr_[0-9a-f]*')),
  status TEXT NOT NULL CONSTRAINT consultation_status_domain
    CHECK (status IN ('requested','scheduled','held','cancelled','declined')),
  scheduled_for TEXT,
  status_at TEXT NOT NULL CONSTRAINT consultation_status_at_instant
    CHECK (datetime(status_at) IS NOT NULL),
  PRIMARY KEY (workspace_id, consultation_id, status_at),
  CONSTRAINT consultation_appointment_only_when_scheduled
    CHECK ((status = 'scheduled' AND scheduled_for IS NOT NULL AND datetime(scheduled_for) IS NOT NULL)
      OR (status <> 'scheduled' AND scheduled_for IS NULL))
);

-- 3. Store-level enforcement (defense in depth: the API validator in
--    src/orders/orders-rules.mjs re-asserts every rule first and returns the
--    precise contract refusal code).
CREATE TRIGGER service_request_append_only_update BEFORE UPDATE ON service_request BEGIN
  SELECT RAISE(ABORT, 'service_request is append-only');
END;
CREATE TRIGGER service_request_append_only_delete BEFORE DELETE ON service_request BEGIN
  SELECT RAISE(ABORT, 'service_request is append-only');
END;
CREATE TRIGGER consultation_append_only_update BEFORE UPDATE ON consultation BEGIN
  SELECT RAISE(ABORT, 'consultation is append-only: a status change is a new snapshot');
END;
CREATE TRIGGER consultation_append_only_delete BEFORE DELETE ON consultation BEGIN
  SELECT RAISE(ABORT, 'consultation is append-only');
END;

-- The frozen transition table is the only path once a consultation exists:
-- requested → scheduled → held → declined, with cancelled reachable from
-- requested and scheduled. A skipped step, a no-op, a terminal exit, a
-- rewritten link field or a clock that does not advance never inserts.
CREATE TRIGGER consultation_follows_frozen_table BEFORE INSERT ON consultation
WHEN EXISTS (
  SELECT 1 FROM consultation
  WHERE workspace_id = NEW.workspace_id AND consultation_id = NEW.consultation_id
)
BEGIN
  SELECT RAISE(ABORT, 'consultation transitions follow the frozen table, one later snapshot at a time')
  WHERE NOT EXISTS (
    SELECT 1 FROM consultation AS previous
    WHERE previous.workspace_id = NEW.workspace_id
      AND previous.consultation_id = NEW.consultation_id
      AND previous.status_at = (
        SELECT MAX(latest.status_at) FROM consultation AS latest
        WHERE latest.workspace_id = NEW.workspace_id
          AND latest.consultation_id = NEW.consultation_id
      )
      AND NEW.status_at > previous.status_at
      AND NEW.lead_ref = previous.lead_ref
      AND NEW.claim_ref IS previous.claim_ref
      AND NEW.assistance_ref IS previous.assistance_ref
      AND (
        (previous.status = 'requested' AND NEW.status IN ('scheduled','cancelled'))
        OR (previous.status = 'scheduled' AND NEW.status IN ('held','cancelled'))
        OR (previous.status = 'held' AND NEW.status = 'declined')
      )
  );
END;

-- 4. Read paths: the operator's workspace-scoped lookups by lead.
CREATE INDEX service_request_lead_idx ON service_request (workspace_id, lead_ref);
CREATE INDEX consultation_lead_idx ON consultation (workspace_id, lead_ref);
