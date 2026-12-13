// F-001 regression — a minted or presented claim past its owner-facing `exp`
// refuses `claim_expired` (410) at serve time, whatever its state row says.
//
// Rule: handoff §5 and direct-download open point 3, the same check as
// src/claim/claim-exchange-rules.mjs — for `minted`/`presented`, `exp`
// (integer epoch seconds, exclusive) must be an integer greater than now.
// Later states already crossed before the lifetime could pass and stay
// downloadable. Every case runs over the real apps/api server with the clock
// injected into both createApp and the route registration.
//
// The "storage never read" assertions seed the claim but NOT the artifact: a
// handler that reached storage would answer `bundle_unavailable` (404), so a
// `claim_expired` 410 proves the refusal happened before the artifact read.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS } from '../helpers.mjs';
import {
  CLAIM_ID,
  ROUTES,
  buildBoundZip,
  buildClaimRecord,
  buildDownloadRequest,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { seedClaimStore } from '../m4/m4-api.mjs';
import { seedDirectWorld, withDirectDownloadApi } from './support.mjs';

const CANONICAL = buildClaimRecord();
const EXP_MS = CANONICAL.exp * 1000;
const isZip = (bytes) => bytes.subarray(0, 2).toString('latin1') === 'PK';
const zipUrl = () => ROUTES.claimZip(CLAIM_ID, buildDownloadRequest({ claim_id: CLAIM_ID }));
const noticeUrl = () => ROUTES.claimNotice(CLAIM_ID);

function assertExpired(response, label) {
  assert.equal(response.status, 410, `${label}: status ${response.status} ${JSON.stringify(response.json)}`);
  assert.equal(response.json?.error, 'claim_expired', `${label}: refusal`);
  assert.equal(isZip(response.bytes), false, `${label}: no ZIP bytes`);
  assert.equal(response.headers.get('x-claim-bundle-zip-sha256'), null, `${label}: no artifact header`);
}

test('F-001: the fixture claim is minted with an integer 24-hour lifetime', () => {
  assert.equal(CANONICAL.state, 'minted');
  assert.ok(Number.isInteger(CANONICAL.exp) && CANONICAL.exp > CANONICAL.iat);
});

for (const state of ['minted', 'presented']) {
  test(`F-001: a ${state} claim downloads at exp-1 and refuses claim_expired at exp`, () =>
    withDirectDownloadApi(async ({ raw, db, artifactsDir, clock }) => {
      seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord({ state }) });

      clock.set(EXP_MS - 1000);
      const live = await raw('GET', zipUrl(), { token: TOKENS.admin });
      assert.equal(live.status, 200, `exp-1: ${JSON.stringify(live.json)}`);
      assert.ok(live.bytes.equals(buildBoundZip()), 'exp-1 serves the exact bound archive');

      clock.set(EXP_MS);
      assertExpired(await raw('GET', zipUrl(), { token: TOKENS.admin }), `${state} at exp`);
      assertExpired(await raw('GET', noticeUrl(), { token: TOKENS.admin }), `${state} notice at exp`);

      // The reviewer's reproduction: ten days after exp.
      clock.set(Date.parse('2026-12-13T12:00:00.000Z'));
      assertExpired(await raw('GET', zipUrl(), { token: TOKENS.admin }), `${state} on 2026-12-13`);
    }));
}

test('F-001: an expired minted claim refuses before any artifact read', () =>
  withDirectDownloadApi(async ({ raw, db }) => {
    seedClaimStore(db, buildClaimRecord({ state: 'minted' }));
    assert.equal((await raw('GET', zipUrl(), { token: TOKENS.admin })).json?.error, 'bundle_unavailable',
      'control: in the live window the handler reaches storage, which has no artifact');
  }).then(() => withDirectDownloadApi(async ({ raw, db }) => {
    seedClaimStore(db, buildClaimRecord({ state: 'minted' }));
    assertExpired(await raw('GET', zipUrl(), { token: TOKENS.admin }), 'expired, storage empty');
  }, { nowMs: EXP_MS })));

for (const state of ['exchanged', 'delivered', 'launched', 'abandoned', 'replay_denied']) {
  test(`F-001: a ${state} claim past exp still downloads`, () =>
    withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
      seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord({ state }) });
      const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
      assert.equal(response.status, 200, `${state} past exp: ${JSON.stringify(response.json)}`);
      assert.ok(response.bytes.equals(buildBoundZip()));
    }, { nowMs: EXP_MS + 10 * 86400 * 1000 }));
}

test('F-001: a minted or presented row with no readable exp fails closed', async () => {
  for (const state of ['minted', 'presented']) {
    await withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
      // TEXT that SQLite cannot coerce to INTEGER stays text: not a lifetime.
      seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord({ state, exp: 'never' }) });
      assertExpired(await raw('GET', zipUrl(), { token: TOKENS.admin }), `${state} exp=never`);
    });
  }
});
