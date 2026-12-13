-- 360web-lead-engine migration 0005: immutable artifact versions (M2,
-- docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §1–§4).
--
-- The bytes of a frozen version live once, in the private VPS artifact
-- directory, under <workspace_id>/<artifact_id>/. This migration is the
-- workspace-scoped D1 index over those bytes: what the version is, the exact
-- per-file SHA-256 manifest, the per-file asset license/provenance, and the
-- generation record (template/version, model, cost, QA result, bundle hashes).
--
-- Invariants held at the store boundary:
--   * one row per (workspace_id, artifact_id); an artifact id is committed
--     exactly once and is never rewritten;
--   * one row per manifest file, with its byte count and SHA-256, and exactly
--     the manifest's path set;
--   * one asset-license row per file, with a named license (never 'unknown')
--     and provenance; a third-party asset must name its https source page;
--   * lineage ordinals are unique per lead and start at 1;
--   * an approved version must have a passing QA result (a failed version can
--     only be regenerated as a new artifact id, never approved in place);
--   * all three tables are append-only (triggers below): the decision stream
--     records human decisions elsewhere and never edits a version's bytes or
--     metadata.
--
-- No contact, eligibility, preview URL or outreach field exists here: that is
-- how rejected output stays un-contactable by construction (§3.3). Human
-- approval state is the *initial* stored state only; the G3 decision log
-- derives the current state, and outreach eligibility is derived at read time.

CREATE TABLE IF NOT EXISTS artifact_version (
  workspace_id TEXT NOT NULL
    CONSTRAINT artifact_version_workspace_format CHECK (workspace_id = lower(workspace_id)),
  artifact_id TEXT NOT NULL
    CONSTRAINT artifact_version_id_format CHECK (length(artifact_id) = 36 AND artifact_id = lower(artifact_id)),
  lead_ref TEXT NOT NULL
    CONSTRAINT artifact_version_lead_ref_shape CHECK (lead_ref GLOB 'mi:*:*'),
  lineage_ordinal INTEGER NOT NULL
    CONSTRAINT artifact_version_ordinal_positive CHECK (lineage_ordinal >= 1),
  supersedes TEXT,
  template_id TEXT NOT NULL
    CONSTRAINT artifact_version_template_not_empty CHECK (template_id <> ''),
  template_version TEXT NOT NULL
    CONSTRAINT artifact_version_template_version_shape CHECK (template_version GLOB '*.*.*'),
  renderer_version TEXT NOT NULL
    CONSTRAINT artifact_version_renderer_not_empty CHECK (renderer_version <> ''),
  model TEXT NOT NULL
    CONSTRAINT artifact_version_model_not_empty CHECK (model <> ''),
  model_version TEXT NOT NULL
    CONSTRAINT artifact_version_model_version_not_empty CHECK (model_version <> ''),
  adapter_id TEXT NOT NULL
    CONSTRAINT artifact_version_adapter_not_empty CHECK (adapter_id <> ''),
  seed TEXT NOT NULL
    CONSTRAINT artifact_version_seed_not_empty CHECK (seed <> ''),
  cost_micro_usd INTEGER NOT NULL
    CONSTRAINT artifact_version_cost_nonnegative CHECK (cost_micro_usd >= 0),
  generated_at TEXT NOT NULL
    CONSTRAINT artifact_version_generated_at_not_empty CHECK (generated_at <> ''),
  qa_result TEXT NOT NULL
    CONSTRAINT artifact_version_qa_result_domain CHECK (qa_result IN ('pass', 'fail')),
  qa_version TEXT NOT NULL
    CONSTRAINT artifact_version_qa_version_not_empty CHECK (qa_version <> ''),
  qa_finished_at TEXT NOT NULL
    CONSTRAINT artifact_version_qa_finished_at_not_empty CHECK (qa_finished_at <> ''),
  qa_checks_json TEXT NOT NULL
    CONSTRAINT artifact_version_qa_checks_json CHECK (json_valid(qa_checks_json)),
  bundle_sha256 TEXT NOT NULL
    CONSTRAINT artifact_version_bundle_sha256_hex CHECK (
      length(bundle_sha256) = 64 AND bundle_sha256 = lower(bundle_sha256)
      AND bundle_sha256 NOT GLOB '*[^0-9a-f]*'
    ),
  bundle_zip_sha256 TEXT NOT NULL
    CONSTRAINT artifact_version_bundle_zip_sha256_hex CHECK (
      length(bundle_zip_sha256) = 64 AND bundle_zip_sha256 = lower(bundle_zip_sha256)
      AND bundle_zip_sha256 NOT GLOB '*[^0-9a-f]*'
    ),
  manifest_json TEXT NOT NULL
    CONSTRAINT artifact_version_manifest_json CHECK (json_valid(manifest_json)),
  generation_json TEXT NOT NULL
    CONSTRAINT artifact_version_generation_json CHECK (json_valid(generation_json)),
  asset_licenses_json TEXT NOT NULL
    CONSTRAINT artifact_version_asset_licenses_json CHECK (json_valid(asset_licenses_json)),
  approval_state TEXT NOT NULL
    CONSTRAINT artifact_version_approval_state_domain CHECK (
      approval_state IN ('draft', 'qa_failed', 'rejected', 'approved', 'revoked')
    ),
  approval_at TEXT,
  created_at TEXT NOT NULL
    CONSTRAINT artifact_version_created_at_not_empty CHECK (created_at <> ''),
  PRIMARY KEY (workspace_id, artifact_id),
  UNIQUE (workspace_id, lead_ref, lineage_ordinal),
  FOREIGN KEY (workspace_id) REFERENCES workspace (workspace_id),
  FOREIGN KEY (workspace_id, supersedes)
    REFERENCES artifact_version (workspace_id, artifact_id),
  CONSTRAINT artifact_version_approved_requires_qa_pass
    CHECK (approval_state <> 'approved' OR qa_result = 'pass')
);

-- One row per manifest file. The path is relative and cannot climb out of the
-- version's files/ directory; bytes and sha256 are the exact delivered bytes.
CREATE TABLE IF NOT EXISTS artifact_version_file (
  workspace_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  path TEXT NOT NULL
    CONSTRAINT artifact_version_file_path_safe CHECK (
      path <> ''
      AND path NOT LIKE '/%'
      AND path NOT LIKE '%..%'
      AND path NOT LIKE '%\%'
      AND path NOT LIKE '%?%'
      AND path NOT LIKE '%#%'
    ),
  ordinal INTEGER NOT NULL
    CONSTRAINT artifact_version_file_ordinal_nonnegative CHECK (ordinal >= 0),
  bytes INTEGER NOT NULL
    CONSTRAINT artifact_version_file_bytes_nonnegative CHECK (bytes >= 0),
  sha256 TEXT NOT NULL
    CONSTRAINT artifact_version_file_sha256_hex CHECK (
      length(sha256) = 64 AND sha256 = lower(sha256)
      AND sha256 NOT GLOB '*[^0-9a-f]*'
    ),
  PRIMARY KEY (workspace_id, artifact_id, path),
  UNIQUE (workspace_id, artifact_id, ordinal),
  FOREIGN KEY (workspace_id, artifact_id)
    REFERENCES artifact_version (workspace_id, artifact_id)
);

-- One row per delivered file. The license is an SPDX identifier or
-- 'generated-original'; an unlicensed or 'unknown' asset has no accepted
-- shape. A third-party asset must name its own https source page.
CREATE TABLE IF NOT EXISTS artifact_asset_license (
  workspace_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  path TEXT NOT NULL,
  license_id TEXT NOT NULL
    CONSTRAINT artifact_asset_license_id_not_empty CHECK (license_id <> ''),
  provenance_source TEXT NOT NULL
    CONSTRAINT artifact_asset_license_source_domain CHECK (
      provenance_source IN ('generated', 'template', 'third-party')
    ),
  source_url TEXT,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, artifact_id, path),
  FOREIGN KEY (workspace_id, artifact_id, path)
    REFERENCES artifact_version_file (workspace_id, artifact_id, path),
  CONSTRAINT artifact_asset_license_not_unknown CHECK (license_id <> 'unknown'),
  CONSTRAINT artifact_asset_license_third_party_source CHECK (
    provenance_source <> 'third-party'
    OR (source_url IS NOT NULL AND source_url LIKE 'https://%')
  )
);

CREATE INDEX IF NOT EXISTS artifact_version_lineage
  ON artifact_version (workspace_id, lead_ref, lineage_ordinal);
CREATE INDEX IF NOT EXISTS artifact_version_approval
  ON artifact_version (workspace_id, approval_state);

-- Append-only: a version is immutable. A correction or regeneration writes a
-- new artifact id; the old version stays addressable for audit.
CREATE TRIGGER IF NOT EXISTS artifact_version_never_update
BEFORE UPDATE ON artifact_version
BEGIN
  SELECT RAISE(ABORT, 'artifact_version is immutable; write a new artifact_id');
END;

CREATE TRIGGER IF NOT EXISTS artifact_version_never_delete
BEFORE DELETE ON artifact_version
BEGIN
  SELECT RAISE(ABORT, 'artifact_version is immutable; versions are never deleted');
END;

CREATE TRIGGER IF NOT EXISTS artifact_version_file_never_update
BEFORE UPDATE ON artifact_version_file
BEGIN
  SELECT RAISE(ABORT, 'artifact_version_file is immutable');
END;

CREATE TRIGGER IF NOT EXISTS artifact_version_file_never_delete
BEFORE DELETE ON artifact_version_file
BEGIN
  SELECT RAISE(ABORT, 'artifact_version_file is immutable');
END;

CREATE TRIGGER IF NOT EXISTS artifact_asset_license_never_update
BEFORE UPDATE ON artifact_asset_license
BEGIN
  SELECT RAISE(ABORT, 'artifact_asset_license is immutable');
END;

CREATE TRIGGER IF NOT EXISTS artifact_asset_license_never_delete
BEFORE DELETE ON artifact_asset_license
BEGIN
  SELECT RAISE(ABORT, 'artifact_asset_license is immutable');
END;
