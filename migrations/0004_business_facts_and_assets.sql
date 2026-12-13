-- 360web-lead-engine business facts and licensed assets, migration 0004
-- (schema_version 1): docs/contracts/BUSINESS-FACTS-AND-ASSETS.md.
--
-- A business brief is the sole carrier of facts into generation. Every
-- accepted fact records where it was observed, when, and the human who
-- judged it verified; every accepted asset records its redistributable
-- license and the licensor's own source page. An unknown is a recorded
-- omission with no value -- never an empty string, a placeholder or a guess.
--
-- Invariants held here:
--   * every row is workspace-scoped and leads with workspace_id;
--   * a brief belongs to one lead in the same workspace (the provisional
--     mi:name:city key);
--   * all three tables are append-only (triggers below): a regeneration
--     writes a new brief, an existing brief is never edited in place;
--   * an omitted fact can never carry a value, an accepted fact must carry
--     completeness-checked provenance and verified = 1;
--   * an accepted asset must be one of the three contracted kinds under one
--     of the four allowed licenses, with the attribution/proof its license
--     requires, and a path that stays inside the bundle.
--
-- Unlicensed imagery, scraped logos and invented credentials have no
-- accepted shape here: the materializing code (the M2 bundle stream) reads
-- only business_asset rows with decision = 'accept_asset'.

CREATE TABLE IF NOT EXISTS business_brief (
  workspace_id TEXT NOT NULL,
  brief_id TEXT NOT NULL
    CONSTRAINT business_brief_id_shape CHECK (length(brief_id) = 26 AND brief_id GLOB 'brief_[0-9a-f]*'),
  lead_id TEXT NOT NULL
    CONSTRAINT business_brief_lead_id_shape CHECK (lead_id GLOB 'mi:*:*'),
  schema_version INTEGER NOT NULL
    CONSTRAINT business_brief_schema_version CHECK (schema_version = 1),
  recorded_at TEXT NOT NULL
    CONSTRAINT business_brief_recorded_at_not_empty CHECK (recorded_at <> ''),
  recorded_by TEXT NOT NULL
    CONSTRAINT business_brief_recorded_by_not_empty CHECK (recorded_by <> ''),
  PRIMARY KEY (workspace_id, brief_id),
  FOREIGN KEY (workspace_id, lead_id) REFERENCES lead (workspace_id, lead_id)
);

-- One row per fact kind offered in a brief. `decision` is the contract §6
-- outcome: `accept_fact` or `omit_fact`. The value column exists only for an
-- accepted fact; an omission records why it was dropped and the provenance
-- that was reviewed, so an operator can audit the decision without the
-- pipeline ever storing the unverified value.
CREATE TABLE IF NOT EXISTS business_fact (
  workspace_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL
    CONSTRAINT business_fact_ordinal_range CHECK (ordinal >= 0),
  kind TEXT NOT NULL
    CONSTRAINT business_fact_kind_domain CHECK (kind IN (
      'business_name', 'city', 'registered_date', 'industry',
      'hours', 'services', 'service_area', 'website_url', 'public_email',
      'contact_url', 'credential'
    )),
  decision TEXT NOT NULL
    CONSTRAINT business_fact_decision_domain CHECK (decision IN ('accept_fact', 'omit_fact')),
  decision_reason TEXT NOT NULL
    CONSTRAINT business_fact_reason_not_empty CHECK (decision_reason <> ''),
  value_json TEXT,
  source_kind TEXT NOT NULL,
  source_url TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  verified INTEGER NOT NULL
    CONSTRAINT business_fact_verified_domain CHECK (verified IN (0, 1)),
  PRIMARY KEY (workspace_id, brief_id, kind),
  FOREIGN KEY (workspace_id, brief_id)
    REFERENCES business_brief (workspace_id, brief_id),
  CONSTRAINT business_fact_omitted_has_no_value
    CHECK (decision <> 'omit_fact' OR value_json IS NULL),
  CONSTRAINT business_fact_accepted_has_value
    CHECK (decision <> 'accept_fact' OR value_json IS NOT NULL),
  CONSTRAINT business_fact_accepted_verified
    CHECK (decision <> 'accept_fact' OR verified = 1),
  CONSTRAINT business_fact_accepted_provenance
    CHECK (decision <> 'accept_fact'
      OR (source_kind <> '' AND source_url <> '' AND observed_at <> ''))
);

-- One row per asset path offered in a brief. A refused asset keeps its
-- refusal reason for audit but is never materialized; only accepted rows
-- carry a licensed, attributable, transferable record.
CREATE TABLE IF NOT EXISTS business_asset (
  workspace_id TEXT NOT NULL,
  brief_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL
    CONSTRAINT business_asset_ordinal_range CHECK (ordinal >= 0),
  path TEXT NOT NULL
    CONSTRAINT business_asset_path_shape CHECK (
      path <> ''
      AND path NOT LIKE '/%'
      AND path NOT LIKE '%..%'
      AND path NOT LIKE '%\%'
      AND path NOT LIKE '%?%'
      AND path NOT LIKE '%#%'
    ),
  kind TEXT NOT NULL,
  license TEXT NOT NULL,
  source_url TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  verified INTEGER NOT NULL
    CONSTRAINT business_asset_verified_domain CHECK (verified IN (0, 1)),
  attribution TEXT NOT NULL DEFAULT '',
  proof TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL
    CONSTRAINT business_asset_decision_domain CHECK (decision IN ('accept_asset', 'refuse_asset')),
  decision_reason TEXT NOT NULL
    CONSTRAINT business_asset_reason_not_empty CHECK (decision_reason <> ''),
  PRIMARY KEY (workspace_id, brief_id, path),
  FOREIGN KEY (workspace_id, brief_id)
    REFERENCES business_brief (workspace_id, brief_id),
  CONSTRAINT business_asset_accepted_kind
    CHECK (decision <> 'accept_asset' OR kind IN ('photo', 'icon', 'font')),
  CONSTRAINT business_asset_accepted_license
    CHECK (decision <> 'accept_asset'
      OR license IN ('CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'purchased-commercial')),
  CONSTRAINT business_asset_accepted_provenance
    CHECK (decision <> 'accept_asset'
      OR (source_url <> '' AND observed_at <> '' AND verified = 1)),
  CONSTRAINT business_asset_attribution_required
    CHECK (decision <> 'accept_asset' OR license <> 'CC-BY-4.0' OR attribution <> ''),
  CONSTRAINT business_asset_proof_required
    CHECK (decision <> 'accept_asset' OR license <> 'purchased-commercial' OR proof <> '')
);

CREATE INDEX IF NOT EXISTS business_brief_lead_time
  ON business_brief (workspace_id, lead_id, recorded_at);
CREATE INDEX IF NOT EXISTS business_fact_kind
  ON business_fact (workspace_id, kind);
CREATE INDEX IF NOT EXISTS business_asset_kind
  ON business_asset (workspace_id, kind);

-- Append-only: briefs, facts and assets are history, not mutable state.
CREATE TRIGGER IF NOT EXISTS business_brief_never_update
BEFORE UPDATE ON business_brief
BEGIN
  SELECT RAISE(ABORT, 'business_brief is append-only');
END;

CREATE TRIGGER IF NOT EXISTS business_brief_never_delete
BEFORE DELETE ON business_brief
BEGIN
  SELECT RAISE(ABORT, 'business_brief is append-only');
END;

CREATE TRIGGER IF NOT EXISTS business_fact_never_update
BEFORE UPDATE ON business_fact
BEGIN
  SELECT RAISE(ABORT, 'business_fact is append-only');
END;

CREATE TRIGGER IF NOT EXISTS business_fact_never_delete
BEFORE DELETE ON business_fact
BEGIN
  SELECT RAISE(ABORT, 'business_fact is append-only');
END;

CREATE TRIGGER IF NOT EXISTS business_asset_never_update
BEFORE UPDATE ON business_asset
BEGIN
  SELECT RAISE(ABORT, 'business_asset is append-only');
END;

CREATE TRIGGER IF NOT EXISTS business_asset_never_delete
BEFORE DELETE ON business_asset
BEGIN
  SELECT RAISE(ABORT, 'business_asset is append-only');
END;
