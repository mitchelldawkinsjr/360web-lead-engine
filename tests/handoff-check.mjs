import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the proposed Lead Engine -> Launch & Own handoff contract
// (docs/contracts/SITE-BUNDLE-AND-CLAIM-HANDOFF.md) against a fictional
// fixture bundle. The ZIP path/name/type/limit rules below mirror Launch &
// Own's shipped importer (onboarding/website-zip.mjs) so the fixture set is
// importable as-is; keep them in sync by contract review, not by drift.
// Expected digests are frozen in tests/fixtures/claim-bundle/manifest.json.
// After a deliberate, reviewed contract change, re-freeze the fixture and
// include the full diff in the pull request.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundleDir = path.join(root, 'tests', 'fixtures', 'claim-bundle');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

// Limits and rules mirrored from Launch & Own's importer.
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
const id20 = (prefix) => new RegExp('^' + prefix + '_[a-f0-9]{20}$');
const leadRef = /^mi:[a-z0-9]+(?: [a-z0-9]+)*:[a-z0-9]+(?: [a-z0-9]+)*$/;
const tiers = new Set(['free', 'guided', 'done_for_you']);
const outcomes = new Set(['launched', 'abandoned']);

// 1. Read the fixture site set and enforce the import rules on it.
const siteDir = path.join(bundleDir, 'site');
const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), relative));
    else found.push({ path: relative, bytes: fs.readFileSync(path.join(dir, entry.name)) });
  }
  return found;
};
// readdir order is platform-dependent (CI runs on Linux); sort by path so the
// ascending-order assertion and the manifest comparison are deterministic on
// every platform. The frozen manifest lists files in this same order.
const siteFiles = walk(siteDir).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
if (!siteFiles.length) fail('fixture site/ is empty');
if (siteFiles.length > MAX_SITE_FILES) fail('fixture site/ exceeds ' + MAX_SITE_FILES + ' files');
let totalBytes = 0;
let previous = '';
const seen = new Set();
for (const file of siteFiles) {
  if (!isSitePath(file.path)) fail(file.path + ' is not an importable site path');
  const identity = file.path.toLowerCase();
  if (seen.has(identity)) fail('duplicate (case-insensitive) path: ' + file.path);
  seen.add(identity);
  if (!(file.path > previous)) fail('site files must be sorted strictly ascending: ' + file.path);
  previous = file.path;
  if (file.bytes.byteLength > MAX_FILE_BYTES) fail(file.path + ' exceeds 2 MiB');
  totalBytes += file.bytes.byteLength;
  if (contentType(file.path).startsWith('text/html')) {
    try { new TextDecoder('utf-8', { fatal: true }).decode(file.bytes); }
    catch { fail(file.path + ' is HTML but not UTF-8'); }
    for (const [, domain] of file.bytes.toString('utf8').matchAll(/[^\s@]+@([a-z0-9.-]+)/gi)) {
      if (!/^(?:[a-z0-9.-]+\.)?example\.invalid$/i.test(domain))
        fail(file.path + ' contains a non-fixture email domain: ' + domain);
    }
  }
}
if (totalBytes > MAX_SITE_BYTES) fail('fixture site/ exceeds 8 MiB expanded');
if (MAX_ZIP_BYTES && totalBytes > MAX_ZIP_BYTES) {
  // A stored-method ZIP is at least the file bytes; keep the fixture well
  // inside the compressed-upload bound too so any packing method passes.
  fail('fixture site/ bytes exceed the 6 MiB ZIP bound');
}
const home = siteFiles.find((f) => f.path === 'index.html');
if (!home || !home.bytes.toString('utf8').trim()) fail('index.html missing at the ZIP root or empty');

// 2. Recompute the shared bundle digest exactly as Launch & Own stages it:
//    entries {path, offset, size, hash} in that key order, paths sorted
//    ascending, offset = cumulative byte sum; digest = sha256(JSON.stringify([1, entries])).
let offset = 0;
const staged = [];
for (const file of siteFiles) {
  const size = file.bytes.byteLength;
  staged.push({ path: file.path, offset, size, hash: sha256Hex(file.bytes) });
  offset += size;
}
const bundleSha256 = sha256Hex(Buffer.from(JSON.stringify([1, staged]), 'utf8'));

// 3. The manifest travels out-of-band and must describe this file set exactly.
const manifestPath = path.join(bundleDir, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.schema_version !== 1) fail('manifest.schema_version must be 1');
if (manifest.kind !== 'site-bundle-manifest') fail('manifest.kind must be site-bundle-manifest');
if (manifest.generator !== '360web-lead-engine') fail('manifest.generator must be 360web-lead-engine');
if (!uuid.test(manifest.workspace_id)) fail('manifest.workspace_id must be a lowercase uuid');
if (!uuid.test(manifest.artifact_id)) fail('manifest.artifact_id must be a lowercase uuid');
if (!leadRef.test(manifest.lead_ref)) fail('manifest.lead_ref must be a V1 mi:name:city key shape');
if (manifest.entry_point !== 'index.html') fail('manifest.entry_point must be index.html');
if (!Number.isFinite(Date.parse(manifest.generated_at))) fail('manifest.generated_at is not an instant');
const manifestFiles = (manifest.files ?? []).map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 }));
const computedFiles = siteFiles.map((f) => ({ path: f.path, bytes: f.bytes.byteLength, sha256: sha256Hex(f.bytes) }));
if (JSON.stringify(manifestFiles) !== JSON.stringify(computedFiles))
  fail('manifest.files does not match the site/ file set (paths, sizes, hashes) — re-freeze the fixture');
if (manifest.bundle_sha256 !== bundleSha256)
  fail('manifest.bundle_sha256 does not match the Launch & Own manifestDigest formula — re-freeze the fixture');
if (manifest.files.some((f) => !isSitePath(f.path))) fail('manifest lists a non-importable path');

// 4. The claim ticket envelope: fields, bindings, and lifetime.
const handoff = JSON.parse(fs.readFileSync(path.join(bundleDir, 'claim-handoff.json'), 'utf8'));
const ticket = handoff.ticket;
const claims = ticket?.claims;
if (ticket.aad !== 'lead-engine-claim-ticket:v1') fail('ticket AAD string drifted from the contract');
if (ticket.single_use !== true) fail('claim tickets must be single use');
if (claims.v !== 1) fail('ticket.claims.v must be 1');
if (!id20('claim').test(claims.claim_id)) fail('claim_id must be claim_<20 lowercase hex>');
if (!uuid.test(claims.workspace_id) || claims.workspace_id !== manifest.workspace_id)
  fail('ticket workspace_id must be a uuid and match the manifest');
if (claims.lead_ref !== manifest.lead_ref) fail('ticket lead_ref must match the manifest');
if (!id20('ovr').test(claims.owner_ref)) fail('owner_ref must be ovr_<20 lowercase hex>');
if (!tiers.has(claims.tier)) fail('ticket.tier must be one of free | guided | done_for_you');
if (!uuid.test(claims.artifact_id) || claims.artifact_id !== manifest.artifact_id)
  fail('ticket artifact_id must be a uuid and match the manifest');
if (claims.bundle_sha256 !== manifest.bundle_sha256) fail('ticket bundle_sha256 must match the manifest');
if (!Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) || claims.exp <= claims.iat)
  fail('ticket iat/exp must be integer seconds with exp > iat');
if (claims.exp - claims.iat > 86400) fail('ticket lifetime must be at most 24 hours');
if (Buffer.byteLength(JSON.stringify(claims), 'utf8') > 2048)
  fail('ticket plaintext exceeds the 2048-character bound');

// 5. The launch outcome event L&O returns for attribution.
const outcome = handoff.launch_outcome_event;
if (!id20('evt').test(outcome.event_id)) fail('event_id must be evt_<20 lowercase hex>');
if (outcome.schema_version !== 1 || outcome.type !== 'launch_outcome')
  fail('outcome event must be schema_version 1, type launch_outcome');
if (outcome.workspace_id !== manifest.workspace_id) fail('outcome event workspace_id must match');
if (outcome.claim_id !== claims.claim_id) fail('outcome event claim_id must match the ticket');
if (outcome.artifact_id !== manifest.artifact_id || outcome.bundle_sha256 !== manifest.bundle_sha256)
  fail('outcome event artifact binding must match the manifest');
if (!outcomes.has(outcome.status)) fail('outcome status must be launched | abandoned');
if (!Number.isFinite(Date.parse(outcome.occurred_at))) fail('outcome occurred_at is not an instant');

console.log('PASS: claim-bundle fixture — ' + siteFiles.length + ' file(s), ' + totalBytes
  + ' bytes, bundle_sha256 ' + bundleSha256.slice(0, 12) + '…; manifest, ticket and outcome event match the'
  + ' site-bundle and claim handoff contract');
