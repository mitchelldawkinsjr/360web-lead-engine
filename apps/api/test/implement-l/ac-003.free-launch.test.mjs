// AC-003 acceptance — the independent customer's free launch, with no
// purchase, through the manual ZIP fallback and the automated door (M4
// workstream E).
//
// Acceptance line (milestone M4): "independent customer can complete free
// launch with no purchase once L&O gate is satisfied."
//
// Contract data:
//   - docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md §1–§7
//   - docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md §4–§5
//
// The L&O side is exercised against the mock adapter through the real HTTP
// seam the wiring stream mounts. No account is connected, no repository is
// created, no site is published.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  TOKENS,
  assertRefused,
  buildApproval,
  buildConnections,
  buildPrivatePreview,
  exchangeAttempt,
  manualAttempt,
  okStatus,
  postImport,
  postPublication,
  publicationAttempt,
  purchaseShapedKeys,
  readAdapterStatus,
  withLaunchApi,
  zipFiles,
} from './support.mjs';

test('AC-003: the manual ZIP upload fallback stages the downloaded bytes with no purchase', () =>
  withLaunchApi(async ({ call }) => {
    const files = zipFiles();
    const attempted = manualAttempt();

    const response = await postImport(call, attempted);
    assert.ok(okStatus(response.status), `manual import failed: ${JSON.stringify(response.body)}`);

    const staged = response.body.staged;
    assert.equal(staged.source, 'manual_upload', 'the fallback names its own door');
    assert.equal(staged.bundle_sha256, BUNDLE_SHA256, 'staged identity is the downloaded content');
    assert.equal(staged.file_count, files.length, 'the whole ZIP file set is staged');
    assert.equal(staged.total_bytes, files.reduce((sum, file) => sum + file.bytes, 0));
    assert.deepEqual(purchaseShapedKeys(response.body), [], 'the manual import carries no purchase');

    const status = await readAdapterStatus(call);
    assert.equal(status.status, 200);
    assert.equal(status.body.adapter.mode, 'mock');
    assert.equal(status.body.adapter.automated_handoff_available, true);
    assert.equal(status.body.adapter.manual_upload_fallback, true,
      'the manual path is always offered, even while the automated handoff is up');
    assert.deepEqual(purchaseShapedKeys(status.body), []);
  }));

test('AC-003: the automated exchange door stages the same bytes as the manual ZIP', () =>
  withLaunchApi(async ({ call }) => {
    const manual = await postImport(call, manualAttempt());
    assert.ok(okStatus(manual.status), JSON.stringify(manual.body));

    const exchange = await postImport(call, exchangeAttempt());
    assert.ok(okStatus(exchange.status), JSON.stringify(exchange.body));
    assert.equal(exchange.body.staged.source, 'exchange_delivery');
    assert.equal(exchange.body.staged.bundle_sha256, manual.body.staged.bundle_sha256,
      'one content identity across both doors');
    assert.equal(exchange.body.staged.file_count, manual.body.staged.file_count);
    assert.equal(exchange.body.staged.total_bytes, manual.body.staged.total_bytes);
    assert.deepEqual(purchaseShapedKeys(exchange.body), []);
  }));

test('AC-003: the manual fallback completes the free launch when the automated handoff is unavailable', () =>
  withLaunchApi(async ({ call }) => {
    const status = await readAdapterStatus(call);
    assert.equal(status.body.adapter.mode, 'unavailable');
    assert.equal(status.body.adapter.automated_handoff_available, false);
    assert.equal(status.body.adapter.manual_upload_fallback, true);

    // The automated door is down; a stale exchange attempt cannot stage.
    const exchange = await postImport(call, exchangeAttempt());
    assertRefused(exchange, 'handoff_unavailable', 'exchange while unavailable');
    assert.equal(exchange.body.fallback, 'manual_upload', 'the refusal names the fallback door');

    // The fallback is the same gate, not a lesser one: the owner's ZIP still
    // stages, previews, connects and publishes through the G6 checks.
    const imported = await postImport(call, manualAttempt());
    assert.ok(okStatus(imported.status), JSON.stringify(imported.body));
    assert.equal(imported.body.staged.source, 'manual_upload');
    assert.equal(imported.body.staged.bundle_sha256, BUNDLE_SHA256);

    const launched = await postPublication(call, publicationAttempt(imported.body.staged));
    assert.ok(okStatus(launched.status), JSON.stringify(launched.body));
    assert.equal(launched.body.launch.bundle_sha256, BUNDLE_SHA256,
      'the published bytes are the downloaded, imported and approved bytes');
    assert.deepEqual(purchaseShapedKeys(launched.body), [], 'the free launch creates no purchase');

    // A publication claiming the unavailable automated door is refused; the
    // manual staged record is the one that can publish.
    const fabricated = await postPublication(call, publicationAttempt({
      ...imported.body.staged,
      source: 'exchange_delivery',
    }));
    assertRefused(fabricated, 'handoff_unavailable', 'exchange publication while unavailable');
  }, { config: { launchAdapterMode: 'unavailable' } }));

test('AC-003: a third door, a bypassed validator, a URL, a fake manifest or tampered bytes never stage', () =>
  withLaunchApi(async ({ call }) => {
    const canonical = manualAttempt();

    assertRefused(await postImport(call, { ...canonical, source: 'api_push' }),
      'import_source_forbidden', 'third door');
    assertRefused(await postImport(call, { ...canonical, validator: 'pre-validated-trusted' }),
      'import_path_bypassed', 'bypassed validator');
    assertRefused(await postImport(call, { ...canonical, url: 'https://fetch.example.invalid/site.zip' }),
      'import_attempt_overprivileged', 'URL on import');
    assertRefused(await postImport(call, { ...canonical, delivered_manifest: { approved: true } }),
      'import_attempt_malformed', 'manual door claiming a delivery');

    // One changed byte in the imported set cannot keep the frozen identity.
    const tampered = canonical.files.map((file, index) => (index === 0
      ? { ...file, sha256: file.sha256 === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64) }
      : { ...file }));
    assertRefused(await postImport(call, { ...canonical, files: tampered }),
      'bundle_mismatch|import_content_mismatch', 'tampered import');

    // An invented envelope field refuses by shape, before any attempt value.
    assertRefused(await call('POST', '/v1/launch-and-own/imports', {
      token: TOKENS.admin,
      body: { attempt: canonical, deploy: true },
    }), 'import_request_overprivileged', 'envelope overreach');

    // A delivered manifest from another workspace is not this tenant's.
    const foreign = exchangeAttempt({
      delivered_manifest: {
        ...CLAIM_MANIFEST,
        workspace_id: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52',
      },
    });
    assertRefused(await postImport(call, foreign), 'workspace_mismatch', 'cross-tenant manifest');

    // None of the refusals left a permanent mutation: the genuine gate is
    // still open.
    const genuine = await postImport(call, canonical);
    assert.ok(okStatus(genuine.status), JSON.stringify(genuine.body));
    assert.deepEqual(purchaseShapedKeys(genuine.body), []);
  }));

test('AC-003: no caller outside the admin scope can stage or publish', () =>
  withLaunchApi(async ({ call }) => {
    const anonymous = await call('POST', '/v1/launch-and-own/imports', { body: { attempt: manualAttempt() } });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.body.staged, undefined);

    const ingest = await postImport(call, manualAttempt(), TOKENS.ingest);
    assert.equal(ingest.status, 403);
    assert.equal(ingest.body.staged, undefined);

    const otherTenant = await postImport(call, exchangeAttempt(), TOKENS.otherAdmin);
    assertRefused(otherTenant, 'workspace_mismatch', 'other tenant manifest');
    assert.equal(otherTenant.body.staged, undefined);
  }));

test('AC-003: publication refuses until import, preview, owner OAuth and explicit approval all exist', () =>
  withLaunchApi(async ({ call }) => {
    const imported = await postImport(call, manualAttempt());
    assert.ok(okStatus(imported.status), JSON.stringify(imported.body));
    const staged = imported.body.staged;
    const approvedPreview = buildPrivatePreview('approved', { bundle_sha256: staged.bundle_sha256 });
    const connections = buildConnections();

    assertRefused(await postPublication(call, publicationAttempt(staged, { staged: null })),
      'publication_unimported', 'no import');
    assertRefused(await postPublication(call, publicationAttempt(staged, { preview: null })),
      'publication_without_preview', 'no preview');
    assertRefused(await postPublication(call, publicationAttempt(staged, {
      preview: buildPrivatePreview('draft', { bundle_sha256: '0'.repeat(64) }),
    })), 'publication_preview_mismatch', 'preview of other bytes');
    assertRefused(await postPublication(call, publicationAttempt(staged, {
      connections: { github: true, cloudflare: false },
    })), 'publication_without_oauth', 'missing provider OAuth');
    assertRefused(await postPublication(call, publicationAttempt(staged, { approval: null })),
      'publication_without_approval', 'no explicit approval');
    assertRefused(await postPublication(call, publicationAttempt(staged, {
      approval: buildApproval({ approved: false }),
    })), 'publication_without_approval', 'approval not marked approved');
    assertRefused(await postPublication(call, publicationAttempt(staged, {
      approval: buildApproval({ bundle_sha256: '0'.repeat(64) }),
    })), 'publication_snapshot_mismatch', 'approval of changed bytes');

    for (const [field, value] of [
      ['repository', 'owner/repo'],
      ['deploy_target', 'production'],
      ['provider_credentials', { token: 'fictional' }],
    ]) {
      assertRefused(await postPublication(call, {
        ...publicationAttempt(staged, { preview: approvedPreview, connections }),
        [field]: value,
      }), 'publication_attempt_overprivileged', `publication ${field}`);
    }

    // The genuine G6 gate still succeeds after every refusal.
    const launched = await postPublication(call, publicationAttempt(staged));
    assert.ok(okStatus(launched.status), JSON.stringify(launched.body));
    assert.equal(launched.body.launch.bundle_sha256, BUNDLE_SHA256);
  }));

test('AC-003: an identical import answers identically and stages nothing twice', () =>
  withLaunchApi(async ({ call }) => {
    const attempt = manualAttempt();
    const first = await postImport(call, attempt);
    const second = await postImport(call, attempt);
    assert.ok(okStatus(first.status));
    assert.ok(okStatus(second.status));
    assert.deepEqual(second.body.staged, first.body.staged,
      'staging is idempotent over the same content identity');
  }));
