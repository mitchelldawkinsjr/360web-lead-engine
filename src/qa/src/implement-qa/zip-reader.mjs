// Bounded ZIP reader for the isolated QA worker.
//
// This module is the *archive* half of docs/contracts/SITE-QA-AND-ZIP-SAFETY.md
// §2. It does exactly two things the pure rule module (src/qa/qa-rules.mjs)
// cannot do for itself:
//
//   1. read the central directory into the entry metadata shape
//      validateZipEntries() consumes, and
//   2. stream every entry back out under hard 2 MiB per-file / 8 MiB total
//      caps, counting the bytes that actually leave the stream so
//      validateZipActualSizes() can catch a forged small header.
//
// Nothing here writes a file, executes a byte, resolves a path or touches the
// network. Extraction returns bytes in memory; the caller never hands them to
// an interpreter. A malformed archive returns `zip_unreadable` instead of
// throwing, so a hostile bundle ends as a QA verdict, not a worker crash.
//
// The central directory is read first and gated by validateZipEntries before
// this module inflates anything. The two-phase split is deliberate: an
// archive whose declared sizes already break a limit is never inflated.

import { inflateRawSync } from 'node:zlib';

import { MAX_FILE_BYTES, MAX_SITE_BYTES } from '../../qa-rules.mjs';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const ZIP64_SENTINEL = 0xffff;
const ZIP64_U32_SENTINEL = 0xffffffff;

const violation = (code, path, detail) => ({ code, path: String(path), detail: String(detail) });

const require = (condition, detail) => {
  if (!condition) {
    const error = new Error(detail);
    error.code = 'zip_unreadable';
    throw error;
  }
};

function findEndOfCentralDirectory(zip) {
  const earliest = Math.max(0, zip.byteLength - EOCD_MIN_BYTES - MAX_COMMENT_BYTES);
  for (let offset = zip.byteLength - EOCD_MIN_BYTES; offset >= earliest; offset -= 1) {
    if (zip.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

// Read only the central directory. Returns the metadata shape the contract's
// validateZipEntries() expects. Extraction re-reads each local header so it
// never trusts a second copy of a name.
export function readZipEntries(zipBytes) {
  try {
    const zip = Buffer.isBuffer(zipBytes) ? zipBytes : Buffer.from(zipBytes ?? []);
    require(zip.byteLength >= EOCD_MIN_BYTES, 'archive is shorter than an EOCD record');
    const eocd = findEndOfCentralDirectory(zip);
    require(eocd >= 0, 'no end-of-central-directory record');

    const diskNumber = zip.readUInt16LE(eocd + 4);
    const centralDisk = zip.readUInt16LE(eocd + 6);
    const countOnDisk = zip.readUInt16LE(eocd + 8);
    const count = zip.readUInt16LE(eocd + 10);
    const centralBytes = zip.readUInt32LE(eocd + 12);
    const centralOffset = zip.readUInt32LE(eocd + 16);

    // ZIP64 is refused before a 64-bit structure is interpreted. The contract
    // rejects it at the metadata gate (version-needed >= 45); the EOCD
    // sentinels catch an archive that only claims ZIP64 at the directory
    // level.
    if (count === ZIP64_SENTINEL || countOnDisk === ZIP64_SENTINEL
      || centralBytes === ZIP64_U32_SENTINEL || centralOffset === ZIP64_U32_SENTINEL) {
      return { ok: false, entries: [], violations: [violation('zip64', '(archive)', 'ZIP64 sentinel in the central directory')] };
    }
    require(diskNumber === 0 && centralDisk === 0, 'multi-disk archives are not supported');
    require(countOnDisk === count, 'central directory counts disagree');
    require(centralOffset + centralBytes <= zip.byteLength, 'central directory extends past the archive');
    require(centralOffset >= 0, 'central directory offset is negative');

    const entries = [];
    let offset = centralOffset;
    for (let index = 0; index < count; index += 1) {
      require(offset + 46 <= zip.byteLength && zip.readUInt32LE(offset) === CENTRAL_SIGNATURE,
        'central directory entry ' + index + ' is missing or truncated');
      const flags = zip.readUInt16LE(offset + 8);
      const method = zip.readUInt16LE(offset + 10);
      const compressedSize = zip.readUInt32LE(offset + 20);
      const uncompressedSize = zip.readUInt32LE(offset + 24);
      const nameLength = zip.readUInt16LE(offset + 28);
      const extraLength = zip.readUInt16LE(offset + 30);
      const commentLength = zip.readUInt16LE(offset + 32);
      const externalAttrs = zip.readUInt32LE(offset + 38);
      const localOffset = zip.readUInt32LE(offset + 42);
      const next = offset + 46 + nameLength + extraLength + commentLength;
      require(next <= zip.byteLength, 'central directory entry ' + index + ' name/extra truncated');
      const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);

      // ZIP64 sizes appear as 0xffffffff in the 32-bit fields. The version
      // gate already refuses ZIP64; do not let the sentinel leak into a size
      // comparison as a number.
      require(uncompressedSize !== ZIP64_U32_SENTINEL && compressedSize !== ZIP64_U32_SENTINEL,
        'ZIP64 sizes are not supported');

      // Only the trailing slash decides: extractors such as Python zipfile write
      // a slashless entry as a file whatever its mode, so it must face every
      // file rule and the content comparison.
      const isDirectory = name.endsWith('/');
      entries.push({
        name,
        isDirectory,
        method,
        flags,
        versionNeeded: zip.readUInt16LE(offset + 6),
        uncompressedSize,
        compressedSize,
        unixMode: externalAttrs,
        localOffset
      });
      offset = next;
    }
    // Size-walkers (CPython zipfile) and EOCD-relative readers must see the
    // same directory as this count-walk: no hidden records, no gap.
    require(offset === centralOffset + centralBytes, 'central directory size disagrees with its entry count');
    require(offset === eocd, 'central directory does not end at the EOCD record');
    return { ok: true, entries, violations: [] };
  } catch (error) {
    return { ok: false, entries: [], violations: [violation('zip_unreadable', '(archive)', error?.message ?? 'unreadable archive')] };
  }
}

// Read the local header so extraction starts at the real data offset. The
// local name/extra lengths are honoured even when they differ from the
// central directory's copy; the central entry's compressed size is the
// authoritative span and is bounds-checked.
function locateLocalData(zip, entry) {
  require(entry.localOffset + 30 <= zip.byteLength, 'local header for ' + entry.name + ' is truncated');
  require(zip.readUInt32LE(entry.localOffset) === LOCAL_SIGNATURE, 'local header for ' + entry.name + ' is missing');
  const nameLength = zip.readUInt16LE(entry.localOffset + 26);
  const extraLength = zip.readUInt16LE(entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  require(start + entry.compressedSize <= zip.byteLength, 'entry ' + entry.name + ' extends past the archive');
  return zip.subarray(start, start + entry.compressedSize);
}

// Bounded two-phase extraction. The caller must have run validateZipEntries()
// on readZipEntries() first. Stored entries are sliced; deflate entries are
// inflated with maxOutputLength as a hard abort at the 2 MiB per-file cap.
// The total cap stops inflation once MAX_SITE_BYTES is exceeded; entries past
// the stop point keep no actual count, which validateZipActualSizes() treats
// as a forged/aborted stream.
//
// `actualUncompressedSize` is present only when the full stream terminated;
// an aborted stream is a missing count, never a guess.
export function extractZipEntries(zipBytes, entries, { maxFileBytes = MAX_FILE_BYTES, maxTotalBytes = MAX_SITE_BYTES } = {}) {
  const zip = Buffer.isBuffer(zipBytes) ? zipBytes : Buffer.from(zipBytes ?? []);
  const records = [];
  const files = new Map();
  let total = 0;

  for (const entry of entries) {
    if (entry.isDirectory) {
      records.push({ name: entry.name, isDirectory: true, uncompressedSize: entry.uncompressedSize });
      continue;
    }
    const record = { name: entry.name, isDirectory: false, uncompressedSize: entry.uncompressedSize };
    if (total > maxTotalBytes) {
      // Past the site cap: the remaining streams are not inflated at all.
      records.push(record);
      continue;
    }
    try {
      const data = locateLocalData(zip, entry);
      let bytes;
      if (entry.method === 0) {
        require(entry.compressedSize === entry.uncompressedSize,
          'stored entry ' + entry.name + ' has mismatched declared sizes');
        bytes = Buffer.from(data);
      } else if (entry.method === 8) {
        bytes = inflateRawSync(data, { maxOutputLength: maxFileBytes });
      } else {
        // The metadata gate already refuses any other method; this is
        // defence in depth for a caller that skipped it.
        throw Object.assign(new Error('method ' + entry.method + ' is not inflatable'), { code: 'zip_method' });
      }
      record.actualUncompressedSize = bytes.byteLength;
      record.bytes = bytes;
      total += bytes.byteLength;
      files.set(entry.name, bytes);
    } catch (error) {
      // An aborted stream (cap) or a header inconsistency leaves no
      // trustworthy count; validateZipActualSizes() reports the mismatch.
      record.error = error?.message ?? 'extraction failed';
    }
    records.push(record);
  }

  return { records, files, totalBytes: total };
}
