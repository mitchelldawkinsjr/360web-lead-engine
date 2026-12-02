import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPack, renderSite, RenderError } from '../src/render/render.mjs';
import { validateBrief } from '../src/render/brief.mjs';

// Freezes the proposed site templates and renderer contract
// (docs/contracts/SITE-TEMPLATES-AND-RENDERER.md) against the real template
// packs in templates/sites/ and the fictional brief fixtures in
// tests/fixtures/templates/. The deterministic renderer (src/render/) is
// implemented; this check freezes both sides:
//
// - §2–§4 on the inputs: pack manifest and file-set rules, slot grammar
//   discipline, import-safe paths, the script-free/external-free/claim-free
//   content rules, the accessibility smoke, brief shape (including
//   omit-unknowns and the at-least-one-contact rule), fixture-fictional data
//   rules, and the fail-closed rejection of a brief carrying a fake review —
//   brief validation itself runs from src/render/brief.mjs, the exact rule
//   set the renderer enforces, so the check and the renderer cannot drift.
// - §5–§7 on real output: all three briefs render through renderSite with
//   byte-identical repeat renders, copy resolved through the operator,
//   template-default and adapter paths with provenance recorded, omit-
//   unknowns and HTML escaping proven end-to-end, tel: hrefs
//   digit-normalized, the adapter port failing closed on slot_unknown,
//   brief_invalid and budget_exceeded, the rejected brief producing no
//   output, and the rendered-output QA smoke re-run on every page.
//
// Import-safety rules mirror Launch & Own's shipped importer, exactly as
// tests/handoff-check.mjs mirrors them: keep in sync by contract review,
// not by drift. Expected shapes are frozen in the fixtures; after a
// deliberate, reviewed contract change, re-freeze and include the full diff
// in the pull request.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packsDir = path.join(root, 'templates', 'sites');
const fixturesDir = path.join(root, 'tests', 'fixtures', 'templates');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

let assertions = 0;
const ok = (condition, message) => {
  if (!condition) fail(message);
  assertions += 1;
};

// --- Launch & Own import rules (mirror of handoff-check.mjs) -------------
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SITE_BYTES = 8 * 1024 * 1024;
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

// --- Contract rule data (mirror of §2–§4; sync by contract review) -------
const requiredInitialPacks = ['landscaping', 'cleaning', 'auto-detailing'];
// §4: fail-closed vocabulary — no fake reviews, ratings, credentials, claims.
const forbiddenText = /\b(review|testimonial|award|certif|licen[cs]|insur|bond|guarantee|accredit|rating|five-star|5-star)\w*/i;
const slotName = /^[a-z][a-z0-9_]*$/;
// §4 brief rules live in src/render/brief.mjs, imported above. These two are
// the fixture-only data rules (fictional numbers and domains) that stay here
// because production validation owns real-data checks.
const fixturePhone = /^\(\d{3}\) 555-01\d\d$/;
// Same subdomain-tolerant rule the claim-bundle fixture enforces on HTML emails.
const fixtureEmailDomain = /^(?:[a-z0-9-]+\.)*example\.invalid$/i;
const tokenPattern = /\{\{\s*([^{}]*?)\s*\}\}/g;

const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), relative));
    else found.push({ path: relative, bytes: fs.readFileSync(path.join(dir, entry.name)) });
  }
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
};

// --- §2–§3: one template pack ---------------------------------------------
const validatePack = (packName) => {
  const packDir = path.join(packsDir, packName);
  const files = walk(packDir);
  if (!files.length) fail(packName + ': pack directory is empty');

  // Import-safe paths and pack-level limits on every pack file.
  if (files.length > MAX_SITE_FILES) fail(packName + ': exceeds ' + MAX_SITE_FILES + ' files');
  let totalBytes = 0;
  const seen = new Set();
  for (const file of files) {
    if (!isSitePath(file.path)) fail(packName + '/' + file.path + ' is not an importable site path');
    const identity = file.path.toLowerCase();
    if (seen.has(identity)) fail(packName + ': duplicate (case-insensitive) path: ' + file.path);
    seen.add(identity);
    if (file.bytes.byteLength > MAX_FILE_BYTES) fail(packName + '/' + file.path + ' exceeds 2 MiB');
    totalBytes += file.bytes.byteLength;
    try { new TextDecoder('utf-8', { fatal: true }).decode(file.bytes); }
    catch { fail(packName + '/' + file.path + ' is not UTF-8'); }
  }
  if (totalBytes > MAX_SITE_BYTES) fail(packName + ': exceeds 8 MiB expanded');

  // Manifest: shape, and `files` equals the rendered file set exactly.
  // template.json itself is pack metadata — like the bundle manifest it never
  // travels inside the delivered site, so it must not be listed in `files`.
  const manifestPath = path.join(packDir, 'template.json');
  if (!fs.existsSync(manifestPath)) fail(packName + ': missing template.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  ok(manifest.schema_version === 1, packName + ': manifest.schema_version must be 1');
  ok(manifest.kind === 'site-template', packName + ': manifest.kind must be site-template');
  ok(manifest.template_id === packName, packName + ': manifest.template_id must equal the directory name');
  ok(typeof manifest.name === 'string' && manifest.name.trim().length > 0, packName + ': manifest.name must be a non-empty string');
  ok(typeof manifest.description === 'string' && manifest.description.trim().length > 0, packName + ': manifest.description must be a non-empty string');
  ok(/^\d+\.\d+\.\d+$/.test(manifest.version ?? ''), packName + ': manifest.version must be x.y.z');
  ok(manifest.entry_point === 'index.html', packName + ': manifest.entry_point must be index.html');

  const renderedFiles = files.map((f) => f.path).filter((p) => p !== 'template.json');
  ok(JSON.stringify(manifest.files ?? []) === JSON.stringify(renderedFiles),
    packName + ': manifest.files must equal the pack file set minus template.json, sorted');
  ok((manifest.files ?? []).includes('index.html'), packName + ': manifest.files must include index.html');

  // Slots: declared, disjoint, item fields non-colliding.
  const slots = manifest.slots ?? {};
  for (const key of ['copy', 'facts_required', 'facts_optional', 'repeat']) {
    ok(slots[key] !== undefined, packName + ': manifest.slots.' + key + ' must be declared');
  }
  const copySlots = slots.copy;
  const requiredFacts = slots.facts_required;
  const optionalFacts = slots.facts_optional;
  const repeatSlots = slots.repeat;
  ok(Array.isArray(copySlots) && copySlots.length > 0 && copySlots.every((s) => slotName.test(s)),
    packName + ': slots.copy must be a non-empty list of slot names');
  ok(Array.isArray(requiredFacts) && requiredFacts.every((s) => slotName.test(s)),
    packName + ': slots.facts_required must be a list of slot names');
  ok(Array.isArray(optionalFacts) && optionalFacts.every((s) => slotName.test(s)),
    packName + ': slots.facts_optional must be a list of slot names');
  const overlap = (a, b) => a.filter((x) => b.includes(x));
  ok(overlap(copySlots, requiredFacts).length === 0 && overlap(copySlots, optionalFacts).length === 0
    && overlap(requiredFacts, optionalFacts).length === 0, packName + ': slot categories must be disjoint');
  ok(typeof repeatSlots === 'object' && repeatSlots !== null && !Array.isArray(repeatSlots),
    packName + ': slots.repeat must be an object');
  for (const [repeatSlot, rule] of Object.entries(repeatSlots)) {
    ok(slotName.test(repeatSlot), packName + ': repeat slot name invalid: ' + repeatSlot);
    ok(Array.isArray(rule.item_fields) && rule.item_fields.length > 0
      && rule.item_fields.every((f) => slotName.test(f)), packName + ': repeat.' + repeatSlot + '.item_fields must be non-empty slot names');
    ok(typeof rule.required === 'boolean', packName + ': repeat.' + repeatSlot + '.required must be boolean');
    ok(!copySlots.includes(repeatSlot) && !requiredFacts.includes(repeatSlot) && !optionalFacts.includes(repeatSlot),
      packName + ': repeat slot ' + repeatSlot + ' must not collide with copy or fact slots');
    ok(overlap(rule.item_fields, [...copySlots, ...requiredFacts, ...optionalFacts]).length === 0,
      packName + ': repeat.' + repeatSlot + ' item fields must not collide with fact or copy slots');
  }

  // Copy defaults: declared copy slots only; values may reference fact slots only.
  const copyDefaults = manifest.copy_defaults ?? {};
  ok(Object.keys(copyDefaults).every((k) => copySlots.includes(k)),
    packName + ': copy_defaults keys must be declared copy slots');
  for (const [slot, value] of Object.entries(copyDefaults)) {
    ok(typeof value === 'string' && value.trim().length > 0, packName + ': copy_defaults.' + slot + ' must be a non-empty string');
    for (const [, raw] of value.matchAll(tokenPattern)) {
      ok(requiredFacts.includes(raw) || optionalFacts.includes(raw),
        packName + ': copy_defaults.' + slot + ' references non-fact slot {{' + raw + '}}');
    }
  }
  ok(copySlots.every((slot) => typeof copyDefaults[slot] === 'string' && copyDefaults[slot].length > 0),
    packName + ': every copy slot needs a deterministic default');

  // Assets: v1 packs ship none; a future asset must carry provenance (§2.2).
  ok(Array.isArray(manifest.assets), packName + ': manifest.assets must be an array');
  for (const asset of manifest.assets) {
    ok(typeof asset.path === 'string' && isSitePath(asset.path), packName + ': asset path not importable');
    ok(typeof asset.license === 'string' && asset.license.trim().length > 0, packName + ': asset missing license');
    ok(typeof asset.source === 'string' && asset.source.trim().length > 0, packName + ': asset missing source');
    ok(typeof asset.source_url === 'string' && asset.source_url.trim().length > 0, packName + ': asset missing source_url');
    ok(files.some((f) => f.path === 'assets/' + asset.path), packName + ': declared asset file missing from the pack');
  }
  for (const file of files) {
    if (file.path.startsWith('assets/') && !manifest.assets.some((a) => 'assets/' + a.path === file.path))
      fail(packName + ': asset file ' + file.path + ' is not declared in manifest.assets');
  }

  // Grammar and content rules on the rendered file set.
  const entry = files.find((f) => f.path === 'index.html');
  ok(!!entry && entry.bytes.toString('utf8').trim().length > 0, packName + ': index.html missing or empty');
  const fileByName = new Map(files.map((f) => [f.path, f]));
  for (const listed of manifest.files) {
    const file = fileByName.get(listed);
    if (!file) fail(packName + ': manifest.files lists missing file: ' + listed);
    validatePackFile(packName, listed, file.bytes.toString('utf8'), {
      copySlots, requiredFacts, optionalFacts, repeatSlots
    });
  }

  // Accessibility smoke on the entry page (§7).
  const html = entry.bytes.toString('utf8');
  ok(/<html[^>]*\blang="[^"]+"/i.test(html), packName + ': <html> needs a lang attribute');
  ok(/<meta\s+charset="utf-8"/i.test(html), packName + ': needs <meta charset="utf-8">');
  ok(/<meta\s+name="viewport"/i.test(html), packName + ': needs a viewport meta');
  ok(/<title>[^<]*\{\{[^}]+\}\}[^<]*<\/title>/i.test(html) || /<title>[^<]+<\/title>/i.test(html),
    packName + ': needs a non-empty <title>');
  ok((html.match(/<h1[\s>]/gi) ?? []).length === 1, packName + ': exactly one <h1> required');
  ok(/<a[^>]+href="#main"/i.test(html) && /<(?:main[^>]*\bid="main"|[^>]*\bid="main"[^>]*>)/i.test(html),
    packName + ': needs a skip link targeting id="main"');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id));
  for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g)) {
    ok(ids.has(anchor), packName + ': internal link #' + anchor + ' has no matching id');
  }
  return { manifest, slots, renderedFiles };
};

// §2 content rules + §3 grammar discipline for one pack file.
const validatePackFile = (packName, filePath, text, slotInfo) => {
  const { copySlots, requiredFacts, optionalFacts, repeatSlots } = slotInfo;
  const isHtml = /\.html?$/i.test(filePath);

  // v1 packs: HTML and CSS only — no scripts, forms, inputs, iframes, images.
  for (const banned of ['<script', '<iframe', '<form', '<input', '<img']) {
    ok(!text.toLowerCase().includes(banned), packName + '/' + filePath + ' must not contain ' + banned + ' (§2 v1 rule)');
  }
  ok(!/\son[a-z]+\s*=/i.test(text), packName + '/' + filePath + ' must not contain inline event handlers');
  // No external references of any kind; the bundle must work offline.
  ok(!/https?:\/\//i.test(text), packName + '/' + filePath + ' must not reference http(s) URLs');
  ok(!/["'(]\/\//.test(text), packName + '/' + filePath + ' must not use protocol-relative URLs');
  ok(!/@import/i.test(text), packName + '/' + filePath + ' must not use @import');
  ok(!/url\(/i.test(text), packName + '/' + filePath + ' must not use url() loads');
  // §4 vocabulary ban and the no-copyright-year determinism rule (§5).
  ok(!forbiddenText.test(text), packName + '/' + filePath + ' contains forbidden claim vocabulary (§4)');
  ok(!/©\s*\d/.test(text), packName + '/' + filePath + ' embeds a copyright year (§5 no-year rule)');

  // §3 grammar: classify every token and enforce block discipline.
  const repeatSlotsSet = new Set(Object.keys(repeatSlots));
  const itemFieldOwner = new Map();
  for (const [slot, rule] of Object.entries(repeatSlots))
    for (const field of rule.item_fields) itemFieldOwner.set(field, slot);

  const stack = [];
  for (const [, raw] of text.matchAll(tokenPattern)) {
    let conditional = null, each = null, close = null, name = null;
    if (/^#each ([a-z][a-z0-9_]*)$/.test(raw)) each = raw.slice(6);
    else if (raw === '/each') close = { type: 'each' };
    else if (/^#[a-z][a-z0-9_]*$/.test(raw)) conditional = raw.slice(1);
    else if (/^\/[a-z][a-z0-9_]*$/.test(raw)) close = { type: 'cond', name: raw.slice(1) };
    else if (/^[a-z][a-z0-9_]*$/.test(raw)) name = raw;
    else fail(packName + '/' + filePath + ': unknown grammar token {{' + raw + '}}');

    if (name !== null) {
      const top = stack[stack.length - 1];
      if (copySlots.includes(name) || requiredFacts.includes(name)) continue;
      if (optionalFacts.includes(name)) {
        ok(top && top.type === 'cond' && top.slot === name,
          packName + '/' + filePath + ': optional slot {{' + name + '}} may appear only inside its own conditional');
        continue;
      }
      if (repeatSlotsSet.has(name))
        fail(packName + '/' + filePath + ': repeat slot {{' + name + '}} used bare (§3)');
      if (itemFieldOwner.has(name)) {
        ok(top && top.type === 'each' && top.slot === itemFieldOwner.get(name),
          packName + '/' + filePath + ': item field {{' + name + '}} appears outside its repeat block');
        continue;
      }
      fail(packName + '/' + filePath + ': undeclared slot {{' + name + '}}');
    }
    if (conditional !== null) {
      ok(optionalFacts.includes(conditional) || repeatSlotsSet.has(conditional),
        packName + '/' + filePath + ': conditional {{' + '#' + conditional + '}} must target an optional fact or a repeat slot');
      stack.push({ type: 'cond', slot: conditional });
    }
    if (each !== null) {
      ok(repeatSlotsSet.has(each), packName + '/' + filePath + ': repeat block on undeclared slot ' + each);
      const top = stack[stack.length - 1];
      ok(stack.length === 0 || (stack.length === 1 && top.type === 'cond' && top.slot === each),
        packName + '/' + filePath + ': repeat block on ' + each + ' nests deeper than the §3 pattern allows');
      stack.push({ type: 'each', slot: each });
    }
    if (close !== null) {
      const top = stack[stack.length - 1];
      if (close.type === 'each') {
        ok(top && top.type === 'each', packName + '/' + filePath + ': {{/each}} without an open repeat block');
      } else if (!top) {
        fail(packName + '/' + filePath + ': {{/' + close.name + '}} closes a block that was never opened');
      } else {
        ok(top.type === 'cond' && top.slot === close.name,
          packName + '/' + filePath + ': conditional close mismatch, expected {{/' + top.slot + '}}');
      }
      stack.pop();
    }
  }
  ok(stack.length === 0, packName + '/' + filePath + ': unclosed block {{' + stack[0]?.slot + '}}');
};

// --- §4: one business brief ------------------------------------------------
// Brief validation runs from src/render/brief.mjs — the exact rule set the
// renderer enforces, so the frozen fixtures prove the renderer's own checks.
// On top of it, fixture briefs must carry fictional contact data.
const fixtureViolations = (brief) => {
  const violations = [];
  const phone = typeof brief.facts?.phone === 'string' ? brief.facts.phone : '';
  if (phone.trim().length > 0 && !fixturePhone.test(phone))
    violations.push('fixture phone must be a (NNN) 555-01XX fictional number');
  const email = typeof brief.facts?.email === 'string' ? brief.facts.email : '';
  if (email.trim().length > 0 && !fixtureEmailDomain.test(String(email).split('@')[1] ?? ''))
    violations.push('fixture email must be an @example.invalid address');
  return violations;
};

// --- Run: packs ------------------------------------------------------------
const packNames = fs.readdirSync(packsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
for (const required of requiredInitialPacks)
  ok(packNames.includes(required), 'missing initial template pack: ' + required);

const packs = {};
for (const packName of packNames) packs[packName] = validatePack(packName);

// --- Run: brief fixtures ---------------------------------------------------
const briefs = fs.readdirSync(fixturesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
for (const packName of packNames)
  ok(briefs.includes(packName), 'missing brief fixture directory: tests/fixtures/templates/' + packName);

let briefCount = 0;
for (const dirName of briefs) {
  for (const file of fs.readdirSync(path.join(fixturesDir, dirName))) {
    if (!file.endsWith('.json')) continue;
    const briefPath = path.join(fixturesDir, dirName, file);
    const brief = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
    const violations = [...validateBrief(brief, packs), ...fixtureViolations(brief)];
    if (file === 'brief.json') {
      ok(violations.length === 0,
        'positive brief ' + dirName + '/' + file + ' violates the contract:\n  - ' + violations.join('\n  - '));
      briefCount += 1;
    } else if (file.startsWith('brief-rejected-')) {
      // A frozen negative fixture: refused fail-closed for exactly its designed
      // reason (the fake review object, including its nested star rating), and
      // valid once that reason is removed.
      ok(violations.length === 3 && violations[0] === 'forbidden field: facts.reviews'
        && violations[1] === 'forbidden field: facts.reviews.stars'
        && violations[2] === 'unknown fact key: facts.reviews',
        dirName + '/' + file + ' must be refused for exactly its fake review field, got:\n  - ' + violations.join('\n  - '));
      const repaired = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
      delete repaired.facts.reviews;
      ok([...validateBrief(repaired, packs), ...fixtureViolations(repaired)].length === 0,
        dirName + '/' + file + ' must be a valid brief once the review field is removed');
    } else {
      fail('unexpected fixture file name: ' + dirName + '/' + file);
    }
  }
}
ok(briefCount === requiredInitialPacks.length,
  'expected one positive brief per initial pack, found ' + briefCount);

// --- §5–§7: render through the real renderer (src/render/) ---------------
// The three positive briefs exercise all three copy sources: landscaping
// carries operator copy, cleaning carries no copy block (the deterministic
// template-default path), and auto-detailing carries model-labeled copy.
const expectedCopySource = {
  landscaping: 'operator',
  cleaning: 'template-default',
  'auto-detailing': 'model:fixture-mock/1'
};
const rendered = {};
const renderedHtml = (output) => output.files.find((f) => f.path === 'index.html').text;

// §7 rendered-output QA smoke — the same rules the pack checks enforce, run
// on what the renderer actually emits (a conditional section removes its
// anchor's target too, so internal hrefs resolve against this render's ids).
const smokeRenderedPage = (label, html) => {
  ok(!html.includes('{{'), label + ': rendered page keeps unresolved slot tokens');
  ok(!forbiddenText.test(html), label + ': rendered page contains forbidden claim vocabulary (§4)');
  ok(!/©\s*\d/.test(html), label + ': rendered page embeds a copyright year (§5 no-year rule)');
  for (const banned of ['<script', '<iframe', '<form', '<input', '<img'])
    ok(!html.toLowerCase().includes(banned), label + ': rendered page must not contain ' + banned + ' (§2 v1 rule)');
  ok(!/\son[a-z]+\s*=/i.test(html), label + ': rendered page must not contain inline event handlers');
  ok(!/https?:\/\//i.test(html) && !/["'(]\/\//.test(html) && !/@import/i.test(html) && !/url\(/i.test(html),
    label + ': rendered page must not reference anything external');
  ok(/<html[^>]*\blang="[^"]+"/i.test(html) && /<meta\s+charset="utf-8"/i.test(html)
    && /<meta\s+name="viewport"/i.test(html), label + ': rendered page fails the lang/charset/viewport smoke');
  ok(/<title>[^<]+<\/title>/i.test(html), label + ': rendered page needs a non-empty <title>');
  ok((html.match(/<h1[\s>]/gi) ?? []).length === 1, label + ': exactly one <h1> in the rendered page');
  ok(/<a[^>]+href="#main"/i.test(html) && /\bid="main"/.test(html), label + ': rendered page needs its skip link target');
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id));
  for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g))
    ok(ids.has(anchor), label + ': rendered internal link #' + anchor + ' has no matching id in this render');
};

for (const packName of requiredInitialPacks) {
  const briefPath = path.join(fixturesDir, packName, 'brief.json');
  const brief = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
  const pack = loadPack(path.join(packsDir, packName));
  const output = renderSite(pack, brief);
  rendered[packName] = { pack, brief, output };

  // §5.2: output = pack files — nothing added, removed, renamed or reordered.
  ok(JSON.stringify(output.files.map((f) => f.path)) === JSON.stringify(pack.files.map((f) => f.path)),
    packName + ': rendered file set must equal the pack files exactly');
  ok(output.files.every((f) => isSitePath(f.path) && Buffer.byteLength(f.text, 'utf8') <= MAX_FILE_BYTES),
    packName + ': rendered files must stay importable site paths under the file limit');

  // §5.7 provenance.
  ok(output.provenance.template_id === packName
    && output.provenance.template_version === packs[packName].manifest.version,
    packName + ': provenance must record the template id and pack version');
  ok(output.provenance.copy_source === expectedCopySource[packName],
    packName + ': copy_source must record the ' + expectedCopySource[packName] + ' path');
  ok(output.provenance.adapter === undefined,
    packName + ': provenance records adapter data only when an adapter produced the copy');

  // §5.1 determinism: same pack + brief ⇒ byte-identical output.
  ok(JSON.stringify(renderSite(pack, brief)) === JSON.stringify(output),
    packName + ': repeat render must be byte-identical');

  // Token-free files pass through unchanged.
  ok(output.files.find((f) => f.path === 'styles.css').text === pack.files.find((f) => f.path === 'styles.css').text,
    packName + ': styles.css must render byte-identical (no tokens)');

  smokeRenderedPage(packName, renderedHtml(output));
}

// Frozen render expectations per fixture (§3/§5/§6).
{
  const landscaping = renderedHtml(rendered.landscaping.output);
  ok(landscaping.includes('<h1>Reliable lawn and landscape care in Hastings</h1>'),
    'landscaping: operator copy must reach the headline');
  ok(landscaping.includes('tel:2695550142') && !landscaping.includes('tel:('),
    'landscaping: tel: hrefs must be digit-normalized (§5.6)');
  ok(landscaping.includes('mailto:info@meadowline.example.invalid'),
    'landscaping: mailto: href must carry the brief email verbatim');
  ok(landscaping.includes('Proudly working in Hastings, Middleville, and Nashville'),
    'landscaping: the service_area conditional must render when the fact is present');
  ok(!landscaping.includes('class="since"'),
    'landscaping: no year_established ⇒ no since line (omit, never guess)');

  const cleaning = renderedHtml(rendered.cleaning.output);
  ok(cleaning.includes('<h1>Dependable cleaning services in Grand Rapids, Michigan</h1>'),
    'cleaning: the deterministic copy_default headline must render with facts substituted');
  ok(cleaning.includes('Freshpoint Cleaning Services is a cleaning service based in Grand Rapids, Michigan.'),
    'cleaning: the copy_default about must render with facts substituted');
  ok(cleaning.includes('tel:6165550187') && !cleaning.includes('tel:('),
    'cleaning: tel: hrefs must be digit-normalized (§5.6)');
  ok(!cleaning.includes('class="hero-area"') && !cleaning.includes('class="since"'),
    'cleaning: service_area and year_established omitted ⇒ their blocks omitted');

  const detailing = renderedHtml(rendered['auto-detailing'].output);
  ok(detailing.includes('<h1>Careful, thorough auto detailing in Kentwood</h1>'),
    'auto-detailing: model-labeled brief copy must reach the headline');
  ok(!detailing.includes('tel:'),
    'auto-detailing: email-only brief ⇒ no tel: href anywhere');
  ok(detailing.includes('mailto:bookings@glossworks.example.invalid'),
    'auto-detailing: mailto: href must carry the brief email verbatim');
  ok(detailing.includes('Detailing in Kentwood since 2021.'),
    'auto-detailing: the year_established conditional must render when the fact is present');
}

// §3 omit, never guess: unknown hours disappear entirely — the section, its
// table, and any anchor's target — and the rest of the page is untouched.
{
  const noHours = JSON.parse(JSON.stringify(rendered.cleaning.brief));
  delete noHours.facts.hours;
  const html = renderedHtml(renderSite(rendered.cleaning.pack, noHours));
  ok(!html.includes('hours-table') && !html.includes('Open hours') && !html.includes('<h2>Hours</h2>'),
    'cleaning (no hours): the hours block must be omitted entirely');
  smokeRenderedPage('cleaning (no hours)', html);
}

// §3 escape everything: brief facts and brief copy are untrusted, so every
// substituted value lands HTML-escaped — display text keeps its readable
// form while href values stay scheme-safe.
{
  const marked = JSON.parse(JSON.stringify(rendered.landscaping.brief));
  marked.facts.services[0].name = 'Mow & edge <front yards>';
  marked.copy.about = 'We answer "questions" & handle <details>.';
  const html = renderedHtml(renderSite(rendered.landscaping.pack, marked));
  ok(html.includes('Mow &amp; edge &lt;front yards&gt;') && !html.includes('Mow & edge'),
    'landscaping (marked): fact values must be HTML-escaped');
  ok(html.includes('We answer &quot;questions&quot; &amp; handle &lt;details&gt;.') && !html.includes('<details>'),
    'landscaping (marked): brief copy must be HTML-escaped');
  ok(html.includes('Call (269) 555-0142') && html.includes('tel:2695550142'),
    'landscaping (marked): the display phone keeps its readable form while tel: stays digit-normalized');
}

// §5.6 fail-closed: a phone that cannot form a tel: href fails the render
// rather than emitting an empty link.
{
  const broken = JSON.parse(JSON.stringify(rendered.landscaping.brief));
  broken.facts.phone = 'call us';
  let error = null;
  try { renderSite(rendered.landscaping.pack, broken); }
  catch (caught) { error = caught; }
  ok(error instanceof RenderError && error.code === 'brief_invalid' && error.message.includes('tel:'),
    'a phone with no digits must fail the render closed');
}

// §4/§5.3 fail-closed: the frozen fake-review brief produces no output at all.
{
  const rejected = JSON.parse(fs.readFileSync(
    path.join(fixturesDir, 'landscaping', 'brief-rejected-fake-review.json'), 'utf8'));
  let error = null;
  try { renderSite(rendered.landscaping.pack, rejected); }
  catch (caught) { error = caught; }
  ok(error instanceof RenderError && error.code === 'brief_invalid',
    'the rejected brief must fail the render closed with brief_invalid, got ' + (error ? error.code : 'no failure'));
  ok(String(error?.message).includes('forbidden field: facts.reviews'),
    'the rejection must name the forbidden review field');
}

// §6 adapter port: one propose_copy call, frozen read-only facts, escaped
// output, model-labeled copy_source, recorded provenance — and the port's
// failure vocabulary (slot_unknown, brief_invalid, budget_exceeded).
{
  const seen = [];
  const mockAdapter = {
    id: 'fixture-mock', model: '1',
    proposeCopy: (facts) => {
      seen.push(facts);
      return {
        values: {
          headline: 'Cleaning for ' + facts.city,
          about: 'Fixture mock copy with <markup> & "quotes" in it.'
        },
        cost_usd: 0.01, prompt_version: 'fixture-mock-1', tokens: 12
      };
    }
  };
  const output = renderSite(rendered.cleaning.pack, rendered.cleaning.brief, { copyAdapter: mockAdapter });
  ok(output.provenance.copy_source === 'model:fixture-mock/1',
    'adapter copy must be labeled copy_source model:<adapter>/<model>');
  ok(JSON.stringify(output.provenance.adapter) === JSON.stringify(
    { id: 'fixture-mock', model: '1', cost_usd: 0.01, prompt_version: 'fixture-mock-1', tokens: 12 }),
    'provenance must record the adapter id, model, cost, prompt version and tokens');
  ok(seen.length === 1, 'exactly one propose_copy call per render');
  ok(Object.isFrozen(seen[0]) && seen[0].city === 'Grand Rapids' && seen[0] !== rendered.cleaning.brief.facts,
    'the adapter must receive a frozen read-only copy of the facts');
  let mutationRefused = false;
  try { seen[0].city = 'Mutated'; } catch { mutationRefused = true; }
  ok(mutationRefused, 'facts passed to the adapter must not be mutable');
  const html = renderedHtml(output);
  ok(html.includes('<h1>Cleaning for Grand Rapids</h1>'), 'adapter copy must reach the page');
  ok(html.includes('&lt;markup&gt; &amp; &quot;quotes&quot;') && !html.includes('<markup>'),
    'adapter copy is untrusted and must be HTML-escaped');
  smokeRenderedPage('cleaning (adapter)', html);
  ok(JSON.stringify(renderSite(rendered.cleaning.pack, rendered.cleaning.brief, { copyAdapter: mockAdapter }))
    === JSON.stringify(output), 'the adapter path must render byte-identically on repeat runs');

  const expectFailure = (code, run, message) => {
    let error = null;
    try { run(); }
    catch (caught) { error = caught; }
    ok(error instanceof RenderError && error.code === code,
      message + ' (expected ' + code + ', got ' + (error ? error.code + ': ' + error.message : 'no failure') + ')');
  };
  const adapterReturning = (values, extra = {}) =>
    ({ id: 'fixture-mock', model: '1', proposeCopy: () => ({ values, ...extra }) });
  expectFailure('slot_unknown',
    () => renderSite(rendered.cleaning.pack, rendered.cleaning.brief,
      { copyAdapter: adapterReturning({ headline: 'H', about: 'A', tagline: 'undeclared' }) }),
    'a proposal naming an undeclared slot must fail the render');
  expectFailure('brief_invalid',
    () => renderSite(rendered.cleaning.pack, rendered.cleaning.brief,
      { copyAdapter: adapterReturning({ headline: 'Only the headline' }) }),
    'a proposal missing a declared slot must fail the render');
  expectFailure('brief_invalid',
    () => renderSite(rendered.cleaning.pack, rendered.cleaning.brief,
      { copyAdapter: adapterReturning({ headline: 'Has a {{city}} token', about: 'A' }) }),
    'a proposal carrying slot tokens must fail the render');
  expectFailure('budget_exceeded',
    () => renderSite(rendered.cleaning.pack, rendered.cleaning.brief,
      { copyAdapter: adapterReturning({ headline: 'H', about: 'A' }, { cost_usd: 0.02 }), maxAdapterCostUsd: 0.01 }),
    'an over-budget proposal must refuse the render, never degrade');
  expectFailure('adapter_invalid',
    () => renderSite(rendered.cleaning.pack, rendered.cleaning.brief, { copyAdapter: { id: 'broken' } }),
    'a malformed adapter object must fail the render');
}

console.log('PASS: site templates and renderer contract — ' + packNames.length + ' pack(s) ('
  + requiredInitialPacks.join(', ') + '), ' + briefCount + ' positive brief(s) and 1 rejected brief frozen; '
  + assertions + ' assertions over pack manifests, slot grammar, import-safe paths, script-free/'
  + 'external-free/claim-free content, accessibility smoke, brief shape (omit-unknowns, contact rule), '
  + 'and fail-closed review rejection; all three briefs rendered through src/render/ (copy via the '
  + 'operator, template-default and adapter paths) with byte-identical repeat renders, provenance '
  + 'recorded, escaping and tel: normalization frozen, the adapter port failing closed on '
  + 'slot_unknown/brief_invalid/budget_exceeded, and the rendered-output QA smoke re-run on every page');
