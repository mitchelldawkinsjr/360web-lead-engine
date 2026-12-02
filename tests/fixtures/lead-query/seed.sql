-- 360web-lead-engine lead query and operator views data fixture (schema_version 1)
-- Status: PROPOSED, awaiting G1 sign-off. See
-- docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md.
-- Applies ON TOP OF the frozen lead-store DDL fixture
-- tests/fixtures/lead-store/schema.sql (which already seeds the fictional
-- fixture workspace 5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41 and its rule set).
-- Frozen by node tests/lead-query-check.mjs. Every row is fictional fixture
-- data; a real environment never uses it.
--
-- Coverage: a fictional second workspace, ten fictional leads (nine in the
-- fixture workspace, one same-provisional-key lead in the second workspace),
-- every operator queue (needs_review, review, hold), both terminal states
-- (opted_out, suppressed), a suppressed key with no lead row, public-contact
-- evidence, and full lifecycle audit chains. All domains and all URLs are
-- fictional (.invalid TLD); no real business, contact, or secret appears here.

-- 1. Second fictional workspace, provisioned like the first: it gets its own
--    idempotent rule seed (INSERT OR IGNORE), exactly as provisioning would.
INSERT INTO workspace (workspace_id, slug, created_at, note) VALUES
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'fixture-workspace-b', '2026-12-02T12:00:00.000Z', 'Fictional second fixture workspace; never contact.');
INSERT OR IGNORE INTO lead_lifecycle_rule (workspace_id, from_state, to_state) VALUES
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'discovered', 'intake'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'intake', 'researched'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'researched', 'needs_review'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'needs_review', 'review'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'needs_review', 'hold'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'needs_review', 'suppressed'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'hold', 'needs_review'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'hold', 'review'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'review', 'site_approved'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'review', 'hold'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'review', 'suppressed'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'site_approved', 'outreach_ready'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'outreach_ready', 'approved'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'outreach_ready', 'hold'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'approved', 'sent'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'approved', 'hold'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'approved', 'suppressed'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'sent', 'engaged'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'sent', 'converted'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'sent', 'opted_out'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'engaged', 'claim'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'engaged', 'converted'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'engaged', 'opted_out'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'claim', 'launched'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'claim', 'declined'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'launched', 'service'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'launched', 'closed'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'converted', 'service'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'converted', 'closed');

-- 2. Ten fictional leads, landed in their current states with their audit
--    history, exactly as a migrated V1 sheet would land. That is the one
--    documented exception to the discovered-only entry rule (lead-store
--    contract section 4): the load drops lead_enters_discovered, inserts the
--    mapped rows, and re-creates the trigger verbatim, so it guards every
--    later insert. Same provisional key in two
--    workspaces is two leads: the second workspace holds its own
--    'mi:harbor light repair:hastings'.
DROP TRIGGER lead_enters_discovered;
INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, industry, source_url, operating_verified, website_status, website_url, public_email, contact_url, contact_verified, opportunity_score, segment, state, research_status, ai_note, offer, draft_subject, draft_body, draft_id, created_at, updated_at) VALUES
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:harbor light repair:hastings', 'Harbor Light Repair', 'Hastings', '2026-11-18', 'Auto Repair', 'https://registry.example.invalid/filing/harbor-light-repair', 'yes', 'not_found_after_review', '', 'crew@harborlightrepair.example.invalid', '', 'no', 85, 'no_site', 'needs_review', 'researched', 'fixture: advisory note', '', '', '', '', '2026-11-20T09:10:00.000Z', '2026-11-23T12:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:corner cafe cleaning:hastings', 'Corner Cafe Cleaning', 'Hastings', '2026-11-12', 'Cleaning', 'https://registry.example.invalid/filing/corner-cafe-cleaning', 'yes', 'existing', 'https://cornercafe.example.invalid', '', '', 'yes', 72, 'redesign', 'review', 'researched', '', '', '', '', '', '2026-11-20T09:20:00.000Z', '2026-11-24T09:20:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:riverbend auto detailing:hastings', 'Riverbend Auto Detailing', 'Hastings', '2026-11-05', 'Auto Detailing', 'https://registry.example.invalid/filing/riverbend-auto-detailing', 'yes', 'unknown', '', '', '', 'yes', 64, 'hold', 'hold', 'researched', '', '', '', '', '', '2026-11-20T09:40:00.000Z', '2026-11-26T09:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:lakeside lawn care:grand rapids', 'Lakeside Lawn Care', 'Grand Rapids', '2026-11-10', 'Landscaping', 'https://registry.example.invalid/filing/lakeside-lawn-care', 'yes', 'unknown', '', '', '', 'yes', 55, 'no_site', 'needs_review', 'researched', '', '', '', '', '', '2026-11-20T09:50:00.000Z', '2026-11-23T12:50:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:harbor light roofing:hastings', 'Harbor Light Roofing', 'Hastings', '2026-11-03', 'Roofing', 'https://registry.example.invalid/filing/harbor-light-roofing', 'yes', 'not_found_after_review', '', 'contact@harborlightroofing.example.invalid', '', 'yes', 91, 'no_site', 'opted_out', 'researched', '', 'Done-for-you launch $299', 'A website concept for Harbor Light Roofing', 'fixture: draft body placeholder', 'fixture-draft-001', '2026-11-20T09:05:00.000Z', '2026-11-29T08:15:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:sunset pressure washing:hastings', 'Sunset Pressure Washing', 'Hastings', '2026-11-08', 'Pressure Washing', 'https://registry.example.invalid/filing/sunset-pressure-washing', 'yes', 'unknown', '', '', '', 'yes', 40, 'no_site', 'suppressed', 'researched', '', '', '', '', '', '2026-11-20T10:00:00.000Z', '2026-11-25T15:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:front porch bakery:hastings', 'Front Porch Bakery', 'Hastings', '2026-11-15', 'Bakery', 'https://registry.example.invalid/filing/front-porch-bakery', 'yes', 'not_found_after_review', '', 'hello@frontporchbakery.example.invalid', '', 'yes', 72, 'no_site', 'review', 'researched', '', '', '', '', '', '2026-11-20T09:30:00.000Z', '2026-11-25T08:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:westside gutter pros:grandville', 'Westside Gutter Pros', 'Grandville', '2026-11-24', 'Gutter Services', 'https://registry.example.invalid/filing/westside-gutter-pros', 'yes', 'unknown', '', '', '', 'no', 58, 'no_site', 'needs_review', 'researched', '', '', '', '', '', '2026-11-27T09:00:00.000Z', '2026-11-27T12:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:quiet harbor books:grand rapids', 'Quiet Harbor Books', 'Grand Rapids', '2026-11-26', 'Bookstore', 'https://registry.example.invalid/filing/quiet-harbor-books', 'no', 'unknown', '', '', '', 'no', 58, 'no_site', 'intake', 'intake', '', '', '', '', '', '2026-11-27T09:30:00.000Z', '2026-11-27T12:00:00.000Z'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'mi:harbor light repair:hastings', 'Harbor Light Repair', 'Hastings', '2026-11-22', 'Auto Repair', 'https://registry.example.invalid/filing/harbor-light-repair-alt', 'no', 'unknown', '', '', '', 'no', 50, 'no_site', 'discovered', '', '', '', '', '', '', '2026-11-29T09:00:00.000Z', '2026-11-29T09:00:00.000Z');
CREATE TRIGGER lead_enters_discovered BEFORE INSERT ON lead
WHEN NEW.state <> 'discovered' BEGIN
  SELECT RAISE(ABORT, 'a lead enters the store as discovered; every other state is a rule-gated UPDATE');
END;

-- 3. Suppression rows, keyed by the provisional key: one opt-out on a
--    terminal lead, one intake do-not-contact on a lead still in
--    needs_review (the presentation-rule case: it stays out of queues but
--    its qualification actions still follow the rule table alone), one
--    owner objection, and one complaint for a key with NO lead row at all.
INSERT INTO suppression (workspace_id, lead_id, reason, suppressed_at, suppressed_by, note) VALUES
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:harbor light roofing:hastings', 'reply_opt_out', '2026-11-29T08:15:00.000Z', 'fixture-operator', 'fixture: owner replied asking not to be contacted'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:ghost business:hastings', 'complaint', '2026-11-26T16:45:00.000Z', 'fixture-intake', 'fixture: complaint recorded before any lead row; never contact'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:sunset pressure washing:hastings', 'owner_objection', '2026-11-25T15:30:00.000Z', 'fixture-operator', 'fixture: owner objection during verification call'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:lakeside lawn care:grand rapids', 'intake_do_not_contact', '2026-11-21T11:00:00.000Z', 'fixture-intake', 'fixture: intake row marked do not contact');

-- 4. Public-contact evidence. Only publicly advertised business channels;
--   .invalid URLs throughout. The Harbor Light Repair rows double as the
--   newest-first evidence order for lead detail.
INSERT INTO lead_evidence (workspace_id, evidence_id, lead_id, kind, observed, source_url, observed_at, recorded_by, note) VALUES
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_hlr_01', 'mi:harbor light repair:hastings', 'research_link', 'https://registry.example.invalid/filing/harbor-light-repair', 'https://registry.example.invalid/filing/harbor-light-repair', '2026-11-22T11:00:00.000Z', 'fixture-research', 'Fictional fixture evidence; never contact.'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_hlr_02', 'mi:harbor light repair:hastings', 'website_check', 'https://harborlightrepair.example.invalid', 'https://search.example.invalid/?q=%22harbor+light+repair%22+hastings', '2026-11-23T09:00:00.000Z', 'fixture-operator', 'fixture: multiple searches found no site; human recorded not_found_after_review'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_hlr_03', 'mi:harbor light repair:hastings', 'contact_channel', 'crew@harborlightrepair.example.invalid', 'https://registry.example.invalid/filing/harbor-light-repair', '2026-11-23T10:30:00.000Z', 'fixture-research', 'fixture: public email on the filing; verification pending'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_ccc_01', 'mi:corner cafe cleaning:hastings', 'research_link', 'https://registry.example.invalid/filing/corner-cafe-cleaning', 'https://registry.example.invalid/filing/corner-cafe-cleaning', '2026-11-22T11:20:00.000Z', 'fixture-research', ''),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_ccc_02', 'mi:corner cafe cleaning:hastings', 'website_check', 'https://cornercafe.example.invalid', 'https://search.example.invalid/?q=%22corner+cafe+cleaning%22+hastings', '2026-11-24T08:50:00.000Z', 'fixture-research', 'fixture: existing site recorded; redesign segment, separately reviewed'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_rad_01', 'mi:riverbend auto detailing:hastings', 'research_link', 'https://registry.example.invalid/filing/riverbend-auto-detailing', 'https://registry.example.invalid/filing/riverbend-auto-detailing', '2026-11-22T11:40:00.000Z', 'fixture-research', ''),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_llc_01', 'mi:lakeside lawn care:grand rapids', 'research_link', 'https://registry.example.invalid/filing/lakeside-lawn-care', 'https://registry.example.invalid/filing/lakeside-lawn-care', '2026-11-22T11:50:00.000Z', 'fixture-research', ''),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_hlr2_01', 'mi:harbor light roofing:hastings', 'research_link', 'https://registry.example.invalid/filing/harbor-light-roofing', 'https://registry.example.invalid/filing/harbor-light-roofing', '2026-11-22T10:45:00.000Z', 'fixture-research', ''),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_spw_01', 'mi:sunset pressure washing:hastings', 'research_link', 'https://registry.example.invalid/filing/sunset-pressure-washing', 'https://registry.example.invalid/filing/sunset-pressure-washing', '2026-11-22T12:00:00.000Z', 'fixture-research', ''),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_fpb_01', 'mi:front porch bakery:hastings', 'research_link', 'https://registry.example.invalid/filing/front-porch-bakery', 'https://registry.example.invalid/filing/front-porch-bakery', '2026-11-22T11:30:00.000Z', 'fixture-research', ''),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_fpb_02', 'mi:front porch bakery:hastings', 'contact_channel', 'hello@frontporchbakery.example.invalid', 'https://registry.example.invalid/filing/front-porch-bakery', '2026-11-23T13:00:00.000Z', 'fixture-research', 'fixture: public email on the filing'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'evd_wgp_01', 'mi:westside gutter pros:grandville', 'research_link', 'https://registry.example.invalid/filing/westside-gutter-pros', 'https://registry.example.invalid/filing/westside-gutter-pros', '2026-11-27T11:00:00.000Z', 'fixture-research', '');

-- 5. Lifecycle audit chains, one row per transition, creation marked by
--    from_state NULL. Harbor Light Roofing carries the longest chain
--    (discovered through opted_out) so lead detail and timeline have a full
--    story to read back.
INSERT INTO lead_lifecycle (workspace_id, transition_id, lead_id, from_state, to_state, reason, actor, occurred_at) VALUES
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_01', 'mi:harbor light roofing:hastings', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-20T09:05:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_02', 'mi:harbor light roofing:hastings', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-21T10:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_03', 'mi:harbor light roofing:hastings', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-22T10:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_04', 'mi:harbor light roofing:hastings', 'researched', 'needs_review', 'fixture: evidence collected; verification pending human review', 'fixture-research', '2026-11-23T11:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_05', 'mi:harbor light roofing:hastings', 'needs_review', 'review', 'fixture: human reviewed the searches; website not found after review', 'fixture-operator', '2026-11-24T09:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_06', 'mi:harbor light roofing:hastings', 'review', 'site_approved', 'fixture: site concept approved for outreach', 'fixture-operator', '2026-11-25T10:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_07', 'mi:harbor light roofing:hastings', 'site_approved', 'outreach_ready', 'fixture: draft prepared; suppression clear', 'fixture-operator', '2026-11-26T10:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_08', 'mi:harbor light roofing:hastings', 'outreach_ready', 'approved', 'fixture: human approved this draft and recipient', 'fixture-operator', '2026-11-27T09:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_09', 'mi:harbor light roofing:hastings', 'approved', 'sent', 'fixture: sent manually outside the system', 'fixture-operator', '2026-11-28T14:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr2_10', 'mi:harbor light roofing:hastings', 'sent', 'opted_out', 'fixture: owner replied asking not to be contacted', 'fixture-operator', '2026-11-29T08:15:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr_01', 'mi:harbor light repair:hastings', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-20T09:10:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr_02', 'mi:harbor light repair:hastings', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-21T10:10:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr_03', 'mi:harbor light repair:hastings', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-22T11:10:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_hlr_04', 'mi:harbor light repair:hastings', 'researched', 'needs_review', 'fixture: evidence collected; public contact channel unverified', 'fixture-research', '2026-11-23T12:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_ccc_01', 'mi:corner cafe cleaning:hastings', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-20T09:20:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_ccc_02', 'mi:corner cafe cleaning:hastings', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-21T10:20:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_ccc_03', 'mi:corner cafe cleaning:hastings', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-22T11:20:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_ccc_04', 'mi:corner cafe cleaning:hastings', 'researched', 'needs_review', 'fixture: evidence collected; existing site needs separate redesign review', 'fixture-research', '2026-11-23T12:20:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_ccc_05', 'mi:corner cafe cleaning:hastings', 'needs_review', 'review', 'fixture: redesign opportunity confirmed with evidence; separate review gate', 'fixture-operator', '2026-11-24T09:20:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_rad_01', 'mi:riverbend auto detailing:hastings', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-20T09:40:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_rad_02', 'mi:riverbend auto detailing:hastings', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-21T10:40:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_rad_03', 'mi:riverbend auto detailing:hastings', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-22T11:40:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_rad_04', 'mi:riverbend auto detailing:hastings', 'researched', 'needs_review', 'fixture: evidence collected; website status unknown', 'fixture-research', '2026-11-23T12:40:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_rad_05', 'mi:riverbend auto detailing:hastings', 'needs_review', 'hold', 'fixture: website check inconclusive - searches returned mixed results; hold pending owner-verified evidence', 'fixture-operator', '2026-11-26T09:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_llc_01', 'mi:lakeside lawn care:grand rapids', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-20T09:50:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_llc_02', 'mi:lakeside lawn care:grand rapids', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-21T10:50:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_llc_03', 'mi:lakeside lawn care:grand rapids', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-22T11:50:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_llc_04', 'mi:lakeside lawn care:grand rapids', 'researched', 'needs_review', 'fixture: evidence collected; intake row already marked do not contact', 'fixture-research', '2026-11-23T12:50:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_spw_01', 'mi:sunset pressure washing:hastings', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-20T10:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_spw_02', 'mi:sunset pressure washing:hastings', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-21T11:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_spw_03', 'mi:sunset pressure washing:hastings', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-22T12:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_spw_04', 'mi:sunset pressure washing:hastings', 'researched', 'needs_review', 'fixture: evidence collected; verification pending human review', 'fixture-research', '2026-11-23T13:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_spw_05', 'mi:sunset pressure washing:hastings', 'needs_review', 'suppressed', 'fixture: owner objection recorded during verification call; suppressed immediately', 'fixture-operator', '2026-11-25T15:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_fpb_01', 'mi:front porch bakery:hastings', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-20T09:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_fpb_02', 'mi:front porch bakery:hastings', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-21T10:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_fpb_03', 'mi:front porch bakery:hastings', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-22T11:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_fpb_04', 'mi:front porch bakery:hastings', 'researched', 'needs_review', 'fixture: evidence collected; verification pending human review', 'fixture-research', '2026-11-23T12:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_fpb_05', 'mi:front porch bakery:hastings', 'needs_review', 'review', 'fixture: human reviewed the searches; website not found after review', 'fixture-operator', '2026-11-25T08:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_wgp_01', 'mi:westside gutter pros:grandville', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-27T09:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_wgp_02', 'mi:westside gutter pros:grandville', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-27T10:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_wgp_03', 'mi:westside gutter pros:grandville', 'intake', 'researched', 'fixture: registration recorded from public filing', 'fixture-research', '2026-11-27T11:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_wgp_04', 'mi:westside gutter pros:grandville', 'researched', 'needs_review', 'fixture: evidence collected; public contact channel unverified', 'fixture-research', '2026-11-27T12:00:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_qhb_01', 'mi:quiet harbor books:grand rapids', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-ingest', '2026-11-27T09:30:00.000Z'),
  ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'tr_qhb_02', 'mi:quiet harbor books:grand rapids', 'discovered', 'intake', 'fixture: human recorded a verified registration row', 'fixture-ingest', '2026-11-27T12:00:00.000Z'),
  ('6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'tr_w2_01', 'mi:harbor light repair:hastings', NULL, 'discovered', 'fixture: same provisional key, second workspace; separate lead', 'fixture-ingest', '2026-11-29T09:00:00.000Z');
