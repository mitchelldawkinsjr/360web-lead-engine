import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the artifact versions and storage contract
// (docs/contracts/ARTIFACT-VERSIONS-AND-STORAGE.md) against fictional frozen
// fixture versions. The ZIP path/name/type/limit rules and the bundle digest
// mirror tests/handoff-check.mjs (Launch & Own's shipped importer); keep them
// in sync by contract review, not by drift. Expected digests are frozen in
// each fixture's manifest.json and generation.json. After a deliberate,
// reviewed contract change, re-freeze the fixtures and include the full diff
// in the pull request.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifactsDir = path.join(root, 'tests', 'fixtures', 'artifacts');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// Limits and rules mirrored from Launch & Own's importer (via handoff-check).
const MAX_ZIP_BYTES = 6 * 1024 * 1024;
const MAX_SITE_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SITE_FILES = 128;
const types = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8', rsc: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8', xml: 'application/xml', rss: 'application/rss+xml', atom: 'application/atom+xml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  pdf: 'application/pdf', wasm: 'application/wasm', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg',
  wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', vtt: 'text/vtt; charset=utf-8'
};
const contentType = (p) => {
  const extension = /\.([a-z0-9]+)$/i.exec(p)?.[1].toLowerCase();
  return Object.hasOwn(types, extension) ? types[extension] : null;
};
const namePattern = /^[a-z0-9_][a-z0-9 _.,+@()[\]~-]{0,119}$/i;
const specialName = /^(?:functions|_worker\.js|_headers|_redirects|_routes\.json|wrangler\.(?:jsonc?|toml))$/i;
const safeName = (name) => namePattern.test(name) && !/[. ]$/.test(name) && !specialName.test(name)
  && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
const isSitePath = (p) => typeof p === 'string' && p.length <= 240
  && p.split('/').every(safeName) && !!contentType(p);

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hex64 = /^[a-f0-9]{64}$/;
const leadRefPattern = /^mi:[a-z0-9]+(?: [a-z0-9]+)*:[a-z0-9]+(?: [a-z0-9]+)*$/;
const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const ascending = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const approvalStates = new Set(['draft', 'qa_failed', 'rejected', 'approved', 'revoked']);
const provenanceSources = new Set(['generated', 'template', 'third-party']);
const mediaType = /^(image|font|audio|video)\//;
// Contact/eligibility must be derived from approval_state, never stored.
const forbiddenGenerationFields = [
  'preview_url', 'preview_link', 'outreach_eligible', 'outreach_approved',
  'contact_eligible', 'contactable', 'eligible'
];
// Preview chrome and outreach tracking never persist in the delivered bytes.
const trackingMarkers = [
  'googletagmanager', 'google-analytics', 'gtag(', 'fbq(', 'connect.facebook.net',
  'scorecardresearch', 'preview-chrome', 'x-seos-preview', 'seos-preview',
  'utm_source=', 'utm_medium=', 'utm_campaign='
];
const secretNamePatterns = [
  /^\.env(\..+)?$/i, /\.pem$/i, /\.key$/i, /^id_rsa/i, /\.p12$/i, /\.pfx$/i,
  /^secrets?\./i, /^credentials?\./i, /\.htpasswd$/i
];
const secretContentPatterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bghp_[A-Za-z0-9]{36,}\b/,
  /\bsk-[A-Za-z0-9]{20,}\b/
];

// The shared bundle digest, exactly as Launch & Own stages it (handoff §3):
// entries {path, offset, size, hash} in that key order, paths sorted ascending,
// offset = cumulative byte sum; digest = sha256(JSON.stringify([1, entries])).
const bundleSha256 = (siteFiles) => {
  let offset = 0;
  const staged = [];
  for (const file of siteFiles) {
    const size = file.bytes.byteLength;
    staged.push({ path: file.path, offset, size, hash: sha256Hex(file.bytes) });
    offset += size;
  }
  return sha256Hex(Buffer.from(JSON.stringify([1, staged]), 'utf8'));
};

// Deterministic bundle.zip profile (storage contract §4): entries sorted
// ascending by path, fixed 1980-01-01 timestamps, no comments or extra
// fields, method store (0), UTF-8 name flag only.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function buildDeterministicZip(siteFiles) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of siteFiles) {
    const name = Buffer.from(file.path, 'utf8');
    const crc = crc32(file.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);      // version needed (2.0, no ZIP64)
    local.writeUInt16LE(0x0800, 6);  // UTF-8 names, the only allowed flag
    local.writeUInt16LE(0, 8);       // method: store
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
  eocd.writeUInt16LE(siteFiles.length, 8);
  eocd.writeUInt16LE(siteFiles.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBytes, eocd]);
}

function parseDeterministicZip(zip) {
  if (zip.byteLength < 22) fail('deterministic zip too short');
  let eocd = -1;
  const maxBack = Math.min(zip.byteLength, 22 + 65535);
  for (let i = zip.byteLength - 22; i >= zip.byteLength - maxBack; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) fail('deterministic zip has no EOCD record');
  const count = zip.readUInt16LE(eocd + 10);
  const entries = [];
  let off = 0;
  while (off + 4 <= zip.byteLength) {
    if (zip.readUInt32LE(off) !== 0x04034b50) break;
    const flags = zip.readUInt16LE(off + 6);
    const method = zip.readUInt16LE(off + 8);
    const crc = zip.readUInt32LE(off + 14);
    const size = zip.readUInt32LE(off + 18);
    const nameLength = zip.readUInt16LE(off + 26);
    const extraLength = zip.readUInt16LE(off + 28);
    const name = zip.toString('utf8', off + 30, off + 30 + nameLength);
    if (method !== 0) fail('zip entry not stored method: ' + name);
    if (flags & 0x0008) fail('zip entry uses a data descriptor: ' + name);
    const start = off + 30 + nameLength + extraLength;
    const data = zip.subarray(start, start + size);
    if (data.byteLength !== size) fail('zip entry truncated: ' + name);
    if (crc32(data) !== crc) fail('zip entry CRC mismatch: ' + name);
    entries.push({ path: name, bytes: Buffer.from(data) });
    off = start + size;
  }
  if (entries.length !== count) fail('zip local entries disagree with the EOCD count');
  return entries;
}

const posixDirOf = (p) => {
  const i = p.lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
};
const resolveRelative = (fromDir, target) => {
  const segments = fromDir.split('/').filter(Boolean);
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return segments.join('/');
};

const readVersionDirectories = () => {
  if (!fs.existsSync(artifactsDir)) fail('missing fixture directory: tests/fixtures/artifacts/');
  const versions = fs.readdirSync(artifactsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (!versions.length) fail('no frozen fixture versions under tests/fixtures/artifacts/');
  return versions.map((name) => ({ name, dir: path.join(artifactsDir, name) }));
};

const checkVersion = (name, dir) => {
  if (!uuid.test(name)) fail('fixture version directory must be named by a lowercase artifact uuid: ' + name);
  const artifactId = name;
  const label = 'tests/fixtures/artifacts/' + name;

  const readJson = (file, kind) => {
    const full = path.join(dir, file);
    if (!fs.existsSync(full)) fail(label + ' is missing ' + file);
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (parsed.kind !== kind) fail(label + ' ' + file + ' kind must be ' + kind);
    return parsed;
  };
  const manifest = readJson('manifest.json', 'site-bundle-manifest');
  const licenses = readJson('asset-licenses.json', 'artifact-asset-licenses');
  const generation = readJson('generation.json', 'artifact-generation-record');
  const filesRoot = path.join(dir, 'files');
  if (!fs.existsSync(filesRoot)) fail(label + ' is missing files/');

  // Shared identity fields must agree across all three records.
  for (const [record, file] of [[manifest, 'manifest.json'], [licenses, 'asset-licenses.json'], [generation, 'generation.json']]) {
    if (record.schema_version !== 1) fail(label + ' ' + file + ' schema_version must be 1');
    if (record.generator !== '360web-lead-engine') fail(label + ' ' + file + ' generator must be 360web-lead-engine');
    if (!uuid.test(record.workspace_id)) fail(label + ' ' + file + ' workspace_id must be a lowercase uuid');
    if (record.artifact_id !== artifactId) fail(label + ' ' + file + ' artifact_id must match the directory');
    if (!leadRefPattern.test(record.lead_ref)) fail(label + ' ' + file + ' lead_ref must be a V1 mi:name:city key shape');
  }
  if (manifest.entry_point !== 'index.html') fail(label + ' manifest entry_point must be index.html');
  if (!isoInstant(manifest.generated_at)) fail(label + ' manifest generated_at is not an instant');

  // 1. Walk the delivered file set and enforce the handoff producer rules.
  const walk = (directory, base = '') => {
    const found = [];
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = base ? base + '/' + entry.name : entry.name;
      if (entry.isDirectory()) found.push(...walk(path.join(directory, entry.name), relative));
      else if (entry.isFile()) found.push({ path: relative, bytes: fs.readFileSync(path.join(directory, entry.name)) });
      else fail(label + ' files/ contains a non-regular entry: ' + relative);
    }
    return found;
  };
  const siteFiles = walk(filesRoot).sort((a, b) => ascending(a.path, b.path));
  if (!siteFiles.length) fail(label + ' files/ is empty');
  if (siteFiles.length > MAX_SITE_FILES) fail(label + ' files/ exceeds ' + MAX_SITE_FILES + ' entries');
  let totalBytes = 0;
  let previous = '';
  const seen = new Set();
  for (const file of siteFiles) {
    if (!isSitePath(file.path)) fail(label + ' ' + file.path + ' is not an importable site path');
    const identity = file.path.toLowerCase();
    if (seen.has(identity)) fail(label + ' duplicate (case-insensitive) path: ' + file.path);
    seen.add(identity);
    if (!(file.path > previous)) fail(label + ' site files must be sorted strictly ascending: ' + file.path);
    previous = file.path;
    if (file.bytes.byteLength > MAX_FILE_BYTES) fail(label + ' ' + file.path + ' exceeds 2 MiB');
    totalBytes += file.bytes.byteLength;
    if (contentType(file.path).startsWith('text/html')) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(file.bytes); }
      catch { fail(label + ' ' + file.path + ' is HTML but not UTF-8'); }
      for (const [, domain] of file.bytes.toString('utf8').matchAll(/[^\s@]+@([a-z0-9.-]+)/gi)) {
        if (!/^(?:[a-z0-9.-]+\.)?example\.invalid$/i.test(domain))
          fail(label + ' ' + file.path + ' contains a non-fixture email domain: ' + domain);
      }
    }
  }
  if (totalBytes > MAX_SITE_BYTES) fail(label + ' files/ exceeds 8 MiB expanded');
  if (totalBytes > MAX_ZIP_BYTES) fail(label + ' files/ bytes exceed the 6 MiB ZIP bound');
  const home = siteFiles.find((f) => f.path === 'index.html');
  if (!home || !home.bytes.toString('utf8').trim()) fail(label + ' index.html missing at the ZIP root or empty');

  // 2. The manifest describes this file set exactly (handoff §3 re-freeze rule).
  const manifestFiles = (manifest.files ?? []).map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 }));
  const computedFiles = siteFiles.map((f) => ({ path: f.path, bytes: f.bytes.byteLength, sha256: sha256Hex(f.bytes) }));
  if (JSON.stringify(manifestFiles) !== JSON.stringify(computedFiles))
    fail(label + ' manifest.files does not match files/ (paths, sizes, hashes) — re-freeze the fixture');
  if (!hex64.test(manifest.bundle_sha256)
    || manifest.bundle_sha256 !== bundleSha256(siteFiles))
    fail(label + ' manifest.bundle_sha256 does not match the Launch & Own manifestDigest formula — re-freeze the fixture');

  // 3. Asset licenses cover exactly the file set, with the contract rules.
  const manifestPaths = new Set(computedFiles.map((f) => f.path));
  const licensePaths = new Set();
  for (const asset of licenses.assets ?? []) {
    if (!manifestPaths.has(asset.path)) fail(label + ' asset-licenses covers a non-manifest path: ' + asset.path);
    if (licensePaths.has(asset.path)) fail(label + ' asset-licenses lists a duplicate path: ' + asset.path);
    licensePaths.add(asset.path);
    const file = siteFiles.find((f) => f.path === asset.path);
    if (!/^(?:generated-original|[A-Za-z0-9][A-Za-z0-9.+-]*)$/.test(asset.license_id || ''))
      fail(label + ' ' + asset.path + ' has no valid license_id (SPDX id or generated-original)');
    if (asset.license_id === 'generated-original') continue; // pipeline work product
    if (mediaType.test(contentType(asset.path) || '')) {
      const provenance = asset.provenance || {};
      if (!provenanceSources.has(provenance.source))
        fail(label + ' ' + asset.path + ' is media and needs provenance.source');
      if (provenance.source === 'third-party' && !/^https:\/\//.test(provenance.source_url || ''))
        fail(label + ' ' + asset.path + ' is third-party media and needs an https source_url');
    }
  }
  for (const p of manifestPaths) {
    if (!licensePaths.has(p)) fail(label + ' manifest file has no asset-license entry: ' + p);
  }

  // 4. Generation and QA record (storage contract §3.3).
  for (const field of ['template_id', 'template_version', 'renderer_version', 'model', 'model_version', 'adapter_id', 'seed']) {
    if (typeof generation[field] !== 'string' || !generation[field])
      fail(label + ' generation.json ' + field + ' must be a non-empty string');
  }
  if (!Number.isInteger(generation.cost_micro_usd) || generation.cost_micro_usd < 0)
    fail(label + ' generation.json cost_micro_usd must be a non-negative integer');
  if (!Number.isInteger(generation.lineage_ordinal) || generation.lineage_ordinal < 1)
    fail(label + ' generation.json lineage_ordinal must be a positive integer');
  if (generation.supersedes !== null && !uuid.test(generation.supersedes || ''))
    fail(label + ' generation.json supersedes must be a lowercase uuid or null');
  if (generation.generated_at !== manifest.generated_at)
    fail(label + ' generation.json generated_at must equal the manifest generated_at');
  const qa = generation.qa || {};
  if (!['pass', 'fail'].includes(qa.result)) fail(label + ' generation.json qa.result must be pass | fail');
  if (!Array.isArray(qa.checks) || !qa.checks.length)
    fail(label + ' generation.json qa.checks must be a non-empty array');
  for (const check of qa.checks) {
    if (!check || typeof check.id !== 'string' || !check.id || !['pass', 'fail'].includes(check.result))
      fail(label + ' generation.json has an invalid qa.checks entry');
  }
  if (qa.result === 'pass' && qa.checks.some((c) => c.result === 'fail'))
    fail(label + ' generation.json qa.result is pass while a check fails');
  if (typeof qa.qa_version !== 'string' || !qa.qa_version) fail(label + ' generation.json qa_version must be set');
  if (!isoInstant(qa.finished_at)) fail(label + ' generation.json qa.finished_at is not an instant');
  if (!approvalStates.has(generation.approval_state))
    fail(label + ' generation.json approval_state must be one of ' + [...approvalStates].join(' | '));
  // §3.3: approval_at is when the human gate decided, so an undecided version has none.
  const undecided = generation.approval_at === null && ['draft', 'qa_failed'].includes(generation.approval_state);
  if (!undecided && !isoInstant(generation.approval_at)) fail(label + ' generation.json approval_at is not an instant');
  if (generation.approval_state === 'approved' && qa.result !== 'pass')
    fail(label + ' an approved version must have qa.result pass');
  if (qa.result === 'fail' && !['qa_failed', 'rejected'].includes(generation.approval_state))
    fail(label + ' a failing-QA version can only be qa_failed or rejected');
  for (const field of Object.keys(generation)) {
    if (forbiddenGenerationFields.includes(field.toLowerCase().replace(/[_-]/g, '')))
      fail(label + ' generation.json must not store contact/eligibility field "' + field + '" — derived from approval_state, never stored');
  }

  // 5. Portable site shape: internal references relative and resolvable.
  const refPattern = /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi;
  for (const file of siteFiles) {
    if (!contentType(file.path).startsWith('text/html')) continue;
    const html = file.bytes.toString('utf8');
    for (const [, raw] of html.matchAll(refPattern)) {
      const ref = raw.trim();
      if (!ref || ref.startsWith('#') || /^(mailto:|tel:|data:)/i.test(ref)) continue;
      if (/^https?:\/\//i.test(ref)) continue; // external links are allowed
      if (ref.startsWith('//')) fail(label + ' ' + file.path + ' has a protocol-relative ref: ' + ref);
      if (ref.startsWith('/')) fail(label + ' ' + file.path + ' has a site-absolute ref: ' + ref);
      const clean = ref.split('#')[0].split('?')[0];
      if (!clean) continue;
      const resolved = resolveRelative(posixDirOf(file.path), clean);
      if (resolved === null) fail(label + ' ' + file.path + ' ref escapes the site root: ' + ref);
      else if (!manifestPaths.has(resolved))
        fail(label + ' ' + file.path + ' internal ref is not in the file set: ' + ref);
    }
  }

  // 6. No secrets, no preview chrome or tracking in the delivered bytes.
  for (const file of siteFiles) {
    if (/^(?:\.ds_store|thumbs\.db)$/i.test(file.path)) fail(label + ' forbidden file name: ' + file.path);
    for (const pattern of secretNamePatterns) {
      if (pattern.test(file.path)) fail(label + ' secret-bearing file name: ' + file.path);
    }
    const lower = file.bytes.toString('latin1').toLowerCase();
    for (const marker of trackingMarkers) {
      if (lower.includes(marker)) fail(label + ' ' + file.path + ' contains preview/tracking marker "' + marker + '"');
    }
    const text = file.bytes.toString('utf8');
    for (const pattern of secretContentPatterns) {
      if (pattern.test(text)) fail(label + ' ' + file.path + ' matches a secret pattern ' + pattern);
    }
  }

  // 7. Deterministic bundle.zip: reproducible bytes, and the round-trip
  //    proves the per-file hashes inside the ZIP equal the preview/manifest
  //    bytes ("exact preview-to-ZIP file hashes").
  const zip = buildDeterministicZip(siteFiles);
  if (!zip.equals(buildDeterministicZip(siteFiles)))
    fail(label + ' the deterministic ZIP build is not reproducible');
  const entries = parseDeterministicZip(zip);
  if (entries.map((e) => e.path).join('\u0000') !== siteFiles.map((f) => f.path).join('\u0000'))
    fail(label + ' the ZIP entry set/order does not match the sorted manifest set');
  for (const entry of entries) {
    const manifestFile = computedFiles.find((f) => f.path === entry.path);
    if (sha256Hex(entry.bytes) !== manifestFile.sha256)
      fail(label + ' ' + entry.path + ' sha256 inside the ZIP differs from the manifest/preview bytes');
  }
  if (!hex64.test(generation.bundle_zip_sha256 || '') || sha256Hex(zip) !== generation.bundle_zip_sha256)
    fail(label + ' generation.json bundle_zip_sha256 does not match the deterministic rebuild — re-freeze the fixture');
  const bundleOnDisk = path.join(dir, 'bundle.zip');
  if (fs.existsSync(bundleOnDisk) && !fs.readFileSync(bundleOnDisk).equals(zip))
    fail(label + ' committed bundle.zip differs from the deterministic rebuild');

  return {
    artifactId,
    workspaceId: manifest.workspace_id,
    leadRef: manifest.lead_ref,
    ordinal: generation.lineage_ordinal,
    supersedes: generation.supersedes,
    approvalState: generation.approval_state,
    files: siteFiles.length,
    totalBytes,
    bundleSha256: manifest.bundle_sha256
  };
};

// 8. Lineage integrity across the frozen versions of one lead.
const main = () => {
  const explicit = process.argv.slice(2).map((dir) => ({ name: path.basename(dir), dir: path.resolve(dir) }));
  const versions = (explicit.length ? explicit : readVersionDirectories()).map(({ name, dir }) => checkVersion(name, dir));
  const lineages = new Map();
  for (const version of versions) {
    const key = version.workspaceId + '|' + version.leadRef;
    if (!lineages.has(key)) lineages.set(key, []);
    lineages.get(key).push(version);
  }
  for (const [key, lineage] of lineages) {
    lineage.sort((a, b) => a.ordinal - b.ordinal);
    const ordinals = lineage.map((v) => v.ordinal);
    if (new Set(ordinals).size !== ordinals.length) fail('duplicate lineage_ordinal in ' + key);
    if (ordinals[0] !== 1 || ordinals.some((n, i) => i > 0 && n !== ordinals[i - 1] + 1))
      fail('lineage ordinals for ' + key + ' must run contiguously from 1, got ' + ordinals.join(','));
    let previous = null;
    for (const version of lineage) {
      if (previous && version.supersedes !== previous.artifactId)
        fail('lineage ordinal ' + version.ordinal + ' must supersede ' + previous.artifactId);
      previous = version;
    }
    if (lineage[0].supersedes !== null) fail('the first version of a lineage must have supersedes null');
  }

  for (const version of versions) {
    console.log('PASS: ' + version.artifactId + ' — ' + version.approvalState + ', lineage '
      + version.ordinal + ', ' + version.files + ' file(s), ' + version.totalBytes + ' bytes, '
      + 'bundle_sha256 ' + version.bundleSha256.slice(0, 12) + '…; manifest, licenses, generation'
      + ' record and deterministic ZIP match the artifact versions and storage contract');
  }
  console.log('PASS: ' + versions.length + ' frozen version(s), '
    + lineages.size + ' lineage(s) — artifact versions and storage contract holds');
};

export { sha256Hex, bundleSha256, buildDeterministicZip, parseDeterministicZip };

// Run directly (node tests/artifact-check.mjs); imports for the digests stay
// side-effect free so the Artifacts module can reuse them.
if (process.argv[1] && import.meta.url === new URL('file://' + path.resolve(process.argv[1])).href) main();
