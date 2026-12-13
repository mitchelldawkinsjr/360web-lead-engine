// Deterministic ZIP profile (docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md
// §4) used by the direct download's serve-time verification.
//
// The direct download never re-packages the owner's files. This builder is
// the independent check that the stored `bundle.zip` is still the archive the
// contract freezes: entries exactly the manifest file set, sorted ascending by
// path, fixed 1980-01-01 timestamps, stored compression (method 0), UTF-8
// names only, no comments or extra fields. A stored archive that differs from
// the rebuild is served as nothing (fail closed) — it is a storage-contract
// violation upstream of this gate, never a new version to deliver.
//
// The profile is the same one `tests/helpers/zip.mjs` and
// `tests/artifact-check.mjs` rebuild, but production code cannot import the
// test helper. Keep the two implementations in sync by contract review; the
// offline artifact check remains the fixture-level guard.

import { createHash } from 'node:crypto';

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Build the deterministic archive from `{ path, bytes }` entries.
 * Entries are sorted by path; identical inputs always yield identical bytes.
 */
export function buildDeterministicZip(files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of sorted) {
    const name = Buffer.from(file.path, 'utf8');
    const crc = crc32(file.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed (2.0, no ZIP64)
    local.writeUInt16LE(0x0800, 6); // UTF-8 names, the only allowed flag
    local.writeUInt16LE(0, 8); // method: store
    local.writeUInt16LE(0x0000, 10); // 00:00
    local.writeUInt16LE(0x0021, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.bytes.byteLength, 18);
    local.writeUInt32LE(file.bytes.byteLength, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, file.bytes);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(0x031e, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(0x0000, 12);
    cd.writeUInt16LE(0x0021, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(file.bytes.byteLength, 20);
    cd.writeUInt32LE(file.bytes.byteLength, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(0, 38); // regular file, no odd modes
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += 30 + name.length + file.bytes.byteLength;
  }
  const centralBytes = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBytes, eocd]);
}

/**
 * The artifact identity formula (artifact records §2, handoff §3):
 * `sha256(JSON.stringify([1, [{path, offset, size, hash}, ...]]))` with entries
 * ascending by path and `offset` the cumulative byte sum.
 */
export function bundleDigest(files) {
  let offset = 0;
  const entries = [];
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const size = Buffer.isBuffer(file.bytes) ? file.bytes.byteLength : file.bytes;
    const hash = Buffer.isBuffer(file.bytes) ? sha256Hex(file.bytes) : file.sha256;
    entries.push({ path: file.path, offset, size, hash });
    offset += size;
  }
  return sha256Hex(Buffer.from(JSON.stringify([1, entries]), 'utf8'));
}
