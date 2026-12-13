// PR #210 review regressions F-001, F-003 and F-004, through the public seam.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_ZIP_BYTES } from '../../../../src/qa/qa-rules.mjs';
import { buildCanonicalZip } from '../../../../src/qa/src/implement-qa/zip-writer.mjs';
import { createQaService } from '../../src/implement-qa/qa-service.mjs';
import { ARTIFACT_ID, SITE_FILES, WORKSPACE_ID, fixtureEvidence } from './support.mjs';

const runQa = (overrides) => createQaService().run({
  workspaceId: WORKSPACE_ID,
  artifactId: ARTIFACT_ID,
  files: SITE_FILES,
  evidence: fixtureEvidence(),
  ...overrides
});

const editIndex = (from, to) => SITE_FILES.map((file) => (file.path === 'index.html'
  ? { path: file.path, bytes: Buffer.from(file.bytes.toString('utf8').replace(from, to)) }
  : file));

test('F-001: the export set\'s own archive passes', async () => {
  const answer = await runQa({ archive: buildCanonicalZip(SITE_FILES) });
  assert.equal(answer.result.verdict, 'pass', JSON.stringify(answer));
});

for (const [name, delivered] of [
  ['changed', editIndex('</main>', '<p>Extra, never previewed.</p></main>')],
  ['added', [...SITE_FILES, { path: 'assets/extra.txt', bytes: Buffer.from('extra') }]],
  ['removed', SITE_FILES.filter((file) => file.path !== 'assets/bubbles.svg')]
]) {
  test(`F-001: a delivered archive with a ${name} file is refused`, async () => {
    const answer = await runQa({ archive: buildCanonicalZip(delivered) });
    assert.equal(answer.ok, false, JSON.stringify(answer));
    assert.equal(answer.error, 'zip_content_mismatch');
    assert.equal(answer.result, undefined);
  });
}

test('F-001: an extra file whose Unix mode claims "directory" is refused', async () => {
  const extra = 'assets/zz-extra.js';
  const zip = buildCanonicalZip([...SITE_FILES, { path: extra, bytes: Buffer.from('alert(1)') }]);
  // Find the extra entry's central header and set external attrs to a 040755 directory mode.
  const central = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), zip.lastIndexOf(Buffer.from(extra)));
  assert.equal(zip.toString('utf8', central + 46, central + 46 + extra.length), extra);
  zip.writeUInt32LE((0o040755 << 16) >>> 0, central + 38);
  const answer = await runQa({ archive: zip });
  assert.notEqual(answer.result?.verdict, 'pass', JSON.stringify(answer));
  assert.equal(answer.ok, false, JSON.stringify(answer));
  assert.equal(answer.error, 'zip_content_mismatch', JSON.stringify(answer));
});

for (const [name, markup] of [
  ['page link', '<a href="nope.html">Gone</a>'],
  ['image', '<img src="assets/nope.png" alt="">'],
  ['root-relative link', '<a href="/services.html">Rooted</a>']
]) {
  test(`F-003: a dead ${name} cannot pass QA`, async () => {
    const answer = await runQa({ files: editIndex('</main>', markup + '</main>') });
    assert.equal(answer.ok, false, JSON.stringify(answer));
    assert.equal(answer.error, 'export_reference_broken');
    assert.equal(answer.result, undefined);
  });
}

test('F-004: an archive over the 6 MiB upload limit fails the zip and L&O gates', async () => {
  const files = [
    ...SITE_FILES,
    ...[1, 2, 3, 4].map((n) => ({ path: `assets/pad${n}.png`, bytes: Buffer.alloc(1900 * 1024, n) }))
  ];
  assert.ok(buildCanonicalZip(files).byteLength > MAX_ZIP_BYTES);
  for (const archive of [undefined, buildCanonicalZip(files)]) { // rebuilt, then delivered
    const answer = await runQa({ files, archive });
    assert.equal(answer.result.verdict, 'fail', JSON.stringify(answer));
    assert.equal(answer.archive.extracted, false, 'no entry of an oversized archive is read');
    for (const gate of ['zip_safety', 'lo_compatibility']) {
      assert.equal(answer.result.checks.find((check) => check.code === gate).verdict, 'fail');
    }
    assert.match(answer.result.violations.find((v) => v.code === 'site_bytes_limit').detail, /archive/);
  }
});
