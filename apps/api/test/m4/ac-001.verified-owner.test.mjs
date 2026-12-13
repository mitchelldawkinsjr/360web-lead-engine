// AC-001 acceptance tests — the verified owner's exact ZIP (M4).
//
// Acceptance line (milestone M4): "verified owner obtains exact ZIP; imported
// bytes match approved preview."
//
// These tests are written ahead of the claim, download and L&O adapter
// features. Every test carries a `skip` option naming what it waits for; the
// implementing stream removes the option when the routes exist. The behavior
// under test is contract data:
//
//   - docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md §3–§4
//   - docs/contracts/DIRECT-ZIP-DOWNLOAD-AND-RIGHTS.md §1–§5
//   - docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §4–§5
//   - docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md §2–§3
//
// The store is the live SQLite file the API opens (ADR 0006), the artifact
// bytes are the frozen claim-bundle fixture's own, and every expected digest
// is recomputed from those bytes — never from the app's own arithmetic.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  authorizeClaim,
  downloadZip,
  readNotice,
  recordVerification,
  seedArtifact,
  seedClaimWorld,
  seedLead,
  seedVerificationStore,
  verifyOwner,
  withM4Api,
} from './m4-api.mjs';
import {
  ARTIFACT_ID,
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  buildBoundZip,
  buildClaimAttempt,
  buildDownloadRequest,
  buildExchangeImportAttempt,
  buildLinkVisitVerification,
  buildManualImportAttempt,
  buildNextArtifactVersion,
  buildPublicationAttempt,
  buildVerification,
  describeZip,
  fixtureManifestFiles,
  purchaseShapedKeys,
  sha256Hex,
} from '../../../../tests/helpers/m4-fixture.mjs';
import { postImport, postPublication } from './m4-api.mjs';

const SKIP_CLAIM_DOWNLOAD =
  'AC-001 awaits the M4 claim/download feature: the verification, claim-binding, '
  + 'rights-notice and claim-gated ZIP routes do not exist yet. Enable by removing this '
  + 'skip once the surface in apps/api/test/m4/README.md exists; adjust the declared '
  + 'surface there first if it differs.';

const SKIP_LO_IMPORT =
  'AC-001 awaits the M4 L&O adapter/import feature: the mock adapter import and '
  + 'publication routes do not exist yet. Enable with the download suite once the '
  + 'manual-upload door in apps/api/test/m4/README.md exists.';

const ok = (status) => status === 200 || status === 201;

// The rights notice is a projection over the claim's identity fields. The
// exact wording is the owner's voice (contract open point 1); the frozen
// markers are what the acceptance line can assert without inventing copy.
function assertRightsNotice(notice, label) {
  assert.equal(notice.schema_version, 1, `${label}: schema_version`);
  assert.equal(notice.kind, 'download-rights-notice', `${label}: kind`);
  assert.equal(notice.workspace_id, CLAIM_MANIFEST.workspace_id, `${label}: workspace scoped`);
  for (const marker of ['you own', 'modify', 'host anywhere', 'LICENSES.txt', 'no account', 'no provider']) {
    assert.ok(String(notice.statement).toLowerCase().includes(marker), `${label}: statement names "${marker}"`);
  }
  const text = JSON.stringify(notice).toLowerCase();
  for (const forbidden of ['"tier"', '"price', '"email"', '"phone"', 'checkout']) {
    assert.ok(!text.includes(forbidden), `${label}: no offer or contact field (${forbidden})`);
  }
}

test('AC-001: a verified owner downloads the exact bound ZIP, byte-identically and repeatably', { skip: SKIP_CLAIM_DOWNLOAD }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });

    const request = buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef });
    const first = await downloadZip(raw, world.claimId, request);
    assert.equal(first.status, 200, `the verified owner receives the ZIP: ${first.bytes.toString('utf8').slice(0, 300)}`);
    assert.match(first.contentType, /^application\/zip\b/i, 'the delivery is the plain ZIP, not a wrapper');

    // The bytes are the deterministic archive rebuilt independently from the
    // frozen file set (storage §4), and the archive digest is the served
    // bytes' own — the route does not get to report a different identity.
    const expectedZip = buildBoundZip();
    assert.ok(first.bytes.equals(expectedZip), 'the served bytes equal the independent deterministic rebuild');
    assert.equal(sha256Hex(first.bytes), sha256Hex(expectedZip));

    const described = describeZip(first.bytes);
    assert.deepEqual(described.files, fixtureManifestFiles(), 'ZIP entries are exactly the frozen manifest set');
    assert.equal(described.bundleSha256, BUNDLE_SHA256, 'the recomputed bundle identity is the claim binding');
    assert.equal(described.files.some((file) => file.path.endsWith('manifest.json')), false,
      'the out-of-band manifest never rides the ZIP');

    // Repeatable, never consumed: the direct download is not the single-use
    // ticket (contract §1). A second request is the identical file.
    const second = await downloadZip(raw, world.claimId, request);
    assert.equal(second.status, 200, 'a re-download succeeds');
    assert.ok(second.bytes.equals(first.bytes), 'a re-download is byte-identical');

    // The documented rights/license notice rides the same claim, and it is
    // documentation — no tier, price or contact capture.
    const noticeResponse = await readNotice(call, world.claimId);
    assert.ok(ok(noticeResponse.status), `rights notice read failed: ${JSON.stringify(noticeResponse.body)}`);
    const notice = noticeResponse.body.notice ?? noticeResponse.body;
    assertRightsNotice(notice, 'canonical notice');
    assert.equal(notice.artifact_id, ARTIFACT_ID);
    assert.equal(notice.bundle_sha256, BUNDLE_SHA256);

    assert.deepEqual(purchaseShapedKeys(noticeResponse.body), [], 'no purchase-shaped field rides the rights notice');
  }));

test('AC-001: a tampered or replaced stored version is refused; no bytes are served', { skip: SKIP_CLAIM_DOWNLOAD }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });

    // The store is the live artifact directory. Change one served byte under
    // the version the claim binds: the serve-time check must fail closed
    // (direct download §2) rather than deliver a stale or replaced version.
    const stored = `${artifactsDir}/${ARTIFACT_ID}/files/index.html`;
    fs.writeFileSync(stored, Buffer.concat([fs.readFileSync(stored), Buffer.from('tampered')]));

    const refused = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assert.ok([400, 403, 409, 422].includes(refused.status), `tampered bytes refuse, got ${refused.status}`);
    assert.match(JSON.stringify(refused.json ?? {}), /bundle_mismatch|bundle_unavailable/);
    assert.equal(refused.bytes.byteLength === 0 || refused.json !== null, true, 'no ZIP body is served');
    assert.ok(!(refused.bytes.subarray(0, 2).toString('latin1') === 'PK'), 'the refusal is not a partial archive');
  }));

test('AC-001: the claim is idempotent and bound to the verified owner and one immutable artifact version', { skip: SKIP_CLAIM_DOWNLOAD }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    // The bound versions exist in the artifact store before any claim names
    // them: the binding resolves them there, never from the attempt.
    seedArtifact(artifactsDir);
    const next = buildNextArtifactVersion();
    seedArtifact(artifactsDir, { manifest: { ...CLAIM_MANIFEST, ...next } });
    const leadId = await seedLead(call);
    const { owner_ref: ownerRef } = await verifyOwner(call, leadId);

    const attempt = buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef });
    const first = await authorizeClaim(call, attempt);
    assert.ok(ok(first.status), `first claim failed: ${JSON.stringify(first.body)}`);
    const claimId = first.body.claim_id ?? first.body.claim?.claim_id;
    assert.ok(claimId, 'the first authorization returns a claim id');

    // Replay-safe by construction: the same workspace, claimant and immutable
    // version return the same claim, never a second one (verification §4).
    const replay = await authorizeClaim(call, attempt);
    assert.ok(ok(replay.status), JSON.stringify(replay.body));
    assert.equal(replay.body.claim_id ?? replay.body.claim?.claim_id, claimId, 'the re-attempt returns the same claim');
    assert.equal(
      replay.body.idempotent ?? replay.body.binding?.idempotent ?? replay.body.claim?.idempotent,
      true,
      'the answer marks the replay idempotent',
    );

    // A different immutable version is a different claim; the older one stays
    // addressable for audit (verification §4, records §2).
    const other = await authorizeClaim(call, buildClaimAttempt({
      lead_ref: leadId,
      owner_ref: ownerRef,
      artifact_id: next.artifact_id,
      bundle_sha256: next.bundle_sha256,
    }));
    assert.ok(ok(other.status), JSON.stringify(other.body));
    assert.notEqual(other.body.claim_id ?? other.body.claim?.claim_id, claimId,
      'a different artifact version is its own claim');

    // The original version is still downloadable after the newer claim; the
    // binding never silently re-points.
    const download = await downloadZip(raw, claimId, buildDownloadRequest({ claim_id: claimId, owner_ref: ownerRef }));
    assert.equal(download.status, 200, 'the older claim still addresses its own version');
    assert.equal(describeZip(download.bytes).bundleSha256, BUNDLE_SHA256);
  }));

test('AC-001: no link, visit or another workspace verifies an owner; only a passing verification record does', { skip: SKIP_CLAIM_DOWNLOAD }, () =>
  withM4Api(async ({ call, db, artifactsDir }) => {
    const leadId = await seedLead(call);
    seedArtifact(artifactsDir);

    // No verification at all: whatever link, session or portal the claimer
    // arrived through, the attempt refuses (verification §3).
    const without = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId }));
    assert.ok([400, 403, 409, 422].includes(without.status), `no verification refuses, got ${without.status}`);
    assert.match(JSON.stringify(without.body), /owner_unverified/);

    // A log whose only entry claims a link visit as verification verifies
    // nobody: a refusing record is not evidence. The record names its own
    // claimant so the refusal is the closed method vocabulary, never a
    // different-owner miss (and so it cannot collide with the passing
    // record's key below).
    const linkOwner = 'ovr_11111111111111111111';
    seedVerificationStore(db, buildLinkVisitVerification({
      workspace_id: CLAIM_MANIFEST.workspace_id,
      lead_ref: leadId,
      owner_ref: linkOwner,
    }));
    const linkOnly = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: linkOwner }));
    assert.ok([400, 403, 409, 422].includes(linkOnly.status), `a link visit refuses, got ${linkOnly.status}`);
    assert.match(JSON.stringify(linkOnly.body), /owner_unverified/);

    // An owner_ref verified in another workspace verifies nothing here.
    const other = buildVerification({
      workspace_id: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52',
      lead_ref: leadId,
      owner_ref: 'ovr_a1b2c3d4e5f60718293a',
    });
    seedVerificationStore(db, other);
    const crossTenant = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: other.owner_ref }));
    assert.ok([400, 403, 409, 422].includes(crossTenant.status), `a foreign verification refuses, got ${crossTenant.status}`);
    assert.match(JSON.stringify(crossTenant.body), /owner_unverified/);

    // Posting an email_challenge record is not a challenge: it is refused and
    // verifies nobody (no code, expiry or attempt cap was ever checked).
    const forged = buildVerification({ lead_ref: leadId });
    const posted = await recordVerification(call, forged);
    assert.ok([403, 422].includes(posted.status), `a posted email_challenge refuses, got ${posted.status}`);
    assert.match(JSON.stringify(posted.body), /verification_requires_challenge/);
    const forgedClaim = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: forged.owner_ref }));
    assert.match(JSON.stringify(forgedClaim.body), /owner_unverified/);

    // A completed challenge is the passing record, and it works.
    const { owner_ref: ownerRef } = await verifyOwner(call, leadId);
    const authorized = await authorizeClaim(call, buildClaimAttempt({ lead_ref: leadId, owner_ref: ownerRef }));
    assert.ok(ok(authorized.status), JSON.stringify(authorized.body));
  }));

test('AC-001: the optional Launch & Own offer never gates the download, and its degraded mode keeps the manual path', { skip: SKIP_CLAIM_DOWNLOAD }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });

    // The offer is a projection with `required: false` by shape (download §5).
    const noticeResponse = await readNotice(call, world.claimId);
    assert.ok(ok(noticeResponse.status), JSON.stringify(noticeResponse.body));
    const offer = noticeResponse.body.offer ?? noticeResponse.body.offers?.[0];
    assert.ok(offer, 'the delivery names the optional handoff offer');
    assert.equal(offer.required, false, 'the handoff is never required');
    assert.ok(['available', 'unavailable'].includes(offer.mode), `unknown offer mode: ${offer.mode}`);
    if (offer.mode === 'unavailable') {
      assert.ok(String(offer.fallback_note).toLowerCase().includes('upload'),
        'the degraded mode names the manual upload path, not "try later"');
    }

    // The download completes before and independently of the handoff. Even an
    // unavailable adapter cannot touch the owner's file.
    const downloaded = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assert.equal(downloaded.status, 200, 'the ZIP completes without the handoff');
    assert.ok(downloaded.bytes.equals(buildBoundZip()));
    assert.deepEqual(purchaseShapedKeys(offer), [], 'no price, tier or contact field rides the handoff offer');
  }));

test('AC-001: imported bytes and the approved private preview are the downloaded ZIP bytes', { skip: SKIP_LO_IMPORT }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });
    const downloaded = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assert.equal(downloaded.status, 200, JSON.stringify(downloaded.json ?? {}));

    // The manual-upload fallback enters L&O's same security path (import §1).
    // Its file set and identity are recomputed from the downloaded bytes.
    const fromZip = describeZip(downloaded.bytes);
    const manual = buildManualImportAttempt({
      files: fromZip.files,
      bundle_sha256: fromZip.bundleSha256,
    });
    const imported = await postImport(call, manual);
    assert.ok(ok(imported.status), `manual import failed: ${JSON.stringify(imported.body)}`);
    const staged = imported.body.staged ?? imported.body;
    assert.equal(staged.bundle_sha256, BUNDLE_SHA256, 'staged identity is the downloaded content');
    assert.equal(staged.source, 'manual_upload');

    // The same bytes through the automated exchange door, then the private
    // preview and the explicit approval: one content identity end to end.
    const exchangeImport = buildExchangeImportAttempt({
      files: fromZip.files,
      bundle_sha256: fromZip.bundleSha256,
    });
    const exchangeStaged = await postImport(call, exchangeImport);
    assert.ok(ok(exchangeStaged.status), JSON.stringify(exchangeStaged.body));
    assert.equal(exchangeStaged.body.staged.bundle_sha256, staged.bundle_sha256);

    const publication = buildPublicationAttempt({
      staged,
      preview: { v: 1, kind: 'lo-private-preview', stage: 'approved', bundle_sha256: staged.bundle_sha256 },
      approval: { v: 1, kind: 'lo-publication-approval', bundle_sha256: staged.bundle_sha256, approved: true },
    });
    const launched = await postPublication(call, publication);
    assert.ok(ok(launched.status), `publication failed: ${JSON.stringify(launched.body)}`);
    assert.equal(launched.body.launch.bundle_sha256, BUNDLE_SHA256, 'approved preview bytes equal the imported bytes');
    assert.deepEqual(purchaseShapedKeys(launched.body), [], 'a free launch carries no purchase');
  }));

test('AC-001: the download and import preserve the owner’s file set through a restart', { skip: SKIP_LO_IMPORT }, () =>
  withM4Api(async ({ call, raw, artifactsDir, databasePath }) => {
    const world = await seedClaimWorld({ call, artifactsDir });
    const first = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assert.equal(first.status, 200);

    // A restart over the same SQLite file and artifact directory must serve
    // the same claim binding and the same bytes. This is the live-store
    // rehearsal the acceptance line needs; nothing is regenerated.
    await withM4Api(async ({ call: call2, raw: raw2 }) => {
      const second = await downloadZip(raw2, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
      assert.equal(second.status, 200, 'the claim survives a restart');
      assert.ok(second.bytes.equals(first.bytes), 'the restarted process serves the identical ZIP');
      assert.equal(sha256Hex(second.bytes), sha256Hex(first.bytes));
    }, { config: { databasePath, artifactsDir } });
  }));
