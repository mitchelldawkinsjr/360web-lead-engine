// Central-directory reader boundaries: the QA job must never throw on a
// hostile archive, and it must refuse ZIP64 before interpreting a 64-bit
// structure.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { extractZipEntries, readZipEntries } from '../../../../src/qa/src/implement-qa/zip-reader.mjs';
import { buildCanonicalZip } from '../../../../src/qa/src/implement-qa/zip-writer.mjs';
import { SITE_FILES, buildZip } from './support.mjs';

const codes = (result) => result.violations.map((violation) => violation.code);

test('zip reader: the canonical export archive reads and extracts byte-for-byte', () => {
  const zip = buildCanonicalZip(SITE_FILES);
  const read = readZipEntries(zip);
  assert.equal(read.ok, true);
  assert.deepEqual(read.entries.map((entry) => entry.name), SITE_FILES.map((file) => file.path));
  const extraction = extractZipEntries(zip, read.entries);
  for (const file of SITE_FILES) {
    assert.deepEqual(extraction.files.get(file.path), file.bytes, file.path + ' round-trips');
  }
});

test('zip reader: truncated bytes are an unreadable archive, not a crash', () => {
  const zip = buildCanonicalZip(SITE_FILES);
  const result = readZipEntries(zip.subarray(0, Math.max(0, zip.byteLength - 40)));
  assert.equal(result.ok, false);
  assert.ok(['zip_unreadable', 'zip64'].includes(codes(result)[0]), codes(result).join(','));
});

test('zip reader: a ZIP64 directory sentinel is refused before a 64-bit offset is trusted', () => {
  const zip = buildZip([{ name: 'index.html', bytes: Buffer.from('<h1>x</h1>') }]);
  // Flip the central-directory offset in the EOCD to the ZIP64 sentinel.
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  zip.writeUInt32LE(0xffffffff, eocd + 16);
  const result = readZipEntries(zip);
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result), ['zip64']);
});

test('zip reader: a deflate entry over the per-file cap is aborted and records no count', () => {
  const zip = buildZip([
    { name: 'index.html', bytes: Buffer.from('<h1>x</h1>') },
    { name: 'pad.png', bytes: Buffer.alloc(3 * 1024 * 1024, 65), method: 8 }
  ]);
  const read = readZipEntries(zip);
  assert.equal(read.ok, true);
  const extraction = extractZipEntries(zip, read.entries, { maxFileBytes: 1024 });
  const pad = extraction.records.find((record) => record.name === 'pad.png');
  assert.equal(pad.actualUncompressedSize, undefined, 'an aborted stream has no trustworthy count');
  assert.equal(extraction.files.has('pad.png'), false);
});
