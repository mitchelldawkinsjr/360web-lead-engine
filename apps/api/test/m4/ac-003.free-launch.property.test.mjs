// AC-003 foundation properties — the free CTA and the L&O gate behind the
// free launch (M4, verification-first).
//
// The target rules already exist and are pinned by their owning checks
// (`tests/claim-cta-check.mjs`, `tests/lo-import-check.mjs`,
// `tests/lifecycle-events-check.mjs`). These properties generalize the
// acceptance behavior: no purchase or call can gate the free route, the
// import/publication shapes have no purchase field, the exchange door
// preserves the delivered bytes, and a free tier is never a purchase.
//
// Each test carries a `skip` option naming the M4 feature streams. They are
// enabled with the HTTP suites, never deleted.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  checkFreeClaimRoute,
  checkClaimOfferSet,
} from '../../../../src/claim/claim-cta-rules.mjs';
import {
  authorizeImport,
  authorizePublication,
} from '../../../../src/claim/lo-import-rules.mjs';
import { projectEvent } from '../../../../src/events/lifecycle-events-rules.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import {
  buildApproval,
  buildClaimCta,
  buildConnections,
  buildExchangeImportAttempt,
  buildFreeRoute,
  buildManualImportAttempt,
  buildOfferSet,
  buildPrivatePreview,
  buildPublicationAttempt,
  buildStagedImport,
} from '../../../../tests/helpers/m4-fixture.mjs';

const SKIP_FREE_LAUNCH =
  'AC-003 awaits the M4 CTA and L&O adapter slices: these properties stand on the rules '
  + 'the routes will call. Enable by removing this skip when the routes exist.';

const PURCHASE_FIELDS = [
  ['purchase', true],
  ['purchased_at', '2026-12-02T18:20:00.000Z'],
  ['payment', { amount_usd: 299 }],
  ['price_usd', 299],
  ['checkout_url', 'https://checkout.example.invalid/session/1'],
  ['order_id', `ord_${'a'.repeat(20)}`],
  ['subscription', 'monthly'],
  ['card_number', '4242424242424242'],
  ['repository', 'owner/repo'],
  ['deploy_target', 'production'],
  ['provider_credentials', { token: 'fictional' }],
];

test('AC-003 (property): no purchase, price, checkout or credential field can ride the import or publication shape', { skip: SKIP_FREE_LAUNCH }, () => {
  forAll(
    'AC-003: an invented purchase/provider field refuses overprivileged on both L&O shapes',
    { seed: 20261218, cases: 220 },
    [gen.pick(PURCHASE_FIELDS, 'purchaseField')],
    ([field, value]) => {
      const importAttempt = { ...buildExchangeImportAttempt(), [field]: value };
      const importVerdict = authorizeImport(importAttempt);
      assert.equal(importVerdict.ok, false, `import ${field} must refuse`);
      assert.equal(importVerdict.refusal, 'import_attempt_overprivileged');

      const publication = { ...buildPublicationAttempt(), [field]: value };
      const publicationVerdict = authorizePublication(publication);
      assert.equal(publicationVerdict.ok, false, `publication ${field} must refuse`);
      assert.equal(publicationVerdict.refusal, 'publication_attempt_overprivileged');
    },
  );
});

test('AC-003 (property): every payment, call or invented step on the free route refuses before the ZIP', { skip: SKIP_FREE_LAUNCH }, () => {
  const inserted = [
    ['payment', 'paywall_on_free_route'],
    ['call_scheduling', 'call_required_on_free_route'],
    ['consultation', 'call_required_on_free_route'],
    ['phone_capture', 'free_route_gated'],
    ['assistance_request', 'free_route_gated'],
  ];

  forAll(
    'AC-003: the free route accepts only verification -> choice -> download (-> optional handoff)',
    { seed: 20261219, cases: 120 },
    [gen.pick(inserted, 'gate')],
    ([kind, code]) => {
      const route = buildFreeRoute(false);
      const steps = [...route.steps];
      steps.splice(2, 0, { kind });
      const verdict = checkFreeClaimRoute({ ...route, steps });
      assert.equal(verdict.ok, false, `${kind} must refuse on the free route`);
      assert.equal(verdict.refusal, code);
    },
  );

  // The optional handoff is optional by shape: dropping the flag turns the
  // last step into the gate the route refuses.
  const withHandoff = buildFreeRoute(true);
  const required = checkFreeClaimRoute({
    ...withHandoff,
    steps: withHandoff.steps.map((step) => (step.kind === 'lo_handoff' ? { kind: 'lo_handoff' } : step)),
  });
  assert.equal(required.ok, false);
  assert.equal(required.refusal, 'free_route_gated');
});

test('AC-003 (property): the exchange door preserves the delivered file set exactly; one changed byte stages nothing', { skip: SKIP_FREE_LAUNCH }, () => {
  const canonical = buildExchangeImportAttempt();
  assert.equal(authorizeImport(canonical).ok, true, 'the canonical exchange delivery stages');

  forAll(
    'AC-003: a tampered, missing or extra file refuses import_content_mismatch',
    { seed: 20261220, cases: 90 },
    [gen.pick(['tamper', 'missing', 'extra'], 'mutation')],
    (mutation) => {
      const attempt = buildExchangeImportAttempt();
      if (mutation === 'tamper') {
        attempt.files = attempt.files.map((file, index) => index === 0
          ? { ...file, sha256: file.sha256 === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64) }
          : { ...file });
      } else if (mutation === 'missing') {
        attempt.files = attempt.files.slice(1);
      } else {
        attempt.files = [...attempt.files, {
          path: 'extra.html',
          bytes: 1,
          sha256: '0'.repeat(64),
        }].sort((a, b) => (a.path < b.path ? -1 : 1));
      }
      const verdict = authorizeImport(attempt);
      assert.equal(verdict.ok, false, `${mutation} must refuse`);
      assert.equal(verdict.refusal, 'import_content_mismatch');
    },
  );
});

test('AC-003 (property): the G6 approval binds the previewed bytes; a changed snapshot refuses', { skip: SKIP_FREE_LAUNCH }, () => {
  const base = buildPublicationAttempt();
  assert.equal(authorizePublication(base).ok, true, 'the canonical journey publishes');

  forAll(
    'AC-003: an approval of other bytes is a snapshot mismatch, never a pass',
    { seed: 20261221, cases: 120 },
    [gen.hex({ length: 64, name: 'otherDigest' })],
    (otherDigest) => {
      const changed = buildPublicationAttempt({
        staged: buildStagedImport(),
        preview: buildPrivatePreview('approved'),
        connections: buildConnections(),
        approval: buildApproval({ bundle_sha256: otherDigest }),
      });
      const verdict = authorizePublication(changed);
      if (otherDigest === base.staged.bundle_sha256) {
        assert.equal(verdict.ok, true);
        return;
      }
      assert.equal(verdict.ok, false, 'another approval digest cannot publish the staged bytes');
      assert.equal(verdict.refusal, 'publication_snapshot_mismatch');
    },
  );
});

test('AC-003 (property): a free tier is never a purchase, and the CTA always carries the configured prices', { skip: SKIP_FREE_LAUNCH }, () => {
  // The events contract's own root: a free-riding order is not a purchase.
  const freeOrder = {
    kind: 'paid-service-order-record',
    order_id: `ord_${'c'.repeat(20)}`,
    workspace_id: '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41',
    claim_ref: `claim_${'d'.repeat(20)}`,
    service: 'free',
    purchased_at: '2026-12-02T18:20:00.000Z',
  };
  const projected = projectEvent({ type: 'service.purchased', order: freeOrder });
  assert.equal(projected.ok, false);
  assert.equal(projected.refusal, 'service_not_paid');

  forAll(
    'AC-003: a paid tier without a positive configured price or a priced free tier refuses',
    { seed: 20261222, cases: 120 },
    [gen.int(0, 1000), gen.pick(['free', 'guided', 'done_for_you'], 'tier')],
    (price, tier) => {
      const offerSet = buildOfferSet();
      offerSet.offers = offerSet.offers.map((offer) => (offer.tier === tier ? { ...offer, price_usd: price } : offer));
      const verdict = checkClaimOfferSet(offerSet);
      if (tier === 'free' && price !== 0) {
        assert.equal(verdict.refusal, 'free_tier_priced');
      } else if (tier !== 'free' && price === 0) {
        assert.equal(verdict.refusal, 'price_not_configured');
      }
    },
  );

  // The canonical CTA composes with the frozen prices and both controls.
  const cta = buildClaimCta();
  const composed = checkClaimOfferSet(cta.offer_set);
  assert.equal(composed.ok, true);
  assert.equal(checkFreeClaimRoute(cta.free_route).ok, true);
});
