import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXPORT_RULES_VERSION,
  MAX_FILE_BYTES,
  validateExport
} from '../src/export/portable-rules.mjs';

// Freezes the portable site export contract
// (docs/contracts/PORTABLE-SITE-EXPORT.md) against its fictional fixture,
// tests/fixtures/export/site/ — the fictional Maple Ridge Landscaping. The
// rules themselves live in src/export/portable-rules.mjs (pure, offline) so
// the generator-side validation and this check cannot drift apart. The check:
//   1. pins every fixture file's SHA-256 (fixture bytes are contract data),
//   2. validates the fixture against the full rule set,
//   3. rehearses the failure vocabulary on synthetic bad exports, so the
//      rejection rules are tested, not just trusted.
// A fixture change fails the pins until they are updated deliberately with
// the full diff in the pull request (AGENTS.md freeze policy; never re-freeze
// to make an unexplained failure green).
//
// This is an offline rehearsal on fictional bytes. A green run says nothing
// about a live preview origin, R2, a real business, or a live Launch & Own
// import; per-site evidence is the human G3 gate's job.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = path.join(root, 'tests', 'fixtures', 'export', 'site');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

if (EXPORT_RULES_VERSION !== 1) fail('portable-rules EXPORT_RULES_VERSION drifted from the contract revision');

// 1. Walk the fixture export. readdir order is platform-dependent (CI runs on
//    Linux); sort by path so the walk, the pin set, and the manifest-style
//    comparisons below are deterministic everywhere.
const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), relative));
    else found.push({ path: relative, bytes: fs.readFileSync(path.join(dir, entry.name)) });
  }
  return found;
};
const siteFiles = walk(siteDir).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
if (!siteFiles.length) fail('fixture site/ is empty');
let previous = '';
for (const file of siteFiles) {
  if (!(file.path > previous)) fail('fixture files must sort strictly ascending: ' + file.path);
  previous = file.path;
}

// 2. Frozen pins: the fixture bytes are contract data.
const pins = {
  'assets/leaf.svg': ['347', '4d9022e6cfde37a00b31edcd0f04e66711f48c2b2a1ad1e93cf8a0c1c5e1b537'],
  'assets/logo.svg': ['470', '01d0baf873ca3ac61534966d22913c51086ed52a38f4237a2706e5f1919a172c'],
  'assets/site.js': ['779', '4caf0a893287f1a25763b615acd741f762a372b4f8653d77915caac7afebd7ca'],
  'assets/styles.css': ['1626', '345bbad380563304859a834b36a12f561698256788fe6338b5fe618f2872b09c'],
  'index.html': ['2078', '44e27c7f84543960353cd5874101fbeb5f07fb5632634dfed40f11d3d42564ba'],
  'services.html': ['2386', 'e275b67613c8201d7a73a9cd551eaf29fd557c84bcc4b3c9783dee664f3fb95c']
};
const walked = siteFiles.map((file) => file.path);
if (JSON.stringify(walked) !== JSON.stringify(Object.keys(pins)))
  fail('fixture file set drifted from the frozen pins — re-freeze deliberately');
for (const file of siteFiles) {
  const [bytes, sha256] = pins[file.path];
  if (String(file.bytes.byteLength) !== bytes) fail(file.path + ' byte length changed — re-freeze deliberately');
  if (createHash('sha256').update(file.bytes).digest('hex') !== sha256)
    fail(file.path + ' SHA-256 changed — re-freeze deliberately');
}

// 3. The fixture must satisfy every portable-export rule, and the fixture's
//    own hygiene rules (fictional marker, .invalid emails) must hold.
const verdict = validateExport(siteFiles);
if (!verdict.ok) fail('fixture violates the portable site export contract: ' + JSON.stringify(verdict.violations));
for (const file of siteFiles) {
  if (!/\.html?$/i.test(file.path)) continue;
  const html = file.bytes.toString('utf8');
  if (!html.includes('Fictional fixture')) fail(file.path + ' lost its fictional-fixture marker');
  for (const [, domain] of html.matchAll(/[^\s@]+@([a-z0-9.-]+)/gi)) {
    if (!/^(?:[a-z0-9.-]+\.)?example\.invalid$/i.test(domain))
      fail(file.path + ' contains a non-fixture email domain: ' + domain);
  }
}

// 4. Rejection rehearsals: synthetic exports engineered so the intended
//    violation codes are the ONLY ones present.
let rehearsals = 0;
const filler = 'Fictional fixture content for the offline contract rehearsal. ';
const page = (body) => `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Fixture</title>\n</head>\n<body>\n${body}\n</body>\n</html>`;
const clean = page(`<p>${filler.repeat(4)}</p>`);
const home = (body) => [{ path: 'index.html', bytes: page(body) }];

const rejects = (label, files, expected) => {
  const result = validateExport(files);
  const actual = [...new Set(result.violations.map((v) => v.code))].sort();
  if (result.ok || JSON.stringify(actual) !== JSON.stringify([...expected].sort()))
    fail(label + ' — expected ' + JSON.stringify([...expected].sort()) + ', got ' + JSON.stringify(actual));
  rehearsals += 1;
};
const accepts = (label, files) => {
  const result = validateExport(files);
  if (!result.ok) fail(label + ' — unexpected violations: ' + JSON.stringify(result.violations));
  rehearsals += 1;
};

accepts('a minimal complete export passes', home(`<p>${filler.repeat(4)}</p>`));
accepts('mailto, tel and fragment-only references pass', home(
  '<a href="mailto:team@example.invalid">mail</a> <a href="tel:+15550001234">call</a> <a href="#top">top</a>'
  + `<p>${filler.repeat(4)}</p>`));

rejects('absolute script URL', home('<script src="https://cdn.example.net/lib.js"></script>'
  + `<p>${filler.repeat(4)}</p>`), ['absolute_reference']);
rejects('protocol-relative srcset candidate', [
  ...home('<img srcset="a.png 1x, //cdn.example.net/b.png 2x" alt="x">'
    + `<p>${filler.repeat(4)}</p>`),
  { path: 'a.png', bytes: 'x' }
], ['external_origin']);
rejects('root-relative stylesheet', home('<link rel="stylesheet" href="/styles.css">'
  + `<p>${filler.repeat(4)}</p>`), ['root_relative_reference']);
rejects('reference climbing above the export', [
  { path: 'index.html', bytes: clean },
  { path: 'a/index.html', bytes: page('<link rel="stylesheet" href="../../evil.css">'
    + `<p>${filler.repeat(4)}</p>`) }
], ['reference_escapes_export']);
rejects('reference to a missing file', home('<img src="gone.png" alt="x">'
  + `<p>${filler.repeat(4)}</p>`), ['missing_reference_target']);
rejects('data URI reference', home('<img src="data:image/png;base64,AAAA" alt="x">'
  + `<p>${filler.repeat(4)}</p>`), ['absolute_reference']);
rejects('javascript URL', home('<a href="javascript:void(0)">x</a>'
  + `<p>${filler.repeat(4)}</p>`), ['absolute_reference']);
rejects('meta refresh redirect', home('<meta http-equiv="refresh" content="0; url=https://elsewhere.example.net/">'
  + `<p>${filler.repeat(4)}</p>`), ['absolute_reference']);
rejects('JS-only SPA shell page', [
  { path: 'index.html', bytes: '<!doctype html>\n<html lang="en">\n<head><title>T</title></head>\n'
    + '<body><div id="root"></div><script src="app.js"></script></body>\n</html>' },
  { path: 'app.js', bytes: "'use strict';" }
], ['spa_shell_html']);
rejects('missing root entry point', [{ path: 'about.html', bytes: clean }], ['missing_entry_point']);
rejects('HTML baseline (doctype, lang, title)', [{ path: 'index.html', bytes:
  `<html><head></head><body><p>${filler.repeat(4)}</p></body></html>` }],
  ['missing_doctype', 'missing_lang', 'missing_title']);
rejects('hosting configuration files', [
  { path: 'index.html', bytes: clean },
  { path: 'wrangler.json', bytes: '{}' },
  { path: 'functions/worker.js', bytes: '' }
], ['hosting_config']);
rejects('unbuilt SPA markers', [
  { path: 'index.html', bytes: clean },
  { path: 'package.json', bytes: '{}' },
  { path: 'node_modules/left-pad.js', bytes: '' },
  { path: '_next/chunk.js', bytes: '' }
], ['unbuilt_spa_marker']);
rejects('secret-bearing file names', [
  { path: 'index.html', bytes: clean },
  { path: '.env', bytes: 'KEY=value' },
  { path: 'secrets.txt', bytes: '' }
], ['secret_file']);
rejects('secret-bearing file content', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'notes.txt', bytes: 'key AKIAABCDEFGHIJKLMNOP' },
  { path: 'app.js', bytes: 'var token = "supersecret123";' }
], ['secret_content']);
rejects('noindex robots meta', home('<meta name="robots" content="noindex, nofollow">'
  + `<p>${filler.repeat(4)}</p>`), ['preview_chrome']);
rejects('noarchive robots meta', home('<meta name="robots" content="index, noarchive">'
  + `<p>${filler.repeat(4)}</p>`), ['preview_chrome']);
rejects('sendBeacon anywhere in a delivered page', home(
  `<!-- navigator.sendBeacon('https://preview.example.net/pixel') -->` + `<p>${filler.repeat(4)}</p>`),
  ['preview_chrome']);
rejects('workspace_id in delivered HTML', home(
  `<p>${filler.repeat(4)} workspace_id=5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41</p>`),
  ['internal_identifier']);
rejects('lead_ref in a delivered text file', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'notes.txt', bytes: 'lead_ref: mi:maple-ridge:hastings' }
], ['internal_identifier']);
rejects('artifact_id in delivered JSON', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'data.json', bytes: '{"artifact_id": "0d8e6f00-0000-4000-8000-000000000000"}' }
], ['internal_identifier']);
rejects('network API in delivered JS', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'app.js', bytes: 'fetch("/x");' }
], ['js_network_api']);
rejects('bare module import in delivered JS', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'app.js', bytes: 'import "bootstrap";' }
], ['js_bare_import']);
rejects('require() in delivered JS', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'app.js', bytes: 'require("fs");' }
], ['js_commonjs_require']);
rejects('scheme literal in delivered JS', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'app.js', bytes: 'var u = "https://api.example.net/pixel";' }
], ['external_origin']);
rejects('network API in an inline event handler', home(
  '<button type="button" onclick="fetch(\'/x\')">go</button>' + `<p>${filler.repeat(4)}</p>`),
  ['js_network_api']);
rejects('bare module specifier in a dynamic import', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'app.js', bytes: "import('bootstrap');" }
], ['js_bare_import']);
accepts('relative dynamic import', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'app.js', bytes: "import('./mod.js');" }
]);
rejects('script inside delivered SVG', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'art.svg', bytes: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' }
], ['svg_script']);
rejects('event handler inside delivered SVG', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'art.svg', bytes: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>' }
], ['svg_event_handler']);
rejects('external reference inside delivered SVG', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'art.svg', bytes: '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example.net/x#y"/></svg>' }
], ['absolute_reference']);
rejects('external CSS @import', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'styles.css', bytes: '@import url("https://fonts.example.net/one.css");' }
], ['absolute_reference']);
rejects('CSS url() to a missing file', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'styles.css', bytes: '.a { background: url("nope.svg"); }' }
], ['missing_reference_target']);
rejects('root-relative CSS url()', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'styles.css', bytes: '.a { background: url("/x.png"); }' }
], ['root_relative_reference']);
rejects('external @import inside an inline <style> block', home(
  '<style>@import url("https://cdn.example.net/one.css");</style>' + `<p>${filler.repeat(4)}</p>`),
  ['absolute_reference']);
rejects('external url() in a style attribute (CSS tracking pixel)', home(
  `<div style="background:url(https://track.example.net/p.png)">${filler.repeat(4)}</div>`),
  ['absolute_reference']);
rejects('inline style url() to a missing file', home(
  `<div style="background:url('gone.png')">${filler.repeat(4)}</div>`),
  ['missing_reference_target']);
accepts('inline CSS references resolve against the page directory', [
  ...home('<style>body{background:url("a/leaf.png")}</style>'
    + `<p style="background:url(a/leaf.png)">${filler.repeat(4)}</p>`),
  { path: 'a/leaf.png', bytes: 'x' }
]);
rejects('external <object data>', home(
  '<object data="https://x.example.net/app.swf"></object>' + `<p>${filler.repeat(4)}</p>`),
  ['absolute_reference']);
rejects('appcache manifest attribute', [{ path: 'index.html', bytes:
  '<!doctype html>\n<html lang="en" manifest="https://cdn.example.net/app.manifest">\n'
  + '<head>\n<meta charset="utf-8">\n<title>Fixture</title>\n</head>\n'
  + `<body>\n<p>${filler.repeat(4)}</p>\n</body>\n</html>` }], ['absolute_reference']);
rejects('hyperlink ping tracking URLs', home(
  '<a href="index.html" ping="https://t1.example.net/a https://t2.example.net/b">x</a>'
  + `<p>${filler.repeat(4)}</p>`), ['absolute_reference']);
rejects('case-insensitive duplicate paths', [
  { path: 'index.html', bytes: clean },
  { path: 'A.html', bytes: clean },
  { path: 'a.html', bytes: clean }
], ['duplicate_path']);
rejects('per-file size limit', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  { path: 'big.png', bytes: new Uint8Array(MAX_FILE_BYTES + 1) }
], ['file_bytes_limit']);
rejects('expanded-size limit', [
  ...home(`<p>${filler.repeat(4)}</p>`),
  ...Array.from({ length: 5 }, () => ({ path: 'pad.png', bytes: new Uint8Array(1992304) }))
    .map((file, index) => ({ ...file, path: 'pad' + index + '.png' }))
], ['site_bytes_limit']);
rejects('file count limit', [
  { path: 'index.html', bytes: clean },
  ...Array.from({ length: 129 }, (_, index) => ({
    path: 'f' + String(index).padStart(3, '0') + '.png', bytes: 'x'
  }))
], ['file_count_limit']);
rejects('non-UTF-8 HTML', [{ path: 'index.html', bytes: new Uint8Array([0xef, 0xbb, 0xbf, 0xff]) }],
  ['non_utf8_text']);
rejects('empty root entry point', [{ path: 'index.html', bytes: '' }],
  ['empty_entry_point', 'missing_doctype', 'missing_lang', 'missing_title', 'spa_shell_html']);
rejects('DOS device name path', [
  { path: 'index.html', bytes: clean },
  { path: 'con.txt', bytes: 'x' }
], ['non_importable_path']);

const totalBytes = siteFiles.reduce((sum, file) => sum + file.bytes.byteLength, 0);
console.log('PASS: portable site export — ' + siteFiles.length + ' fixture file(s), ' + totalBytes
  + ' bytes; fixture satisfies the contract; ' + rehearsals + ' rejection rehearsal(s) green');
