-- 360web-lead-engine lead store (schema_version 1)
-- Status: PROPOSED revision 2, awaiting G1 sign-off. See
-- docs/contracts/LEAD-STORE-AND-LIFECYCLE.md. Revision 2 is the review
-- fixup: named CHECK constraints, the discovered entry state, the
-- existing-site segment split, and frozen lifecycle rule rows.
-- Dialect: SQLite (Cloudflare D1 compatible). Migrations are forward-only: a
-- breaking change requires schema_version 2 plus a migration note, then a
-- deliberate re-freeze of this fixture.
-- Frozen by node tests/lead-store-check.mjs. The seed block is fictional
-- fixture data; a real environment never uses it.

-- 1. Tenancy. Every model is scoped by workspace_id from day one (ADR 0001).
--    There is no global table and no implicit single-tenant shortcut.
CREATE TABLE workspace (
  workspace_id TEXT PRIMARY KEY CONSTRAINT workspace_id_lowercase CHECK (workspace_id = lower(workspace_id)),
  slug TEXT NOT NULL UNIQUE CONSTRAINT workspace_slug_lowercase CHECK (slug = lower(slug)),
  created_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

-- 2. Lead. One row per provisional key per workspace. lead_id IS the V1
--    provisional dedupe key 'mi:<normalized name>:<normalized city>'; the pair
--    (workspace_id, lead_id) is the dedupe boundary. Re-ingestion is an
--    idempotent upsert on that pair; records are never merged silently.
--    Renames and relocations from the V1 Leads sheet are frozen in the
--    contract's column map: score -> opportunity_score, status -> state,
--    do_not_contact -> suppression rows, research_links -> lead_evidence rows.
--    offer, draft_subject, draft_body, draft_id are V1 bridge columns that
--    move to the pricing-config and outreach-record contracts when those land.
--    An existing site never carries the no_site segment (named CHECK
--    lead_existing_site_not_no_site): V1 'existing' keeps hold and redesign
--    is a separately gated segment, so no_site eligibility can never be
--    claimed for an existing site. Every CHECK below is named so an abort
--    identifies the exact constraint that fired.
CREATE TABLE lead (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  lead_id TEXT NOT NULL CONSTRAINT lead_id_shape CHECK (lead_id GLOB 'mi:*:*'),
  business_name TEXT NOT NULL,
  city TEXT NOT NULL,
  registered_date TEXT NOT NULL CONSTRAINT lead_registered_date_shape CHECK (registered_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  industry TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  operating_verified TEXT NOT NULL CONSTRAINT lead_operating_verified_domain CHECK (operating_verified IN ('yes','no')),
  website_status TEXT NOT NULL CONSTRAINT lead_website_status_domain CHECK (website_status IN ('unknown','not_found_after_review','existing')),
  website_url TEXT NOT NULL DEFAULT '',
  public_email TEXT NOT NULL DEFAULT '',
  contact_url TEXT NOT NULL DEFAULT '',
  contact_verified TEXT NOT NULL CONSTRAINT lead_contact_verified_domain CHECK (contact_verified IN ('yes','no')),
  opportunity_score INTEGER NOT NULL CONSTRAINT lead_score_range CHECK (opportunity_score BETWEEN 0 AND 100),
  segment TEXT NOT NULL CONSTRAINT lead_segment_domain CHECK (segment IN ('no_site','redesign','hold')),
  state TEXT NOT NULL CONSTRAINT lead_state_domain CHECK (state IN ('discovered','intake','researched','needs_review','review','hold','site_approved','outreach_ready','approved','sent','engaged','claim','launched','converted','declined','service','closed','opted_out','suppressed')),
  research_status TEXT NOT NULL DEFAULT '',
  ai_note TEXT NOT NULL DEFAULT '',
  offer TEXT NOT NULL DEFAULT '',
  draft_subject TEXT NOT NULL DEFAULT '',
  draft_body TEXT NOT NULL DEFAULT '',
  draft_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, lead_id),
  CONSTRAINT lead_existing_site_not_no_site
    CHECK (website_status <> 'existing' OR segment <> 'no_site')
);

-- 3. Suppression. Keyed by the provisional lead key, not by a lead row, so an
--    opt-out survives re-ingestion and applies even before a lead row exists.
--    There is deliberately no foreign key to lead. Rows are never edited or
--    deleted (triggers below); a correction is a new row with a new reason.
--    Suppression is checked at outreach preparation AND at send time
--    (lifecycle section 3).
CREATE TABLE suppression (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  lead_id TEXT NOT NULL CONSTRAINT suppression_lead_id_shape CHECK (lead_id GLOB 'mi:*:*'),
  reason TEXT NOT NULL CONSTRAINT suppression_reason_domain CHECK (reason IN ('intake_do_not_contact','reply_opt_out','complaint','owner_objection','other')),
  suppressed_at TEXT NOT NULL,
  suppressed_by TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, lead_id, reason)
);

-- 4. Evidence. Append-only observations (triggers below): research links,
--    public contact channels, website checks, registration checks. Evidence
--    records what was observed and when; a score is derived from evidence,
--    never stored as a fact about a business. Only publicly advertised
--    business contact channels are ever recorded; personal or registered-agent
--    addresses and private contacts are never ingested (enforced at ingestion,
--    not by DDL).
CREATE TABLE lead_evidence (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  evidence_id TEXT NOT NULL,
  lead_id TEXT NOT NULL CONSTRAINT lead_evidence_lead_id_shape CHECK (lead_id GLOB 'mi:*:*'),
  kind TEXT NOT NULL CONSTRAINT lead_evidence_kind_domain CHECK (kind IN ('research_link','contact_channel','website_check','registration_check')),
  observed TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  observed_at TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, evidence_id),
  FOREIGN KEY (workspace_id, lead_id) REFERENCES lead (workspace_id, lead_id)
);

-- 5. Lifecycle audit. Append-only history (triggers below): one row per state
--    transition; corrections are new rows, never edits. from_state IS NULL
--    marks creation.
CREATE TABLE lead_lifecycle (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  transition_id TEXT NOT NULL,
  lead_id TEXT NOT NULL CONSTRAINT lead_lifecycle_lead_id_shape CHECK (lead_id GLOB 'mi:*:*'),
  from_state TEXT CONSTRAINT lead_lifecycle_no_self_transition CHECK (from_state IS NULL OR from_state <> to_state),
  to_state TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, transition_id),
  FOREIGN KEY (workspace_id, lead_id) REFERENCES lead (workspace_id, lead_id)
);

-- 6. Allowed transitions, frozen from LIFECYCLE-AND-REVIEW-GATES section 1
--    plus its hold rule completion (hold exits only into re-review: seed
--    block 8). Seeded per workspace (INSERT OR IGNORE) so every model stays
--    workspace-scoped. opted_out and suppressed are terminal: no outgoing
--    rows. Rule rows are contract data, frozen after seed by the triggers
--    in block 7: no rule may ever be added from a terminal state, and no
--    rule row is updated or deleted; the vocabulary changes only through a
--    reviewed schema change plus re-freeze.
CREATE TABLE lead_lifecycle_rule (
  workspace_id TEXT NOT NULL REFERENCES workspace (workspace_id),
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  PRIMARY KEY (workspace_id, from_state, to_state),
  CONSTRAINT lead_lifecycle_rule_no_self_transition CHECK (from_state <> to_state)
);

-- 7. Store-level enforcement. Triggers are the D1-compatible mechanism; the
--    ingestion and admin APIs re-assert every rule (defense in depth). SQLite
--    RAISE() accepts a string literal only, so each trigger reports a static
--    message; the API layer returns the precise pair or field. Triggers fire
--    before CHECK constraints, so entry-state and gating rejections win over
--    a domain CHECK failure, which then stays as defense in depth.
CREATE TRIGGER suppression_never_update BEFORE UPDATE ON suppression BEGIN
  SELECT RAISE(ABORT, 'suppression rows are never edited; a correction is a new row');
END;
CREATE TRIGGER suppression_never_delete BEFORE DELETE ON suppression BEGIN
  SELECT RAISE(ABORT, 'suppression rows are never deleted');
END;
CREATE TRIGGER lead_evidence_append_only_update BEFORE UPDATE ON lead_evidence BEGIN
  SELECT RAISE(ABORT, 'lead_evidence is append-only');
END;
CREATE TRIGGER lead_evidence_append_only_delete BEFORE DELETE ON lead_evidence BEGIN
  SELECT RAISE(ABORT, 'lead_evidence is append-only');
END;
CREATE TRIGGER lead_lifecycle_append_only_update BEFORE UPDATE ON lead_lifecycle BEGIN
  SELECT RAISE(ABORT, 'lead_lifecycle is append-only');
END;
CREATE TRIGGER lead_lifecycle_append_only_delete BEFORE DELETE ON lead_lifecycle BEGIN
  SELECT RAISE(ABORT, 'lead_lifecycle is append-only');
END;
CREATE TRIGGER lead_state_follows_rule BEFORE UPDATE OF state ON lead
WHEN OLD.state <> NEW.state BEGIN
  SELECT RAISE(ABORT, 'no lifecycle rule for this lead state transition')
  WHERE NOT EXISTS (
    SELECT 1 FROM lead_lifecycle_rule
    WHERE workspace_id = OLD.workspace_id AND from_state = OLD.state AND to_state = NEW.state
  );
END;
-- A lead is INSERTed only as discovered: the site-approval and outreach
-- gates can never be bypassed by inserting 'approved' or 'sent' directly.
-- Every other state is reached by a rule-gated UPDATE. The one-time V1
-- migration is the sole documented exception (contract section 4): its
-- reviewed migration SQL loads the mapped rows and re-creates this trigger.
CREATE TRIGGER lead_enters_discovered BEFORE INSERT ON lead
WHEN NEW.state <> 'discovered' BEGIN
  SELECT RAISE(ABORT, 'a lead enters the store as discovered; every other state is a rule-gated UPDATE');
END;
-- A terminal state never gains an outgoing rule, so a "we contacted them
-- again anyway" transition is not representable even if a rule is added
-- later; and the seeded vocabulary is frozen: rule rows are never updated
-- or deleted. Idempotent provisioning (INSERT OR IGNORE) stays legal.
CREATE TRIGGER lead_lifecycle_rule_no_terminal_source BEFORE INSERT ON lead_lifecycle_rule
WHEN NEW.from_state IN ('opted_out','suppressed') BEGIN
  SELECT RAISE(ABORT, 'opted_out and suppressed are terminal: no lifecycle rule may ever leave them');
END;
CREATE TRIGGER lead_lifecycle_rule_frozen_update BEFORE UPDATE ON lead_lifecycle_rule BEGIN
  SELECT RAISE(ABORT, 'lead_lifecycle_rule is frozen after seed; a rule row is never updated');
END;
CREATE TRIGGER lead_lifecycle_rule_frozen_delete BEFORE DELETE ON lead_lifecycle_rule BEGIN
  SELECT RAISE(ABORT, 'lead_lifecycle_rule is frozen after seed; a rule row is never deleted');
END;

-- 8. Seed. The fictional fixture workspace (the same one the claim-bundle
--    fixtures use) and the frozen rule set. Real environments provision their
--    own workspace row and seed rules idempotently; they never use this seed.
--    The rule set is the lifecycle doc's transition table plus the completion
--    of its hold rule: a record leaves hold only into a human re-review gate
--    (needs_review or review). opted_out and suppressed are terminal: no
--    outgoing rows. hold therefore has exactly the two re-review exits.
INSERT INTO workspace (workspace_id, slug, created_at, note) VALUES
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'fixture-workspace', '2026-12-02T12:00:00.000Z', 'Fictional fixture workspace; never contact.');
INSERT INTO lead_lifecycle_rule (workspace_id, from_state, to_state) VALUES
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'discovered', 'intake'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'intake', 'researched'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'researched', 'needs_review'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'needs_review', 'review'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'needs_review', 'hold'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'needs_review', 'suppressed'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'hold', 'needs_review'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'hold', 'review'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'review', 'site_approved'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'review', 'hold'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'review', 'suppressed'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'site_approved', 'outreach_ready'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'outreach_ready', 'approved'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'outreach_ready', 'hold'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'approved', 'sent'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'approved', 'hold'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'approved', 'suppressed'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'sent', 'engaged'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'sent', 'converted'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'sent', 'opted_out'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'engaged', 'claim'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'engaged', 'converted'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'engaged', 'opted_out'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'claim', 'launched'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'claim', 'declined'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'launched', 'service'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'launched', 'closed'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'converted', 'service'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'converted', 'closed');
