import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the business facts and assets contract
// (docs/contracts/BUSINESS-FACTS-AND-ASSETS.md) against its fixture,
// tests/fixtures/facts/business-facts.json. Assembles three fictional
// briefs — one per initial template industry — fact by fact and asset by
// asset: every accepted fact carries complete provenance and a recorded
// human verification, unknowns are omitted and never filled in, unlicensed
// or unattributed assets are never bundled, and a review, rating, claim,
// award or uncontracted kind refuses the whole brief. Accepted channel
// facts are cross-read against the ingestion fixture so the two contracts
// cannot drift apart silently.
//
// This is an offline rehearsal. A green run says nothing about live
// verification, rendering, or any delivered site.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'facts', 'business-facts.json');
const ingestionFixturePath = path.join(root, 'tests', 'fixtures', 'public-contact-suppression.json');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy;
// never re-freeze to make an unexplained failure green).
const FIXTURE_SHA256 = 'd8221a08ec8b833d2243185d3080dffad8184750fccbbaab2c1fc3eb4054286c';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');

const frozenAt = Date.parse(fixture.frozen_at);
if (!Number.isFinite(frozenAt)) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (!fixture.workspace_id) fail('fixture.workspace_id is missing');
if (!Array.isArray(fixture.briefs) || fixture.briefs.length === 0) fail('fixture.briefs must be a non-empty array');
if (!Array.isArray(fixture.edge_cases) || fixture.edge_cases.length === 0) fail('fixture.edge_cases must be a non-empty array');
if (!Array.isArray(fixture.refusal_cases) || fixture.refusal_cases.length === 0) fail('fixture.refusal_cases must be a non-empty array');

// The frozen contract enums (docs/contracts/BUSINESS-FACTS-AND-ASSETS.md §2, §3, §5).
const PROHIBITED_FACT_KINDS = ['review', 'testimonial', 'rating', 'claim', 'award'];
const REGISTRATION_FACT_KINDS = ['business_name', 'city', 'registered_date', 'industry'];
const NON_FILING_FACT_KINDS = ['hours', 'services', 'service_area', 'website_url', 'public_email', 'contact_url'];
const CREDENTIAL_TYPES = ['state_trade_license', 'certification'];
const FACT_KINDS = [...REGISTRATION_FACT_KINDS, ...NON_FILING_FACT_KINDS, 'credential'];
const SOURCE_KINDS = ['state_filing', 'business_website', 'public_directory', 'operator_verification'];
const ASSET_KINDS = ['photo', 'icon', 'font'];
const ASSET_LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'purchased-commercial'];
const TEMPLATE_INDUSTRIES = ['landscaping', 'house cleaning', 'auto detailing'];
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIXTURE_URL = /^https:\/\/[^\s]+\.invalid(\/|$)/; // reserved .invalid hosts only — a fixture can never cite a real source
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// §3 source table: registration facts may come from any allowed source;
// operation and channel facts never from a filing; a credential only from
// an operator citing a public registry.
function sourceAllowed(kind, sourceKind) {
  if (kind === 'credential') return sourceKind === 'operator_verification';
  if (REGISTRATION_FACT_KINDS.includes(kind)) return true;
  return sourceKind !== 'state_filing';
}

// §6 fact decision table, executable form, in the contract's order.
function classifyFact(fact) {
  if (PROHIBITED_FACT_KINDS.includes(fact.kind)) return { decision: 'refuse_brief', reason: 'prohibited_kind' };
  if (!FACT_KINDS.includes(fact.kind)) return { decision: 'refuse_brief', reason: 'uncontracted_kind' };
  if (fact.value === null || fact.value === undefined) return { decision: 'omit_fact', reason: 'unknown' };
  if (fact.source_kind === undefined || !fact.source_url || !fact.observed_at || fact.verified !== true) {
    return { decision: 'omit_fact', reason: 'provenance_incomplete_or_unverified' };
  }
  if (!SOURCE_KINDS.includes(fact.source_kind)) return { decision: 'omit_fact', reason: 'unknown_source' };
  if (fact.source_kind === 'state_filing' && !REGISTRATION_FACT_KINDS.includes(fact.kind)) {
    return { decision: 'omit_fact', reason: 'filing_is_not_operation' };
  }
  if (!sourceAllowed(fact.kind, fact.source_kind)) return { decision: 'omit_fact', reason: 'source_not_allowed_for_kind' };
  return { decision: 'accept_fact', reason: 'verified_public_fact' };
}

// §6 asset decision table, executable form.
function classifyAsset(asset) {
  if (!ASSET_KINDS.includes(asset.kind)) return 'refuse_asset';
  if (!ASSET_LICENSES.includes(asset.license)) return 'refuse_asset';
  if (!asset.path || !asset.source_url || !asset.observed_at || asset.verified !== true) return 'refuse_asset';
  if (asset.license === 'CC-BY-4.0' && !String(asset.attribution ?? '').trim()) return 'refuse_asset';
  if (asset.license === 'purchased-commercial' && !String(asset.proof ?? '').trim()) return 'refuse_asset';
  return 'accept_asset';
}

// Provenance field guards: reserved-host https URLs, plain dates, never
// observed after the fixture freeze.
function checkProvenance(record, where) {
  if ('source_url' in record && !FIXTURE_URL.test(record.source_url)) {
    fail(where + ': source_url must be https on a reserved .invalid host: ' + record.source_url);
  }
  if ('observed_at' in record) {
    if (!ISO_DATE.test(record.observed_at) || Number.isNaN(Date.parse(record.observed_at))) {
      fail(where + ': observed_at is not a valid date: ' + record.observed_at);
    }
    if (Date.parse(record.observed_at) > frozenAt) fail(where + ': observed_at is after the fixture freeze');
  }
}

// §3 value shapes for accepted facts.
function checkAcceptedValue(fact, where) {
  switch (fact.kind) {
    case 'hours': {
      const days = Object.keys(fact.value);
      if (days.length === 0) fail(where + ': an accepted hours map cannot be empty');
      for (const day of days) {
        if (!DAYS.includes(day)) fail(where + ': hours day is not in mon..sun: ' + day);
        const value = fact.value[day];
        if (value === 'closed') continue;
        if (!Array.isArray(value) || value.length === 0
            || !value.every((i) => Array.isArray(i) && i.length === 2
              && TIME.test(i[0]) && TIME.test(i[1]) && i[0] < i[1])) {
          fail(where + ': hours interval for ' + day + ' is not [["HH:MM","HH:MM"]] with open before close');
        }
      }
      break;
    }
    case 'services': {
      if (!Array.isArray(fact.value) || fact.value.length === 0
          || new Set(fact.value).size !== fact.value.length
          || fact.value.some((s) => typeof s !== 'string' || !s.trim())) {
        fail(where + ': services must be unique, non-empty, plain names as publicly listed');
      }
      break;
    }
    case 'credential': {
      if (!CREDENTIAL_TYPES.includes(fact.value?.type)
          || typeof fact.value?.identifier !== 'string' || !fact.value.identifier.trim()) {
        fail(where + ': credential must be {type, identifier} with type in the frozen set');
      }
      break;
    }
    default:
      if (typeof fact.value !== 'string' || !fact.value.trim()) {
        fail(where + ': ' + fact.kind + ' must be a non-empty string when accepted');
      }
  }
}

// §3 channel inheritance: a brief may display only channels the ingestion
// contract accepted as usable. Cross-read that contract's frozen fixture.
const ingestion = JSON.parse(fs.readFileSync(ingestionFixturePath, 'utf8'));
const verifiedEmails = new Set();
const verifiedContactUrls = new Set();
for (const c of ingestion.ingestion_cases) {
  if (c.expected_decision === 'ingest_verified_contact') {
    if (c.expected_contact?.public_email) verifiedEmails.add(c.expected_contact.public_email);
    if (c.expected_contact?.contact_url) verifiedContactUrls.add(c.expected_contact.contact_url);
  }
}
if (verifiedEmails.size === 0 && verifiedContactUrls.size === 0) {
  fail('the ingestion fixture carries no verified channels to cross-read — the fixtures have drifted');
}

const sameSet = (a, b, message) => assert.deepStrictEqual([...a].sort(), [...b].sort(), message);

let acceptedFacts = 0, omittedFacts = 0, acceptedAssets = 0, refusedAssets = 0;
const industries = new Set();
for (const brief of fixture.briefs) {
  if (!brief.lead_id?.startsWith('mi:')) fail('brief has a malformed lead_id: ' + JSON.stringify(brief.lead_id));
  if (!Array.isArray(brief.facts) || brief.facts.length === 0) fail(brief.lead_id + ': facts must be a non-empty array');
  if (!Array.isArray(brief.assets)) fail(brief.lead_id + ': assets must be an array');
  if (!brief.expected) fail(brief.lead_id + ': expected outcomes are missing');

  const accepted = [], omitted = [], seenKinds = new Set();
  for (const fact of brief.facts) {
    if (!fact.kind) fail(brief.lead_id + ': a fact is missing its kind');
    if (!('value' in fact)) fail(brief.lead_id + ': a brief fact must carry value (null for unknown): ' + fact.kind);
    if (seenKinds.has(fact.kind)) fail(brief.lead_id + ': duplicate fact kind: ' + fact.kind);
    seenKinds.add(fact.kind);
    checkProvenance(fact, brief.lead_id + ' fact ' + fact.kind);

    const { decision } = classifyFact(fact);
    if (decision === 'refuse_brief') {
      fail(brief.lead_id + ': a valid brief must not carry ' + fact.kind + ' — refusal cases belong in refusal_cases');
    }
    if (decision === 'accept_fact') {
      checkAcceptedValue(fact, brief.lead_id + ' fact ' + fact.kind);
      if (fact.kind === 'industry' && !TEMPLATE_INDUSTRIES.includes(fact.value)) {
        fail(brief.lead_id + ': accepted industry is not one of the initial template industries: ' + fact.value);
      }
      if (fact.kind === 'public_email' && !verifiedEmails.has(fact.value)) {
        fail(brief.lead_id + ': accepted public_email does not match a channel the ingestion contract verified: ' + fact.value);
      }
      if (fact.kind === 'contact_url' && !verifiedContactUrls.has(fact.value)) {
        fail(brief.lead_id + ': accepted contact_url does not match a channel the ingestion contract verified');
      }
      if (fact.kind === 'industry') industries.add(fact.value);
      accepted.push(fact.kind);
    } else {
      omitted.push(fact.kind);
    }
  }

  const acceptedAssetPaths = [], refusedAssetPaths = [];
  for (const asset of brief.assets) {
    if (!asset.path) fail(brief.lead_id + ': an asset is missing its path');
    checkProvenance(asset, brief.lead_id + ' asset ' + asset.path);
    if (classifyAsset(asset) === 'accept_asset') {
      acceptedAssetPaths.push(asset.path);
    } else {
      refusedAssetPaths.push(asset.path);
    }
  }

  sameSet(accepted, brief.expected.accepted_kinds || [], brief.lead_id + ': accepted kinds');
  sameSet(omitted, brief.expected.omitted_kinds || [], brief.lead_id + ': omitted kinds');
  sameSet(acceptedAssetPaths, brief.expected.accepted_asset_paths || [], brief.lead_id + ': accepted assets');
  sameSet(refusedAssetPaths, brief.expected.refused_asset_paths || [], brief.lead_id + ': refused assets');

  acceptedFacts += accepted.length;
  omittedFacts += omitted.length;
  acceptedAssets += acceptedAssetPaths.length;
  refusedAssets += refusedAssetPaths.length;
}
sameSet(industries, TEMPLATE_INDUSTRIES, 'the three briefs must cover the initial template industries');

// Edge cases: each rehearses one omission rule with a fact that must never
// be accepted. Their values stay in the fixture on purpose — they are the
// pipeline's honest mistakes, not content.
for (const c of fixture.edge_cases) {
  if (!Array.isArray(c.facts) || c.facts.length !== 1) fail((c.name || 'edge case') + ': an edge case carries exactly one fact');
  const [fact] = c.facts;
  if (!('value' in fact)) fail(c.name + ': an edge fact must carry value — the mistake being rehearsed is the source, not a missing record');
  checkProvenance(fact, c.name);
  const { decision } = classifyFact(fact);
  assert.strictEqual(decision, c.expected_decision, c.name + ': decision');
}

// Refusal cases: prohibited and uncontracted kinds refuse the whole brief.
// They carry the kind only — no fabricated review, claim or award text is
// ever committed, not even to make a test fail.
let refusals = 0;
for (const c of fixture.refusal_cases) {
  if (!Array.isArray(c.facts) || c.facts.length === 0) fail((c.name || 'refusal case') + ': a refusal case carries at least one fact');
  for (const fact of c.facts) {
    if ('value' in fact) fail(c.name + ': a refusal case must never carry a value (kind only)');
    checkProvenance(fact, c.name);
    assert.deepStrictEqual(
      classifyFact(fact),
      { decision: c.expected_decision, reason: c.expected_reason },
      c.name + ': refusal'
    );
  }
  refusals++;
}

console.log('PASS: ' + fixture.briefs.length + ' business brief(s) rehearsed at ' + fixture.frozen_at
  + ' — ' + acceptedFacts + ' fact(s) accepted with provenance, ' + omittedFacts + ' omitted as unknown or unverified, '
  + acceptedAssets + ' licensed asset(s) accepted, ' + refusedAssets + ' refused, '
  + fixture.edge_cases.length + ' omission rule(s) rehearsed, ' + refusals + ' brief refusal(s) rejected fail-closed; '
  + 'no review, rating, claim, award or uncontracted kind can be expressed');
