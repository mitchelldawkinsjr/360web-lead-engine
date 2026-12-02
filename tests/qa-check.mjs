import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHECK_CODES,
  MAX_FILE_BYTES,
  QA_BUDGET,
  QA_RULES_VERSION,
  QA_VIEWPORTS,
  VIOLATION_CODES,
  isSitePath,
  validateQaResult,
  validateScreenshot,
  validateSiteSmoke,
  validateZipActualSizes,
  validateZipEntries
} from '../src/qa/qa-rules.mjs';

// Freezes the site QA and ZIP safety contract
// (docs/contracts/SITE-QA-AND-ZIP-SAFETY.md) against its fictional fixture,
// tests/fixtures/qa/ — the shared fictional lead Demo Cleaning Co / Wyoming.
// The rules live in src/qa/qa-rules.mjs (pure, offline) so the isolated QA
// worker and this check cannot drift apart. The check:
//   1. pins every fixture file's SHA-256 (fixture bytes are contract data),
//   2. validates the fixture site against the smoke rules and the bundle §2
//      importable-path rehearsal (L&O compatibility),
//   3. rehearses the ZIP archive failure vocabulary on synthetic central
//      directories and on synthetic extraction records — including a forged
//      small header over a huge real stream — so rejection rules are
//      tested, not trusted,
//   4. validates the frozen QA result envelope against the fixture bytes,
//      including its pinned screenshots, and rehearses unfaithful reports.
// A fixture change fails the pins until they are updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never re-freeze
// to make an unexplained failure green).
//
// This is an offline rehearsal on fictional bytes. A green run says nothing
// about a live preview origin, R2, a real business, or a live Launch & Own
// import; per-site evidence is the human G3 gate's job. The browser-side
// verdicts (horizontal overflow, non-blank pixels, page timeouts) are
// runtime facts the sandbox records into the envelope; this check validates
// the envelope's shape and faithfulness, not a render.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureDir = path.join(root, 'tests', 'fixtures', 'qa');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

if (QA_RULES_VERSION !== 1) fail('qa-rules QA_RULES_VERSION drifted from the contract revision');
if (JSON.stringify(CHECK_CODES) !== JSON.stringify([
  'zip_safety', 'lo_compatibility', 'navigation', 'accessibility',
  'responsiveness', 'broken_links', 'screenshot_quality'
])) fail('CHECK_CODES drifted from the frozen gate set');

// 1. Walk the fixture. readdir order is platform-dependent (CI runs on
//    Linux); sort by path so the walk, the pins and the report comparisons
//    are deterministic everywhere.
const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), relative));
    else found.push({ path: relative, bytes: fs.readFileSync(path.join(dir, entry.name)) });
  }
  return found;
};
const siteFiles = walk(path.join(fixtureDir, 'site')).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
if (!siteFiles.length) fail('fixture site/ is empty');
let previous = '';
for (const file of siteFiles) {
  if (!(file.path > previous)) fail('fixture files must sort strictly ascending: ' + file.path);
  previous = file.path;
}

// 2. Frozen pins: the fixture bytes are contract data.
const pins = {
  'assets/bubbles.svg': ['407', '1e24c66660da847fe2bfbd15d27c94ea02cd4df96e0e8d068d52e0e8bbac235d'],
  'assets/logo.svg': ['436', '28c235c843e29f9fd7d728987ff8a0b88bae03eb75e04030c4ac3949a240fd86'],
  'assets/styles.css': ['2507', '2e7b347bf0ae2f6fe24ff3528f6aa84d12f49062d60b00d9b617dfd81b8740d9'],
  'index.html': ['2155', '3d145e155c090c238c6d550ab715c3e66894faf4affb0a9ea7629bd17cc81860'],
  'services.html': ['1896', '7a815a12110090e645a2c14321c237bc258bbe2e367ae80dc49367a85104608c']
};
if (JSON.stringify(siteFiles.map((f) => f.path)) !== JSON.stringify(Object.keys(pins)))
  fail('fixture site/ file set drifted from the frozen pins — re-freeze deliberately');
for (const file of siteFiles) {
  const [bytes, sha256] = pins[file.path];
  if (String(file.bytes.byteLength) !== bytes) fail(file.path + ' byte length changed — re-freeze deliberately');
  if (createHash('sha256').update(file.bytes).digest('hex') !== sha256)
    fail(file.path + ' SHA-256 changed — re-freeze deliberately');
}
const screenshotPins = {
  'index.desktop.png': ['24948', '0cd1944fbd7c399a71230359def830a55b35d15c52643cf41253b13dc0a85ebd'],
  'index.mobile.png': ['12768', '2cfd374ea34021dd682cead62ef6926675db7fafe7dfd45f32fa087391e15d1f'],
  'services.desktop.png': ['24937', 'eb77bdc7b2c108c86ae89451c94c837aa2ea6f615c1d79cce3634ac53e6d1c69'],
  'services.mobile.png': ['12767', '47b2221c8556a368d7dc5d0d71dc828ae576ad41d6e2afd51819c708447bc408']
};
const screenshotFiles = {};
for (const name of Object.keys(screenshotPins)) {
  const bytes = fs.readFileSync(path.join(fixtureDir, 'screenshots', name));
  const [size, sha256] = screenshotPins[name];
  if (String(bytes.byteLength) !== size) fail('screenshots/' + name + ' byte length changed — re-freeze deliberately');
  if (createHash('sha256').update(bytes).digest('hex') !== sha256)
    fail('screenshots/' + name + ' SHA-256 changed — re-freeze deliberately');
  const [, page, viewport] = /^(.+)\.(mobile|desktop)\.png$/.exec(name);
  screenshotFiles[page + '.html|' + viewport] = bytes;
}

// 3. Fixture hygiene: fictional marker, .invalid emails, importable as-is
//    under the bundle §2 path rules (the L&O compatibility rehearsal).
const smoke = validateSiteSmoke(siteFiles);
if (!smoke.ok) fail('fixture site violates the QA smoke rules: ' + JSON.stringify(smoke.violations));
for (const file of siteFiles) {
  if (!isSitePath(file.path)) fail(file.path + ' is not an importable bundle §2 path');
  if (!/\.html?$/i.test(file.path)) continue;
  const html = file.bytes.toString('utf8');
  if (!html.includes('Fictional fixture')) fail(file.path + ' lost its fictional-fixture marker');
  for (const [, domain] of html.matchAll(/[^\s@]+@([a-z0-9.-]+)/gi)) {
    if (!/^(?:[a-z0-9.-]+\.)?example\.invalid$/i.test(domain))
      fail(file.path + ' contains a non-fixture email domain: ' + domain);
  }
}

// 4. ZIP rehearsal helpers: entries mirror a central directory record.
let rehearsals = 0;
const fileEntry = (name, extra = {}) => ({
  name, isDirectory: false, method: 8, flags: 0, versionNeeded: 20,
  uncompressedSize: 100, compressedSize: 60, unixMode: (0o100644 << 16), ...extra
});
const rejects = (label, entries, expected) => {
  const result = validateZipEntries(entries);
  const actual = [...new Set(result.violations.map((v) => v.code))].sort();
  if (result.ok || JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
    fail(label + ' — expected ' + JSON.stringify([...expected].sort()) + ', got ' + JSON.stringify(actual));
  rehearsals += 1;
};
const accepts = (label, entries) => {
  const result = validateZipEntries(entries);
  if (!result.ok) fail(label + ' — unexpected violations: ' + JSON.stringify(result.violations));
  rehearsals += 1;
};

const happyEntries = [
  { name: 'assets/', isDirectory: true, method: 8, flags: 0, versionNeeded: 20, uncompressedSize: 0, compressedSize: 0, unixMode: (0o040755 << 16) },
  fileEntry('index.html'), fileEntry('services.html'),
  fileEntry('assets/styles.css'), fileEntry('assets/logo.svg'), fileEntry('assets/bubbles.svg')
];
accepts('a well-formed archive of the fixture site', happyEntries);

rejects('path traversal entry', [fileEntry('index.html'), fileEntry('../evil.html')], ['zip_path_traversal']);
rejects('nested path traversal entry', [fileEntry('index.html'), fileEntry('a/../../evil.html')], ['zip_path_traversal']);
rejects('absolute entry name', [fileEntry('index.html'), fileEntry('/etc/passwd.html')], ['zip_absolute_path']);
rejects('backslash entry name', [fileEntry('index.html'), fileEntry('assets\\evil.html')], ['zip_backslash_path']);
rejects('empty entry name', [fileEntry('index.html'), fileEntry('')], ['zip_empty_name']);
rejects('case-insensitive duplicate entry', [fileEntry('index.html'), fileEntry('INDEX.HTML')], ['zip_duplicate_entry']);
rejects('symlink entry', [fileEntry('index.html'), fileEntry('assets/logo.svg', { unixMode: (0o120777 << 16) })], ['zip_entry_kind']);
rejects('device entry', [fileEntry('index.html'), fileEntry('assets/disk.svg', { unixMode: (0o060600 << 16) })], ['zip_entry_kind']);
rejects('encrypted entry', [fileEntry('index.html'), fileEntry('assets/styles.css', { flags: 1 })], ['zip_encrypted']);
rejects('unsupported method entry', [fileEntry('index.html'), fileEntry('assets/styles.css', { method: 93 })], ['zip_method']);
rejects('zip64 entry', [fileEntry('index.html'), fileEntry('assets/styles.css', { versionNeeded: 45 })], ['zip64']);
rejects('compression bomb entry', [fileEntry('index.html'), fileEntry('pad.png', { uncompressedSize: 2097152, compressedSize: 2048 })], ['zip_bomb_suspect']);
rejects('declared per-file limit', [fileEntry('index.html'), fileEntry('big.png', { uncompressedSize: MAX_FILE_BYTES + 1, compressedSize: MAX_FILE_BYTES + 1 })], ['file_bytes_limit']);
rejects('declared expanded limit', [
  fileEntry('index.html'),
  ...Array.from({ length: 5 }, (_, i) => fileEntry('pad' + i + '.png', { uncompressedSize: 1992304, compressedSize: 1992304 }))
], ['site_bytes_limit']);
rejects('file count limit', [
  fileEntry('index.html'),
  ...Array.from({ length: 129 }, (_, i) => fileEntry('f' + String(i).padStart(3, '0') + '.png', { uncompressedSize: 10, compressedSize: 10 }))
], ['file_count_limit']);
rejects('non-importable extension', [fileEntry('index.html'), fileEntry('archive.zip')], ['non_importable_path']);
rejects('non-importable device name', [fileEntry('index.html'), fileEntry('con.txt')], ['non_importable_path']);
rejects('non-importable directory segment', [
  { name: 'con/', isDirectory: true, method: 8, flags: 0, versionNeeded: 20, uncompressedSize: 0, compressedSize: 0, unixMode: (0o040755 << 16) }
], ['non_importable_path']);

// 4b. Extraction-phase rehearsals: the sandbox streams every entry under the
//     2 MiB per-file / 8 MiB total caps and records the actual inflated
//     count per file. Declared headers are claims these checks verify — a
//     forged small header over a huge stream sails through the metadata gate
//     above and must fail here.
const actualRejects = (label, entries, expected) => {
  const result = validateZipActualSizes(entries);
  const actual = [...new Set(result.violations.map((v) => v.code))].sort();
  if (result.ok || JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
    fail(label + ' — expected ' + JSON.stringify([...expected].sort()) + ', got ' + JSON.stringify(actual));
  rehearsals += 1;
};
const actualAccepts = (label, entries) => {
  const result = validateZipActualSizes(entries);
  if (!result.ok) fail(label + ' — unexpected violations: ' + JSON.stringify(result.violations));
  rehearsals += 1;
};

actualAccepts('honest counts that match every declared header', happyEntries.map((entry) => ({
  ...entry, actualUncompressedSize: entry.uncompressedSize
})));
actualRejects('forged small header over a huge real stream', [
  { ...fileEntry('index.html'), actualUncompressedSize: 100 },
  { ...fileEntry('pad.png'), actualUncompressedSize: 5 * 1024 * 1024 }
], ['zip_actual_size_mismatch', 'file_bytes_limit']);
actualRejects('a stream that terminates short of its declared size', [
  { ...fileEntry('index.html'), actualUncompressedSize: 100 },
  { ...fileEntry('assets/styles.css'), actualUncompressedSize: 60 }
], ['zip_actual_size_mismatch']);
actualRejects('a stream aborted at a cap with no recorded count', [
  { ...fileEntry('index.html'), actualUncompressedSize: 100 },
  fileEntry('pad.png')
], ['zip_actual_size_mismatch']);
actualRejects('actual counts that overflow the site total', Array.from({ length: 5 }, (_, i) => ({
  ...fileEntry('pad' + i + '.png', { uncompressedSize: MAX_FILE_BYTES, compressedSize: MAX_FILE_BYTES }),
  actualUncompressedSize: MAX_FILE_BYTES
})), ['site_bytes_limit']);

// 5. Smoke rejection rehearsals on synthetic sites: every page uses a
//    compliant baseline so the intended code is the only one that fires.
const page = (body) => `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n`
  + `<meta name="viewport" content="width=device-width, initial-scale=1">\n`
  + `<title>Fixture</title>\n</head>\n<body>\n<h1>Fixture page</h1>\n${body}\n</body>\n</html>`;
const home = (body) => [{ path: 'index.html', bytes: page(body) }];
const smokeRejects = (label, files, expected) => {
  const result = validateSiteSmoke(files);
  const actual = [...new Set(result.violations.map((v) => v.code))].sort();
  if (result.ok || JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
    fail(label + ' — expected ' + JSON.stringify([...expected].sort()) + ', got ' + JSON.stringify(actual));
  rehearsals += 1;
};
const smokeAccepts = (label, files) => {
  const result = validateSiteSmoke(files);
  if (!result.ok) fail(label + ' — unexpected violations: ' + JSON.stringify(result.violations));
  rehearsals += 1;
};

smokeAccepts('a minimal two-page site passes', [
  ...home('<p><a href="about.html">About</a></p>'),
  { path: 'about.html', bytes: page('<p><a href="index.html">Home</a></p>') }
]);
smokeRejects('orphan page nothing links to', [
  ...home('<p>Nothing links onward.</p>'),
  { path: 'about.html', bytes: page('<p><a href="index.html">Home</a></p>') }
], ['orphan_page']);
smokeRejects('same-page fragment without a target', home('<a href="#gone">Gone</a>'), ['broken_fragment']);
smokeAccepts('same-page fragment with a target passes', home('<main id="main"><a href="#main">Main</a></main>'));
smokeRejects('cross-page fragment without a target', [
  ...home('<p><a href="about.html#gone">About</a></p>'),
  { path: 'about.html', bytes: page('<p><a href="index.html">Home</a></p>') }
], ['broken_fragment']);
smokeAccepts('cross-page fragment with a target passes', [
  ...home('<p><a href="about.html#top">About</a></p>'),
  { path: 'about.html', bytes: page('<section id="top"><p><a href="index.html">Home</a></p></section>') }
]);
smokeRejects('link with no accessible text', home('<a href="about.html"></a>'), ['empty_link_text']);
smokeRejects('image without an alt attribute', home('<img src="pic.png" width="10" height="10">'), ['img_missing_alt']);
smokeAccepts('decorative empty alt passes', home('<img src="pic.png" alt="" width="10" height="10">'));
smokeRejects('unlabeled text input', home('<form><input type="text" id="q"></form>'), ['unlabeled_control']);
smokeAccepts('labeled text input passes', home('<form><label for="q">Search</label><input type="text" id="q"></form>'));
smokeAccepts('hidden input needs no label', home('<form><input type="hidden" id="token"></form>'));
smokeRejects('multiple h1 pages are rejected', home('<h1>Two</h1>'), ['multiple_h1']);
smokeRejects('skipped heading level', home('<h2>One</h2><h4>Skipped</h4>'), ['heading_skip']);
smokeRejects('zero h1 pages are rejected', [{
  path: 'index.html',
  bytes: '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '<title>Fixture</title>\n</head>\n<body>\n<h2>Only heading</h2>\n</body>\n</html>'
}], ['missing_h1']);
smokeRejects('missing viewport meta', [{
  path: 'index.html',
  bytes: '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Fixture</title>\n</head>\n<body>\n<h1>Fixture page</h1>\n</body>\n</html>'
}], ['missing_viewport_meta']);

// 6. Screenshot rules: the fixture PNGs pass for their own viewport; bad
//    bytes are rejected by signature, dimensions, and floor.
const indexMobile = screenshotFiles['index.html|mobile'];
for (const [key, bytes] of Object.entries(screenshotFiles)) {
  const [, viewport] = key.split('|');
  const rules = validateScreenshot(bytes, QA_VIEWPORTS[viewport]);
  if (!rules.ok) fail('fixture screenshot ' + key + ' violates the PNG rules: ' + JSON.stringify(rules.violations));
  rehearsals += 1;
}
// The same fixture PNGs as plain Uint8Arrays — what fetch/arrayBuffer() or
// a worker postMessage hands the validator — must validate identically:
// toString('latin1', start, end) is a Buffer-only method, so the rules can
// never lean on it to read the IHDR marker.
for (const [key, bytes] of Object.entries(screenshotFiles)) {
  const [, viewport] = key.split('|');
  const rules = validateScreenshot(new Uint8Array(bytes), QA_VIEWPORTS[viewport]);
  if (!rules.ok) fail('fixture screenshot ' + key + ' violates the PNG rules as a plain Uint8Array: ' + JSON.stringify(rules.violations));
  rehearsals += 1;
}
const shotRejects = (label, bytes, viewport, expected) => {
  const result = validateScreenshot(bytes, viewport);
  const actual = [...new Set(result.violations.map((v) => v.code))].sort();
  if (result.ok || JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
    fail(label + ' — expected ' + JSON.stringify([...expected].sort()) + ', got ' + JSON.stringify(actual));
  rehearsals += 1;
};
shotRejects('not a PNG', Buffer.from('<html>not a screenshot</html>'), QA_VIEWPORTS.mobile, ['screenshot_signature']);
shotRejects('viewport mismatch', indexMobile, QA_VIEWPORTS.desktop, ['screenshot_dimensions']);
const tiny = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'),
  (() => { const b = Buffer.alloc(13); b.writeUInt32BE(390, 0); b.writeUInt32BE(844, 4); b[8] = 8; b[9] = 2; return b; })(),
  Buffer.from([0, 0, 0, 0]), Buffer.from('IEND')
]);
shotRejects('under the non-blank floor', tiny, QA_VIEWPORTS.mobile, ['screenshot_size_floor']);

// 7. The frozen QA result envelope must validate against the fixture bytes,
//    and unfaithful reports must be refused.
const report = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'qa-report.json'), 'utf8'));
const pagePaths = siteFiles.filter((f) => /\.html?$/i.test(f.path)).map((f) => f.path).sort();
const envelopeContext = {
  pages: pagePaths,
  getScreenshot: (page, viewport) => screenshotFiles[page + '|' + viewport] ?? null,
  siteSmoke: smoke,
  zipSafety: validateZipEntries(happyEntries)
};
const reportVerdict = validateQaResult(report, envelopeContext);
if (!reportVerdict.ok) fail('fixture QA report is not a faithful envelope: ' + JSON.stringify(reportVerdict.violations));
rehearsals += 1;
const reportRejects = (label, mutate, expected) => {
  const copy = JSON.parse(JSON.stringify(report));
  const context = { ...envelopeContext, ...mutate.context };
  mutate.edit(copy);
  const result = validateQaResult(copy, context);
  const actual = [...new Set(result.violations.map((v) => v.code))].sort();
  if (result.ok || JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
    fail(label + ' — expected ' + JSON.stringify([...expected].sort()) + ', got ' + JSON.stringify(actual));
  rehearsals += 1;
};
const reportAccepts = (label, mutate) => {
  const copy = JSON.parse(JSON.stringify(report));
  const context = { ...envelopeContext, ...mutate.context };
  mutate.edit(copy);
  const result = validateQaResult(copy, context);
  if (!result.ok) fail(label + ' — unexpected violations: ' + JSON.stringify(result.violations));
  rehearsals += 1;
};

reportRejects('pass verdict carrying a violation', {
  edit: (r) => { r.violations.push({ code: 'orphan_page', path: 'x.html', detail: 'rehearsal' }); }
}, ['report_invalid']);
reportRejects('fail verdict without a violation', {
  edit: (r) => {
    r.verdict = 'fail';
    r.checks.find((c) => c.code === 'navigation').verdict = 'fail';
  }
}, ['report_invalid']);
reportRejects('unknown violation code', {
  edit: (r) => {
    r.verdict = 'fail';
    r.checks.find((c) => c.code === 'navigation').verdict = 'fail';
    r.violations.push({ code: 'made_up_code', path: 'x.html', detail: 'rehearsal' });
  }
}, ['report_invalid']);
reportRejects('missing screenshot entry', {
  edit: (r) => { r.screenshots = r.screenshots.filter((s) => !(s.page === 'services.html' && s.viewport === 'mobile')); }
}, ['screenshot_missing']);
reportRejects('duplicate screenshot entry', {
  edit: (r) => { r.screenshots.push(JSON.parse(JSON.stringify(r.screenshots[0]))); }
}, ['screenshot_duplicate']);
reportRejects('screenshot hash mismatch', {
  edit: (r) => { r.screenshots[0].sha256 = '0'.repeat(64); }
}, ['screenshot_hash_mismatch']);
reportRejects('unrecorded budget breach', {
  edit: (r) => { r.budget.wall_clock_ms = QA_BUDGET.wallClockMaxMs + 1; }
}, ['report_invalid']);
reportAccepts('a faithful failed result validates', {
  edit: (r) => {
    r.verdict = 'fail';
    r.checks.find((c) => c.code === 'navigation').verdict = 'fail';
    r.violations.push({ code: 'orphan_page', path: 'gallery.html', detail: 'rehearsal: not reachable from index.html' });
  }
});
reportAccepts('a recorded budget breach with fail verdict validates', {
  edit: (r) => {
    r.verdict = 'fail';
    r.budget.wall_clock_ms = QA_BUDGET.wallClockMaxMs + 1;
    r.checks.find((c) => c.code === 'zip_safety').verdict = 'fail';
    r.violations.push({ code: 'qa_budget_exceeded', path: '(site)', detail: 'rehearsal: wall clock over budget' });
  }
});
reportRejects('verdict disagrees with the smoke rules', {
  context: { siteSmoke: { ok: false, violations: [{ code: 'missing_viewport_meta', path: 'index.html', detail: 'rehearsal' }] } },
  edit: () => {}
}, ['report_invalid']);
reportRejects('screenshot for a page outside the site', {
  edit: (r) => { r.screenshots.push({ ...r.screenshots[0], page: 'ghost.html' }); }
}, ['report_invalid']);
reportRejects('screenshot for a viewport outside the frozen matrix', {
  edit: (r) => { r.screenshots.push({ ...r.screenshots[0], viewport: 'tablet' }); }
}, ['report_invalid']);
reportRejects('verdict disagrees with the archive rules', {
  context: { zipSafety: { ok: false, violations: [{ code: 'zip_actual_size_mismatch', path: 'pad.png', detail: 'rehearsal: forged header' }] } },
  edit: () => {}
}, ['report_invalid']);
reportAccepts('a faithful archive failure validates', {
  context: { zipSafety: { ok: false, violations: [{ code: 'zip_path_traversal', path: '../evil.html', detail: 'rehearsal' }] } },
  edit: (r) => {
    r.verdict = 'fail';
    r.checks.find((c) => c.code === 'zip_safety').verdict = 'fail';
    r.violations.push({ code: 'zip_path_traversal', path: '../evil.html', detail: 'rehearsal' });
  }
});

// 8. The vocabulary is closed: every code the rules can emit is listed.
const emitted = new Set();
const probe = (fn, ...args) => { for (const v of fn(...args).violations ?? []) emitted.add(v.code); };
probe(validateZipEntries, [fileEntry('../t.html'), fileEntry('/abs.html'), fileEntry('a\\b.html'), fileEntry(''),
  fileEntry('a.png', { flags: 1, method: 9, versionNeeded: 45, unixMode: (0o120777 << 16), uncompressedSize: MAX_FILE_BYTES + 1 })]);
probe(validateZipActualSizes, [
  { ...fileEntry('a.png'), actualUncompressedSize: 5 },
  fileEntry('b.png'),
  { ...fileEntry('c.png'), actualUncompressedSize: MAX_FILE_BYTES + 1 }
]);
probe(validateSiteSmoke, home('<a href="#gone"></a><img src="p.png"><input type="text"><h1>a</h1><h3>b</h3>'));
probe(validateSiteSmoke, []);
probe(validateScreenshot, Buffer.from('nope'), QA_VIEWPORTS.mobile);
probe(validateQaResult, {}, { pages: [], getScreenshot: () => null, siteSmoke: { violations: [] } });
for (const code of emitted) {
  if (!VIOLATION_CODES.includes(code)) fail('code ' + code + ' is emitted but missing from VIOLATION_CODES');
}
rehearsals += 1;

const totalBytes = siteFiles.reduce((sum, file) => sum + file.bytes.byteLength, 0);
console.log('PASS: site QA and ZIP safety — ' + siteFiles.length + ' fixture file(s), ' + totalBytes
  + ' bytes; smoke, archive and envelope rules green; ' + rehearsals + ' rejection rehearsal(s) green');
