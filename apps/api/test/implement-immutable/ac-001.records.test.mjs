// AC-001 acceptance — three template types pass fixtures/QA and the L&O mock
// import once committed as immutable artifact versions.
//
// This slice owns the version store, not the renderer route. The test therefore
// takes the real renderer's output for all three frozen packs, runs the real
// export/QA rules over it, commits it through the production store, and then
// proves the stored record carries every field the milestone requires:
// SHA-256 per file, the file manifest, asset licenses, generation model, cost,
// template version and QA result. The independent L&O mock import reads the
// stored bytes/record, not the in-memory render.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { validateExport } from '../../../../src/export/portable-rules.mjs';
import { validateSiteSmoke } from '../../../../src/qa/qa-rules.mjs';
import { mockLoImport } from '../../../../tests/helpers/m2-fixture.mjs';
import {
  TEMPLATE_IDS,
  WORKSPACE,
  renderTemplate,
  sha256Hex,
  versionFor,
  withStore,
  writeVersion,
} from './support.mjs';

const versionRow = (db, artifactId) => db.prepare(
  'SELECT * FROM artifact_version WHERE workspace_id = ? AND artifact_id = ?',
).get(WORKSPACE, artifactId);

test('AC-001: the store refuses an unlicensed file, an unknown license and an incomplete manifest', () => withStore(async ({ store, root }) => {
  const templateId = 'landscaping';
  const files = renderTemplate(templateId);

  const unknown = versionFor({ templateId, files });
  unknown.licenses.assets[0].license_id = 'unknown';
  assert.throws(() => writeVersion(store, unknown), (error) => error.code === 'artifact_invalid');

  const missing = versionFor({ templateId, files });
  missing.licenses.assets = missing.licenses.assets.slice(0, -1);
  assert.throws(() => writeVersion(store, missing), /exactly one entry per delivered file/);

  const thirdPartyNoSource = versionFor({ templateId, files });
  thirdPartyNoSource.licenses.assets[0].provenance = { source: 'third-party', source_url: null, note: '' };
  assert.throws(() => writeVersion(store, thirdPartyNoSource), /https provenance\.source_url/);

  const extraFile = versionFor({ templateId, files });
  extraFile.files = [...extraFile.files, { path: 'files/extra.txt', bytes: Buffer.from('extra', 'utf8') }];
  assert.throws(() => writeVersion(store, extraFile), /manifest\.files must equal/);

  assert.equal(store.listVersions(WORKSPACE).length, 0, 'a refused commit writes no version');
  assert.equal(fs.existsSync(path.join(root, WORKSPACE)), false, 'no partial version prefix is left behind');
}));

test('AC-001: three template types commit versions with complete storage records and pass the L&O mock import', () => withStore(async ({ db, store, root }) => {
  // The forward migration is applied and tracked by openStore.
  assert.ok(db.prepare('PRAGMA user_version').get().user_version >= 5, 'migration 0005 is applied');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'artifact_%' ORDER BY name")
    .all().map((row) => row.name);
  assert.deepEqual(tables, ['artifact_asset_license', 'artifact_version', 'artifact_version_file']);

  for (const templateId of TEMPLATE_IDS) {
    const files = renderTemplate(templateId);
    assert.equal(validateExport(files).ok, true, `${templateId} passes the portable export rules`);
    assert.equal(validateSiteSmoke(files).ok, true, `${templateId} passes the QA smoke floor`);

    const version = versionFor({
      templateId,
      files,
      costMicroUsd: 1_250,
      approvalState: 'draft',
    });
    writeVersion(store, version);

    const stored = store.readVersion(WORKSPACE, version.artifactId);
    assert.ok(stored, `${templateId} reads back`);

    // The delivered set is exactly the pack's files plus the rights summary.
    assert.deepEqual(
      stored.files.map((file) => file.path),
      ['LICENSES.txt', 'index.html', 'styles.css'],
      `${templateId} stores the delivered set sorted`,
    );
    for (const file of stored.files) {
      assert.equal(sha256Hex(file.bytes), file.sha256, `${templateId}/${file.path} keeps its hash`);
      assert.equal(file.bytes.byteLength, stored.manifest.files.find((entry) => entry.path === file.path).bytes);
    }

    // SHA-256 + file manifest.
    assert.equal(stored.manifest.workspace_id, WORKSPACE);
    assert.equal(stored.manifest.artifact_id, version.artifactId);
    assert.equal(stored.manifest.lead_ref, version.manifest.lead_ref);
    assert.deepEqual(
      stored.manifest.files.map((file) => file.path),
      ['LICENSES.txt', 'index.html', 'styles.css'],
    );
    assert.equal(stored.manifest.bundle_sha256, version.manifest.bundle_sha256);

    // Asset licenses cover exactly the delivered set.
    assert.equal(stored.licenses.assets.length, stored.files.length);
    for (const file of stored.files) {
      const asset = stored.licenses.assets.find((entry) => entry.path === file.path);
      assert.ok(asset, `${templateId}/${file.path} has a rights entry`);
      assert.equal(asset.license_id, 'generated-original');
      assert.equal(asset.provenance.source, 'generated');
    }

    // Generation model, cost, template version and QA result are in the
    // out-of-band record and in the D1 index the migration defines.
    assert.equal(stored.generation.template_id, templateId);
    assert.equal(stored.generation.template_version, '1.0.0');
    assert.equal(stored.generation.model, 'fixture-1');
    assert.equal(stored.generation.model_version, 'fixture-1');
    assert.equal(stored.generation.adapter_id, 'stub-copy');
    assert.equal(stored.generation.cost_micro_usd, 1_250);
    assert.equal(stored.generation.qa.result, 'pass');
    assert.ok(stored.generation.qa.checks.length > 0);

    const row = versionRow(db, version.artifactId);
    assert.ok(row, `${templateId} is indexed in artifact_version`);
    assert.equal(row.template_id, templateId);
    assert.equal(row.template_version, '1.0.0');
    assert.equal(row.model, 'fixture-1');
    assert.equal(row.cost_micro_usd, 1_250);
    assert.equal(row.qa_result, 'pass');
    assert.equal(row.artifact_id, version.artifactId);
    assert.equal(row.bundle_zip_sha256, version.generation.bundle_zip_sha256);

    const fileRows = db.prepare(
      'SELECT path, bytes, sha256 FROM artifact_version_file WHERE workspace_id = ? AND artifact_id = ? ORDER BY ordinal',
    ).all(WORKSPACE, version.artifactId);
    assert.deepEqual(fileRows.map((file) => file.path), ['LICENSES.txt', 'index.html', 'styles.css']);
    for (const file of fileRows) {
      assert.equal(file.bytes, stored.manifest.files.find((entry) => entry.path === file.path).bytes);
      assert.equal(file.sha256, stored.manifest.files.find((entry) => entry.path === file.path).sha256);
    }
    const licenseRows = db.prepare(
      'SELECT path, license_id FROM artifact_asset_license WHERE workspace_id = ? AND artifact_id = ? ORDER BY path',
    ).all(WORKSPACE, version.artifactId);
    assert.deepEqual(licenseRows.map((asset) => asset.path), ['LICENSES.txt', 'index.html', 'styles.css']);

    // Private VPS layout, one prefix per version.
    const prefix = path.join(root, WORKSPACE, version.artifactId);
    for (const name of ['manifest.json', 'asset-licenses.json', 'generation.json', 'bundle.zip']) {
      assert.equal(fs.existsSync(path.join(prefix, name)), true, `${templateId} stores ${name}`);
    }
    assert.equal(fs.existsSync(path.join(prefix, 'files', 'index.html')), true);

    // The independent provider-side mock accepts the stored bytes + manifest.
    const imported = mockLoImport(stored.files, stored.manifest);
    assert.equal(imported.accepted, true, `${templateId} L&O mock import: ${imported.code}`);
  }

  assert.equal(store.listVersions(WORKSPACE).length, TEMPLATE_IDS.length);
}));
