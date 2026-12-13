// AC-001 acceptance — the verified owner's exact ZIP from the direct download
// route (M4, workstream C).
//
// Acceptance line (milestone M4): "verified owner obtains exact ZIP". This
// slice owns the download and rights/offer half; the verification and claim
// binding that minted the record are the adjacent M4 workstream's, so this
// suite seeds the claim log's own record and proves the download gate over
// the real apps/api server and the real file-backed SQLite store.
//
// The behavior asserted is contract data:
//   - docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md §1–§5
//   - docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §4–§5
//
// Every digest and byte comparison is recomputed from the frozen fixture,
// never from the app's arithmetic.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { TOKENS } from '../helpers.mjs';
import {
  DOWNLOADABLE_CLAIM_STATES,
  DOWNLOAD_REFUSING_STATES,
} from '../../../../src/claim/direct-download-rules.mjs';
import {
  ARTIFACT_ID,
  BUNDLE_SHA256,
  CLAIM_ID,
  CLAIM_MANIFEST,
  ROUTES,
  buildBoundZip,
  buildClaimRecord,
  buildDownloadRequest,
  describeZip,
  fixtureManifestFiles,
  purchaseShapedKeys,
  sha256Hex,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { seedDirectWorld, withDirectDownloadApi } from './support.mjs';

const isZip = (bytes) => bytes.subarray(0, 2).toString('latin1') === 'PK';

const zipUrl = (claimId = CLAIM_ID, request = buildDownloadRequest({ claim_id: claimId })) =>
  ROUTES.claimZip(claimId, request);
const noticeUrl = (claimId = CLAIM_ID) => ROUTES.claimNotice(claimId);

function assertRightsNotice(notice, label = 'notice') {
  assert.equal(notice.schema_version, 1, `${label}: schema_version`);
  assert.equal(notice.kind, 'download-rights-notice', `${label}: kind`);
  assert.equal(notice.workspace_id, CLAIM_MANIFEST.workspace_id, `${label}: workspace scoped`);
  assert.equal(notice.lead_ref, CLAIM_MANIFEST.lead_ref, `${label}: lead scoped`);
  assert.equal(notice.artifact_id, ARTIFACT_ID, `${label}: exact version`);
  assert.equal(notice.bundle_sha256, BUNDLE_SHA256, `${label}: displayed digest`);
  for (const marker of ['you own', 'modify', 'host anywhere', 'LICENSES.txt', 'no account', 'no provider']) {
    assert.ok(String(notice.statement).toLowerCase().includes(marker.toLowerCase()),
      `${label}: statement names "${marker}"`);
  }
  const text = JSON.stringify(notice).toLowerCase();
  for (const forbidden of ['"tier"', '"price', '"email"', '"phone"', 'checkout', 'account_required']) {
    assert.ok(!text.includes(forbidden), `${label}: no offer or contact field (${forbidden})`);
  }
}

test('AC-001: a verified owner downloads the exact bound ZIP, byte-identically and repeatably', () =>
  withDirectDownloadApi(async ({ call, raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });

    const first = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(first.status, 200, `the owner receives the ZIP: ${first.bytes.toString('utf8').slice(0, 300)}`);
    assert.match(first.contentType, /^application\/zip\b/i, 'the delivery is the plain ZIP, not a wrapper');
    assert.ok(isZip(first.bytes), 'the body is an archive');
    assert.ok(first.bytes.equals(buildBoundZip()), 'the served bytes equal the independent deterministic rebuild');
    assert.equal(sha256Hex(first.bytes), sha256Hex(buildBoundZip()));
    assert.equal(first.headers.get('x-claim-artifact-id'), ARTIFACT_ID);
    assert.equal(first.headers.get('x-claim-bundle-sha256'), BUNDLE_SHA256);
    assert.equal(first.headers.get('x-claim-bundle-zip-sha256'), sha256Hex(first.bytes));

    const described = describeZip(first.bytes);
    assert.deepEqual(described.files, fixtureManifestFiles(), 'ZIP entries are exactly the frozen manifest set');
    assert.equal(described.bundleSha256, BUNDLE_SHA256, 'the recomputed bundle identity is the claim binding');
    assert.equal(described.files.some((file) => file.path.endsWith('manifest.json')), false,
      'the out-of-band manifest never rides the ZIP');

    // Repeatable, never consumed: the direct download is not the single-use
    // ticket (contract §1). A re-request is the identical file.
    const second = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(second.status, 200, 'a re-download succeeds');
    assert.ok(second.bytes.equals(first.bytes), 'a re-download is byte-identical');
  }));

test('AC-001: the rights/license notice rides the same claim, and the Launch & Own offer is optional', () =>
  withDirectDownloadApi(async ({ call, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });

    const response = await call('GET', noticeUrl(), { token: TOKENS.admin });
    assert.equal(response.status, 200, `rights notice read failed: ${JSON.stringify(response.body)}`);
    const notice = response.body.notice;
    const offer = response.body.offer;
    assertRightsNotice(notice);
    assert.deepEqual(purchaseShapedKeys(response.body), [], 'no purchase-shaped field rides the rights notice');

    assert.ok(offer, 'the delivery names the optional handoff offer');
    assert.equal(offer.schema_version, 1);
    assert.equal(offer.kind, 'launch-handoff-offer');
    assert.equal(offer.workspace_id, CLAIM_MANIFEST.workspace_id);
    assert.equal(offer.lead_ref, CLAIM_MANIFEST.lead_ref);
    assert.equal(offer.required, false, 'the handoff is never required');
    assert.ok(['available', 'unavailable'].includes(offer.mode), `unknown offer mode: ${offer.mode}`);
    assert.ok(String(offer.fallback_note).toLowerCase().includes('upload'),
      'the offer names the manual upload path');
    assert.deepEqual(purchaseShapedKeys(offer), [], 'no price, tier or contact field rides the handoff offer');
  }));

test('AC-001: a tampered or replaced stored version is refused; no bytes are served', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });

    const stored = path.join(artifactsDir, ARTIFACT_ID, 'files', 'index.html');
    fs.writeFileSync(stored, Buffer.concat([fs.readFileSync(stored), Buffer.from('tampered')]));

    const refused = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(refused.status, 409, `tampered bytes refuse, got ${refused.status}`);
    assert.equal(refused.json?.error, 'bundle_mismatch');
    assert.equal(isZip(refused.bytes), false, 'the refusal is not a partial archive');
  }));

test('AC-001: a tampered stored archive is refused even when the file set still matches', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });
    const archive = path.join(artifactsDir, ARTIFACT_ID, 'bundle.zip');
    fs.writeFileSync(archive, Buffer.concat([fs.readFileSync(archive), Buffer.from('tampered')]));

    const refused = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(refused.status, 409);
    assert.equal(refused.json?.error, 'bundle_mismatch');
    assert.equal(isZip(refused.bytes), false);
  }));

test('AC-001: every live, outcome or security-recorded claim state still downloads; only revoked/expired refuse', async () => {
  for (const state of DOWNLOADABLE_CLAIM_STATES) {
    await withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
      seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord({ state }) });
      const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
      assert.equal(response.status, 200, `${state} still owns the site: ${JSON.stringify(response.json)}`);
      assert.ok(response.bytes.equals(buildBoundZip()), `${state} serves the exact bound archive`);
    });
  }
  for (const state of DOWNLOAD_REFUSING_STATES) {
    await withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
      seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord({ state }) });
      const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
      assert.equal(response.status, 410, `${state} refuses`);
      assert.equal(response.json?.error, state === 'revoked' ? 'claim_revoked' : 'claim_expired');
      assert.equal(isZip(response.bytes), false);
    });
  }
});

test('AC-001: a revocation after a successful download refuses the next request without clawing back the bytes already received', () =>
  withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });
    const first = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(first.status, 200);
    const received = Buffer.from(first.bytes);

    seedDirectWorld({
      db,
      artifactsDir,
      claim: buildClaimRecord({ claim_id: CLAIM_ID, state: 'revoked' }),
    });
    const after = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(after.status, 410);
    assert.equal(after.json?.error, 'claim_revoked');
    assert.equal(isZip(after.bytes), false);

    // No ownership loss: what the owner already received is unchanged.
    assert.ok(received.equals(buildBoundZip()), 'the previously received bytes are the bound version');
  }));

test('AC-001: the download and binding survive a restart over the same store and artifact directory', async () => {
  const firstRun = await withDirectDownloadApi(async ({ raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });
    const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(response.status, 200, JSON.stringify(response.json));
    return { bytes: response.bytes, dir: path.resolve(artifactsDir, '..') };
  }, { keepDir: true });

  try {
    await withDirectDownloadApi(async ({ raw }) => {
      const response = await raw('GET', zipUrl(), { token: TOKENS.admin });
      assert.equal(response.status, 200, 'the claim survives a restart');
      assert.ok(response.bytes.equals(firstRun.bytes), 'the restarted process serves the identical ZIP');
      assert.equal(sha256Hex(response.bytes), sha256Hex(buildBoundZip()));
    }, {
      databasePath: path.join(firstRun.dir, 'store.sqlite'),
      artifactsDir: path.join(firstRun.dir, 'artifacts'),
    });
  } finally {
    fs.rmSync(firstRun.dir, { recursive: true, force: true });
  }
});

test('AC-001: the handoff mode is configuration, and the degraded mode keeps the manual path without gating the ZIP', async () => {
  await withDirectDownloadApi(async ({ call, raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });
    const response = await call('GET', noticeUrl(), { token: TOKENS.admin });
    assert.equal(response.status, 200);
    assert.equal(response.body.offer.mode, 'available');
    const downloaded = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(downloaded.status, 200);
  }, { config: { launchAdapterMode: 'mock' } });

  await withDirectDownloadApi(async ({ call, raw, db, artifactsDir }) => {
    seedDirectWorld({ db, artifactsDir, claim: buildClaimRecord() });
    const response = await call('GET', noticeUrl(), { token: TOKENS.admin });
    assert.equal(response.status, 200);
    assert.equal(response.body.offer.mode, 'unavailable');
    assert.equal(response.body.offer.required, false);
    assert.ok(String(response.body.offer.fallback_note).toLowerCase().includes('upload'));
    const downloaded = await raw('GET', zipUrl(), { token: TOKENS.admin });
    assert.equal(downloaded.status, 200, 'an unavailable adapter never gates the download');
    assert.ok(downloaded.bytes.equals(buildBoundZip()));
  }, { config: { launchHandoffMode: 'unavailable' } });
});
