import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the proposed lead store and lifecycle contract
// (docs/contracts/LEAD-STORE-AND-LIFECYCLE.md) against its DDL fixture,
// tests/fixtures/lead-store/schema.sql. The fixture is applied to a
// throwaway SQLite database (D1's dialect) and the store-level rules are
// rehearsed: workspace scoping, the dedupe boundary, the discovered entry
// state, suppression keyed by the provisional lead key, append-only
// evidence and lifecycle audit, frozen lifecycle rule rows with terminal
// states, the existing-site segment split, and lifecycle transition gating.
// After a deliberate, reviewed contract change, re-freeze the fixture and
// include the full diff in the PR.
//
// This is an offline SQLite rehearsal. A green run says nothing about live
// D1, wrangler migrations, the admin API, or the Sheets migration.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'lead-store', 'schema.sql');

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy;
// never re-freeze to make an unexplained failure green).
const FIXTURE_SHA256 = '86d0af2276936c00d73c51243ae668a68c520703f52a8f6012d3f58c07398b5c';

const WORKSPACE = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41'; // fictional fixture workspace
const OTHER_WORKSPACE = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52'; // fictional second workspace
const LEAD = 'mi:harbor light repair:hastings'; // same fictional lead as the claim-bundle fixtures
const OTHER_LEAD = 'mi:corner cafe cleaning:hastings'; // fictional second lead
const T = '2026-12-02T12:00:00.000Z'; // frozen fixture clock

// The frozen lifecycle rule seed: the lifecycle doc's transition table plus
// the completion of its hold rule (hold exits only into a re-review gate).
const EXPECTED_RULES = [
  'discovered -> intake',
  'intake -> researched',
  'researched -> needs_review',
  'needs_review -> review',
  'needs_review -> hold',
  'needs_review -> suppressed',
  'hold -> needs_review',
  'hold -> review',
  'review -> site_approved',
  'review -> hold',
  'review -> suppressed',
  'site_approved -> outreach_ready',
  'outreach_ready -> approved',
  'outreach_ready -> hold',
  'approved -> sent',
  'approved -> hold',
  'approved -> suppressed',
  'sent -> engaged',
  'sent -> converted',
  'sent -> opted_out',
  'engaged -> claim',
  'engaged -> converted',
  'engaged -> opted_out',
  'claim -> launched',
  'claim -> declined',
  'launched -> service',
  'launched -> closed',
  'converted -> service',
  'converted -> closed'
].sort();

const STATES = [
  'discovered', 'intake', 'researched', 'needs_review', 'review', 'hold',
  'site_approved', 'outreach_ready', 'approved', 'sent', 'engaged', 'claim',
  'launched', 'converted', 'declined', 'service', 'closed', 'opted_out', 'suppressed'
];

let checks = 0;
let tempDir = null;
const fail = (message) => {
  if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {} }
  console.error('FAIL: ' + message);
  process.exit(1);
};
const ok = () => { checks += 1; };

// sqlite3 CLI conventions used below: every invocation reads a script from
// stdin, starts with .bail on (stop and exit non-zero at the first error)
// and PRAGMA foreign_keys = ON (D1 enforces foreign keys; the CLI default
// is off, so the pragma rehearses D1 semantics).
const runScript = (db, script) =>
  execFileSync('sqlite3', [db, '-noheader', '-list'], {
    input: '.bail on\nPRAGMA foreign_keys = ON;\n' + script,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  });
const sql = (db, statement) => runScript(db, statement).trim();
// expectAbort counts its own assertion (ok() inside), so a call site must
// never add a second ok(). The fragment must identify the exact failing
// named CHECK constraint or trigger message — never a bare 'CHECK
// constraint failed', which an unrelated CHECK failure would also match.
const expectAbort = (db, statement, fragment, label) => {
  let error = null;
  try { runScript(db, statement); } catch (e) { error = e; }
  if (!error) fail(label + ': statement was accepted, expected abort');
  const stderr = String(error.stderr ?? '');
  if (!stderr.includes(fragment)) {
    fail(label + ': expected stderr to include "' + fragment + '" but got: ' + stderr.trim());
  }
  ok();
};

// 1. Preflight: the sqlite3 CLI must be available (offline; no network).
try { execFileSync('sqlite3', ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] }); }
catch { fail('sqlite3 CLI not found — the offline rehearsal cannot run'); }

// 2. The fixture is frozen: byte-for-byte.
const fixture = fs.readFileSync(fixturePath);
if (createHash('sha256').update(fixture).digest('hex') !== FIXTURE_SHA256)
  fail('tests/fixtures/lead-store/schema.sql drifted from the pinned digest — re-freeze deliberately or revert');
ok();

tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-store-check-'));
const db = path.join(tempDir, 'lead-store.db');
const db2 = path.join(tempDir, 'lead-store-fk-off.db');

// 3. The DDL applies cleanly to a fresh database.
try { runScript(db, fixture.toString('utf8')); } catch (e) {
  fail('fixture does not apply cleanly: ' + String(e.stderr ?? e.message).trim());
}
ok();

// 4. Structure: the six contracted tables and eleven store-level triggers.
if (sql(db, "SELECT group_concat(name, char(10)) FROM (SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name);")
  !== 'lead\nlead_evidence\nlead_lifecycle\nlead_lifecycle_rule\nsuppression\nworkspace')
  fail('contracted table set is wrong or incomplete');
ok();
const triggers = sql(db, "SELECT group_concat(name, char(10)) FROM (SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name);").split('\n').sort();
const expectedTriggers = [
  'lead_enters_discovered',
  'lead_evidence_append_only_delete', 'lead_evidence_append_only_update',
  'lead_lifecycle_append_only_delete', 'lead_lifecycle_append_only_update',
  'lead_lifecycle_rule_frozen_delete', 'lead_lifecycle_rule_frozen_update',
  'lead_lifecycle_rule_no_terminal_source',
  'lead_state_follows_rule', 'suppression_never_delete', 'suppression_never_update'
].sort();
if (JSON.stringify(triggers) !== JSON.stringify(expectedTriggers))
  fail('store-level trigger set is wrong or incomplete: ' + triggers.join(', '));
ok();

// 5. Workspace scoping: every lead-data table's first primary-key column is
//    workspace_id, and no lead-data table has a global primary key.
for (const table of ['lead', 'suppression', 'lead_evidence', 'lead_lifecycle', 'lead_lifecycle_rule']) {
  if (sql(db, "SELECT name FROM pragma_table_info('" + table + "') WHERE pk = 1;") !== 'workspace_id')
    fail(table + ' primary key does not start with workspace_id');
  ok();
}
// The V1 -> V2 renames are pinned: score -> opportunity_score, status ->
// state, plus the segment; do_not_contact is never a lead column again.
const leadColumns = sql(db, "SELECT count(*) FROM pragma_table_info('lead');").split('\n')[0];
if (leadColumns !== '24') fail('lead column count drifted from the contract: ' + leadColumns);
ok();
for (const column of ['opportunity_score', 'state', 'segment']) {
  if (sql(db, "SELECT count(*) FROM pragma_table_info('lead') WHERE name = '" + column + "';") !== '1')
    fail('lead is missing contracted column ' + column);
  ok();
}
if (sql(db, "SELECT count(*) FROM pragma_table_info('lead') WHERE name = 'do_not_contact';") !== '0')
  fail('do_not_contact must live in suppression rows, never as a lead column');
ok();

// 6. The frozen lifecycle rule seed: exact set, terminal states without
//    outgoing rules, hold exiting only into re-review, every state except
//    the entry state reachable.
const rules = sql(db, "SELECT from_state || ' -> ' || to_state FROM lead_lifecycle_rule WHERE workspace_id = '" + WORKSPACE + "' ORDER BY from_state, to_state;").split('\n');
if (JSON.stringify(rules) !== JSON.stringify(EXPECTED_RULES))
  fail('lifecycle rule seed drifted from the frozen contract:\n  got:      ' + rules.join(', ')
    + '\n  expected: ' + EXPECTED_RULES.join(', '));
ok();
if (sql(db, "SELECT count(*) FROM lead_lifecycle_rule WHERE from_state IN ('opted_out','suppressed');") !== '0')
  fail('opted_out and suppressed must be terminal: no outgoing rules');
ok();
const holdExits = sql(db, "SELECT to_state FROM lead_lifecycle_rule WHERE from_state = 'hold' ORDER BY to_state;").split('\n');
if (JSON.stringify(holdExits) !== JSON.stringify(['needs_review', 'review']))
  fail('hold must exit only into a re-review gate (needs_review, review), got: ' + holdExits.join(', '));
ok();
const unreachable = STATES.filter((state) => state !== 'discovered'
  && sql(db, "SELECT count(*) FROM lead_lifecycle_rule WHERE to_state = '" + state + "';") === '0');
if (unreachable.length) fail('seeded rules never reach state(s): ' + unreachable.join(', '));
ok();

// 7. Tenancy: leads and rules are scoped; nothing global exists.
expectAbort(db, "INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, source_url, operating_verified, website_status, contact_verified, opportunity_score, segment, state, created_at, updated_at) VALUES ('11111111-1111-4111-8111-111111111111', '" + LEAD + "', 'X', 'Hastings', '2026-11-20', 'https://registry.example.invalid/x', 'yes', 'not_found_after_review', 'yes', 50, 'no_site', 'discovered', '" + T + "', '" + T + "');",
  'FOREIGN KEY constraint failed', 'lead under an unknown workspace');

// 8. Dedupe boundary: the pair (workspace_id, lead_id) is one row; the same
//    provisional key in another workspace is a different lead.
const insertLead = (workspace, leadId, name) =>
  "INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, industry, source_url, operating_verified, website_status, public_email, contact_verified, opportunity_score, segment, state, created_at, updated_at) VALUES ('"
  + workspace + "', '" + leadId + "', '" + name + "', 'Hastings', '2026-11-20', 'Landscaping', 'https://registry.example.invalid/filing', 'yes', 'not_found_after_review', 'crew@example.invalid', 'yes', 85, 'no_site', 'discovered', '" + T + "', '" + T + "');";
try { runScript(db, insertLead(WORKSPACE, LEAD, 'Harbor Light Repair')); } catch (e) {
  fail('fixture lead insert failed: ' + String(e.stderr ?? e.message).trim());
}
ok();
expectAbort(db, insertLead(WORKSPACE, LEAD, 'Harbor Light Repair'),
  'UNIQUE constraint failed', 'duplicate (workspace_id, lead_id) accepted');
try { runScript(db, "INSERT INTO workspace (workspace_id, slug, created_at, note) VALUES ('" + OTHER_WORKSPACE + "', 'fixture-workspace-b', '" + T + "', 'Fictional; never contact.');"); } catch (e) {
  fail('second workspace insert failed: ' + String(e.stderr ?? e.message).trim());
}
try { runScript(db, insertLead(OTHER_WORKSPACE, LEAD, 'Harbor Light Repair')); } catch (e) {
  fail('same provisional key in a second workspace must be a separate lead: ' + String(e.stderr ?? e.message).trim());
}
ok();
if (sql(db, 'SELECT count(*) FROM lead;') !== '2')
  fail('two workspaces holding the same key must be two lead rows');
ok();

// 9. Entry state: a lead is INSERTed only as discovered, so the
//    site-approval and outreach gates cannot be bypassed by inserting
//    'approved' or 'sent' directly; every other state is reached by a
//    rule-gated UPDATE. The one-time V1 migration is the sole documented
//    exception (contract section 4).
const entryProbe = (state) =>
  "INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, source_url, operating_verified, website_status, contact_verified, opportunity_score, segment, state, created_at, updated_at) VALUES ('"
  + WORKSPACE + "', 'mi:entry state probe:hastings', 'Entry State Probe', 'Hastings', '2026-11-20', 'https://registry.example.invalid/x', 'yes', 'not_found_after_review', 'yes', 50, 'no_site', '" + state + "', '" + T + "', '" + T + "');";
expectAbort(db, entryProbe('approved'),
  'a lead enters the store as discovered', 'lead inserted directly as approved, bypassing the site-approval gate');
expectAbort(db, entryProbe('sent'),
  'a lead enters the store as discovered', 'lead inserted directly as sent, bypassing the outreach gate');

// 10. Lifecycle gating: legal transitions pass, illegal ones abort, and the
//    rule set is per workspace (the second workspace has none seeded).
runScript(db, "UPDATE lead SET state = 'intake', updated_at = '" + T + "' WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';");
if (sql(db, "SELECT state FROM lead WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';") !== 'intake')
  fail('legal transition discovered -> intake did not apply');
ok();
expectAbort(db, "UPDATE lead SET state = 'approved' WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';",
  'no lifecycle rule for this lead state transition', 'ungated transition intake -> approved accepted');
expectAbort(db, "UPDATE lead SET state = 'intake' WHERE workspace_id = '" + OTHER_WORKSPACE + "' AND lead_id = '" + LEAD + "';",
  'no lifecycle rule for this lead state transition', 'second workspace must have no seeded rules');
expectAbort(db, "INSERT INTO lead_lifecycle_rule (workspace_id, from_state, to_state) VALUES ('" + WORKSPACE + "', 'hold', 'hold');",
  'CHECK constraint failed: lead_lifecycle_rule_no_self_transition', 'self-transition rule accepted');
// Frozen rule rows: opted_out/suppressed never gain an outgoing rule, and
// no rule row is ever updated or deleted. Idempotent provisioning
// (INSERT OR IGNORE) stays legal and must not add rows.
expectAbort(db, "INSERT INTO lead_lifecycle_rule (workspace_id, from_state, to_state) VALUES ('" + WORKSPACE + "', 'opted_out', 'review');",
  'no lifecycle rule may ever leave them', 'rule out of opted_out accepted');
expectAbort(db, "INSERT INTO lead_lifecycle_rule (workspace_id, from_state, to_state) VALUES ('" + WORKSPACE + "', 'suppressed', 'review');",
  'no lifecycle rule may ever leave them', 'rule out of suppressed accepted');
expectAbort(db, "UPDATE lead_lifecycle_rule SET to_state = 'intake' WHERE workspace_id = '" + WORKSPACE + "' AND from_state = 'intake' AND to_state = 'researched';",
  'a rule row is never updated', 'lifecycle rule update accepted');
expectAbort(db, "DELETE FROM lead_lifecycle_rule WHERE workspace_id = '" + WORKSPACE + "' AND from_state = 'intake';",
  'a rule row is never deleted', 'lifecycle rule delete accepted');
try { runScript(db, "INSERT OR IGNORE INTO lead_lifecycle_rule (workspace_id, from_state, to_state) VALUES ('" + WORKSPACE + "', 'discovered', 'intake');"); } catch (e) {
  fail('idempotent rule re-seed must stay accepted: ' + String(e.stderr ?? e.message).trim());
}
ok();
if (sql(db, "SELECT count(*) FROM lead_lifecycle_rule;") !== String(EXPECTED_RULES.length))
  fail('rule re-seed must not add rows: expected ' + EXPECTED_RULES.length + ' rules');
ok();

// 11. Suppression: keyed by the provisional key, applies with no lead row,
//     and rows are never edited or deleted.
try { runScript(db, "INSERT INTO suppression (workspace_id, lead_id, reason, suppressed_at, suppressed_by, note) VALUES ('" + WORKSPACE + "', 'mi:ghost business:hastings', 'reply_opt_out', '" + T + "', 'fixture-runner', 'Fictional; never contact.');"); } catch (e) {
  fail('suppression for a key with no lead row must be accepted: ' + String(e.stderr ?? e.message).trim());
}
ok();
expectAbort(db, "UPDATE suppression SET note = 'edited' WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = 'mi:ghost business:hastings';",
  'suppression rows are never edited', 'suppression update accepted');
expectAbort(db, "DELETE FROM suppression WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = 'mi:ghost business:hastings';",
  'suppression rows are never deleted', 'suppression delete accepted');
expectAbort(db, "INSERT INTO suppression (workspace_id, lead_id, reason, suppressed_at, suppressed_by) VALUES ('" + WORKSPACE + "', '" + LEAD + "', 'spam', '" + T + "', 'fixture-runner');",
  'CHECK constraint failed: suppression_reason_domain', 'suppression with an unconstrained reason accepted');

// 12. Evidence: append-only, bound to (workspace_id, lead_id); a private
//     contact kind is not representable.
try { runScript(db, "INSERT INTO lead_evidence (workspace_id, evidence_id, lead_id, kind, observed, source_url, observed_at, recorded_by, note) VALUES ('" + WORKSPACE + "', 'evd_fixture_1', '" + LEAD + "', 'research_link', 'https://registry.example.invalid/filing/harbor-light', 'https://registry.example.invalid/filing/harbor-light', '" + T + "', 'fixture-runner', 'Fictional; never contact.');"); } catch (e) {
  fail('evidence insert failed: ' + String(e.stderr ?? e.message).trim());
}
ok();
try { runScript(db, insertLead(WORKSPACE, OTHER_LEAD, 'Corner Cafe Cleaning')); } catch (e) {
  fail('second fixture lead insert failed: ' + String(e.stderr ?? e.message).trim());
}
expectAbort(db, "INSERT INTO lead_evidence (workspace_id, evidence_id, lead_id, kind, observed, observed_at, recorded_by) VALUES ('" + OTHER_WORKSPACE + "', 'evd_fixture_2', '" + OTHER_LEAD + "', 'research_link', 'https://registry.example.invalid/x', '" + T + "', 'fixture-runner');",
  'FOREIGN KEY constraint failed', 'cross-workspace evidence accepted');
expectAbort(db, "INSERT INTO lead_evidence (workspace_id, evidence_id, lead_id, kind, observed, observed_at, recorded_by) VALUES ('" + WORKSPACE + "', 'evd_fixture_3', '" + LEAD + "', 'personal_email', 'crew@example.invalid', '" + T + "', 'fixture-runner');",
  'CHECK constraint failed: lead_evidence_kind_domain', 'non-public evidence kind accepted');
expectAbort(db, "UPDATE lead_evidence SET note = 'edited' WHERE workspace_id = '" + WORKSPACE + "' AND evidence_id = 'evd_fixture_1';",
  'lead_evidence is append-only', 'evidence update accepted');
expectAbort(db, "DELETE FROM lead_evidence WHERE workspace_id = '" + WORKSPACE + "' AND evidence_id = 'evd_fixture_1';",
  'lead_evidence is append-only', 'evidence delete accepted');

// 13. Lifecycle audit: append-only, creation marked by from_state NULL, and
//     from_state = to_state is not representable.
try { runScript(db, "INSERT INTO lead_lifecycle (workspace_id, transition_id, lead_id, from_state, to_state, reason, actor, occurred_at) VALUES ('" + WORKSPACE + "', 'tr_fixture_1', '" + LEAD + "', NULL, 'discovered', 'fixture: source row suggested an opening', 'fixture-runner', '" + T + "');"); } catch (e) {
  fail('creation audit row failed: ' + String(e.stderr ?? e.message).trim());
}
ok();
expectAbort(db, "INSERT INTO lead_lifecycle (workspace_id, transition_id, lead_id, from_state, to_state, reason, actor, occurred_at) VALUES ('" + WORKSPACE + "', 'tr_fixture_2', '" + LEAD + "', 'intake', 'intake', 'fixture: no-op', 'fixture-runner', '" + T + "');",
  'CHECK constraint failed: lead_lifecycle_no_self_transition', 'self-transition audit row accepted');
expectAbort(db, "INSERT INTO lead_lifecycle (workspace_id, transition_id, lead_id, from_state, to_state, reason, actor, occurred_at) VALUES ('" + OTHER_WORKSPACE + "', 'tr_fixture_3', '" + OTHER_LEAD + "', NULL, 'discovered', 'fixture: wrong workspace', 'fixture-runner', '" + T + "');",
  'FOREIGN KEY constraint failed', 'cross-workspace audit row accepted');
expectAbort(db, "UPDATE lead_lifecycle SET reason = 'edited' WHERE workspace_id = '" + WORKSPACE + "' AND transition_id = 'tr_fixture_1';",
  'lead_lifecycle is append-only', 'audit update accepted');
expectAbort(db, "DELETE FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND transition_id = 'tr_fixture_1';",
  'lead_lifecycle is append-only', 'audit delete accepted');

// 14. The lead CHECK battery: contracted value domains, the V1 key shape,
//     the score range, the registered_date text shape, and the
//     existing-site segment split.
expectAbort(db, insertLead(WORKSPACE, 'mi:bad key', 'Bad Key Co'),
  'CHECK constraint failed: lead_id_shape', 'lead_id outside the mi:<name>:<city> shape accepted');
expectAbort(db, "UPDATE lead SET opportunity_score = 101 WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';",
  'CHECK constraint failed: lead_score_range', 'opportunity_score above 100 accepted');
expectAbort(db, "UPDATE lead SET opportunity_score = -1 WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';",
  'CHECK constraint failed: lead_score_range', 'opportunity_score below 0 accepted');
// A V1-only status value ('drafted') never enters the store: the entry
// trigger fires before the state-domain CHECK (triggers run first), so the
// domain CHECK remains defense in depth behind the entry and gating
// triggers rather than a directly reachable abort.
expectAbort(db, "INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, source_url, operating_verified, website_status, contact_verified, opportunity_score, segment, state, created_at, updated_at) VALUES ('" + WORKSPACE + "', 'mi:v1 status value:hastings', 'V1 Status Co', 'Hastings', '2026-11-20', 'https://registry.example.invalid/x', 'yes', 'not_found_after_review', 'yes', 50, 'no_site', 'drafted', '" + T + "', '" + T + "');",
  'a lead enters the store as discovered', 'V1-only status value entered the store as a state');
expectAbort(db, "UPDATE lead SET segment = 'anything' WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';",
  'CHECK constraint failed: lead_segment_domain', 'unconstrained segment accepted');
expectAbort(db, "UPDATE lead SET website_status = 'gone' WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';",
  'CHECK constraint failed: lead_website_status_domain', 'unconstrained website_status accepted');
expectAbort(db, "INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, source_url, operating_verified, website_status, contact_verified, opportunity_score, segment, state, created_at, updated_at) VALUES ('" + WORKSPACE + "', 'mi:date shape test:hastings', 'X', 'Hastings', '2026/11/20', 'https://registry.example.invalid/x', 'yes', 'not_found_after_review', 'yes', 50, 'no_site', 'discovered', '" + T + "', '" + T + "');",
  'CHECK constraint failed: lead_registered_date_shape', 'registered_date outside plain YYYY-MM-DD accepted');
// The existing-site segment split: website_status='existing' never carries
// segment='no_site' (V1 'existing' keeps hold; redesign is a separately
// gated segment), on INSERT and on UPDATE alike.
expectAbort(db, "INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, source_url, operating_verified, website_status, contact_verified, opportunity_score, segment, state, created_at, updated_at) VALUES ('" + WORKSPACE + "', 'mi:existing site probe:hastings', 'Existing Site Probe', 'Hastings', '2026-11-20', 'https://registry.example.invalid/x', 'yes', 'existing', 'yes', 50, 'no_site', 'discovered', '" + T + "', '" + T + "');",
  'CHECK constraint failed: lead_existing_site_not_no_site', 'existing website inserted with the no_site segment');
expectAbort(db, "UPDATE lead SET website_status = 'existing' WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LEAD + "';",
  'CHECK constraint failed: lead_existing_site_not_no_site', 'existing website kept the no_site segment');
try { runScript(db, "UPDATE lead SET website_status = 'existing', segment = 'hold' WHERE workspace_id = '" + OTHER_WORKSPACE + "' AND lead_id = '" + LEAD + "';"); } catch (e) {
  fail('an existing site on hold must stay representable: ' + String(e.stderr ?? e.message).trim());
}
ok();

// 15. Without the pragma, the CLI's default is foreign keys off; the D1
//     rehearsal above runs with them on. Nothing in the fixture depends on
//     a connection pragma: the triggers and CHECKs fire either way.
try {
  execFileSync('sqlite3', [db2, '-noheader', '-list'], {
    input: '.bail on\n' + fixture.toString('utf8')
      + "\nINSERT INTO suppression (workspace_id, lead_id, reason, suppressed_at, suppressed_by) VALUES ('" + WORKSPACE + "', 'mi:ghost business:hastings', 'reply_opt_out', '" + T + "', 'fixture-runner');"
      + "\nDELETE FROM suppression;",
    encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']
  });
  fail('suppression delete trigger must fire with foreign keys off');
} catch (e) {
  if (!String(e.stderr ?? '').includes('suppression rows are never deleted'))
    fail('trigger enforcement changed with foreign keys off: ' + String(e.stderr ?? e.message).trim());
}
ok();

fs.rmSync(tempDir, { recursive: true, force: true });
tempDir = null;

console.log('PASS: lead-store fixture — ' + checks + ' assertions over 6 tables and 11 triggers; '
  + EXPECTED_RULES.length + ' seeded lifecycle rules (terminal opted_out/suppressed, frozen rule rows, hold exits only into re-review); '
  + 'workspace scoping, dedupe boundary, discovered entry state, existing-site segment split, suppression-before-lead-row, '
  + 'append-only audit and transition gating rehearsed offline against SQLite; fixture sha256 ' + FIXTURE_SHA256.slice(0, 12) + '…');
