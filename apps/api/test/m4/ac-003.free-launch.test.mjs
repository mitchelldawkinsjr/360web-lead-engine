// AC-003 acceptance tests — the independent customer's free launch, with no
// purchase, once the L&O gate is satisfied (M4).
//
// Acceptance line (milestone M4): "independent customer can complete free
// launch with no purchase once L&O gate is satisfied."
//
// These tests are written ahead of the claim CTA, download and L&O adapter
// features. Every test carries a `skip` option naming what it waits for; the
// implementing stream removes the option when the routes exist. The behavior
// under test is contract data:
//
//   - docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md §1–§3
//   - docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md §1–§5
//   - docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md (the purchase is a root,
//     never a condition of the free path)
//
// The L&O side is exercised against the mock adapter's declared rehearsal
// routes in `apps/api`; the real Launch & Own importer, preview worker, OAuth
// and launch job stay L&O's own work and are not simulated as live.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  postImport,
  postPublication,
  readClaimCta,
  readLifecycleEvents,
  recordAssistance,
  recordTierChoice,
  seedArtifact,
  seedClaimWorld,
  seedLead,
  downloadZip,
  withM4Api,
} from './m4-api.mjs';
import {
  BUNDLE_SHA256,
  LEAD_REF,
  OFFER_SET,
  PRICING_CONFIG_VERSION,
  buildApproval,
  buildAssistanceRequest,
  buildConnections,
  buildDownloadRequest,
  buildManualImportAttempt,
  buildPrivatePreview,
  buildPublicationAttempt,
  buildStagedImport,
  buildTierChoice,
  describeZip,
  purchaseShapedKeys,
} from '../../../../tests/helpers/m4-fixture.mjs';

const SKIP_CTA =
  'AC-003 awaits the M4 claim CTA feature: the claim-origin CTA, tier-choice and '
  + 'assistance routes do not exist yet. Enable by removing this skip once the surface '
  + 'in apps/api/test/m4/README.md exists.';

const SKIP_FREE_LAUNCH =
  'AC-003 awaits the M4 L&O adapter/import feature: the mock adapter import and '
  + 'publication routes do not exist yet. Enable with the CTA suite once the surface in '
  + 'apps/api/test/m4/README.md exists.';

const ok = (status) => status === 200 || status === 201;
const refused = (status) => [400, 401, 403, 404, 409, 410, 422].includes(status);

function assertRefusal(response, code, label) {
  assert.ok(refused(response.status), `${label}: expected a refusal, got ${response.status}`);
  assert.match(JSON.stringify(response.body ?? {}), new RegExp(code), `${label}: ${code}`);
}

test('AC-003: the free CTA offers the $0 ZIP claim and the paid tiers at configured prices, with no paywall or required call', { skip: SKIP_CTA }, () =>
  withM4Api(async ({ call, artifactsDir }) => {
    // The CTA is served for a real lead over a frozen artifact version, not
    // for a body-shaped fixture: seed both through their public entries.
    await seedLead(call);
    seedArtifact(artifactsDir);
    const response = await readClaimCta(call, { leadRef: LEAD_REF });
    assert.ok(ok(response.status), `CTA read failed: ${JSON.stringify(response.body)}`);
    const cta = response.body.cta ?? response.body;

    const offers = cta.offers ?? cta.offer_set?.offers ?? [];
    assert.equal(offers.length, 3, 'all three tiers are offered, paid ones included');
    const byTier = Object.fromEntries(offers.map((offer) => [offer.tier, offer]));
    assert.equal(byTier.free.price_usd, 0, 'the free claim is $0');
    assert.equal(byTier.guided.price_usd, 99, 'guided launch is $99');
    assert.equal(byTier.done_for_you.price_usd, 299, 'the professional launch is $299');
    assert.equal(byTier.done_for_you.introductory, true, 'the $299 is introductory');
    assert.equal(byTier.done_for_you.standard_price_usd, 399, 'the standard price is disclosed');
    assert.ok(String(byTier.free.statement).toLowerCase().includes('zip'), 'the free offer names the ZIP');

    const route = cta.free_route?.steps ?? cta.free_route ?? [];
    const kinds = route.map((step) => step.kind);
    assert.deepEqual(kinds.slice(0, 3), ['owner_verification', 'tier_choice', 'zip_download'],
      'the free route verifies, lets the owner choose, then downloads');
    assert.ok(!kinds.includes('payment'), 'no payment step on the free route');
    assert.ok(!kinds.includes('call_scheduling') && !kinds.includes('consultation'),
      'no required call on the free route');
    assert.equal(cta.preselected_tier, 'free', 'the free tier is the default, never a paid tier');
    assert.equal(cta.controls?.assistance_request, true, 'the assistance control is present');

    // The CTA is the frozen offer set for this lead and version, and it names
    // the config version it rendered, so a price change re-renders rather than
    // mutating a record.
    assert.equal(cta.workspace_id, OFFER_SET.workspace_id, 'the CTA is workspace-scoped');
    assert.equal(cta.lead_ref, LEAD_REF, 'the CTA names the lead');
    assert.equal(cta.artifact_id, OFFER_SET.artifact_id, 'the CTA binds the frozen version');
    assert.equal(cta.bundle_sha256, BUNDLE_SHA256, 'the CTA binds the frozen digest');
    assert.equal(cta.pricing_config_version, PRICING_CONFIG_VERSION,
      'the CTA names the pricing config version it rendered');
  }));

test('AC-003: the free tier choice and the assistance request are separate acts', { skip: SKIP_CTA }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });

    const choice = buildTierChoice({ lead_ref: world.leadId, tier: 'free' });
    const chosen = await recordTierChoice(call, choice);
    assert.ok(ok(chosen.status), `free tier choice failed: ${JSON.stringify(chosen.body)}`);
    assert.equal(chosen.body.choice?.tier ?? chosen.body.tier, 'free');

    // A choice that bundles an assistance note is refused: the claim carries
    // the choice only, so help can never become a surprise call.
    const bundled = await recordTierChoice(call, {
      ...choice,
      assistance_note: 'Please call me before I claim.',
    });
    assertRefusal(bundled, 'claim_bundles_assistance', 'bundled assistance');

    // The explicit assistance request is its own record, linked to the claim
    // but never a gate on it.
    const assistance = buildAssistanceRequest({
      lead_ref: world.leadId,
      claim_ref: world.claimId,
      assistance_id: `asr_${'a'.repeat(20)}`,
    });
    const asked = await recordAssistance(call, assistance);
    assert.ok(ok(asked.status), `assistance request failed: ${JSON.stringify(asked.body)}`);
    assert.equal(asked.body.record?.claim_ref ?? asked.body.claim_ref, world.claimId);

    // A tier or contact channel riding the assistance request is overreach;
    // the owner's channel is already verified in the claim session.
    const overprivileged = await recordAssistance(call, {
      ...assistance,
      tier: 'guided',
      contact_email: 'owner@example.invalid',
      assistance_id: `asr_${'b'.repeat(20)}`,
    });
    assertRefusal(overprivileged, 'assistance_request_overprivileged', 'assistance overreach');

    // Asking for help changed nothing about the free ZIP path.
    const download = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assert.equal(download.status, 200, 'the claim still downloads after an assistance request');
    assert.ok(download.bytes.subarray(0, 2).toString('latin1') === 'PK', 'the free ZIP is still served');
  }));

test('AC-003: an independent customer completes the free launch from the manual ZIP with no purchase', { skip: SKIP_FREE_LAUNCH }, () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });
    const downloaded = await downloadZip(raw, world.claimId, buildDownloadRequest({ claim_id: world.claimId, owner_ref: world.ownerRef }));
    assert.equal(downloaded.status, 200, JSON.stringify(downloaded.json ?? {}));

    // The fallback door is the same existing security path (§1/§7), not a
    // lesser one. The file set is recomputed from the owner's own ZIP.
    const files = describeZip(downloaded.bytes).files;
    const imported = await postImport(call, buildManualImportAttempt({
      files,
      bundle_sha256: BUNDLE_SHA256,
      delivered_manifest: null,
    }));
    assert.ok(ok(imported.status), `manual import failed: ${JSON.stringify(imported.body)}`);
    const staged = imported.body.staged ?? imported.body;
    assert.equal(staged.source, 'manual_upload');
    assert.equal(staged.bundle_sha256, BUNDLE_SHA256);
    assert.deepEqual(purchaseShapedKeys(imported.body), [], 'importing the owner’s ZIP carries no purchase');

    // Private preview of the imported bytes, then the owner's own connections
    // and explicit approval: the G6 gate, not a purchase, is the condition.
    const publication = buildPublicationAttempt({
      staged,
      preview: buildPrivatePreview('approved', { bundle_sha256: staged.bundle_sha256 }),
      connections: buildConnections(),
      approval: buildApproval({ bundle_sha256: staged.bundle_sha256 }),
    });
    const launched = await postPublication(call, publication);
    assert.ok(ok(launched.status), `free publication failed: ${JSON.stringify(launched.body)}`);
    assert.equal(launched.body.launch?.bundle_sha256, BUNDLE_SHA256,
      'the published bytes are the downloaded, imported and previewed bytes');
    assert.deepEqual(purchaseShapedKeys(launched.body), [], 'the free launch creates no purchase');

    // The lifecycle vocabulary distinguishes a purchase from a free launch:
    // no service.purchased event was emitted on this journey.
    const eventsResponse = await readLifecycleEvents(call, world.claimId);
    if (ok(eventsResponse.status)) {
      const events = eventsResponse.body.events ?? eventsResponse.body.results ?? [];
      assert.ok(events.every((event) => event.type !== 'service.purchased'),
        'a free launch is never recorded as a purchase');
    }
  }));

test('AC-003: publication refuses until the import, preview, owner OAuth and explicit approval all exist', { skip: SKIP_FREE_LAUNCH }, () =>
  withM4Api(async ({ call, artifactsDir }) => {
    const world = await seedClaimWorld({ call, artifactsDir });
    const staged = buildStagedImport({
      source: 'manual_upload',
      bundle_sha256: BUNDLE_SHA256,
    });

    assertRefusal(await postPublication(call, buildPublicationAttempt({ staged: null })),
      'publication_unimported', 'no import');
    assertRefusal(await postPublication(call, buildPublicationAttempt({ staged, preview: null })),
      'publication_without_preview', 'no preview');
    assertRefusal(await postPublication(call, buildPublicationAttempt({
      staged,
      preview: buildPrivatePreview('draft', { bundle_sha256: '0'.repeat(64) }),
    })), 'publication_preview_mismatch', 'preview of other bytes');
    assertRefusal(await postPublication(call, buildPublicationAttempt({
      staged,
      preview: buildPrivatePreview('approved', { bundle_sha256: BUNDLE_SHA256 }),
      connections: { github: true, cloudflare: false },
    })), 'publication_without_oauth', 'missing provider OAuth');
    assertRefusal(await postPublication(call, buildPublicationAttempt({
      staged,
      preview: buildPrivatePreview('approved', { bundle_sha256: BUNDLE_SHA256 }),
      connections: buildConnections(),
      approval: null,
    })), 'publication_without_approval', 'no explicit approval');
    assertRefusal(await postPublication(call, buildPublicationAttempt({
      staged,
      preview: buildPrivatePreview('approved', { bundle_sha256: BUNDLE_SHA256 }),
      connections: buildConnections(),
      approval: buildApproval({ approved: false }),
    })), 'publication_without_approval', 'approval not marked approved');
    assertRefusal(await postPublication(call, buildPublicationAttempt({
      staged,
      preview: buildPrivatePreview('approved', { bundle_sha256: BUNDLE_SHA256 }),
      connections: buildConnections(),
      approval: buildApproval({ bundle_sha256: '0'.repeat(64) }),
    })), 'publication_snapshot_mismatch', 'approval of changed bytes');

    // The attempt cannot even name a target or carry a credential.
    for (const [field, value] of [
      ['repository', 'owner/repo'],
      ['deploy_target', 'production'],
      ['provider_credentials', { token: 'fictional' }],
    ]) {
      const overprivileged = await postPublication(call, {
        ...buildPublicationAttempt({
          staged,
          preview: buildPrivatePreview('approved', { bundle_sha256: BUNDLE_SHA256 }),
          connections: buildConnections(),
          approval: buildApproval({ bundle_sha256: BUNDLE_SHA256 }),
        }),
        [field]: value,
      });
      assertRefusal(overprivileged, 'publication_attempt_overprivileged', `publication ${field}`);
    }

    // The genuine gate still succeeds after all refusals: no refusal was a
    // permanent mutation.
    const launched = await postPublication(call, buildPublicationAttempt({
      staged,
      preview: buildPrivatePreview('approved', { bundle_sha256: BUNDLE_SHA256 }),
      connections: buildConnections(),
      approval: buildApproval({ bundle_sha256: BUNDLE_SHA256 }),
    }));
    assert.ok(ok(launched.status), JSON.stringify(launched.body));
  }));

test('AC-003: a third import door, a bypassed validator or tampered imported bytes never stage', { skip: SKIP_FREE_LAUNCH }, () =>
  withM4Api(async ({ call, artifactsDir }) => {
    await seedClaimWorld({ call, artifactsDir });
    const canonical = buildManualImportAttempt();

    assertRefusal(await postImport(call, { ...canonical, source: 'api_push' }),
      'import_source_forbidden', 'third door');
    assertRefusal(await postImport(call, { ...canonical, validator: 'pre-validated-trusted' }),
      'import_path_bypassed', 'bypassed validator');
    assertRefusal(await postImport(call, { ...canonical, url: 'https://fetch.example.invalid/site.zip' }),
      'import_attempt_overprivileged', 'URL on import');
    assertRefusal(await postImport(call, { ...canonical, delivered_manifest: { approved: true } }),
      'import_attempt_malformed', 'manual door claiming a delivery');

    // One changed byte in the imported set is a content mutation: the
    // adapter's `validate_bundle` step recomputes the shared digest from the
    // imported files, so the staged identity can no longer be the one the
    // owner's ZIP carried. A manual door has no delivered manifest to compare
    // against (that is the exchange door's check), so the refusal is the
    // adapter's bundle check; either name is the same content guard.
    const tampered = canonical.files.map((file, index) => index === 0
      ? { ...file, sha256: file.sha256 === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64) }
      : { ...file });
    assertRefusal(await postImport(call, { ...canonical, files: tampered }),
      'import_content_mismatch|bundle_mismatch', 'tampered import');

    // No purchase gate exists anywhere in the import shape.
    const staged = await postImport(call, canonical);
    assert.ok(ok(staged.status), JSON.stringify(staged.body));
    assert.deepEqual(purchaseShapedKeys(staged.body), []);
  }));
