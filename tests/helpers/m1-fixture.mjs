// Shared fictional fixtures and builders for M1 acceptance tests
// (workstream AZ) and for the M1 feature streams that enable them.
//
// Everything here is fictional: the same fixture workspace ids the frozen
// lead-store and lead-query fixtures use, business keys from the shared
// fictional catalogue, and URLs on the reserved `.invalid` TLD (RFC 2606).
// No real lead, contact, token, or credential ever appears here
// (AGENTS.md non-negotiables).
//
// The builders produce shapes as the M1 contracts fix them, so the feature
// streams (AU store/admin API, AV contact boundary, AW ingestion endpoint,
// AX operator actions) can reuse them directly instead of re-deriving:
//
//   - V1 `Intake` row and ingestion request items:
//     docs/contracts/N8N-INGESTION-AND-CUTOVER.md §2
//   - V1 `Leads` sheet row (the fixture-migration input):
//     docs/contracts/LEAD-STORE-AND-LIFECYCLE.md §3, templates/leads.csv
//   - The contracted V1 status → V2 state map: LEAD-STORE-AND-LIFECYCLE §3
//
// The frozen V1 rules are loaded from the real `src/lead-rules.js` source
// under a frozen clock — the same technique `tests/ingestion-check.mjs`
// uses — so builders and assertions exercise the actual rules, never a
// copy (the five embedded workflow copies must stay byte-identical, and a
// second copy here would be a sixth drift risk).
//
// Scenario clocks (review BH): every ingestion scenario runs at ONE
// controlled reference instant. The builders below take `{ atMs }`
// (default: the frozen fixture instant) and derive both the row's
// registration date and its frozen qualification at that instant; the
// HTTP harnesses pass the SAME instant to the app under test via the
// declared `FIXED_NOW` config knob (`fixedNowIso`). Builder clock and
// server clock agree by construction — with an uncontrolled server
// clock they drift apart as the wall clock moves: after 30 days the
// recency component diverges, after 90 days the very same row fails
// normalization server-side.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rulesSource = readFileSync(path.join(root, 'src', 'lead-rules.js'), 'utf8');

const DAY_MS = 86400000;
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// The frozen fixture clock: the same instant the n8n-ingestion,
// public-contact and lead-store fixtures freeze at. Every deterministic
// builder and every property below replay identically on any machine.
export const FROZEN_AT = '2026-12-02T12:00:00.000Z';
export const FROZEN_MS = Date.parse(FROZEN_AT);

// The fictional fixture workspaces (same ids as the frozen lead-store and
// lead-query fixtures). Real environments provision their own; tests never
// use anything else.
export const WORKSPACE_A = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41';
export const WORKSPACE_B = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52';

// Actor labels, mirroring the ingestion contract's provisioned actor
// example. An actor is an identity label, never a token or secret.
export const N8N_ACTOR = 'n8n:02-research';
export const OPERATOR_ACTOR = 'operator:fixture-op';

// Offline-only test credentials for the acceptance seams. These are
// obvious placeholder strings, deliberately not credential-shaped, and are
// bound to fictional workspaces in-process only; no real token exists.
export const INGEST_TOKEN_A = 'fixture-ingest-token-workspace-a';
export const INGEST_TOKEN_B = 'fixture-ingest-token-workspace-b';
export const OPERATOR_TOKEN_A = 'fixture-operator-token-workspace-a';

let frozenRulesCache = null;

/**
 * The real frozen V1 rules (`src/lead-rules.js`: `normalize`, `qualify`)
 * evaluated under a clock frozen at `atMs` (default: the frozen fixture
 * instant). The rules call `Date.now()` and `new Date()`, so the injected
 * `Date` makes every derivation deterministic. This is the same replay
 * technique as `tests/ingestion-check.mjs`; nothing here modifies or
 * copies the rules.
 */
export function loadFrozenRules(atMs = FROZEN_MS) {
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [atMs]));
    }
    static now() {
      return atMs;
    }
  }
  // eslint-disable-next-line no-new-func
  const { normalize, qualify } = new Function('Date', `${rulesSource}\n;return {normalize,qualify};`)(FrozenDate);
  return { normalize, qualify };
}

/**
 * The ISO instant for the app-side clock knob: the same controlled
 * reference time the fixture builders derived at, so the app's
 * server-side re-derivation and the scenario's frozen derivation agree
 * by construction (the HTTP counterpart of the frozen-clock replay the
 * offline checks perform in-process).
 */
export function fixedNowIso(atMs = FROZEN_MS) {
  return new Date(atMs).toISOString();
}

/**
 * The default registration date for a scenario clock: 12 days before the
 * reference instant — inside the 90-day window and inside the 30-day
 * recency band at that instant, so a row built at any scenario clock
 * normalizes and its score carries the recency component on both sides
 * of the wire. (At the default frozen instant this is exactly
 * '2026-11-20', the value the fixture sheet froze.)
 */
function defaultRegisteredDate(atMs) {
  return isoDay(atMs - 12 * DAY_MS);
}

function frozenRules() {
  if (!frozenRulesCache) frozenRulesCache = loadFrozenRules();
  return frozenRulesCache;
}

/** The frozen rules at `atMs`, cached only for the default frozen instant. */
function rulesAt(atMs) {
  return atMs === FROZEN_MS ? frozenRules() : loadFrozenRules(atMs);
}

/**
 * The provisional dedupe key the frozen rules derive for a business
 * (name + city), without duplicating the derivation: the key is read out
 * of a real `normalize` pass on a fully valid fictional row.
 */
export function provisionalKey({ businessName, city }) {
  const row = buildIntakeRow({ business_name: businessName, city });
  return frozenRules().normalize(row)?.lead_id ?? null;
}

/**
 * A fully valid fictional V1 `Intake` row (the ingestion contract's item
 * `intake` shape, verbatim field names) at the scenario's reference
 * instant (`atMs`, default: the frozen fixture clock — the row is then
 * byte-identical to the original frozen row, registration date
 * '2026-11-20' included). Overrides replace top-level fields; passing
 * `null` for a field clears it.
 */
export function buildIntakeRow(overrides = {}, { atMs = FROZEN_MS } = {}) {
  const row = {
    business_name: 'Demo Lawn Care',
    city: 'Caledonia',
    registered_date: defaultRegisteredDate(atMs), // 12 days inside the window at the scenario clock
    industry: 'lawn care',
    source_url: 'https://example.invalid/sources/demo-lawn',
    operating_verified: 'yes',
    website_status: 'not_found_after_review',
    website_url: '',
    public_email: 'hello@example.invalid',
    contact_url: '',
    contact_verified: 'yes',
    do_not_contact: 'no',
  };
  for (const [field, value] of Object.entries(overrides)) {
    if (value === null) row[field] = '';
    else row[field] = value;
  }
  return row;
}

/**
 * A contract-shaped ingestion item (N8N-INGESTION §2): the intake row, its
 * contact source kind, the client's V1 qualification derived from the real
 * frozen rules at the scenario's reference instant, and one fictional
 * research link. `overrides` replaces top-level item fields (`intake`,
 * `contact_source_kind`, `qualification`, `research`); pass
 * `{ intake: {...} }` field overrides through `buildIntakeRow` instead.
 * The `{ atMs }` scenario clock pins BOTH the default intake row and the
 * qualification — the harness passes the same instant to the app
 * (`FIXED_NOW`), never the wall clock.
 */
export function buildIngestionItem(overrides = {}, { atMs = FROZEN_MS } = {}) {
  const rules = rulesAt(atMs);
  const intake = overrides.intake ?? buildIntakeRow({}, { atMs });
  const qualified = rules.qualify(rules.normalize(intake));
  const item = {
    intake,
    contact_source_kind: 'operator_verification',
    qualification: { score: qualified.score, offer: qualified.offer, status: qualified.status },
    research: {
      status: 'search_complete_manual_verification_required',
      links: [
        {
          url: 'https://example.invalid/research/demo-lawn-1',
          title: 'Demo Lawn Care opens in Caledonia',
          snippet: 'Fictional research snippet; never contact.',
        },
      ],
      note: 'Fictional advisory note; verify links manually.',
    },
  };
  return { ...item, ...overrides };
}

/**
 * A contract-shaped ingestion request body (N8N-INGESTION §2). The default
 * `dry_run: false` is what the cutover flips to; dry-run requests pass
 * `{ dryRun: true }`.
 */
export function buildIngestionRequest(items, { dryRun = false, schemaVersion = 1 } = {}) {
  return {
    schema_version: schemaVersion,
    dry_run: dryRun,
    items,
  };
}

/**
 * A fictional V1 `Leads` sheet row — the fixture-migration input shape
 * (templates/leads.csv column order, LEAD-STORE §3 column map) at the
 * scenario's reference instant. The default row is the eligible demo lead
 * at the status the frozen rules derive for it (`review`); a sheet row's
 * status is recorded V1 state, so override it per row — an offer-hold row
 * never carries an eligible status, and an eligible row sits at review or
 * a later recorded state.
 */
export function buildV1LeadsRow(overrides = {}, { atMs = FROZEN_MS } = {}) {
  const rules = rulesAt(atMs);
  const intake = buildIntakeRow({}, { atMs });
  const qualified = rules.qualify(rules.normalize(intake));
  const row = {
    lead_id: qualified.lead_id,
    business_name: qualified.business_name,
    city: qualified.city,
    registered_date: qualified.registered_date,
    industry: qualified.industry,
    source_url: qualified.source_url,
    operating_verified: qualified.operating_verified,
    website_status: qualified.website_status,
    website_url: qualified.website_url,
    public_email: qualified.public_email,
    contact_url: qualified.contact_url,
    contact_verified: qualified.contact_verified,
    do_not_contact: 'no',
    score: qualified.score,
    offer: qualified.offer,
    status: qualified.status,
    research_status: 'search_complete_manual_verification_required',
    research_links: 'https://example.invalid/research/demo-lawn-1,https://example.invalid/research/demo-lawn-2',
    ai_note: 'Fictional advisory note; verify links manually.',
    draft_subject: qualified.draft_subject,
    draft_body: qualified.draft_body,
    created_at: fixedNowIso(atMs),
    draft_id: '',
  };
  return { ...row, ...overrides };
}

/**
 * The contracted V1 `status` → V2 `state` map (LEAD-STORE §3). Shared here
 * so the migration tests and the migration stream assert and implement the
 * same table, from one copy. `approved` and `drafted` land at `hold` with a
 * note unless a human confirms the site gate — the migration never
 * invents a gate pass (ADR 0004).
 */
export const V1_STATUS_TO_STATE = Object.freeze({
  needs_review: 'needs_review',
  review: 'review',
  hold: 'hold',
  approved: 'outreach_ready', // only after a human confirms; otherwise hold + note
  drafted: 'outreach_ready', // same arm, same rule
  contacted: 'sent',
  converted: 'converted',
  opted_out: 'opted_out', // plus a suppression row (reason reply_opt_out)
});

/**
 * The five suppression reasons the store contract freezes
 * (LEAD-STORE §5); `other` requires a note at the API layer.
 */
export const SUPPRESSION_REASONS = Object.freeze([
  'intake_do_not_contact',
  'reply_opt_out',
  'complaint',
  'owner_objection',
  'other',
]);

export default {
  FROZEN_AT,
  FROZEN_MS,
  WORKSPACE_A,
  WORKSPACE_B,
  N8N_ACTOR,
  OPERATOR_ACTOR,
  INGEST_TOKEN_A,
  INGEST_TOKEN_B,
  OPERATOR_TOKEN_A,
  loadFrozenRules,
  fixedNowIso,
  provisionalKey,
  buildIntakeRow,
  buildIngestionItem,
  buildIngestionRequest,
  buildV1LeadsRow,
  V1_STATUS_TO_STATE,
  SUPPRESSION_REASONS,
};
