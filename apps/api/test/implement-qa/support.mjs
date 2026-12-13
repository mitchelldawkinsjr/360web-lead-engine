// Shared, fictional fixtures for the QA-job suite.
//
// The site and screenshots are the frozen SITE-QA-AND-ZIP-SAFETY fixture
// (tests/fixtures/qa/) — Demo Cleaning Co / Wyoming, never contact. Nothing
// here reaches a network or a real business.

import fs from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
export const QA_FIXTURE_DIR = path.join(REPO_ROOT, 'tests', 'fixtures', 'qa');

const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), relative));
    else found.push({ path: relative, bytes: fs.readFileSync(path.join(dir, entry.name)) });
  }
  return found;
};

export const SITE_FILES = walk(path.join(QA_FIXTURE_DIR, 'site'))
  .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

export const SCREENSHOTS = Object.freeze({
  'index.html|mobile': fs.readFileSync(path.join(QA_FIXTURE_DIR, 'screenshots', 'index.mobile.png')),
  'index.html|desktop': fs.readFileSync(path.join(QA_FIXTURE_DIR, 'screenshots', 'index.desktop.png')),
  'services.html|mobile': fs.readFileSync(path.join(QA_FIXTURE_DIR, 'screenshots', 'services.mobile.png')),
  'services.html|desktop': fs.readFileSync(path.join(QA_FIXTURE_DIR, 'screenshots', 'services.desktop.png'))
});

export const PAGES = ['index.html', 'services.html'];

/** The browser evidence a sandbox host returns for the frozen fixture. */
export function fixtureEvidence({ pages = PAGES, browser = 'chromium-fixture', mutate } = {}) {
  const screenshots = [];
  for (const page of pages) {
    for (const viewport of ['mobile', 'desktop']) {
      const bytes = SCREENSHOTS[page + '|' + viewport];
      // A page added by a test has no frozen capture; recording it as missing
      // is exactly what the job's fail-closed path should observe.
      if (!bytes) continue;
      const shot = {
        page,
        viewport,
        bytes,
        non_blank: true,
        horizontal_overflow: false,
        page_timeout: false,
        js_error: false
      };
      screenshots.push(mutate ? mutate(shot) : shot);
    }
  }
  return { browser, screenshots };
}

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;

// A deliberately low-level ZIP builder for the adversarial archive cases.
// Production never builds archives here; the artifact stream owns the stored
// bundle and the QA writer owns only the export-stage rehearsal.
export function buildZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const original = Buffer.isBuffer(entry.bytes) ? entry.bytes : Buffer.from(entry.bytes ?? '', 'utf8');
    const method = entry.method ?? 0;
    const data = method === 8 ? deflateRawSync(original) : original;
    const declaredUncompressed = entry.declaredUncompressed ?? original.byteLength;
    const declaredCompressed = entry.declaredCompressed ?? data.byteLength;
    const crc = crc32(original);
    const flags = entry.flags ?? 0x0800;
    const versionNeeded = entry.versionNeeded ?? 20;
    const extra = Buffer.alloc(0);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_SIGNATURE, 0);
    local.writeUInt16LE(versionNeeded, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(declaredCompressed, 18);
    local.writeUInt32LE(declaredUncompressed, 22);
    local.writeUInt16LE(name.byteLength, 26);
    local.writeUInt16LE(extra.byteLength, 28);
    chunks.push(local, name, extra, data);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(CENTRAL_SIGNATURE, 0);
    header.writeUInt16LE(0x031e, 4);
    header.writeUInt16LE(versionNeeded, 6);
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0x0021, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(declaredCompressed, 20);
    header.writeUInt32LE(declaredUncompressed, 24);
    header.writeUInt16LE(name.byteLength, 28);
    header.writeUInt16LE(extra.byteLength, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(entry.unixMode ?? ((0o100644 << 16) >>> 0), 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, name, extra);

    offset += local.byteLength + name.byteLength + extra.byteLength + data.byteLength;
  }
  const centralBytes = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBytes.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBytes, eocd]);
}

export const WORKSPACE_ID = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41';
export const ARTIFACT_ID = 'd4c2a9f0-6b1e-4f83-9c1a-7e2d5b8a4f36';

export function qaRequest(overrides = {}) {
  return {
    schema_version: 1,
    kind: 'site-qa-request',
    workspace_id: WORKSPACE_ID,
    artifact_id: ARTIFACT_ID,
    generated_at: '2026-12-13T12:00:00.000Z',
    files: SITE_FILES.map((file) => ({ path: file.path, bytes_base64: file.bytes.toString('base64') })),
    evidence: fixtureEvidence(),
    ...overrides
  };
}

/** Absolute path to a fixture worker, independent of the test runner's cwd. */
export const fixtureWorker = (name) => path.join(REPO_ROOT, 'apps/api/test/implement-qa/fixtures', name);

export const readable = (files) => files.map((file) => ({ path: file.path, bytes: Buffer.from(file.bytes ?? file.text ?? '') }));
