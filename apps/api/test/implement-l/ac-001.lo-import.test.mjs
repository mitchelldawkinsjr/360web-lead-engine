// AC-001 acceptance — imported bytes and the approved private preview are the
// downloaded ZIP bytes (M4 workstream E).
//
// Acceptance line (milestone M4): "verified owner obtains exact ZIP; imported
// bytes match approved preview."
//
// The owner's ZIP file set is rebuilt independently from the frozen claim
// bundle, never from the app's arithmetic. The import goes through the real
// HTTP seam; the preview and approval bind the staged content identity; the
// publication gate returns exactly that identity.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BUNDLE_SHA256,
  buildApproval,
  buildBoundZip,
  buildConnections,
  buildPrivatePreview,
  describeZip,
  exchangeAttempt,
  manualAttempt,
  okStatus,
  postImport,
  postPublication,
  purchaseShapedKeys,
  withLaunchApi,
  zipFiles,
} from './support.mjs';

test('AC-001: imported bytes and the approved private preview are the downloaded ZIP bytes', () =>
  withLaunchApi(async ({ call }) => {
    const downloaded = buildBoundZip();
    const described = describeZip(downloaded);
    assert.equal(described.bundleSha256, BUNDLE_SHA256, 'the frozen ZIP carries the claim identity');

    const imported = await postImport(call, manualAttempt({ files: described.files }));
    assert.ok(okStatus(imported.status), JSON.stringify(imported.body));
    const staged = imported.body.staged;
    assert.equal(staged.bundle_sha256, described.bundleSha256);

    const preview = buildPrivatePreview('approved', { bundle_sha256: staged.bundle_sha256 });
    const launched = await postPublication(call, {
      v: 1,
      kind: 'lo-publication-attempt',
      staged,
      preview,
      connections: buildConnections(),
      approval: buildApproval({ bundle_sha256: staged.bundle_sha256, approved: true }),
    });
    assert.ok(okStatus(launched.status), JSON.stringify(launched.body));
    assert.equal(launched.body.launch.bundle_sha256, described.bundleSha256,
      'the approved preview identity is the downloaded ZIP identity');
    assert.deepEqual(purchaseShapedKeys(launched.body), []);
  }));

test('AC-001: both import doors stage the identical file set and content identity', () =>
  withLaunchApi(async ({ call }) => {
    const files = zipFiles();
    const manual = await postImport(call, manualAttempt({ files }));
    const exchange = await postImport(call, exchangeAttempt({ files }));
    assert.ok(okStatus(manual.status), JSON.stringify(manual.body));
    assert.ok(okStatus(exchange.status), JSON.stringify(exchange.body));

    assert.equal(manual.body.staged.bundle_sha256, exchange.body.staged.bundle_sha256);
    assert.equal(manual.body.staged.file_count, files.length);
    assert.equal(exchange.body.staged.file_count, files.length);
    assert.equal(manual.body.staged.total_bytes, exchange.body.staged.total_bytes);
  }));

test('AC-001: a missing, extra or changed imported file stages nothing', () =>
  withLaunchApi(async ({ call }) => {
    const canonical = manualAttempt();
    const count = canonical.files.length;

    const missing = { ...canonical, files: canonical.files.slice(1) };
    const extra = {
      ...canonical,
      files: [...canonical.files, {
        path: 'extra.html',
        bytes: 1,
        sha256: '0'.repeat(64),
      }].sort((a, b) => (a.path < b.path ? -1 : 1)),
    };
    const changed = {
      ...canonical,
      files: canonical.files.map((file, index) => (index === 0
        ? { ...file, sha256: file.sha256 === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64) }
        : { ...file })),
    };

    for (const [label, attempt] of [['missing', missing], ['extra', extra], ['changed', changed]]) {
      const response = await postImport(call, attempt);
      assert.ok([409, 422].includes(response.status), `${label}: expected a refusal, got ${response.status}`);
      assert.match(JSON.stringify(response.body), /bundle_mismatch|import_content_mismatch/, label);
      assert.equal(response.body.staged, undefined, `${label}: nothing is staged`);
    }

    // Nothing was consumed or mutated; the unchanged file set still stages.
    const genuine = await postImport(call, canonical);
    assert.ok(okStatus(genuine.status), JSON.stringify(genuine.body));
    assert.equal(genuine.body.staged.file_count, count);
  }));

test('AC-001: the staged counts mirror the frozen file set, not a caller’s claim', () =>
  withLaunchApi(async ({ call }) => {
    const files = zipFiles();
    const total = files.reduce((sum, file) => sum + file.bytes, 0);
    const response = await postImport(call, manualAttempt({ files }));
    assert.ok(okStatus(response.status), JSON.stringify(response.body));
    assert.equal(response.body.staged.file_count, files.length);
    assert.equal(response.body.staged.total_bytes, total);
    assert.deepEqual(response.body.staged, {
      v: 1,
      kind: 'lo-staged-import',
      source: 'manual_upload',
      bundle_sha256: BUNDLE_SHA256,
      file_count: files.length,
      total_bytes: total,
    });
  }));
