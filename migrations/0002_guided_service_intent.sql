-- 360web-lead-engine guided service intent, migration 0002 (schema_version 1).
-- Contract: docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §1–§2.
--
-- The first M5 bullet's own schema: guided/done-for-you service requests (§1)
-- and consultation tracking on the closed status table (§2). Both are
-- intent-only records. There is deliberately no price, no payment, no
-- checkout, no contact channel and no free-text note column anywhere below:
-- an intent carries no field money could ride, which is the contract's
-- separation stated at the intake. The paid order, price-history and payment
-- transaction tables are the M5 orders slice's own schema; nothing here can
-- reach them, and v1 has no checkout of any kind.
--
-- The two tables below are the SAME physical tables the manual-order slice
-- (apps/api/src/implement-manual) reads: it resolves an accepted order's
-- request and consultation references against this workspace's own intent
-- log and counts intent separately from revenue. The shape is therefore the
-- agreed one — the contract record kept verbatim in `record`, plus the
-- authenticated `actor` and normalized `status_at_ms` that every append-only
-- M5 table carries. The order slice's own idempotent provisioning
-- (CREATE ... IF NOT EXISTS) is a no-op over these tables. There is one log
-- per workspace, not two parallel ones.
--
-- Append-only: a status change is a new consultation snapshot with the same
-- consultation_id and a strictly later status_at (the trigger below enforces
-- the frozen table at the store, beside the API's validator); rows are never
-- edited or deleted. Every table is scoped by workspace_id from day one
-- (ADR 0001).

-- 1. Service request (§1). One row per explicit ask for a paid launch; the
--    service vocabulary is the contract's own two paid kinds. The free claim
--    is the product, never a request. The contract record (with its nullable
--    claim_ref, so an owner may ask before, during or after claiming) lives
--    verbatim in `record`.
CREATE TABLE service_request (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  request_id TEXT NOT NULL CONSTRAINT service_request_id_shape
    CHECK (length(request_id) = 24 AND request_id GLOB 'srq_[0-9a-f]*'),
  requested_at TEXT NOT NULL CONSTRAINT service_request_requested_at_instant
    CHECK (datetime(requested_at) IS NOT NULL),
  service TEXT NOT NULL CONSTRAINT service_request_service_domain
    CHECK (service IN ('guided','done_for_you')),
  record TEXT NOT NULL,
  actor TEXT NOT NULL CONSTRAINT service_request_actor_present
    CHECK (length(actor) > 0),
  PRIMARY KEY (workspace_id, request_id)
);

-- 2. Consultation (§2). Append-only snapshots of one tracked conversation.
--    The status vocabulary is closed and the appointment time lives inside the
--    contract record, on the scheduled snapshot only. The conversation itself
--    — note, transcript, quoted price — has no column: what tracking learns is
--    the status and its instants. `status_at_ms` is the instant the key and
--    the ordering use, so one instant spelled two ways is one snapshot.
CREATE TABLE service_consultation (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  consultation_id TEXT NOT NULL CONSTRAINT consultation_id_shape
    CHECK (length(consultation_id) = 24 AND consultation_id GLOB 'con_[0-9a-f]*'),
  status_at TEXT NOT NULL CONSTRAINT consultation_status_at_instant
    CHECK (datetime(status_at) IS NOT NULL),
  status_at_ms INTEGER NOT NULL,
  status TEXT NOT NULL CONSTRAINT consultation_status_domain
    CHECK (status IN ('requested','scheduled','held','cancelled','declined')),
  record TEXT NOT NULL,
  actor TEXT NOT NULL CONSTRAINT consultation_actor_present
    CHECK (length(actor) > 0),
  PRIMARY KEY (workspace_id, consultation_id, status_at_ms)
);

-- 3. Store-level enforcement (defense in depth: the API validator in
--    src/orders/orders-rules.mjs re-asserts every rule first and returns the
--    precise contract refusal code). Trigger names and messages are the ones
--    the manual-order schema also declares, so one set is in force.
CREATE TRIGGER service_request_append_only
  BEFORE UPDATE ON service_request
  BEGIN SELECT RAISE(ABORT, 'service requests are append-only'); END;
CREATE TRIGGER service_request_never_deleted
  BEFORE DELETE ON service_request
  BEGIN SELECT RAISE(ABORT, 'service requests are never deleted'); END;

CREATE TRIGGER service_consultation_append_only
  BEFORE UPDATE ON service_consultation
  BEGIN SELECT RAISE(ABORT, 'consultation snapshots are append-only'); END;
CREATE TRIGGER service_consultation_never_deleted
  BEFORE DELETE ON service_consultation
  BEGIN SELECT RAISE(ABORT, 'consultation snapshots are never deleted'); END;

-- The frozen transition table is the only path once a consultation exists:
-- requested → scheduled → held → declined, with cancelled reachable from
-- requested and scheduled. A skipped step, a no-op, a terminal exit, a
-- rewritten link field or a clock that does not advance never inserts. The
-- latest snapshot is the last one appended (rowid), never the textually
-- greatest client-spelled instant.
CREATE TRIGGER service_consultation_follows_frozen_table
  BEFORE INSERT ON service_consultation
WHEN EXISTS (
  SELECT 1 FROM service_consultation
  WHERE workspace_id = NEW.workspace_id AND consultation_id = NEW.consultation_id
)
BEGIN
  SELECT RAISE(ABORT, 'consultation transitions follow the frozen table, one later snapshot at a time')
  WHERE NOT EXISTS (
    SELECT 1 FROM service_consultation AS previous
    WHERE previous.workspace_id = NEW.workspace_id
      AND previous.consultation_id = NEW.consultation_id
      AND previous.rowid = (
        SELECT MAX(latest.rowid) FROM service_consultation AS latest
        WHERE latest.workspace_id = NEW.workspace_id
          AND latest.consultation_id = NEW.consultation_id
      )
      AND NEW.status_at_ms > previous.status_at_ms
      AND json_extract(NEW.record, '$.lead_ref') IS json_extract(previous.record, '$.lead_ref')
      AND json_extract(NEW.record, '$.claim_ref') IS json_extract(previous.record, '$.claim_ref')
      AND json_extract(NEW.record, '$.assistance_ref') IS json_extract(previous.record, '$.assistance_ref')
      AND (
        (previous.status = 'requested' AND NEW.status IN ('scheduled','cancelled'))
        OR (previous.status = 'scheduled' AND NEW.status IN ('held','cancelled'))
        OR (previous.status = 'held' AND NEW.status = 'declined')
      )
  );
END;
