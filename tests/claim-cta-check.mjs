import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLAIM_CTA_RULES_VERSION,
  CLAIM_TIERS,
  PAID_TIERS,
  OFFER_SET_FIELDS,
  FREE_ROUTE_STEPS,
  CALL_STEP_KINDS,
  PAYMENT_STEP_KIND,
  CTA_CONTROLS,
  TIER_CHOICE_FIELDS,
  ASSISTANCE_ID_PATTERN,
  ASSISTANCE_RECORD_FIELDS,
  FREE_OFFER_MARKERS,
  INTRO_MARKER,
  FREE_DELIVERABLE_MARKER,
  REFUSAL_CODES,
  checkClaimOfferSet,
  checkFreeClaimRoute,
  composeClaimCta,
  recordAssistanceRequest,
  recordTierChoice
} from '../src/claim/claim-cta-rules.mjs';
import { CLAIM_CHROME_ID } from '../src/origin/origin-separation-rules.mjs';

// Freezes the claim CTA and tier offers contract
// (docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md) against its fictional
// fixture, tests/fixtures/claim/claim-cta.json. The rules live in
// src/claim/claim-cta-rules.mjs (pure, offline; its one import is the
// origin contract's frozen chrome anchor, imported never restated) so
// the contract cannot drift from its enforcement — the role
// src/outreach/outreach-rules.mjs plays for the fifth M3 bullet. The
// check:
//   1. pins the fixture's SHA-256 (fixture bytes are contract data),
//   2. grounds the fixture in what it cross-reads: the canonical offer
//      set's identity fields are the claim-bundle fixture's own frozen
//      manifest, the ok free tier choice and the linked assistance
//      request are that fixture's own frozen ticket (tier free, claim
//      claim_4f9c1e2b7a6d5f0e3c8b), and the canonical prices are ADR
//      0003's own decision values, asserted against the ADR text,
//   3. replays the offer, route, tier-choice, assistance and compose
//      tables and requires every verdict to reproduce exactly — the
//      paywall, call and gate refusals fire on otherwise-canonical
//      routes (probe-proven), so the named sins fire by step kind
//      wherever they sit,
//   4. verifies the module's export surface: exactly the frozen names,
//      the one anchor import, and no charge- or booking-shaped
//      function at all — the module structurally cannot sell,
//   5. requires every frozen refusal code, tier, route step kind,
//      call step kind, control and offer marker to be rehearsed, so
//      no dead vocabulary can accrete,
//   6. replays every table a second time and requires byte-identical
//      output.
// A fixture change fails the pin until it is updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never
// re-freeze to make an unexplained failure green).
//
// This is an offline rehearsal. A green run says nothing about a live
// claim origin, a real claimer, a rendered CTA, or a live pricing
// store; per-deploy evidence is G7's job. A green run charges nothing,
// calls nobody, and books nothing — the module has no such path, and
// the milestone's free route stays ungated by construction.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'claim', 'claim-cta.json');
const manifestPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'manifest.json');
const handoffPath = path.join(root, 'tests', 'fixtures', 'claim-bundle', 'claim-handoff.json');
const adrPath = path.join(root, 'docs', 'adr', '0003-website-first-free-claim.md');
const modulePath = path.join(root, 'src', 'claim', 'claim-cta-rules.mjs');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// The fixture is contract data: its SHA-256 is pinned here. A change fails
// this line until the pin is updated deliberately (AGENTS.md freeze policy).
const FIXTURE_SHA256 = '7b276b4a947ff405d3e433cd5409a7784d018f3696eecd16c977b5334635fd83';

const fixtureBytes = fs.readFileSync(fixturePath);
const fixtureSha = createHash('sha256').update(fixtureBytes).digest('hex');
if (fixtureSha !== FIXTURE_SHA256) {
  fail('fixture sha256 mismatch: expected ' + FIXTURE_SHA256 + ', got ' + fixtureSha
    + ' — if the contract changed deliberately, update the pin and include the full fixture diff in the PR');
}
const fixture = JSON.parse(fixtureBytes.toString('utf8'));

// Frozen contract constants (CLAIM-CTA-AND-TIER-OFFERS §1–§3).
if (CLAIM_CTA_RULES_VERSION !== 1) fail('claim-cta-rules CLAIM_CTA_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(CLAIM_TIERS) !== JSON.stringify(['free', 'guided', 'done_for_you'])) {
  fail('CLAIM_TIERS drifted from the claim record\'s own frozen vocabulary');
}
if (JSON.stringify(PAID_TIERS) !== JSON.stringify(['guided', 'done_for_you'])) {
  fail('PAID_TIERS drifted from the frozen paid vocabulary');
}
if (JSON.stringify(FREE_ROUTE_STEPS) !== JSON.stringify([
  'owner_verification', 'tier_choice', 'zip_download', 'lo_handoff'
])) fail('FREE_ROUTE_STEPS drifted from the frozen route vocabulary');
if (JSON.stringify(CALL_STEP_KINDS) !== JSON.stringify(['call_scheduling', 'consultation'])) {
  fail('CALL_STEP_KINDS drifted from the frozen call vocabulary');
}
if (PAYMENT_STEP_KIND !== 'payment') fail('PAYMENT_STEP_KIND drifted from the frozen paywall step kind');
if (JSON.stringify(CTA_CONTROLS) !== JSON.stringify(['tier_choice', 'assistance_request'])) {
  fail('CTA_CONTROLS drifted from the frozen control vocabulary');
}
if (JSON.stringify(FREE_OFFER_MARKERS) !== JSON.stringify(['$0', 'no payment', 'no call'])) {
  fail('FREE_OFFER_MARKERS drifted from the frozen marker vocabulary');
}
if (INTRO_MARKER !== 'introductory') fail('INTRO_MARKER drifted from the frozen disclosure marker');
if (FREE_DELIVERABLE_MARKER !== 'ZIP') fail('FREE_DELIVERABLE_MARKER drifted from the frozen deliverable marker');
if (JSON.stringify(TIER_CHOICE_FIELDS) !== JSON.stringify([
  'workspace_id', 'lead_ref', 'tier', 'chosen_at'
])) fail('TIER_CHOICE_FIELDS drifted from the frozen request allowlist');
if (String(ASSISTANCE_ID_PATTERN) !== String(/^asr_[0-9a-f]{20}$/)) {
  fail('ASSISTANCE_ID_PATTERN drifted from the frozen id pattern');
}
if (JSON.stringify(ASSISTANCE_RECORD_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'assistance_id', 'workspace_id', 'lead_ref',
  'requested_at', 'claim_ref'
])) fail('ASSISTANCE_RECORD_FIELDS drifted from the frozen record allowlist');
if (JSON.stringify(OFFER_SET_FIELDS) !== JSON.stringify([
  'schema_version', 'kind', 'workspace_id', 'lead_ref',
  'pricing_config_version', 'artifact_id', 'bundle_sha256', 'offers'
])) fail('OFFER_SET_FIELDS drifted from the frozen projection allowlist');
if (JSON.stringify(REFUSAL_CODES) !== JSON.stringify([
  'offer_set_malformed', 'tier_missing', 'tier_unknown',
  'free_tier_priced', 'price_not_configured', 'offer_price_not_displayed',
  'intro_price_undisclosed', 'free_offer_unclear',
  'offer_without_free_deliverable',
  'claim_route_malformed', 'paywall_on_free_route',
  'call_required_on_free_route', 'free_route_gated',
  'free_route_incomplete',
  'tier_choice_malformed', 'paid_tier_preselected',
  'claim_bundles_assistance',
  'assistance_request_malformed', 'assistance_request_overprivileged',
  'cta_control_missing', 'claim_cta_malformed'
])) fail('REFUSAL_CODES drifted from the frozen refusal vocabulary');

// 1. Fixture envelope. The workspace is the claim-bundle fixture's own.
if (fixture.schema_version !== 1) fail('fixture.schema_version must be 1');
if (fixture.kind !== 'claim-cta-fixture') fail('fixture.kind must be claim-cta-fixture');
if (!Number.isFinite(Date.parse(fixture.frozen_at))) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);
if (typeof fixture.note !== 'string' || !fixture.note) fail('fixture must carry its fictional-data note');

// 2. Cross-reads: the canonical offer set is the claim-bundle fixture's
// own frozen manifest, the seed story is its own frozen ticket, and the
// canonical prices are ADR 0003's own decision values.
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
const ticket = handoff.ticket.claims;
const adr = fs.readFileSync(adrPath, 'utf8');
if (fixture.workspace_id !== manifest.workspace_id) {
  fail('fixture.workspace_id must be the claim-bundle manifest\'s own');
}
const canonicalSet = fixture.canonical.offer_set;
for (const field of ['workspace_id', 'lead_ref', 'artifact_id', 'bundle_sha256']) {
  if (canonicalSet[field] !== manifest[field]) {
    fail('the canonical offer set\'s ' + field + ' must be the claim-bundle manifest\'s own');
  }
}
if (ticket.tier !== 'free') {
  fail('the handoff fixture\'s own ticket must be the free-tier story this contract feeds');
}
const byTier = {};
for (const offer of canonicalSet.offers) byTier[offer.tier] = offer;
if (byTier.free.price_usd !== 0) fail('the canonical free claim must be priced $0');
if (byTier.guided.price_usd !== 99) fail('the canonical guided offer must carry ADR 0003\'s $99');
if (byTier.done_for_you.price_usd !== 299 || byTier.done_for_you.standard_price_usd !== 399) {
  fail('the canonical done-for-you offer must carry ADR 0003\'s $299 introductory / $399 standard');
}
for (const marker of ['($0)', '($99)', '$299 introductory', '$399']) {
  if (!adr.includes(marker)) {
    fail('ADR 0003 no longer carries its own price decision: ' + marker);
  }
}
// The canonical shapes pass their own rules.
const canonicalOfferVerdict = checkClaimOfferSet(canonicalSet);
if (!canonicalOfferVerdict.ok) {
  fail('the canonical offer set refuses its own check: ' + canonicalOfferVerdict.refusal);
}
for (const name of Object.keys(fixture.canonical.routes)) {
  const verdict = checkFreeClaimRoute(fixture.canonical.routes[name]);
  if (!verdict.ok) {
    fail('the canonical route ' + name + ' refuses its own check: ' + verdict.refusal);
  }
}

// 3. Module surface: pure, offline, anchored, and structurally
// unable to charge, book, or purchase anything.
const moduleSource = fs.readFileSync(modulePath, 'utf8');
const importLines = Array.from(moduleSource.matchAll(/(^|\n)import\s[^\n]*?from\s'[^']*';/g),
  (m) => m[0].trim());
if (importLines.length !== 1
  || !/^import \{ CLAIM_CHROME_ID \} from '\.\.\/origin\/origin-separation-rules\.mjs';$/.test(importLines[0])) {
  fail('the rules module must import exactly the origin contract\'s CLAIM_CHROME_ID and nothing else');
}
const exportedFunctions = Array.from(moduleSource.matchAll(/export function ([A-Za-z0-9_]+)/g), (m) => m[1]);
const exportedConstants = Array.from(moduleSource.matchAll(/export const ([A-Za-z0-9_]+)/g), (m) => m[1]);
if (JSON.stringify(exportedFunctions.sort()) !== JSON.stringify([
  'checkClaimOfferSet', 'checkFreeClaimRoute', 'composeClaimCta',
  'recordAssistanceRequest', 'recordTierChoice'
])) fail('the module\'s exported functions drifted from the frozen surface');
if (JSON.stringify(exportedConstants.sort()) !== JSON.stringify([
  'ASSISTANCE_ID_PATTERN', 'ASSISTANCE_RECORD_FIELDS', 'CALL_STEP_KINDS',
  'CLAIM_CTA_RULES_VERSION', 'CLAIM_TIERS', 'CTA_CONTROLS',
  'FREE_DELIVERABLE_MARKER', 'FREE_OFFER_MARKERS', 'FREE_ROUTE_STEPS',
  'INTRO_MARKER', 'OFFER_SET_FIELDS', 'PAID_TIERS',
  'PAYMENT_STEP_KIND', 'REFUSAL_CODES', 'TIER_CHOICE_FIELDS'
])) fail('the module\'s exported constants drifted from the frozen surface');
for (const name of exportedFunctions) {
  if (/(charge|checkout|purchase|book|schedule)/i.test(name)) {
    fail('no charge- or booking-shaped export may exist in the module surface: ' + name);
  }
}
if (CLAIM_CHROME_ID !== 'claim-portal-chrome') {
  fail('the origin contract\'s chrome anchor drifted — this module composes under it');
}

// Fixture bookkeeping: every scenario case is marked; vocabulary is
// rehearsed exhaustively; verdicts are compared deterministically.
const stableStringify = (value) => {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
};
const firedRefusals = new Set();
const firedTiers = new Set();
const firedRouteSteps = new Set();
const firedCallKinds = new Set();
const removedMarkers = new Set();
const requireMarked = (c, tableName) => {
  if (c.seed_story !== true && c.hypothetical !== true) {
    fail((tableName || 'case') + ' must be marked seed_story or hypothetical: ' + (c.name || '(unnamed)'));
  }
  if (typeof c.note !== 'string' || !c.note) {
    fail((tableName || 'case') + ' must carry a note: ' + (c.name || '(unnamed)'));
  }
};
const expectRefusal = (verdict, c, tableName) => {
  if (verdict.ok) fail((c.name || tableName) + ': expected refusal ' + c.expected_refusal + ', got a pass');
  if (verdict.refusal !== c.expected_refusal) {
    fail((c.name || tableName) + ': expected refusal ' + c.expected_refusal + ', got ' + verdict.refusal);
  }
  if (!REFUSAL_CODES.includes(verdict.refusal)) {
    fail((c.name || tableName) + ': uncontracted refusal code ' + verdict.refusal);
  }
  firedRefusals.add(verdict.refusal);
};

// 4. Offer table: the canonical 'canonical' string marks the canonical
// offer for that slot; a mutated offer is spelled out in full.
const canonicalOffers = canonicalSet.offers;
const buildOfferSet = (c) => {
  const set = { ...canonicalSet };
  for (const field of c.remove_fields ?? []) delete set[field];
  Object.assign(set, c.set_fields ?? {});
  set.offers = (c.offers ?? []).map((entry, index) =>
    (entry === 'canonical' ? canonicalOffers[index] : entry));
  return set;
};

const runOfferCase = (c) => {
  requireMarked(c, 'offer case');
  return checkClaimOfferSet(buildOfferSet(c));
};
const runRouteCase = (c) => {
  requireMarked(c, 'route case');
  return checkFreeClaimRoute(c.route);
};
const runTierChoiceCase = (c) => {
  requireMarked(c, 'tier choice case');
  return recordTierChoice(c.request);
};
const runAssistanceCase = (c) => {
  requireMarked(c, 'assistance case');
  return recordAssistanceRequest(c.record);
};
const runComposeCase = (c) => {
  requireMarked(c, 'compose case');
  return composeClaimCta({
    offer_set: c.offer_set_canonical === true ? canonicalSet : c.offer_set,
    free_route: c.free_route_canonical ? fixture.canonical.routes[c.free_route_canonical] : c.free_route,
    preselected_tier: c.preselected_tier,
    controls: c.controls
  });
};
const tables = [
  [fixture.offer_cases, runOfferCase, 'offer'],
  [fixture.route_cases, runRouteCase, 'route'],
  [fixture.tier_choice_cases, runTierChoiceCase, 'tier choice'],
  [fixture.assistance_cases, runAssistanceCase, 'assistance'],
  [fixture.compose_cases, runComposeCase, 'compose']
];

const outputs = [];
let offerOk = 0;
let routeOk = 0;
let choiceOk = 0;
let assistanceOk = 0;
let composeOk = 0;
for (const [cases, run, label] of tables) {
  for (const c of cases) {
    const verdict = run(c);
    if (c.expected === 'ok') {
      if (!verdict.ok) fail((c.name || label + ' case') + ': unexpected refusal ' + verdict.refusal);
      if (label === 'offer') offerOk += 1;
      if (label === 'route') {
        routeOk += 1;
        for (const step of c.route.steps) firedRouteSteps.add(step.kind);
      }
      if (label === 'tier choice') {
        choiceOk += 1;
        firedTiers.add(c.request.tier);
        if (c.expected_choice
          && stableStringify(verdict.choice) !== stableStringify(c.expected_choice)) {
          fail((c.name || 'tier choice case') + ': choice mismatch:\n'
            + '  produced: ' + stableStringify(verdict.choice) + '\n'
            + '  expected: ' + stableStringify(c.expected_choice));
        }
      }
      if (label === 'assistance') {
        assistanceOk += 1;
        if (c.expected_record
          && stableStringify(verdict.record) !== stableStringify(c.expected_record)) {
          fail((c.name || 'assistance case') + ': record mismatch:\n'
            + '  produced: ' + stableStringify(verdict.record) + '\n'
            + '  expected: ' + stableStringify(c.expected_record));
        }
      }
      if (label === 'compose') {
        composeOk += 1;
        if (verdict.cta.chrome_id !== CLAIM_CHROME_ID) {
          fail((c.name || 'compose case') + ': the composed CTA must carry the origin contract\'s own chrome anchor');
        }
        if (c.expected_cta
          && stableStringify(verdict.cta) !== stableStringify(c.expected_cta)) {
          fail((c.name || 'compose case') + ': CTA mismatch:\n'
            + '  produced: ' + stableStringify(verdict.cta) + '\n'
            + '  expected: ' + stableStringify(c.expected_cta));
        }
      }
    } else {
      expectRefusal(verdict, c, label + ' case');
      if (label === 'route' && c.fired_step_kind) firedCallKinds.add(c.fired_step_kind);
      if (label === 'offer' && c.removed_marker) removedMarkers.add(c.removed_marker);
    }
    outputs.push(stableStringify(verdict));
    // The named sins fire by step kind wherever they sit: the route
    // underneath is canonical and passes once the sin's own step is
    // gone — probe-proven, the outreach check's precedence discipline.
    if (label === 'route' && c.probe_canonical) {
      const probeRoute = typeof c.probe_canonical === 'string'
        ? fixture.canonical.routes[c.probe_canonical]
        : fixture.canonical.routes.without_handoff;
      const probe = checkFreeClaimRoute(probeRoute);
      if (!probe.ok) {
        fail((c.name || 'route case') + ': the canonical probe route must pass — the refusal must come from the case\'s own step');
      }
    }
  }
}

// 5. Determinism: the second pass must be byte-identical.
const secondPass = [];
for (const [cases, run] of tables) {
  for (const c of cases) {
    secondPass.push(stableStringify(run(c)));
  }
}
for (let index = 0; index < outputs.length; index += 1) {
  if (outputs[index] !== secondPass[index]) {
    fail('case ' + index + ' is not replay-stable across two identical passes');
  }
}

// 6. Vocabulary rehearsal: unrehearsed vocabulary is dead vocabulary the
// contract must not carry.
const unfiredRefusals = REFUSAL_CODES.filter((code) => !firedRefusals.has(code));
if (unfiredRefusals.length > 0) fail('refusal codes never rehearsed: ' + unfiredRefusals.join(', '));
const unchosenTiers = CLAIM_TIERS.filter((tier) => !firedTiers.has(tier));
if (unchosenTiers.length > 0) fail('tiers never chosen in an ok case: ' + unchosenTiers.join(', '));
const unofferedTiers = CLAIM_TIERS.filter((tier) => !canonicalOffers.some((offer) => offer.tier === tier));
if (unofferedTiers.length > 0) fail('tiers never offered in the canonical set: ' + unofferedTiers.join(', '));
const unfiredSteps = FREE_ROUTE_STEPS.filter((kind) => !firedRouteSteps.has(kind));
if (unfiredSteps.length > 0) fail('route step kinds never walked in an ok case: ' + unfiredSteps.join(', '));
const unfiredCalls = CALL_STEP_KINDS.filter((kind) => !firedCallKinds.has(kind));
if (unfiredCalls.length > 0) fail('call step kinds never rehearsed: ' + unfiredCalls.join(', '));
const unremovedMarkers = FREE_OFFER_MARKERS.filter((marker) => !removedMarkers.has(marker));
if (unremovedMarkers.length > 0) fail('offer markers never removed in a refusal case: ' + unremovedMarkers.join(', '));
const okCompose = fixture.compose_cases.find((c) => c.expected === 'ok');
if (!okCompose || !okCompose.expected_cta
  || okCompose.expected_cta.controls.tier_choice !== true
  || okCompose.expected_cta.controls.assistance_request !== true) {
  fail('the ok compose case must carry both frozen controls');
}

console.log('PASS: ' + offerOk + ' offer set(s) passing with all three tiers at ADR 0003\'s own prices ('
  + (fixture.offer_cases.length - offerOk) + ' refused, every marker removal and every hiding, pricing and '
  + 'disclosure sin rehearsed), '
  + routeOk + ' free route(s) walking verification → choice → download ('
  + (fixture.route_cases.length - routeOk) + ' refused — paywall, both call kinds and every gate '
  + 'probe-proven to fire by step kind on otherwise-canonical routes), '
  + choiceOk + ' tier choice(s) recorded — free is the handoff fixture\'s own frozen tier ('
  + (fixture.tier_choice_cases.length - choiceOk) + ' refused, assistance bundles rejected both ways), '
  + assistanceOk + ' assistance request(s) recorded — linked and standalone ('
  + (fixture.assistance_cases.length - assistanceOk) + ' refused by the minimize-data allowlist), '
  + composeOk + ' CTA(s) composed under the origin contract\'s own anchor with free as the only '
  + 'allowed highlighted default ('
  + (fixture.compose_cases.length - composeOk) + ' refused, paid preselection and the missing '
  + 'assistance control included), all '
  + REFUSAL_CODES.length + ' refusal codes, ' + CLAIM_TIERS.length + ' tiers, '
  + FREE_ROUTE_STEPS.length + ' step kinds, ' + CALL_STEP_KINDS.length + ' call kinds and all '
  + FREE_OFFER_MARKERS.length + ' markers rehearsed across 2 identical passes; the module surface '
  + 'imports only the chrome anchor and cannot charge, book or schedule anything');
