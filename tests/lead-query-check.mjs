import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the proposed lead query and operator views contract
// (docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md) against its data fixture,
// tests/fixtures/lead-query/seed.sql, which applies on top of the frozen
// lead-store DDL fixture. Both fixtures are applied to a throwaway SQLite
// database (D1's dialect, foreign keys on) and the operator-facing read model
// is rehearsed: list search/filters/sort/pagination, the two-score payload
// shapes (engagement_score reserved as null in v1), the review queues, lead
// detail (evidence, timeline, suppression, allowed transitions), manual
// qualification with rule-first rejection, hold exits, terminal states,
// batch per-lead outcomes, and workspace scoping. After a deliberate,
// reviewed contract change, re-freeze the fixtures and include the full diff
// in the PR. The lead-store schema is pinned here too: a schema change that
// breaks this rehearsal is a joint re-review with workstream E.
//
// This is an offline SQLite rehearsal. A green run says nothing about live
// D1, the admin API, a dashboard UI, or the Sheets migration.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(root, 'tests', 'fixtures', 'lead-store', 'schema.sql');
const seedPath = path.join(root, 'tests', 'fixtures', 'lead-query', 'seed.sql');

// The fixtures are contract data: their SHA-256 is pinned here. A change
// fails these lines until the pins are updated deliberately (AGENTS.md
// freeze policy; never re-freeze to make an unexplained failure green).
const SCHEMA_SHA256 = '86d0af2276936c00d73c51243ae668a68c520703f52a8f6012d3f58c07398b5c';
const SEED_SHA256 = 'fbb2fca2ec35114560d2445032ae21d7f52bb4834e147d20f9e0f9e8cf6140cb';

const WORKSPACE = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41'; // fictional fixture workspace
const OTHER_WORKSPACE = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52'; // fictional second workspace
const MUT = '2026-12-02T13:00:00.000Z'; // frozen clock for every mutation the check applies

// Fictional fixture leads (all .invalid, never contact).
const REPAIR = 'mi:harbor light repair:hastings';
const ROOFING = 'mi:harbor light roofing:hastings';
const CAFE = 'mi:corner cafe cleaning:hastings';
const DETAILING = 'mi:riverbend auto detailing:hastings';
const LAWN = 'mi:lakeside lawn care:grand rapids';
const WASHING = 'mi:sunset pressure washing:hastings';
const BAKERY = 'mi:front porch bakery:hastings';
const GUTTERS = 'mi:westside gutter pros:grandville';
const BOOKS = 'mi:quiet harbor books:grand rapids';
const GHOST = 'mi:ghost business:hastings';
const MISSING = 'mi:no such business:hastings';

let checks = 0;
let tempDir = null;
const fail = (message) => {
  if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {} }
  console.error('FAIL: ' + message);
  process.exit(1);
};
const ok = () => { checks += 1; };
const expect = (actual, expected, label) => {
  if (actual !== expected)
    fail(label + ': expected ' + JSON.stringify(expected) + ' but got ' + JSON.stringify(actual));
  ok();
};
const expectList = (out, expected, label) =>
  expect(JSON.stringify(out === '' ? [] : out.split('\n')), JSON.stringify(expected), label);

// sqlite3 CLI conventions: every invocation reads a script from stdin, starts
// with .bail on and PRAGMA foreign_keys = ON (D1 enforces foreign keys; the
// CLI default is off, so the pragma rehearses D1 semantics).
const runScript = (db, script, withHeaders = false) =>
  execFileSync('sqlite3', [db, '-list', ...(withHeaders ? ['-header'] : ['-noheader'])], {
    input: '.bail on\nPRAGMA foreign_keys = ON;\n' + script,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  });
const sql = (db, statement) => runScript(db, statement).trim();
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

// 2. Both fixtures are frozen byte-for-byte, and the schema pin is the same
//    one tests/lead-store-check.mjs holds: a schema re-freeze must be joint.
const schema = fs.readFileSync(schemaPath);
if (createHash('sha256').update(schema).digest('hex') !== SCHEMA_SHA256)
  fail('tests/fixtures/lead-store/schema.sql drifted from the pinned digest — joint re-review with workstream E');
ok();
const seed = fs.readFileSync(seedPath);
if (createHash('sha256').update(seed).digest('hex') !== SEED_SHA256)
  fail('tests/fixtures/lead-query/seed.sql drifted from the pinned digest — re-freeze deliberately or revert');
ok();

tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-query-check-'));
const db = path.join(tempDir, 'lead-query.db');

// 3. The frozen DDL, then the frozen seed, apply cleanly to a fresh database.
try { runScript(db, schema.toString('utf8')); } catch (e) {
  fail('lead-store fixture does not apply cleanly: ' + String(e.stderr ?? e.message).trim());
}
ok();
try { runScript(db, seed.toString('utf8')); } catch (e) {
  fail('lead-query seed does not apply cleanly on top of the lead-store fixture: ' + String(e.stderr ?? e.message).trim());
}
ok();
// The migration-style load re-creates the entry-state trigger: later inserts stay gated.
try {
  runScript(db, "INSERT INTO lead (workspace_id, lead_id, business_name, city, registered_date, source_url, operating_verified, website_status, contact_verified, opportunity_score, segment, state, created_at, updated_at) VALUES ('5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41', 'mi:gate probe:hastings', 'Gate Probe', 'Hastings', '2026-11-30', 'https://registry.example.invalid/x', 'yes', 'unknown', 'yes', 50, 'no_site', 'approved', '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z');");
  fail('seed left lead_enters_discovered dropped: a lead was inserted directly as approved');
} catch (e) {
  if (!String(e.stderr ?? e.message).includes('a lead enters the store as discovered')) throw e;
}
ok();

// 4. Fixture shape sanity: the counts the rest of the rehearsal depends on.
expect(sql(db, "SELECT count(*) FROM lead WHERE workspace_id = '" + WORKSPACE + "';"), '9', 'fixture lead count (workspace 1)');
expect(sql(db, "SELECT count(*) FROM lead WHERE workspace_id = '" + OTHER_WORKSPACE + "';"), '1', 'fixture lead count (workspace 2)');
expect(sql(db, "SELECT count(*) FROM suppression;"), '4', 'fixture suppression count');
expect(sql(db, 'SELECT count(*) FROM lead_evidence;'), '12', 'fixture evidence count');
expect(sql(db, 'SELECT count(*) FROM lead_lifecycle;'), '45', 'fixture lifecycle count');
expect(sql(db, "SELECT count(*) FROM lead_lifecycle_rule WHERE workspace_id = '" + WORKSPACE + "';"), '29', 'workspace 1 rule count');
expect(sql(db, "SELECT count(*) FROM lead_lifecycle_rule WHERE workspace_id = '" + OTHER_WORKSPACE + "';"), '29', 'workspace 2 rule count');

// 5. The frozen list row shape: 14 columns, engagement_score present as a
//    reserved slot, suppression_reasons as the visible flag. Nothing may
//    merge the two scores or rename opportunity_score back to score.
const FILTER_KEYS = new Set(['q', 'states', 'segment', 'industry', 'city', 'website_status',
  'operating_verified', 'contact_verified', 'opportunity_score_min', 'opportunity_score_max', 'suppression']);
const SORTS = {
  default: 'l.opportunity_score DESC, l.updated_at DESC, l.lead_id ASC',
  updated: 'l.updated_at DESC, l.lead_id ASC'
};
const FULL_ROW = 'l.workspace_id, l.lead_id, l.business_name, l.city, l.industry, l.state, l.segment, '
  + 'l.website_status, l.opportunity_score, NULL AS engagement_score, l.operating_verified, l.contact_verified, '
  + "COALESCE((SELECT group_concat(reason, ',') FROM (SELECT reason FROM suppression WHERE workspace_id = l.workspace_id AND lead_id = l.lead_id ORDER BY reason)), '') AS suppression_reasons, "
  + 'l.updated_at';
const listWhere = (ws, filters = {}) => {
  const where = ["l.workspace_id = '" + ws + "'"];
  for (const [key, value] of Object.entries(filters)) {
    if (!FILTER_KEYS.has(key)) fail('unknown list filter key: ' + key + ' — the frozen vocabulary is docs/contracts section 2');
    if (key === 'q') where.push("(l.business_name COLLATE NOCASE LIKE '%' || '" + value + "' || '%' OR l.city COLLATE NOCASE LIKE '%' || '" + value + "' || '%')");
    else if (key === 'states') where.push('l.state IN (' + value.map((state) => "'" + state + "'").join(', ') + ')');
    else if (key === 'segment') where.push("l.segment = '" + value + "'");
    else if (key === 'industry') where.push("l.industry COLLATE NOCASE LIKE '%' || '" + value + "' || '%'");
    else if (key === 'city') where.push("l.city COLLATE NOCASE = '" + value + "'");
    else if (key === 'website_status') where.push("l.website_status = '" + value + "'");
    else if (key === 'operating_verified' || key === 'contact_verified') where.push('l.' + key + " = '" + value + "'");
    else if (key === 'opportunity_score_min') where.push('l.opportunity_score >= ' + value);
    else if (key === 'opportunity_score_max') where.push('l.opportunity_score <= ' + value);
    else if (key === 'suppression') where.push((value ? '' : 'NOT ') + 'EXISTS (SELECT 1 FROM suppression s WHERE s.workspace_id = l.workspace_id AND s.lead_id = l.lead_id)');
  }
  return where.join(' AND ');
};
const listSql = (ws, filters = {}, sort = 'default', limit = -1, offset = 0, projection = FULL_ROW) => {
  if (!Object.prototype.hasOwnProperty.call(SORTS, sort)) fail('unknown sort key: ' + sort + ' — the frozen vocabulary is docs/contracts section 2');
  return 'SELECT ' + projection + ' FROM lead l WHERE ' + listWhere(ws, filters) + ' ORDER BY ' + SORTS[sort]
    + (limit >= 0 ? ' LIMIT ' + limit + ' OFFSET ' + offset : '');
};
const listIds = (ws, filters = {}, sort = 'default', limit = -1, offset = 0) =>
  sql(db, listSql(ws, filters, sort, limit, offset, 'l.lead_id') + ';');
const defaultOrder = [ROOFING, REPAIR, BAKERY, CAFE, DETAILING, BOOKS, GUTTERS, LAWN, WASHING];

// Row shape: the header of the frozen list SELECT is exactly the 14 contract
// columns, in order, with the two scores as separate fields.
const headerLine = runScript(db, listSql(WORKSPACE, {}, 'default', 1) + ';\n', true).split('\n')[0];
expect(headerLine, 'workspace_id|lead_id|business_name|city|industry|state|segment|website_status|opportunity_score|engagement_score|operating_verified|contact_verified|suppression_reasons|updated_at', 'frozen list row shape');
expectList(listIds(WORKSPACE), defaultOrder, 'default list order (opportunity_score DESC, updated_at DESC, lead_id ASC)');

// engagement_score is null in every v1 list row: the slot exists and no view
// collapses the two measures (contract section 1).
expect(sql(db, 'SELECT count(*) FROM (' + listSql(WORKSPACE) + ') WHERE engagement_score IS NOT NULL;'), '0', 'every list row must carry engagement_score NULL in v1');
expect(sql(db, 'SELECT count(*) FROM (' + listSql(WORKSPACE) + ") WHERE suppression_reasons = 'reply_opt_out';"), '1', 'suppression is a visible flag on list rows');
expectList(sql(db, "SELECT suppression_reasons FROM (" + listSql(WORKSPACE) + ") WHERE lead_id = '" + LAWN + "';"), ['intake_do_not_contact'], 'suppressed leads are not hidden from lists');
// Lists never leak the second workspace, even for the same provisional key.
expect(sql(db, 'SELECT count(*) FROM (' + listSql(WORKSPACE) + ") WHERE workspace_id <> '" + WORKSPACE + "';"), '0', 'list rows outside the requested workspace');

// 6. Every documented filter (contract section 2), default sort unless said
//    otherwise. Filters combine with AND; all values are fixture constants.
const filterCases = [
  [{ q: 'harbor' }, [ROOFING, REPAIR, BOOKS], 'q matches business_name substring'],
  [{ q: 'hastings' }, [ROOFING, REPAIR, BAKERY, CAFE, DETAILING, WASHING], 'q matches city substring'],
  [{ q: 'REPAIR' }, [REPAIR], 'q is case-insensitive'],
  [{ q: 'zzz' }, [], 'q with no match is empty'],
  [{ states: ['needs_review', 'hold'] }, [REPAIR, DETAILING, GUTTERS, LAWN], 'states set filter'],
  [{ segment: 'redesign' }, [CAFE], 'segment filter'],
  [{ segment: 'no_site' }, [ROOFING, REPAIR, BAKERY, BOOKS, GUTTERS, LAWN, WASHING], 'segment no_site excludes redesign and hold segments'],
  [{ industry: 'LAND' }, [LAWN], 'industry substring, case-insensitive'],
  [{ city: 'grand rapids' }, [BOOKS, LAWN], 'city exact, case-insensitive'],
  [{ website_status: 'existing' }, [CAFE], 'website_status filter'],
  [{ website_status: 'not_found_after_review' }, [ROOFING, REPAIR, BAKERY], 'website_status not_found_after_review filter'],
  [{ operating_verified: 'no' }, [BOOKS], 'operating_verified filter'],
  [{ contact_verified: 'no' }, [REPAIR, BOOKS, GUTTERS], 'contact_verified filter'],
  [{ opportunity_score_min: 80 }, [ROOFING, REPAIR], 'opportunity_score_min filter'],
  [{ opportunity_score_max: 69 }, [DETAILING, BOOKS, GUTTERS, LAWN, WASHING], 'opportunity_score_max filter'],
  [{ opportunity_score_min: 72, opportunity_score_max: 72 }, [BAKERY, CAFE], 'score bounds are inclusive'],
  [{ suppression: true }, [ROOFING, LAWN, WASHING], 'suppression=true filter'],
  [{ suppression: false }, [REPAIR, BAKERY, CAFE, DETAILING, BOOKS, GUTTERS], 'suppression=false filter'],
  [{ q: 'harbor', website_status: 'not_found_after_review', suppression: false }, [REPAIR], 'filters combine with AND']
];
for (const [filters, expected, label] of filterCases) {
  expectList(listIds(WORKSPACE, filters), expected, label);
}

// 7. The updated sort: updated_at DESC, lead_id ASC — the only other sort.
expectList(listIds(WORKSPACE, {}, 'updated'), [ROOFING, BOOKS, GUTTERS, DETAILING, WASHING, BAKERY, CAFE, LAWN, REPAIR], 'updated sort order');

// 8. Bounded pages are deterministic: same query, same rows, past the end
//    is empty (page/page_size caps are the admin API's layer, workstream E).
expectList(listIds(WORKSPACE, {}, 'default', 3, 0), [ROOFING, REPAIR, BAKERY], 'page 1 at page_size 3');
expectList(listIds(WORKSPACE, {}, 'default', 3, 3), [CAFE, DETAILING, BOOKS], 'page 2 at page_size 3');
expectList(listIds(WORKSPACE, {}, 'default', 3, 6), [GUTTERS, LAWN, WASHING], 'page 3 at page_size 3');
expectList(listIds(WORKSPACE, {}, 'default', 3, 9), [], 'page past the end is empty');
expect(listIds(WORKSPACE, {}, 'default', 3, 0), listIds(WORKSPACE, {}, 'default', 3, 0), 'pagination is deterministic');

// 9. Operator review queues (contract section 3): a queue is a named filter —
//    state plus suppression exclusion, default sort — never a second store.
//    Queues exclude leads with any suppression row; nothing is hidden because
//    lists flag suppression and the suppressed view lists every row.
const queue = (ws, state) => listSql(ws, { states: [state], suppression: false }, 'default', -1, 0, 'l.lead_id');
expectList(sql(db, queue(WORKSPACE, 'needs_review') + ';'), [REPAIR, GUTTERS], 'needs_review queue excludes the suppressed needs_review lead');
expectList(sql(db, queue(WORKSPACE, 'review') + ';'), [BAKERY, CAFE], 'review queue');
expectList(sql(db, queue(WORKSPACE, 'hold') + ';'), [DETAILING], 'hold queue');
expectList(sql(db, queue(OTHER_WORKSPACE, 'needs_review') + ';'), [], 'queues are workspace-scoped');
expectList(sql(db, queue(OTHER_WORKSPACE, 'review') + ';'), [], 'review queue is workspace-scoped');
expectList(sql(db, queue(OTHER_WORKSPACE, 'hold') + ';'), [], 'hold queue is workspace-scoped');
// The hold queue surfaces each row's hold reason from its most recent audit row.
expectList(sql(db, "SELECT reason FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + DETAILING + "' ORDER BY occurred_at DESC LIMIT 1;"),
  ['fixture: website check inconclusive - searches returned mixed results; hold pending owner-verified evidence'], 'hold queue row surfaces its hold reason');
// The suppressed view: every suppression row in the workspace, joined to its
// lead when one exists — including the key with no lead row — newest first.
const suppressedView = (ws) => "SELECT s.lead_id || '|' || s.reason || '|' || COALESCE(l.business_name, 'no lead row') || '|' || COALESCE(l.state, 'none') FROM suppression s LEFT JOIN lead l ON l.workspace_id = s.workspace_id AND l.lead_id = s.lead_id WHERE s.workspace_id = '" + ws + "' ORDER BY s.suppressed_at DESC, s.lead_id ASC, s.reason ASC;";
expectList(sql(db, suppressedView(WORKSPACE)), [
  ROOFING + '|reply_opt_out|Harbor Light Roofing|opted_out',
  GHOST + '|complaint|no lead row|none',
  WASHING + '|owner_objection|Sunset Pressure Washing|suppressed',
  LAWN + '|intake_do_not_contact|Lakeside Lawn Care|needs_review'
], 'suppressed view lists every row, joined to its lead when one exists');
expectList(sql(db, suppressedView(OTHER_WORKSPACE)), [], 'suppressed view is workspace-scoped');

// 10. Lead detail (contract section 4): the stored row, engagement_score
//     null, evidence newest first, timeline append-only order, suppression
//     rows, and allowed_next_transitions derived from the rule seed.
const detailSql = (ws, leadId) => "SELECT l.*, NULL AS engagement_score FROM lead l WHERE l.workspace_id = '" + ws + "' AND l.lead_id = '" + leadId + "'";
const detailHeader = runScript(db, detailSql(WORKSPACE, REPAIR) + ';\n', true).split('\n')[0];
expect(detailHeader.endsWith('|engagement_score'), true, 'detail payload carries the reserved engagement_score slot');
expect(detailHeader.split('|').length, 25, 'detail payload is the stored lead row (24 columns) plus engagement_score');
expect(sql(db, 'SELECT count(*) FROM (' + detailSql(WORKSPACE, REPAIR) + ') WHERE engagement_score IS NOT NULL;'), '0', 'detail engagement_score is null in v1');
expectList(sql(db, "SELECT state || '|' || opportunity_score || '|' || contact_verified FROM (" + detailSql(WORKSPACE, REPAIR) + ');'), ['needs_review|85|no'], 'detail lead row values');
expectList(sql(db, "SELECT offer || '|' || draft_id FROM (" + detailSql(WORKSPACE, REPAIR) + ');'), ['|'], 'V1 bridge columns ride along as stored');
expectList(sql(db, "SELECT offer || '|' || draft_subject || '|' || draft_id FROM (" + detailSql(WORKSPACE, ROOFING) + ');'),
  ['Done-for-you launch $299|A website concept for Harbor Light Roofing|fixture-draft-001'], 'V1 bridge columns as stored, no query semantics');
expectList(sql(db, "SELECT kind || '|' || observed_at FROM lead_evidence WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + REPAIR + "' ORDER BY observed_at DESC, evidence_id ASC;"),
  ['contact_channel|2026-11-23T10:30:00.000Z', 'website_check|2026-11-23T09:00:00.000Z', 'research_link|2026-11-22T11:00:00.000Z'], 'detail evidence, newest observed_at first');
expectList(sql(db, "SELECT COALESCE(from_state, 'creation') || ' -> ' || to_state || '|' || actor FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + REPAIR + "' ORDER BY occurred_at ASC, transition_id ASC;"),
  ['creation -> discovered|fixture-ingest', 'discovered -> intake|fixture-ingest', 'intake -> researched|fixture-research', 'researched -> needs_review|fixture-research'], 'detail timeline order (occurred_at ASC, transition_id ASC)');
expectList(sql(db, "SELECT COALESCE(from_state, 'creation') || ' -> ' || to_state FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + ROOFING + "' ORDER BY occurred_at ASC, transition_id ASC;"),
  ['creation -> discovered', 'discovered -> intake', 'intake -> researched', 'researched -> needs_review', 'needs_review -> review', 'review -> site_approved', 'site_approved -> outreach_ready', 'outreach_ready -> approved', 'approved -> sent', 'sent -> opted_out'], 'detail timeline is the full chain, creation first');
const allowedSql = (ws, leadId) => "SELECT to_state FROM lead_lifecycle_rule r WHERE r.workspace_id = '" + ws + "' AND r.from_state = (SELECT state FROM lead WHERE workspace_id = '" + ws + "' AND lead_id = '" + leadId + "') ORDER BY to_state";
expectList(sql(db, allowedSql(WORKSPACE, REPAIR)), ['hold', 'review', 'suppressed'], 'allowed_next_transitions for needs_review');
expectList(sql(db, allowedSql(WORKSPACE, DETAILING)), ['needs_review', 'review'], 'allowed_next_transitions for hold: only re-review gates');
expectList(sql(db, allowedSql(WORKSPACE, ROOFING)), [], 'terminal opted_out offers no next transitions');
expectList(sql(db, allowedSql(WORKSPACE, WASHING)), [], 'terminal suppressed offers no next transitions');
expectList(sql(db, "SELECT reason FROM suppression WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + ROOFING + "';"), ['reply_opt_out'], 'detail shows the suppression row');
expectList(sql(db, "SELECT reason FROM suppression WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LAWN + "';"), ['intake_do_not_contact'], 'a do-not-contact key is impossible to miss in detail');
// Detail is workspace-scoped: the same provisional key in the second
// workspace is a different lead, and a missing id is not found.
expectList(sql(db, "SELECT opportunity_score || '|' || state FROM (" + detailSql(OTHER_WORKSPACE, REPAIR) + ');'), ['50|discovered'], 'same key, second workspace: detail returns that workspace row');
expectList(sql(db, "SELECT count(*) FROM (" + detailSql(WORKSPACE, MISSING) + ');'), ['0'], 'unknown lead id is not found');

// 11. Manual qualification (contract section 6): the rule is re-asserted
//     first so the operator sees the rule error and nothing is written on
//     rejection; an applied action is one UPDATE plus one audit row. The
//     store trigger remains the backstop. Actions read recorded evidence
//     only and make no external calls.
const applyAction = (leadId, toState, actor, reason, transitionId, ws = WORKSPACE) => {
  const current = sql(db, "SELECT state FROM lead WHERE workspace_id = '" + ws + "' AND lead_id = '" + leadId + "';");
  if (current === '') return 'not_found';
  const rule = sql(db, "SELECT count(*) FROM lead_lifecycle_rule WHERE workspace_id = '" + ws + "' AND from_state = '" + current + "' AND to_state = '" + toState + "';");
  if (rule === '0') return 'rejected:' + current;
  runScript(db,
    "UPDATE lead SET state = '" + toState + "', updated_at = '" + MUT + "' WHERE workspace_id = '" + ws + "' AND lead_id = '" + leadId + "';\n" +
    "INSERT INTO lead_lifecycle (workspace_id, transition_id, lead_id, from_state, to_state, reason, actor, occurred_at) VALUES ('" + ws + "', '" + transitionId + "', '" + leadId + "', '" + current + "', '" + toState + "', '" + reason + "', '" + actor + "', '" + MUT + "');");
  return 'applied:' + current + '->' + toState;
};

// A legal action applies, writes one audit row with actor and reason, and
// moves the lead out of its queue on the next read.
expect(applyAction(REPAIR, 'hold', 'fixture-operator', 'fixture: public contact channel unverified; hold pending verification', 'tr_check_m1'), 'applied:needs_review->hold', 'legal qualification applies');
expect(sql(db, "SELECT state FROM lead WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + REPAIR + "';"), 'hold', 'qualified lead reached hold');
expectList(sql(db, "SELECT from_state || ' -> ' || to_state || '|' || actor || '|' || reason FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND transition_id = 'tr_check_m1';"),
  ['needs_review -> hold|fixture-operator|fixture: public contact channel unverified; hold pending verification'], 'one audit row with the recorded judgment');
expectList(sql(db, queue(WORKSPACE, 'needs_review') + ';'), [GUTTERS], 'applied lead left the needs_review queue');
expectList(sql(db, queue(WORKSPACE, 'hold') + ';'), [REPAIR, DETAILING], 'applied lead joined the hold queue');
expectList(sql(db, allowedSql(WORKSPACE, REPAIR)), ['needs_review', 'review'], 'allowed transitions follow the new state');

// An illegal action is rejected by the rule lookup with no writes at all.
expect(applyAction(REPAIR, 'site_approved', 'fixture-operator', 'fixture: no rule for this', 'tr_check_x1'), 'rejected:hold', 'hold cannot jump to site_approved');
expect(sql(db, "SELECT count(*) FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + REPAIR + "';"), '5', 'a rejected action writes no audit row');
expectAbort(db, "UPDATE lead SET state = 'site_approved' WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + REPAIR + "';",
  'no lifecycle rule for this lead state transition', 'the store trigger is the backstop when the API re-assert fails');
expect(sql(db, "SELECT state FROM lead WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + REPAIR + "';"), 'hold', 'the aborted backstop attempt changed nothing');

// Hold exits only into a re-review gate; the exit applies like any action.
expect(applyAction(DETAILING, 'review', 'fixture-operator', 'fixture: inconclusive website check rerun and recorded; human re-review requested', 'tr_check_m3'), 'applied:hold->review', 'hold exits into review');
expectList(sql(db, queue(WORKSPACE, 'hold') + ';'), [REPAIR], 'the re-reviewed lead left the hold queue');
expectList(sql(db, queue(WORKSPACE, 'review') + ';'), [BAKERY, CAFE, DETAILING], 'the re-reviewed lead joined the review queue');

// Terminal states: no action is possible, and nothing is written.
expect(applyAction(ROOFING, 'review', 'fixture-operator', 'fixture: attempt on terminal', 'tr_check_x2'), 'rejected:opted_out', 'opted_out is terminal');
expect(sql(db, "SELECT count(*) FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + ROOFING + "';"), '10', 'opted_out timeline unchanged');
expect(applyAction(WASHING, 'needs_review', 'fixture-operator', 'fixture: attempt on terminal', 'tr_check_x3'), 'rejected:suppressed', 'suppressed is terminal');
expect(sql(db, "SELECT count(*) FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + WASHING + "';"), '5', 'suppressed timeline unchanged');

// 12. Batch selection (contract section 7): one to_state, one actor, one
//     shared reason; per-lead gating with per-lead outcomes; suppression
//     does not gate qualification; a same-key lead in another workspace is
//     never matched; a retried batch cannot double-apply.
const batchReason = 'fixture: batch requalify - searches re-run and recorded 2026-12-02';
const batch = [GUTTERS, BOOKS, LAWN, REPAIR, MISSING];
const batchIds = ['tr_check_b1', 'tr_check_b2', 'tr_check_b3', 'tr_check_b4', 'tr_check_b5'];
const outcomes = batch.map((leadId, index) => applyAction(leadId, 'review', 'fixture-operator', batchReason, batchIds[index]));
expect(JSON.stringify(outcomes), JSON.stringify(['applied:needs_review->review', 'rejected:intake', 'applied:needs_review->review', 'applied:hold->review', 'not_found']), 'batch outcomes are reported per lead, never silently skipped');
expectList(sql(db, "SELECT reason || '|' || actor FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "' AND transition_id IN ('tr_check_b1', 'tr_check_b3', 'tr_check_b4') ORDER BY transition_id;"),
  [batchReason + '|fixture-operator', batchReason + '|fixture-operator', batchReason + '|fixture-operator'], 'every applied lead got its own audit row sharing the batch reason');
expect(sql(db, "SELECT state FROM lead WHERE workspace_id = '" + WORKSPACE + "' AND lead_id = '" + LAWN + "';"), 'review', 'suppression did not gate the qualification transition');
expectList(sql(db, queue(WORKSPACE, 'review') + ';'), [REPAIR, BAKERY, CAFE, DETAILING, GUTTERS], 'post-batch review queue; the suppressed applied lead stays out of queues');
expectList(sql(db, queue(WORKSPACE, 'needs_review') + ';'), [], 'post-batch needs_review queue is empty');
expectList(sql(db, queue(WORKSPACE, 'hold') + ';'), [], 'post-batch hold queue is empty');
// The same provisional key in the second workspace was never matched.
expectList(sql(db, "SELECT state || '|' || opportunity_score FROM (" + detailSql(OTHER_WORKSPACE, REPAIR) + ');'), ['discovered|50'], 'batch never touched the second workspace same-key lead');
expect(sql(db, "SELECT count(*) FROM lead_lifecycle WHERE workspace_id = '" + OTHER_WORKSPACE + "';"), '1', 'second workspace audit unchanged');

// A replayed batch cannot double-apply: every already-moved lead is
// rejected, and no audit row is written anywhere.
const lifecycleBeforeReplay = sql(db, "SELECT count(*) FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "';");
const replayOutcomes = batch.map((leadId, index) => applyAction(leadId, 'review', 'fixture-operator', batchReason, 'tr_check_r' + index));
expect(JSON.stringify(replayOutcomes), JSON.stringify(['rejected:review', 'rejected:intake', 'rejected:review', 'rejected:review', 'not_found']), 'replayed batch is safe: each moved lead is rejected');
expect(sql(db, "SELECT count(*) FROM lead_lifecycle WHERE workspace_id = '" + WORKSPACE + "';"), lifecycleBeforeReplay, 'a replayed batch writes no audit rows');

// 13. Final workspace scoping: the second workspace still sees only its own
//     lead, in its own state, under its own rules.
expectList(listIds(OTHER_WORKSPACE), [REPAIR], 'second workspace list is its own single row');
expectList(listIds(OTHER_WORKSPACE, { q: 'harbor' }), [REPAIR], 'second workspace filters see only its own lead');
expectList(sql(db, allowedSql(OTHER_WORKSPACE, REPAIR)), ['intake'], 'second workspace rules are its own');

fs.rmSync(tempDir, { recursive: true, force: true });
tempDir = null;

console.log('PASS: lead-query fixture — ' + checks + ' assertions over the frozen read model; '
  + 'list filters/sorts/pages, the two-score payload shapes (engagement_score reserved null in v1), '
  + 'queues excluding suppression as presentation only, lead detail with evidence/timeline/allowed '
  + 'transitions, rule-first manual qualification, hold exits into re-review, terminal states, '
  + 'per-lead batch outcomes and workspace scoping rehearsed offline against SQLite; '
  + 'seed sha256 ' + SEED_SHA256.slice(0, 12) + '…');
