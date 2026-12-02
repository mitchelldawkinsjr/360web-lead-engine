import fs from 'node:fs';
import path from 'node:path';
import { RenderError, fail } from './errors.mjs';
import { validateBrief } from './brief.mjs';
import { resolveCopy } from './copy.mjs';
import { parseTemplate, evaluateTemplate, escapeHtml, normalizeTel } from './grammar.mjs';

export { RenderError } from './errors.mjs';

// §5 deterministic renderer (docs/contracts/SITE-TEMPLATES-AND-RENDERER.md).
// A pure function: (pack files, brief) → output file set. No clock, no
// randomness, no network, no environment, no locale-dependent formatting —
// the same pack + brief yields byte-identical files on every run, and
// nothing embeds a generation date or build watermark.
//
// Fail-closed: an invalid brief (§4), an invalid pack (§2/§3), or a rejected
// adapter proposal (§6) throws and produces no output at all — never a
// partial site. loadPack enforces the §2 rules the renderer itself needs to
// render safely; the full pack rules (import-safe paths, script-free and
// external-free content, the accessibility smoke) are frozen on the same
// packs by tests/render-check.mjs, which also re-runs its QA smoke on the
// renderer's emitted output.

const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), relative));
    else found.push(relative);
  }
  return found.sort();
};

// Loads one template pack: manifest plus every file's text, in manifest
// (sorted) order. template.json is pack metadata and never travels inside
// the delivered site, so it is not part of the rendered file set.
export const loadPack = (packDir) => {
  const templateId = path.basename(packDir);
  const manifestPath = path.join(packDir, 'template.json');
  if (!fs.existsSync(manifestPath)) fail('pack_invalid', templateId + ': missing template.json');
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
  catch (error) { fail('pack_invalid', templateId + ': template.json is not valid JSON: ' + error.message); }

  if (manifest.schema_version !== 1) fail('pack_invalid', templateId + ': manifest.schema_version must be 1');
  if (manifest.kind !== 'site-template') fail('pack_invalid', templateId + ': manifest.kind must be site-template');
  if (manifest.template_id !== templateId) fail('pack_invalid', templateId + ': manifest.template_id must equal the directory name');
  if (typeof manifest.name !== 'string' || manifest.name.trim().length === 0)
    fail('pack_invalid', templateId + ': manifest.name must be a non-empty string');
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version ?? ''))
    fail('pack_invalid', templateId + ': manifest.version must be x.y.z');
  if (manifest.entry_point !== 'index.html') fail('pack_invalid', templateId + ': manifest.entry_point must be index.html');
  if (!Array.isArray(manifest.files) || manifest.files.length === 0)
    fail('pack_invalid', templateId + ': manifest.files must be a non-empty array');

  const expected = walk(packDir).filter((name) => name !== 'template.json');
  if (JSON.stringify(manifest.files) !== JSON.stringify(expected))
    fail('pack_invalid', templateId + ': manifest.files must equal the pack file set minus template.json, sorted');
  if (!manifest.files.includes('index.html'))
    fail('pack_invalid', templateId + ': manifest.files must include index.html');

  const slots = manifest.slots;
  if (!slots || typeof slots !== 'object' || Array.isArray(slots))
    fail('pack_invalid', templateId + ': manifest.slots must be an object');
  for (const key of ['copy', 'facts_required', 'facts_optional', 'repeat'])
    if (slots[key] === undefined) fail('pack_invalid', templateId + ': manifest.slots.' + key + ' must be declared');
  if (!Array.isArray(slots.copy) || slots.copy.length === 0
    || !slots.copy.every((s) => typeof s === 'string'))
    fail('pack_invalid', templateId + ': slots.copy must be a non-empty list of slot names');
  if (!Array.isArray(slots.facts_required) || !Array.isArray(slots.facts_optional))
    fail('pack_invalid', templateId + ': fact slot lists must be arrays');
  if (!slots.copy.every((slot) => !slots.facts_required.includes(slot) && !slots.facts_optional.includes(slot)))
    fail('pack_invalid', templateId + ': copy slots must not collide with fact slots');
  if (typeof slots.repeat !== 'object' || slots.repeat === null || Array.isArray(slots.repeat))
    fail('pack_invalid', templateId + ': slots.repeat must be an object');
  for (const [slot, rule] of Object.entries(slots.repeat))
    if (!Array.isArray(rule?.item_fields) || rule.item_fields.length === 0)
      fail('pack_invalid', templateId + ': repeat.' + slot + '.item_fields must be a non-empty array');

  const copyDefaults = manifest.copy_defaults ?? {};
  if (typeof copyDefaults !== 'object' || copyDefaults === null || Array.isArray(copyDefaults))
    fail('pack_invalid', templateId + ': manifest.copy_defaults must be an object');
  for (const slot of slots.copy)
    if (typeof copyDefaults[slot] !== 'string' || copyDefaults[slot].length === 0)
      fail('pack_invalid', templateId + ': copy_defaults.' + slot + ' must be a non-empty string');

  return {
    dir: packDir,
    template_id: manifest.template_id,
    version: manifest.version,
    slots: {
      copy: slots.copy,
      facts_required: slots.facts_required,
      facts_optional: slots.facts_optional,
      repeat: slots.repeat
    },
    copy_defaults: copyDefaults,
    files: manifest.files.map((name) => ({ path: name, text: fs.readFileSync(path.join(packDir, name), 'utf8') }))
  };
};

// Renders one brief against one loaded pack:
//   renderSite(pack, brief, { copyAdapter?, maxAdapterCostUsd? })
//   → { files: [{ path, text }], provenance: { template_id,
//       template_version, copy_source, adapter? } }
// Output = pack files, rendered by substitution only — no file added,
// removed, renamed, or reordered (§5.2); provenance is returned for the
// artifact record (§5.7), which owns storing it.
export const renderSite = (pack, brief, options = {}) => {
  const violations = validateBrief(brief, { [pack.template_id]: { slots: pack.slots } });
  if (violations.length > 0)
    fail('brief_invalid', 'brief for ' + pack.template_id + ' violates the contract:\n  - ' + violations.join('\n  - '));

  const copy = resolveCopy(pack, brief, options);
  const facts = brief.facts;
  const optionalFacts = new Set(pack.slots.facts_optional);

  const context = {
    resolve(slot, item, tel, where) {
      if (item && Object.hasOwn(item, slot))
        return escapeHtml(tel ? normalizeTel(item[slot], where) : item[slot]);
      const copyValue = copy.values[slot];
      if (typeof copyValue !== 'undefined')
        return copyValue.safe ? copyValue.text : escapeHtml(copyValue.text);
      if (Object.hasOwn(facts, slot)) {
        const value = facts[slot];
        if (optionalFacts.has(slot) && String(value).trim() === '')
          fail('brief_invalid', where + ': facts.' + slot + ' is empty'); // defensive: parser gates bare optionals
        return escapeHtml(tel ? normalizeTel(value, where) : value);
      }
      fail('pack_invalid', where + ': slot {{' + slot + '}} does not resolve in this render');
    },
    isPresent(slot) {
      if (Object.hasOwn(pack.slots.repeat, slot))
        return Array.isArray(facts[slot]) && facts[slot].length > 0;
      const value = facts[slot];
      return typeof value !== 'undefined' && String(value).trim() !== '';
    },
    items(slot) {
      const value = facts[slot];
      return Array.isArray(value) ? value : [];
    }
  };

  const files = pack.files.map((file) => {
    const where = pack.template_id + '/' + file.path;
    return { path: file.path, text: evaluateTemplate(parseTemplate(file.text, pack.slots, where), context, where) };
  });

  const provenance = {
    template_id: pack.template_id,
    template_version: pack.version,
    copy_source: copy.source
  };
  if (copy.adapter) provenance.adapter = copy.adapter;
  return { files, provenance };
};
