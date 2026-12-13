// Canonical deterministic ZIP packer for the export-stage QA pass.
//
// QA runs twice (SITE-QA-AND-ZIP-SAFETY.md §1): once on the export directory
// and once on the packaged archive at freeze/claim. At the export stage the
// API has the file bytes but not necessarily the stored bundle yet; the job
// builds the same deterministic profile the storage contract freezes (§4) so
// the archive rules run on the bytes the packer will produce:
//
//   entries sorted ascending by path, method store (0), fixed
//   1980-01-01T00:00:00Z timestamp, UTF-8 name flag only, no comments or
//   extra fields.
//
// At freeze/claim the caller passes the stored bundle bytes instead, and the
// job validates those delivered bytes — never this rebuild. This packer is
// QA's rehearsal, not the artifact stream's publisher.

import { crc32 } from 'node:zlib';

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
const VERSION_NEEDED = 20; // 2.0 — no ZIP64
const UTF8_FLAG = 0x0800;
const DOS_TIME = 0x0000; // 00:00:00
const DOS_DATE = 0x0021; // 1980-01-01
const REGULAR_FILE_MODE = (0o100644 << 16) >>> 0;

const toBuffer = (bytes) => (Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? ''));

export function buildCanonicalZip(files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of sorted) {
    const name = Buffer.from(file.path, 'utf8');
    const bytes = toBuffer(file.bytes);
    const crc = crc32(bytes);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    local.writeUInt16LE(VERSION_NEEDED, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(0, 8); // method store
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(bytes.byteLength, 18);
    local.writeUInt32LE(bytes.byteLength, 22);
    local.writeUInt16LE(name.byteLength, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, bytes);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    header.writeUInt16LE(0x031e, 4); // UNIX, version 3.0
    header.writeUInt16LE(VERSION_NEEDED, 6);
    header.writeUInt16LE(UTF8_FLAG, 8);
    header.writeUInt16LE(0, 10); // method store
    header.writeUInt16LE(DOS_TIME, 12);
    header.writeUInt16LE(DOS_DATE, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(bytes.byteLength, 20);
    header.writeUInt32LE(bytes.byteLength, 24);
    header.writeUInt16LE(name.byteLength, 28);
    header.writeUInt16LE(0, 30); // extra
    header.writeUInt16LE(0, 32); // comment
    header.writeUInt16LE(0, 34); // disk
    header.writeUInt16LE(0, 36); // internal attributes
    header.writeUInt32LE(REGULAR_FILE_MODE, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);

    offset += local.byteLength + name.byteLength + bytes.byteLength;
  }

  const centralBytes = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4); // disk
  eocd.writeUInt16LE(0, 6); // central directory disk
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralBytes.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment

  return Buffer.concat([...chunks, centralBytes, eocd]);
}
