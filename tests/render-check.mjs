import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes the proposed site templates and renderer contract
// (docs/contracts/SITE-TEMPLATES-AND-RENDERER.md) against the real template
// packs in templates/sites/ and the fictional brief fixtures in
// tests/fixtures/templates/. The renderer itself (src/render/) is not
// implemented yet; this check freezes everything enforceable without it:
// pack manifest and file-set rules, slot grammar discipline, import-safe
// paths, the script-free/external-free/claim-free content rules, the
// accessibility smoke, brief shape (including omit-unknowns and the
// at-least-one-contact rule), fixture-fictional data rules, and the
// fail-closed rejection of a brief carrying a fake review.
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
const forbiddenFields = new Set([
  'review', 'reviews', 'rating', 'ratings', 'stars', 'star_rating',
  'testimonial', 'testimonials', 'award', 'awards',
  'certification', 'certifications', 'certified',
  'license', 'licenses', 'license_number', 'licensed',
  'insured', 'insurance', 'bonded', 'bond',
  'guarantee', 'guarantees', 'accreditation', 'accreditations', 'credentials'
]);
const forbiddenText = /\b(review|testimonial|award|certif|licen[cs]|insur|bond|guarantee|accredit|rating|five-star|5-star)\w*/i;
const knownFactKeys = ['business_name', 'city', 'state', 'phone', 'email',
  'service_area', 'year_established', 'services', 'hours'];
const copySourcePattern = /^(?:operator|template-default|model:[a-z0-9][a-z0-9._/-]{0,63})$/;
const slotName = /^[a-z][a-z0-9_]*$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const leadRefPart = /^[a-z0-9]+(?: [a-z0-9]+)*$/;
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
const validateBrief = (brief, packs) => {
  const violations = [];

  // Fail-closed forbidden-field scan runs first, over every nested key.
  const scanForbidden = (node, trail) => {
    if (Array.isArray(node)) { node.forEach((v) => scanForbidden(v, trail)); return; }
    if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (forbiddenFields.has(key.toLowerCase())) violations.push('forbidden field: ' + trail + key);
        scanForbidden(value, trail + key + '.');
      }
    }
  };
  scanForbidden(brief, '');

  const push = (message) => violations.push(message);
  if (brief.schema_version !== 1) push('schema_version must be 1');
  if (brief.kind !== 'business-brief') push('kind must be business-brief');
  if (!uuid.test(brief.workspace_id ?? '')) push('workspace_id must be a lowercase uuid');
  if (typeof brief.note !== 'undefined' && !(typeof brief.note === 'string' && /^fictional/i.test(brief.note)))
    push('note is fixture-only and must start with "fictional"');

  const pack = packs[brief.template_id];
  if (!pack) { push('template_id does not match a declared pack'); return violations; }
  const requiredFacts = pack.slots.facts_required;
  const copySlots = pack.slots.copy;

  const facts = brief.facts;
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) { push('facts must be an object'); return violations; }
  for (const key of Object.keys(facts)) if (!knownFactKeys.includes(key)) push('unknown fact key: facts.' + key);
  for (const key of requiredFacts) {
    const value = facts[key];
    if (typeof value !== 'string' || value.trim().length === 0) push('required fact missing: facts.' + key);
    else if (value.length > 80) push('fact too long: facts.' + key);
  }
  // Lead reference: the V1 provisional key shape, built from this brief's facts.
  if (typeof brief.lead_ref !== 'string' || !brief.lead_ref.startsWith('mi:')) push('lead_ref must be the mi:name:city shape');
  else {
    const [, namePart = '', cityPart = ''] = /^mi:([^:]*):([^:]*)$/.exec(brief.lead_ref);
    if (!leadRefPart.test(namePart) || !leadRefPart.test(cityPart)) push('lead_ref segments must be lowercase words');
    else if (namePart !== String(facts.business_name ?? '').toLowerCase() || cityPart !== String(facts.city ?? '').toLowerCase())
      push('lead_ref must equal mi:<business_name>:<city>, lowercased');
  }

  // Omit-unknowns: optional facts are absent or non-empty, never blank placeholders.
  for (const key of ['phone', 'email', 'service_area']) {
    const value = facts[key];
    if (typeof value !== 'undefined' && !(typeof value === 'string' && value.trim().length > 0 && value.length <= 80))
      push('optional fact must be omitted or non-empty: facts.' + key);
  }
  if (typeof facts.year_established !== 'undefined'
    && !(Number.isInteger(facts.year_established) && facts.year_established >= 1800 && facts.year_established <= 2100))
    push('year_established must be an integer year or omitted');

  // At least one contact channel (§4): a site without contact cannot validate.
  const hasPhone = typeof facts.phone === 'string' && facts.phone.trim().length > 0;
  const hasEmail = typeof facts.email === 'string' && facts.email.trim().length > 0;
  if (!hasPhone && !hasEmail) push('at least one of facts.phone or facts.email must be present');

  // Services: required repeat, 1–12 items, each exactly {name}.
  if (!Array.isArray(facts.services) || facts.services.length < 1) push('facts.services must be a non-empty array');
  else {
    if (facts.services.length > 12) push('facts.services exceeds 12 items');
    for (const [index, service] of facts.services.entries()) {
      if (!service || typeof service !== 'object' || Array.isArray(service)
        || JSON.stringify(Object.keys(service)) !== JSON.stringify(['name'])
        || typeof service.name !== 'string' || service.name.trim().length === 0 || service.name.length > 80)
        push('facts.services[' + index + '] must be exactly {name: non-empty string}');
    }
  }

  // Hours: optional; each item exactly {days, open, close}; unknown hours are omitted entirely.
  if (typeof facts.hours !== 'undefined') {
    if (!Array.isArray(facts.hours) || facts.hours.length === 0) push('facts.hours must be omitted or a non-empty array');
    else for (const [index, row] of facts.hours.entries()) {
      if (!row || typeof row !== 'object' || Array.isArray(row)
        || JSON.stringify(Object.keys(row)) !== JSON.stringify(['days', 'open', 'close'])
        || [row.days, row.open, row.close].some((v) => typeof v !== 'string' || v.trim().length === 0 || v.length > 40))
        push('facts.hours[' + index + '] must be exactly {days, open, close: non-empty strings}');
    }
  }

  // Copy: declared slots only; final strings, no nested slot tokens.
  const copy = brief.copy;
  if (typeof copy !== 'undefined') {
    if (!copy || typeof copy !== 'object' || Array.isArray(copy)) push('copy must be an object');
    else {
      for (const key of Object.keys(copy)) {
        if (!copySlots.includes(key)) push('unknown copy slot: copy.' + key);
        else if (typeof copy[key] !== 'string' || copy[key].trim().length === 0 || copy[key].length > 500)
          push('copy.' + key + ' must be a non-empty string');
        else if (tokenPattern.test(copy[key])) push('copy.' + key + ' must be final text, not slot tokens');
      }
      if (typeof brief.copy_source !== 'string' || !copySourcePattern.test(brief.copy_source))
        push('copy_source must be operator, template-default, or model:<adapter>/<model>');
    }
  } else if (typeof brief.copy_source !== 'undefined') {
    push('copy_source requires a copy block');
  }

  // Fixture-only data rules (production validation owns real-data checks).
  if (hasPhone && !fixturePhone.test(facts.phone)) push('fixture phone must be a (NNN) 555-01XX fictional number');
  if (hasEmail && !fixtureEmailDomain.test(String(facts.email).split('@')[1] ?? ''))
    push('fixture email must be an @example.invalid address');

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
    const violations = validateBrief(brief, packs);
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
      ok(validateBrief(repaired, packs).length === 0,
        dirName + '/' + file + ' must be a valid brief once the review field is removed');
    } else {
      fail('unexpected fixture file name: ' + dirName + '/' + file);
    }
  }
}
ok(briefCount === requiredInitialPacks.length,
  'expected one positive brief per initial pack, found ' + briefCount);

console.log('PASS: site templates and renderer contract — ' + packNames.length + ' pack(s) ('
  + requiredInitialPacks.join(', ') + '), ' + briefCount + ' positive brief(s) and 1 rejected brief frozen; '
  + assertions + ' assertions over pack manifests, slot grammar, import-safe paths, script-free/'
  + 'external-free/claim-free content, accessibility smoke, brief shape (omit-unknowns, contact rule), '
  + 'and fail-closed review rejection; renderer itself not yet implemented (src/render/)');
