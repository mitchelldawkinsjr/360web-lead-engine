// AC-003 acceptance — rejected output cannot be contacted, and committed
// versions are immutable.
//
// The storage contract makes eligibility derived instead of stored: a rejected
// or QA-failed version has no state the bundle route may resolve to. This test
// proves the store half of that line and the append-only schema: the preview /
// ZIP read path refuses a rejected version, an approved record with a failed
// QA result can never be written, and no UPDATE/DELETE can rewrite a version.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  OTHER_WORKSPACE,
  WORKSPACE,
  recordDecision,
  renderTemplate,
  versionFor,
  withStore,
  writeVersion,
} from './support.mjs';

test('AC-003: a rejected or QA-failed version refuses preview and ZIP', () => withStore(async ({ store, root }) => {
  const files = renderTemplate('landscaping');

  // F-001: a draft is previewable and not downloadable until a human decides.
  const rejected = versionFor({ templateId: 'landscaping', files, approvalState: 'draft' });
  writeVersion(store, rejected);
  assert.equal(store.readPreviewFile(WORKSPACE, rejected.artifactId, 'index.html').ok, true);
  assert.deepEqual(store.readBundleZip(WORKSPACE, rejected.artifactId), { ok: false, refusal: 'version_not_eligible' });
  recordDecision(root, rejected, 'reject');
  assert.ok(store.readVersion(WORKSPACE, rejected.artifactId), 'the version remains addressable for audit');
  assert.deepEqual(
    store.readPreviewFile(WORKSPACE, rejected.artifactId, 'index.html'),
    { ok: false, refusal: 'version_not_previewable' },
  );
  assert.deepEqual(
    store.readBundleZip(WORKSPACE, rejected.artifactId),
    { ok: false, refusal: 'version_not_eligible' },
  );

  const failedFiles = renderTemplate('cleaning');
  const qaFailed = versionFor({
    templateId: 'cleaning',
    files: failedFiles,
    approvalState: 'qa_failed',
    qaResult: 'fail',
  });
  writeVersion(store, qaFailed);
  assert.deepEqual(
    store.readBundleZip(WORKSPACE, qaFailed.artifactId),
    { ok: false, refusal: 'version_not_eligible' },
  );

  // F-001: approval is never a write-time input. approved/rejected/revoked
  // are refused at commit and leave no version, directory or row behind.
  for (const state of ['approved', 'rejected', 'revoked']) {
    const forged = versionFor({ templateId: 'auto-detailing', files: renderTemplate('auto-detailing'), approvalState: state });
    assert.throws(
      () => writeVersion(store, forged),
      (error) => error.code === 'artifact_invalid' && /decision log/.test(error.message),
      `${state} cannot be stored`,
    );
    assert.equal(fs.existsSync(path.join(root, WORKSPACE, forged.artifactId)), false);
    assert.equal(store.readVersion(WORKSPACE, forged.artifactId), null);
  }
  assert.equal(store.listVersions(WORKSPACE).length, 2, 'refused commits wrote nothing');
}));

test('AC-003: serving follows the decision log: approve unlocks the ZIP, reject/revoke close it', () => withStore(async ({ store, root }) => {
  const approved = versionFor({ templateId: 'landscaping', files: renderTemplate('landscaping') });
  writeVersion(store, approved);
  assert.equal(store.readBundleZip(WORKSPACE, approved.artifactId).ok, false, 'a draft ZIP is not delivered');

  // No human, no approval: an agent reviewer is refused and nothing unlocks.
  recordDecision(root, approved, 'approve', { reviewer: 'agent' });
  assert.equal(store.readBundleZip(WORKSPACE, approved.artifactId).ok, false, 'an agent decision never approves');

  // A decision pinned to different bytes does not approve this version.
  const other = versionFor({ templateId: 'cleaning', files: renderTemplate('cleaning') });
  writeVersion(store, other);
  recordDecision(root, other, 'approve', { bundle_zip_sha256: '0'.repeat(64) });
  assert.equal(store.readBundleZip(WORKSPACE, other.artifactId).ok, false, 'a mismatched approval fails closed');

  // A genuine human approval of a clean version unlocks exactly its bytes.
  const clean = versionFor({ templateId: 'auto-detailing', files: renderTemplate('auto-detailing') });
  writeVersion(store, clean);
  recordDecision(root, clean, 'approve');
  const zip = store.readBundleZip(WORKSPACE, clean.artifactId);
  assert.equal(zip.ok, true);
  assert.equal(zip.sha256, clean.generation.bundle_zip_sha256);
}));

test('AC-003: an approved version closes again after a recorded revoke', () => withStore(async ({ store, root }) => {
  const version = versionFor({ templateId: 'cleaning', files: renderTemplate('cleaning') });
  writeVersion(store, version);
  recordDecision(root, version, 'approve');
  assert.equal(store.readBundleZip(WORKSPACE, version.artifactId).ok, true);
  recordDecision(root, version, 'revoke');
  assert.deepEqual(store.readBundleZip(WORKSPACE, version.artifactId), { ok: false, refusal: 'version_not_eligible' });
  assert.deepEqual(store.readPreviewFile(WORKSPACE, version.artifactId, 'index.html'), { ok: false, refusal: 'version_not_previewable' });
}));

test('AC-003: a corrupt decision log fails closed and another workspace sees nothing', () => withStore(async ({ store, root }) => {
  const version = versionFor({ templateId: 'landscaping', files: renderTemplate('landscaping') });
  writeVersion(store, version);
  recordDecision(root, version, 'approve');
  const dir = path.join(root, '.approval', WORKSPACE, version.artifactId);
  const [name] = fs.readdirSync(dir);
  fs.writeFileSync(path.join(dir, name), '{not json');
  assert.equal(store.readBundleZip(WORKSPACE, version.artifactId).ok, false);
  assert.equal(store.readPreviewFile(WORKSPACE, version.artifactId, 'index.html').ok, false);
  assert.equal(store.readBundleZip(OTHER_WORKSPACE, version.artifactId).ok, false);
}));

test('AC-003: committed versions and their file/license rows are append-only', () => withStore(async ({ db, store }) => {
  const files = renderTemplate('landscaping');
  const version = versionFor({ templateId: 'landscaping', files, approvalState: 'draft' });
  writeVersion(store, version);

  assert.throws(
    () => db.prepare('UPDATE artifact_version SET template_id = ? WHERE workspace_id = ? AND artifact_id = ?')
      .run('roofing', WORKSPACE, version.artifactId),
    /immutable/,
    'a version row is never edited',
  );
  assert.throws(() => db.exec('DELETE FROM artifact_version'), /immutable/);
  assert.throws(
    () => db.prepare('UPDATE artifact_version_file SET sha256 = ? WHERE workspace_id = ? AND artifact_id = ?')
      .run('0'.repeat(64), WORKSPACE, version.artifactId),
    /immutable/,
  );
  assert.throws(() => db.exec('DELETE FROM artifact_version_file'), /immutable/);
  assert.throws(
    () => db.prepare('UPDATE artifact_asset_license SET license_id = ? WHERE workspace_id = ? AND artifact_id = ?')
      .run('unknown', WORKSPACE, version.artifactId),
    /immutable/,
  );
  assert.throws(() => db.exec('DELETE FROM artifact_asset_license'), /immutable/);

  // A duplicate commit is refused and the first version stays readable.
  assert.throws(() => writeVersion(store, version), (error) => error.code === 'artifact_exists');
  assert.ok(store.readVersion(WORKSPACE, version.artifactId), 'the original bytes are untouched');
}));

test('AC-003: lineage is contiguous and the retry ledger reads stored attempts and spend', () => withStore(async ({ store }) => {
  const files = renderTemplate('landscaping');
  const written = [];
  for (let ordinal = 1; ordinal <= 5; ordinal += 1) {
    const previous = written[written.length - 1] ?? null;
    const version = versionFor({
      templateId: 'landscaping',
      files,
      ordinal,
      supersedes: previous?.artifactId ?? null,
      costMicroUsd: 1_000_000,
      approvalState: 'draft',
    });
    writeVersion(store, version);
    written.push(version);
  }

  const lineage = store.readLineage(WORKSPACE, written[0].manifest.lead_ref);
  assert.deepEqual(lineage, {
    attempts: 5,
    spent_micro_usd: 5_000_000,
    next_ordinal: 6,
    latest_artifact_id: written[4].artifactId,
  });

  // A gap or a wrong predecessor is refused before any byte is written.
  const badOrdinal = versionFor({ templateId: 'landscaping', files, ordinal: 7, supersedes: written[4].artifactId });
  assert.throws(() => writeVersion(store, badOrdinal), (error) => error.code === 'lineage_conflict');
  const badSupersedes = versionFor({ templateId: 'landscaping', files, ordinal: 6, supersedes: null });
  assert.throws(() => writeVersion(store, badSupersedes), (error) => error.code === 'lineage_conflict');
  assert.equal(store.listVersions(WORKSPACE).length, 5, 'a refused lineage step writes no version');
}));

test('AC-003: a version stores no contact/eligibility field and is tenant-scoped', () => withStore(async ({ store, root }) => {
  const files = renderTemplate('landscaping');
  const version = versionFor({ templateId: 'landscaping', files, approvalState: 'draft' });
  version.generation.outreach_eligible = true;
  assert.throws(
    () => writeVersion(store, version),
    (error) => error.code === 'artifact_invalid' && /contact\/eligibility/.test(error.message),
    'eligibility is derived, never stored',
  );
  assert.equal(fs.existsSync(path.join(root, WORKSPACE, version.artifactId)), false);

  const good = versionFor({ templateId: 'landscaping', files, approvalState: 'draft' });
  writeVersion(store, good);
  assert.equal(store.readVersion(OTHER_WORKSPACE, good.artifactId), null, 'another workspace can never read the version');
  assert.deepEqual(store.listVersions(OTHER_WORKSPACE), []);
}));
