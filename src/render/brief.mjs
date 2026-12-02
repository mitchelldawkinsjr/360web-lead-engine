// §4 structured business brief validation (docs/contracts/
// SITE-TEMPLATES-AND-RENDERER.md). One frozen rule set shared by
// tests/render-check.mjs and any production caller: the check keeps only the
// fixture-only data rules (fictional 555-01xx phones, @example.invalid
// emails) on top of these — production validation owns real-data checks.
//
// Fail-closed by construction: validateBrief returns every violation and the
// caller refuses to render on any. The forbidden-field scan runs first and
// recurses through nested objects, so a fake review or invented credential
// never reaches a page no matter where it hides.

const forbiddenFields = new Set([
  'review', 'reviews', 'rating', 'ratings', 'stars', 'star_rating',
  'testimonial', 'testimonials', 'award', 'awards',
  'certification', 'certifications', 'certified',
  'license', 'licenses', 'license_number', 'licensed',
  'insured', 'insurance', 'bonded', 'bond',
  'guarantee', 'guarantees', 'accreditation', 'accreditations', 'credentials'
]);
const knownFactKeys = ['business_name', 'city', 'state', 'phone', 'email',
  'service_area', 'year_established', 'services', 'hours'];
const copySourcePattern = /^(?:operator|template-default|model:[a-z0-9][a-z0-9._/-]{0,63})$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const leadRefPart = /^[a-z0-9]+(?: [a-z0-9]+)*$/;
// Non-global on purpose: .test() on a global regex advances lastIndex and
// would poison later matchAll scans over the same pattern.
const hasSlotToken = /\{\{\s*[^{}]*?\s*\}\}/;

// `packs` maps template_id → { slots } (the pack's declared slots); a brief
// naming an unknown template fails on the first violation below.
export const validateBrief = (brief, packs) => {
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
        else if (hasSlotToken.test(copy[key])) push('copy.' + key + ' must be final text, not slot tokens');
      }
      if (typeof brief.copy_source !== 'string' || !copySourcePattern.test(brief.copy_source))
        push('copy_source must be operator, template-default, or model:<adapter>/<model>');
    }
  } else if (typeof brief.copy_source !== 'undefined') {
    push('copy_source requires a copy block');
  }

  return violations;
};
