// AC-002 acceptance — exact preview-to-ZIP file hashes from one validated
// byte set.
//
// The store is the only writer of a version's bytes; its read path re-verifies
// every file against the manifest, rebuilds the deterministic ZIP and refuses
// the version if anything disagrees. Preview reads and the downloadable ZIP
// therefore come from the same bytes, and stored preview chrome is refused at
// commit time (chrome is a serve-time preview-origin concern).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseDeterministicZip } from '../../../../tests/artifact-check.mjs';
import {
  TEMPLATE_IDS,
  WORKSPACE,
  recordDecision,
  renderTemplate,
  replaceFile,
  sha256Hex,
  versionFor,
  withStore,
  writeVersion,
} from './support.mjs';

test('AC-002: every template serves preview bytes that hash-match the ZIP entries and manifest', () => withStore(async ({ store, root }) => {
  for (const templateId of TEMPLATE_IDS) {
    const files = renderTemplate(templateId);
    const version = versionFor({ templateId, files, approvalState: 'draft' });
    writeVersion(store, version);
    recordDecision(root, version, 'approve');

    const stored = store.readVersion(WORKSPACE, version.artifactId);
    assert.ok(stored, `${templateId} reads back`);
    const listed = stored.manifest.files;
    assert.ok(listed.length > 0);

    // Preview: each file is the exact stored byte sequence, served verbatim.
    for (const entry of listed) {
      const preview = store.readPreviewFile(WORKSPACE, version.artifactId, entry.path);
      assert.equal(preview.ok, true, `${templateId}/${entry.path} previews: ${preview.refusal}`);
      assert.equal(preview.bytes.byteLength, entry.bytes);
      assert.equal(sha256Hex(preview.bytes), entry.sha256);
      assert.equal(preview.sha256, entry.sha256);
      const original = stored.files.find((file) => file.path === entry.path);
      assert.ok(preview.bytes.equals(original.bytes), `${templateId}/${entry.path} is not rewritten`);
      assert.ok(!preview.bytes.toString('utf8').includes('preview-chrome'), 'no stored chrome');
    }

    // ZIP: the stored deterministic archive, eligible only after approval.
    const bundle = store.readBundleZip(WORKSPACE, version.artifactId);
    assert.equal(bundle.ok, true, `${templateId} bundle: ${bundle.refusal}`);
    assert.equal(sha256Hex(bundle.bytes), version.generation.bundle_zip_sha256);

    const entries = parseDeterministicZip(bundle.bytes);
    assert.deepEqual(
      entries.map((entry) => entry.path),
      listed.map((file) => file.path),
      `${templateId} ZIP entries are exactly the manifest set in order`,
    );
    for (const entry of entries) {
      const manifestFile = listed.find((file) => file.path === entry.path);
      assert.equal(sha256Hex(entry.bytes), manifestFile.sha256, `${templateId}/${entry.path} ZIP == manifest`);
      const preview = store.readPreviewFile(WORKSPACE, version.artifactId, entry.path);
      assert.equal(sha256Hex(entry.bytes), sha256Hex(preview.bytes), `${templateId}/${entry.path} ZIP == preview`);
    }
    for (const forbidden of ['manifest.json', 'generation.json', 'asset-licenses.json', 'qa-report.json']) {
      assert.ok(!entries.some((entry) => entry.path.endsWith(forbidden)), `${templateId} ZIP excludes ${forbidden}`);
    }
  }
}));

test('AC-002: a draft preview is reviewable but its ZIP is not delivered', () => withStore(async ({ store }) => {
  const files = renderTemplate('cleaning');
  const version = versionFor({ templateId: 'cleaning', files, approvalState: 'draft' });
  writeVersion(store, version);

  assert.equal(store.readPreviewFile(WORKSPACE, version.artifactId, 'index.html').ok, true);
  assert.deepEqual(
    store.readBundleZip(WORKSPACE, version.artifactId),
    { ok: false, refusal: 'version_not_eligible' },
  );
}));

test('AC-002: a changed stored byte or ZIP can never keep the old validated version', () => withStore(async ({ store, root }) => {
  const files = renderTemplate('landscaping');
  const version = versionFor({ templateId: 'landscaping', files, approvalState: 'draft' });
  writeVersion(store, version);
  recordDecision(root, version, 'approve');
  const prefix = path.join(root, WORKSPACE, version.artifactId);

  // Tamper with a delivered file: the manifest no longer matches the bytes.
  const page = path.join(prefix, 'files', 'index.html');
  const original = fs.readFileSync(page);
  const changed = Buffer.concat([original, Buffer.from('<!-- changed after commit -->', 'utf8')]);
  fs.writeFileSync(page, changed);
  assert.equal(store.readVersion(WORKSPACE, version.artifactId), null, 'tampered bytes fail closed');
  assert.deepEqual(store.readPreviewFile(WORKSPACE, version.artifactId, 'index.html'), { ok: false, refusal: 'artifact_not_found' });
  assert.deepEqual(store.readBundleZip(WORKSPACE, version.artifactId), { ok: false, refusal: 'artifact_not_found' });

  // Restore the stored byte, then tamper with the archive instead.
  fs.writeFileSync(page, original);
  assert.ok(store.readVersion(WORKSPACE, version.artifactId), 'the restored version validates again');
  const zipPath = path.join(prefix, 'bundle.zip');
  const restoredZip = fs.readFileSync(zipPath);
  fs.writeFileSync(zipPath, Buffer.concat([restoredZip, Buffer.from([0])]));
  assert.equal(store.readVersion(WORKSPACE, version.artifactId), null, 'a substituted ZIP fails closed');

  // Restoring the exact deterministic archive recovers the one byte set.
  fs.writeFileSync(zipPath, restoredZip);
  assert.ok(store.readVersion(WORKSPACE, version.artifactId));
}));

test('AC-002: stored preview chrome, out-of-band records and a non-deterministic ZIP are refused at commit', () => withStore(async ({ store, root }) => {
  const templateId = 'auto-detailing';
  const files = renderTemplate(templateId);

  const withChrome = replaceFile(
    files,
    'index.html',
    `${files.find((file) => file.path === 'index.html').bytes.toString('utf8')}<!-- preview-chrome utm_source=fixture -->`,
  );
  const chromeVersion = versionFor({ templateId, files: withChrome });
  assert.throws(
    () => writeVersion(store, chromeVersion),
    (error) => error.code === 'artifact_invalid' && /preview chrome/.test(error.message),
    'preview chrome is never stored in the delivered site',
  );
  assert.equal(fs.existsSync(path.join(root, WORKSPACE, chromeVersion.artifactId)), false);

  const withRecord = replaceFile(files, 'manifest.json', '{"schema_version":1}');
  const recordVersion = versionFor({ templateId, files: withRecord });
  assert.throws(() => writeVersion(store, recordVersion), /out-of-band record/);

  const substituted = versionFor({ templateId, files });
  substituted.zip = Buffer.from(substituted.zip);
  substituted.zip[substituted.zip.length - 1] ^= 0xff;
  assert.throws(() => writeVersion(store, substituted), /deterministic archive|ZIP bytes/);
  assert.equal(store.listVersions(WORKSPACE).length, 0, 'refused commits write no version');
}));
