// AC-002 acceptance foundation — exact preview-to-ZIP file hashes.
//
// The acceptance line is "exact preview-to-ZIP file hashes". The runtime face
// is exercised by ac-002.preview-zip-hashes.test.mjs once the M2 artifact
// routes land. This file runs today over the exported renderer and the
// deterministic ZIP builder that mirrors the storage contract's §4 profile,
// proving the invariant the routes must preserve:
//
//   rendered file bytes == preview file bytes == ZIP entry bytes
//
// at the per-file SHA-256 level, for all three frozen templates and for
// generated valid briefs. The ZIP builder/parser are the ones frozen by
// tests/artifact-check.mjs; the expected hashes are recomputed independently
// here rather than copied from a fixture.

import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { loadPack, renderSite } from '../../../../src/render/render.mjs';
import { buildDeterministicZip, parseDeterministicZip } from '../../../../tests/artifact-check.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import {
  BRIEFS,
  REPO_ROOT,
  TEMPLATE_IDS,
  buildBrief,
  buildManifest,
  manifestDigest,
  mockLoImport,
  normalizeFiles,
  sha256Hex,
} from '../../../../tests/helpers/m2-fixture.mjs';

const packsDir = path.join(REPO_ROOT, 'templates', 'sites');
const PACKS = Object.freeze(Object.fromEntries(
  TEMPLATE_IDS.map((templateId) => [templateId, loadPack(path.join(packsDir, templateId))]),
));

const renderFiles = (templateId, brief = BRIEFS[templateId]) =>
  normalizeFiles(renderSite(PACKS[templateId], brief).files);

function assertZipMatchesPreview(templateId, files) {
  const manifest = buildManifest({
    artifactId: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b',
    leadRef: BRIEFS[templateId].lead_ref,
    files,
  });
  const zip = buildDeterministicZip(files);
  assert.ok(zip.equals(buildDeterministicZip(files)), `${templateId} ZIP build is reproducible`);

  const entries = parseDeterministicZip(zip);
  assert.deepEqual(
    entries.map((entry) => entry.path),
    files.map((file) => file.path),
    `${templateId} ZIP entries are exactly the manifest file set in order`,
  );

  for (const entry of entries) {
    const previewFile = files.find((file) => file.path === entry.path);
    const manifestFile = manifest.files.find((file) => file.path === entry.path);
    assert.equal(sha256Hex(entry.bytes), previewFile.sha256, `${templateId}/${entry.path}: ZIP == preview`);
    assert.equal(manifestFile.sha256, previewFile.sha256, `${templateId}/${entry.path}: manifest == preview`);
    assert.equal(manifestFile.bytes, entry.bytes.byteLength, `${templateId}/${entry.path}: size matches`);
  }

  assert.equal(mockLoImport(files, manifest).accepted, true, `${templateId} still passes the L&O mock import`);
  return { zip, entries, manifest };
}

test('AC-002: every template renders and its preview bytes hash-match the deterministic ZIP entries', () => {
  for (const templateId of TEMPLATE_IDS) {
    const files = renderFiles(templateId);
    const { zip, manifest } = assertZipMatchesPreview(templateId, files);
    assert.equal(sha256Hex(zip), sha256Hex(buildDeterministicZip(files)), `${templateId} ZIP hash is stable`);
    assert.equal(manifest.bundle_sha256, manifestDigest(files), `${templateId} manifest digest matches the L&O formula`);
  }
});

test('AC-002 (property): any valid brief keeps preview, manifest and ZIP hashes equal', () => {
  const genBrief = {
    name: 'generatedBrief',
    draw: (rng) => {
      const templateId = gen.pick(TEMPLATE_IDS).draw(rng);
      const businessName = gen.words({ minWords: 2, maxWords: 3 }).draw(rng);
      const facts = {
        business_name: businessName.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
        city: gen.pick(['Hastings', 'Grand Rapids', 'Kentwood']).draw(rng),
        state: 'Michigan',
        email: `brief${gen.int(1, 999).draw(rng)}@example.invalid`,
        services: gen.array(
          { name: 'service', draw: (r) => ({ name: `${gen.words({ minWords: 1, maxWords: 3 }).draw(r)} ${gen.int(1, 99).draw(r)}` }) },
          { min: 1, max: 6, name: 'services' },
        ).draw(rng),
      };
      return { templateId, brief: buildBrief(templateId, { facts }) };
    },
  };

  forAll(
    'AC-002: preview bytes and ZIP entries share one hash per path',
    { seed: 20261226, cases: 80 },
    [genBrief],
    ({ templateId, brief }) => {
      const files = renderFiles(templateId, brief);
      assertZipMatchesPreview(templateId, files);
    },
  );
});

test('AC-002: the delivered file set never carries manifest, QA, license or template metadata', () => {
  const forbidden = ['template.json', 'manifest.json', 'generation.json', 'asset-licenses.json', 'qa-report.json', 'screenshots'];
  for (const templateId of TEMPLATE_IDS) {
    const files = renderFiles(templateId);
    for (const file of files) {
      for (const marker of forbidden) {
        assert.ok(!file.path.includes(marker), `${templateId} emits no ${marker}`);
      }
    }
  }
});

test('AC-002: a changed preview byte cannot keep the old ZIP hash', () => {
  const files = renderFiles('cleaning');
  const original = buildDeterministicZip(files);
  const tampered = files.map((file) => (
    file.path === 'index.html'
      ? { ...file, bytes: Buffer.from(`${file.bytes.toString('utf8')}<!-- changed -->`, 'utf8') }
      : file
  ));
  const changed = buildDeterministicZip(tampered);
  assert.notEqual(sha256Hex(changed), sha256Hex(original), 'changed preview bytes change the ZIP hash');
  const entries = parseDeterministicZip(changed);
  const html = entries.find((entry) => entry.path === 'index.html');
  assert.notEqual(sha256Hex(html.bytes), files.find((file) => file.path === 'index.html').sha256);
});
