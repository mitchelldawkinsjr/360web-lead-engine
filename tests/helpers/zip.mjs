// Deterministic ZIP helpers shared by the M4 acceptance suites.
//
// docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md §4 freezes the archive
// profile: entries exactly the manifest file set, sorted ascending by path,
// fixed 1980-01-01T00:00:00Z timestamps, no comments or extra fields, stored
// compression (method 0), UTF-8 names only. These helpers rebuild that archive
// from a file set and parse it back, so the acceptance tests can compare the
// bytes an owner receives with the bytes the preview serves and L&O imports
// without trusting the app's own arithmetic.
//
// This is the same profile `tests/artifact-check.mjs` rebuilds; it lives here
// so the M4 suites (and the feature streams that enable them) share one
// implementation. Nothing here touches the apps or the network.

import { createHash } from 'node:crypto';

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

export const EMPTY_BUNDLE_SHA256 = sha256Hex(Buffer.alloc(0));

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/**
 * The artifact identity formula (records §2, handoff §3):
 * entries { path, offset, size, hash } in that key order, paths ascending,
 * offset the cumulative byte sum, hash the file's SHA-256; then
 * bundle_sha256 = sha256(UTF-8 bytes of JSON.stringify([1, entries])).
 *
 * `files` accepts `{ path, bytes }` (Bytes) or `{ path, bytes: <number>,
 * sha256 }` manifest entries. Bytes win when both are present.
 */
export function bundleDigest(files) {
  let offset = 0;
  const entries = [];
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const size = Buffer.isBuffer(file.bytes) ? file.bytes.byteLength : file.bytes;
    const hash = Buffer.isBuffer(file.bytes) ? sha256Hex(file.bytes) : file.sha256;
    if (!/^[0-9a-f]{64}$/.test(hash ?? '')) {
      throw new Error(`bundleDigest: ${file.path} needs Buffer bytes or a 64-hex sha256`);
    }
    entries.push({ path: file.path, offset, size, hash });
    offset += size;
  }
  return sha256Hex(Buffer.from(JSON.stringify([1, entries]), 'utf8'));
}

/**
 * Build the deterministic archive. `files` must carry `{ path, bytes }` with
 * Buffer bytes; use `filesWithBytes()` to pair a manifest with its file set.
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

/** Parse a stored-method deterministic archive into `{ path, bytes }` entries. */
export function parseDeterministicZip(zip) {
  if (!Buffer.isBuffer(zip)) throw new TypeError('parseDeterministicZip: expected a Buffer');
  if (zip.byteLength < 22) throw new Error('deterministic zip too short');
  let eocd = -1;
  const maxBack = Math.min(zip.byteLength, 22 + 65535);
  for (let i = zip.byteLength - 22; i >= zip.byteLength - maxBack; i -= 1) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('deterministic zip has no EOCD record');
  const count = zip.readUInt16LE(eocd + 10);
  const entries = [];
  let offset = 0;
  while (offset + 4 <= zip.byteLength) {
    if (zip.readUInt32LE(offset) !== 0x04034b50) break;
    const flags = zip.readUInt16LE(offset + 6);
    const method = zip.readUInt16LE(offset + 8);
    const crc = zip.readUInt32LE(offset + 14);
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 30, offset + 30 + nameLength);
    if (method !== 0) throw new Error(`zip entry not stored method: ${name}`);
    if (flags & 0x0008) throw new Error(`zip entry uses a data descriptor: ${name}`);
    const start = offset + 30 + nameLength + extraLength;
    const data = zip.subarray(start, start + size);
    if (data.byteLength !== size) throw new Error(`zip entry truncated: ${name}`);
    if (crc32(data) !== crc) throw new Error(`zip entry CRC mismatch: ${name}`);
    entries.push({ path: name, bytes: Buffer.from(data) });
    offset = start + size;
  }
  if (entries.length !== count) throw new Error('zip local entries disagree with the EOCD count');
  return entries;
}

/** Pair manifest entries with their bytes: `{ path, bytes: Buffer, sha256, size }`. */
export function filesWithBytes(manifestFiles, fileBytesByPath) {
  return manifestFiles.map((file) => {
    const bytes = fileBytesByPath[file.path];
    if (!Buffer.isBuffer(bytes)) throw new Error(`filesWithBytes: no bytes for ${file.path}`);
    return { path: file.path, bytes, sha256: sha256Hex(bytes), size: bytes.byteLength };
  });
}

/** Convenience: the manifest-shaped entries of a parsed archive. */
export function manifestEntriesOf(zip) {
  return parseDeterministicZip(zip).map((entry) => ({
    path: entry.path,
    bytes: entry.bytes.byteLength,
    sha256: sha256Hex(entry.bytes),
  }));
}

export default {
  sha256Hex,
  crc32,
  bundleDigest,
  buildDeterministicZip,
  parseDeterministicZip,
  filesWithBytes,
  manifestEntriesOf,
};
