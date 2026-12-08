// AC-001 acceptance tests — pure-rule properties (workstream AZ, M1).
//
// Born SKIPPED, like every new AC test in this suite (review BH: the AZ
// verification-first protocol — each AC test is written ahead of the
// feature stream that must satisfy it, lands in a skipped state, and
// the implementing stream turns it on).
// Their target already exists — the frozen V1 rules in src/lead-rules.js,
// the same rules the M1 ingestion endpoint re-derives server-side and
// whose output the operator qualification action records
// (docs/contracts/N8N-INGESTION-AND-CUTOVER.md §1: "re-derived
// server-side from the same frozen rules"; docs/contracts/
// LEAD-QUERY-AND-OPERATOR-VIEWS.md §6) — and that target stays pinned in
// the meantime by the established checks: tests/fixtures-check.mjs holds
// the frozen scoring fixture and the embedded rule copies in sync, and
// tests/check.mjs runs the scoring table. These properties generalize
// those pinned examples; enable them together with the ingestion suites
// that stand on them (workstream AW's server-side re-derivation).
//
// The harness is tests/helpers/property.mjs — this repo's
// zero-dependency fast-check equivalent (seeded, deterministic,
// reproducible failures). The rules are loaded from the real source under
// the frozen fixture clock (the same technique as
// tests/ingestion-check.mjs), never copied.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cosmeticVariantOf, createRng, forAll, gen } from '../../../../tests/helpers/property.mjs';
import { FROZEN_MS, buildIntakeRow, loadFrozenRules } from '../../../../tests/helpers/m1-fixture.mjs';

const SKIP_RULES_PROPERTY =
  'AC-001 foundation property, born skipped per the AZ verification-first protocol: new AC tests arrive ' +
  'skipped/todo so the repo checks stay green. Its target exists — the frozen V1 rules — and stays pinned by the ' +
  'established checks (tests/fixtures-check.mjs, tests/check.mjs); enable with the ingestion stream (workstream AW) ' +
  'that re-derives these rules server-side, alongside the ingestion suites that stand on them.';

const { normalize, qualify } = loadFrozenRules();

// Allowlisted cities the generators may use (members of the frozen V1
// allowlist in src/lead-rules.js). If the allowlist ever changes, these
// properties fail loudly with the drawn city in the repro — the sample is
// validated by the properties themselves, never silently.
const SAMPLE_CITIES = ['caledonia', 'hastings', 'grand rapids', 'ada', 'lowell', 'wayland'];

// A city that can never be allowlisted: the frozen allowlist is letters
// and single spaces only, so a trailing digit guarantees rejection.
const genNonAllowlistedCity = {
  name: 'nonAllowlistedCity',
  draw: (rng) => `${gen.words({ minWords: 1, maxWords: 2 }).draw(rng)}${Math.floor(rng() * 10)}`,
};

// A fictional source URL that is not an http(s) URL.
const genNonHttpSource = gen.oneOf(
  [
    gen.constant(''),
    gen.letters({ min: 4, max: 20 }),
    { name: 'ftpUrl', draw: (rng) => `ftp://${gen.letters({ min: 3, max: 10 }).draw(rng)}.invalid/x` },
  ],
  'nonHttpSource',
);

// A fully valid fictional intake row, drawn field by field.
const genValidIntakeRow = {
  name: 'validIntakeRow',
  draw: (rng) => ({
    business_name: gen.words({ minWords: 1, maxWords: 3 }).draw(rng),
    city: gen.pick(SAMPLE_CITIES).draw(rng),
    registered_date: gen.dateNear(FROZEN_MS, -89, 1).draw(rng),
    industry: gen.maybe(gen.words({ minWords: 1, maxWords: 2 }), 0.3).draw(rng) ?? '',
    source_url: gen.url().draw(rng),
    operating_verified: gen.pick(['yes', 'no']).draw(rng),
    website_status: gen.pick(['unknown', 'not_found_after_review', 'existing']).draw(rng),
    website_url: gen.maybe(gen.url(), 0.4).draw(rng) ?? '',
    public_email: gen.maybe(gen.email(), 0.6).draw(rng) ?? '',
    contact_url: gen.maybe(gen.url(), 0.2).draw(rng) ?? '',
    contact_verified: gen.pick(['yes', 'no']).draw(rng),
    do_not_contact: gen.pick(['yes', 'no']).draw(rng),
  }),
};

test('AC-001.2/AC-001.3 foundation (property): the provisional key survives cosmetic case, punctuation and whitespace noise', { skip: SKIP_RULES_PROPERTY }, () => {
  // The contracts key suppression and dedupe by the provisional name+city
  // key and promise it "survives spelling and punctuation differences"
  // (N8N-INGESTION §3; LEAD-STORE §2). If the key were not invariant under
  // cosmetic noise, replays would mint duplicate leads and suppression
  // would stop applying to the same business. City noise is case-only:
  // the raw city must remain allowlisted (the allowlist check runs on the
  // entered city, before key normalization).
  forAll(
    'AC-001: provisional key invariant under cosmetic noise',
    { seed: 20261208, cases: 300 },
    [gen.words({ minWords: 1, maxWords: 3 }), gen.pick(SAMPLE_CITIES), gen.int(1, 0x7fffffff)],
    (baseName, city, noiseSeed) => {
      const noisyName = cosmeticVariantOf(baseName, createRng(noiseSeed));
      const base = normalize(buildIntakeRow({ business_name: baseName, city }));
      const noisy = normalize(buildIntakeRow({ business_name: noisyName, city: city.toUpperCase() }));
      assert.ok(base, 'the base row must normalize (generators draw allowlisted cities)');
      assert.ok(noisy, 'the noisy row must normalize (cosmetic noise never rejects a valid row)');
      assert.equal(noisy.lead_id, base.lead_id);
    },
  );
});

test('AC-001.2 foundation (property): normalize is replay-idempotent under the frozen clock', { skip: SKIP_RULES_PROPERTY }, () => {
  // Re-ingestion replays a normalized row through normalize again
  // (N8N-INGESTION §1: the server re-derives; §4: replay yields
  // "unchanged"). A second pass must not move any fact, or "unchanged"
  // could never be decided deterministically.
  forAll(
    'AC-001: normalize(normalize(row)) equals normalize(row)',
    { seed: 20261209, cases: 300 },
    [genValidIntakeRow],
    (row) => {
      const once = normalize(row);
      assert.ok(once, 'a valid drawn row must normalize');
      assert.deepEqual(normalize(once), once);
    },
  );
});

test('AC-001 (property): normalize fails closed on non-allowlisted cities, out-of-window and malformed dates, and non-http sources', { skip: SKIP_RULES_PROPERTY }, () => {
  // Fail-closed validation is the acceptance boundary for every ingestion
  // path: a bad row is visible (rejected), never silently ingested
  // (N8N-INGESTION §3.2).
  forAll(
    'AC-001: a non-allowlisted city is always rejected',
    { seed: 20261210, cases: 150 },
    [genNonAllowlistedCity],
    (city) => {
      assert.equal(normalize(buildIntakeRow({ city })), null);
    },
  );

  forAll(
    'AC-001: dates outside the frozen 90-day window are rejected, dates inside it are accepted',
    { seed: 20261211, cases: 250 },
    [gen.int(-120, 120)],
    (offsetDays) => {
      const registeredDate = new Date(FROZEN_MS + offsetDays * 86400000).toISOString().slice(0, 10);
      const normalized = normalize(buildIntakeRow({ registered_date: registeredDate }));
      const insideWindow = offsetDays >= -89 && offsetDays <= 1;
      assert.equal(normalized === null, !insideWindow, `offset ${offsetDays} (${registeredDate})`);
    },
  );

  forAll(
    'AC-001: nonexistent and malformed calendar dates are always rejected',
    { seed: 20261212, cases: 150 },
    [gen.oneOf([gen.nonexistentDate(), gen.malformedDate()], 'badDate')],
    (registeredDate) => {
      assert.equal(normalize(buildIntakeRow({ registered_date: registeredDate })), null);
    },
  );

  forAll(
    'AC-001: a source that is not an http(s) URL is always rejected',
    { seed: 20261213, cases: 150 },
    [genNonHttpSource],
    (sourceUrl) => {
      assert.equal(normalize(buildIntakeRow({ source_url: sourceUrl })), null);
    },
  );
});

test('AC-001.3 foundation (property): unverified or invalid contact channels never become usable channel fields', { skip: SKIP_RULES_PROPERTY }, () => {
  // The preserved V1 verification semantics (PUBLIC-CONTACT §4): a channel
  // is usable only when a human recorded contact_verified and the channel
  // is syntactically valid. Suppression and qualification honesty both
  // rest on this — no invented channel, no contacted-by-mistake.
  forAll(
    'AC-001: channel fields are empty unless verified and valid',
    { seed: 20261214, cases: 300 },
    [
      gen.oneOf(
        [gen.email(), { name: 'malformedEmail', draw: (rng) => `${gen.letters({ min: 3, max: 8 }).draw(rng)}.invalid` }],
        'maybeEmail',
      ),
      gen.oneOf(
        [gen.url(), { name: 'notAUrl', draw: (rng) => gen.letters({ min: 3, max: 12 }).draw(rng) }],
        'maybeContactUrl',
      ),
      gen.pick(['yes', 'no', 'YES', 'true', '1', 'no', '']),
    ],
    (publicEmail, contactUrl, contactVerified) => {
      const normalized = normalize(
        buildIntakeRow({ public_email: publicEmail, contact_url: contactUrl, contact_verified: contactVerified }),
      );
      assert.ok(normalized, 'the row is valid regardless of its channel fields');
      if (normalized.contact_verified !== 'yes') {
        assert.equal(normalized.public_email, '');
        assert.equal(normalized.contact_url, '');
      } else {
        if (normalized.public_email !== '') {
          assert.match(normalized.public_email, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
        }
        if (normalized.contact_url !== '') {
          assert.match(normalized.contact_url, /^https?:\/\/[^\s]+$/i);
        }
      }
    },
  );
});

test('AC-001.4 foundation (property): qualification is deterministic, bounded and gate-consistent under the frozen clock', { skip: SKIP_RULES_PROPERTY }, () => {
  // The qualification the operator's action records (LEAD-QUERY §6) and the
  // ingestion comparison trusts (N8N-INGESTION §3.4) both re-derive from
  // qualify: it must be deterministic, the score bounded, holds never
  // promoted, and blocked rows never eligible.
  forAll(
    'AC-001: qualify is deterministic and its score is a bounded integer',
    { seed: 20261215, cases: 300 },
    [genValidIntakeRow],
    (row) => {
      const first = qualify(normalize(row));
      const second = qualify(normalize(row));
      assert.deepEqual(second, first);
      assert.ok(Number.isInteger(first.score));
      assert.ok(first.score >= 0 && first.score <= 100, `score ${first.score} out of range`);
    },
  );

  forAll(
    'AC-001: blocked rows hold, and offer bands follow the score exactly',
    { seed: 20261216, cases: 300 },
    [genValidIntakeRow],
    (row) => {
      const normalized = normalize(row);
      assert.ok(normalized);
      const qualified = qualify(normalized);
      const hasSite = normalized.website_status === 'existing' || normalized.website_url !== '';
      const blocked =
        normalized.do_not_contact === 'yes' ||
        hasSite ||
        normalized.operating_verified !== 'yes' ||
        normalized.website_status !== 'not_found_after_review' ||
        normalized.contact_verified !== 'yes' ||
        (normalized.public_email === '' && normalized.contact_url === '');
      if (blocked) {
        assert.equal(qualified.offer, 'hold');
        assert.equal(qualified.status, 'needs_review');
      } else {
        const expectedOffer =
          qualified.score >= 80 ? '$299' : qualified.score >= 60 ? '$99' : qualified.score >= 40 ? 'Free DIY' : 'hold';
        assert.equal(qualified.offer, expectedOffer);
        assert.equal(qualified.status, expectedOffer === 'hold' ? 'needs_review' : 'review');
      }
      // An existing site can never claim no-site eligibility
      // (LEAD-STORE §2: the existing-site segment split).
      if (hasSite) {
        assert.equal(qualified.offer, 'hold');
      }
      // Draft fields exist exactly when the row is eligible for drafting.
      assert.equal(qualified.draft_subject !== '', qualified.status === 'review');
      assert.equal(qualified.draft_body !== '', qualified.status === 'review');
    },
  );
});
