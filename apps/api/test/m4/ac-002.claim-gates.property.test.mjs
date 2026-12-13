// AC-002 foundation properties — the pure gates behind the claim/download
// and claim-exchange surfaces (M4, verification-first).
//
// The target rules already exist and are pinned by their owning checks
// (`tests/owner-verification-check.mjs`, `tests/direct-download-check.mjs`,
// `tests/claim-exchange-check.mjs`). These properties generalize the
// acceptance behavior the serving slices must expose: every ownership-ending
// state refuses, a revocation/expiry re-read at the counter outranks a retry,
// the exchange window is exactly [iat, exp), and a request can carry binding
// only.
//
// Each test carries a `skip` option naming the M4 feature streams. They are
// enabled with the HTTP suites, never deleted.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  authorizeDownload,
  DOWNLOADABLE_CLAIM_STATES,
  DOWNLOAD_REFUSING_STATES,
} from '../../../../src/claim/direct-download-rules.mjs';
import {
  authorizeRedemption,
} from '../../../../src/claim/claim-exchange-rules.mjs';
import {
  authorizeClaim,
  recordOwnerVerification,
} from '../../../../src/claim/owner-verification-rules.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import {
  buildClaimAttempt,
  buildClaimRecord,
  buildDownloadRequest,
  buildExchangeArtifact,
  buildExchangeClaim,
  buildExchangeRecord,
  buildExchangeToken,
  buildVerification,
} from '../../../../tests/helpers/m4-fixture.mjs';

const SKIP_GATES =
  'AC-002 awaits the M4 claim/download and exchange slices: these properties stand on the '
  + 'rules the routes will call. Enable by removing this skip when the routes exist.';

const hex64 = gen.hex({ length: 64, name: 'sha256' });
const hex20 = gen.hex({ length: 20, name: 'id20' });

const tokenFor = (iat, exp) => buildExchangeToken({ iat, exp });
const claimFor = (state) => buildExchangeClaim({ state });

test('AC-002 (property): every ownership-ending claim state refuses every direct-download binding', { skip: SKIP_GATES }, () => {
  forAll(
    'AC-002: revoked/expired/out-of-vocabulary states fail closed; every other frozen state still downloads',
    { seed: 20261213, cases: 160 },
    [gen.pick([...DOWNLOADABLE_CLAIM_STATES, ...DOWNLOAD_REFUSING_STATES, 'shared_with_partner'], 'claimState'), hex64],
    (state, digest) => {
      const request = buildDownloadRequest({ bundle_sha256: digest });
      const claim = buildClaimRecord({ state, bundle_sha256: digest });
      const verdict = authorizeDownload({ request, claims: [claim] });

      if (DOWNLOAD_REFUSING_STATES.includes(state)) {
        assert.equal(verdict.ok, false, `${state} must refuse`);
        assert.equal(verdict.refusal, state === 'revoked' ? 'claim_revoked' : 'claim_expired');
        assert.equal(verdict.delivery, undefined, 'a refusal never returns a delivery');
      } else if (DOWNLOADABLE_CLAIM_STATES.includes(state)) {
        assert.equal(verdict.ok, true, `${state} still downloads`);
        assert.equal(verdict.delivery.bundle_sha256, digest);
      } else {
        assert.equal(verdict.ok, false, 'an invented state fails closed');
        assert.equal(verdict.refusal, 'claim_unauthorized');
      }
    },
  );
});

test('AC-002 (property): the direct-download request accepts binding only, never evidence or a destination', { skip: SKIP_GATES }, () => {
  const extraFields = [
    ['preview_token', 'plink_1a2b3c4d5e6f7a8b9c0d'],
    ['session_id', 'sess_123'],
    ['account_email', 'owner@example.invalid'],
    ['url', 'https://fetch.example.invalid/bundle.zip'],
    ['artifact_url', 'https://fetch.example.invalid/version.zip'],
    ['tier', 'free'],
    ['price_usd', 0],
  ];

  forAll(
    'AC-002: an invented request field refuses download_request_malformed',
    { seed: 20261214, cases: 80 },
    [gen.pick(extraFields, 'extraField')],
    ([name, value]) => {
      const request = buildDownloadRequest({ [name]: value });
      const verdict = authorizeDownload({ request, claims: [buildClaimRecord()] });
      assert.equal(verdict.ok, false);
      assert.equal(verdict.refusal, 'download_request_malformed');
    },
  );
});

test('AC-002 (property): a revocation or expiry re-read at the counter outranks an in-window retry', { skip: SKIP_GATES }, () => {
  const stateGen = gen.pick([...DOWNLOAD_REFUSING_STATES, 'shared_with_partner'], 'refusingState');
  forAll(
    'AC-002: the counter re-read wins even when the exchange was already consumed',
    { seed: 20261215, cases: 120 },
    [stateGen, hex20, gen.int(1, 1000)],
    (state, suffix, seconds) => {
      const token = buildExchangeToken({ exchange_id: `xch_${suffix}` });
      const now = token.iat + seconds % Math.max(1, token.exp - token.iat);
      const claim = claimFor(state);
      const verdict = authorizeRedemption({
        method: 'POST',
        route: '/v1/claim-exchange/redeem',
        body: { token: 'opaque' },
        token,
        claims: [claim],
        artifact: buildExchangeArtifact(),
        exchanges: [buildExchangeRecord({ exchange_id: token.exchange_id })],
        now,
      });
      assert.equal(verdict.ok, false, `${state} must refuse at the counter`);
      const expected = state === 'revoked' ? 'claim_revoked'
        : state === 'expired' ? 'claim_expired' : 'claim_unauthorized';
      assert.equal(verdict.refusal, expected);
      assert.equal(verdict.delivery, undefined);
    },
  );
});

test('AC-002 (property): the exchange window is [iat, exp) and retries inside it return the identical delivery', { skip: SKIP_GATES }, () => {
  forAll(
    'AC-002: first, retry, replay-denied and token-expired are decided by the clock and the ledger',
    { seed: 20261216, cases: 200 },
    [gen.int(0, 59), gen.int(0, 59), gen.bool()],
    (lifetime, offset, consumed) => {
      const iat = 1796216400;
      const exp = iat + lifetime + 1;
      const now = iat + offset;
      const token = tokenFor(iat, exp);
      const exchanges = consumed ? [buildExchangeRecord({ exchange_id: token.exchange_id })] : [];
      const verdict = authorizeRedemption({
        method: 'POST',
        route: '/v1/claim-exchange/redeem',
        body: { token: 'opaque' },
        token,
        claims: [claimFor('delivered')],
        artifact: buildExchangeArtifact(),
        exchanges,
        now,
      });

      if (now < iat) {
        assert.equal(verdict.ok, false);
        assert.equal(verdict.refusal, 'exchange_token_invalid');
        return;
      }
      if (now >= exp) {
        assert.equal(verdict.ok, false);
        assert.equal(verdict.refusal, consumed ? 'exchange_replay_denied' : 'exchange_token_expired');
        return;
      }
      assert.equal(verdict.ok, true, 'inside the live window');
      assert.equal(verdict.first, !consumed, 'consumption is recorded exactly once');
      assert.equal(verdict.delivery.bundle_zip_sha256, buildExchangeArtifact().bundle_zip_sha256);
      assert.equal(verdict.delivery.manifest.bundle_sha256, buildExchangeClaim().bundle_sha256);
    },
  );
});

test('AC-002 (property): claim binding is idempotent on the workspace + claimant + immutable version triple', { skip: SKIP_GATES }, () => {
  const verification = buildVerification();
  assert.equal(recordOwnerVerification(verification).ok, true, 'the fixture verification is valid');

  forAll(
    'AC-002: the same binding triple returns the same claim; a changed digest under the same id refuses',
    { seed: 20261217, cases: 160 },
    [hex64, gen.bool()],
    (digest, existing) => {
      const attempt = buildClaimAttempt({ bundle_sha256: digest });
      const claims = existing
        ? [buildClaimRecord({ bundle_sha256: digest })]
        : [];
      const verdict = authorizeClaim({ attempt, verifications: [verification], claims });
      assert.equal(verdict.ok, true, 'a verified attempt authorizes');
      assert.equal(verdict.idempotent, existing, 'the existing triple replays, a fresh one authorizes');

      if (existing) {
        const changed = authorizeClaim({
          attempt: buildClaimAttempt({ bundle_sha256: '0'.repeat(64) }),
          verifications: [verification],
          claims,
        });
        assert.equal(changed.ok, false, 'a changed digest under the same artifact id is tampering');
        assert.equal(changed.refusal, 'claim_binding_mismatch');
      }
    },
  );
});
