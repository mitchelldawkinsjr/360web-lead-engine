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
  renderTemplate,
  versionFor,
  withStore,
  writeVersion,
} from './support.mjs';

test('AC-003: a rejected or QA-failed version refuses preview and ZIP', () => withStore(async ({ store }) => {
  const files = renderTemplate('landscaping');

  const rejected = versionFor({ templateId: 'landscaping', files, approvalState: 'rejected' });
  writeVersion(store, rejected);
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

  // The storage invariant: an approved version must have a passing QA result.
  const impossible = versionFor({ templateId: 'auto-detailing', files: renderTemplate('auto-detailing'), approvalState: 'approved', qaResult: 'fail' });
  assert.throws(
    () => writeVersion(store, impossible),
    (error) => error.code === 'artifact_invalid' && /passing QA/.test(error.message),
  );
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
      approvalState: ordinal === 1 ? 'rejected' : 'draft',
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
