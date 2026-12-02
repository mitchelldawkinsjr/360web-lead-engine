import { RenderError } from './errors.mjs';
import { parseTemplate, evaluateTemplate, escapeHtml, normalizeTel } from './grammar.mjs';

// §6 copy and model adapter (docs/contracts/SITE-TEMPLATES-AND-RENDERER.md).
// Model-generated text enters through one port only, and only for copy slots:
//
//   adapter = { id, model, proposeCopy(facts) }
//   proposeCopy(facts) → { values: { [slot]: string }, cost_usd?,
//                         prompt_version?, tokens? }
//
// Rules frozen by the contract, enforced here:
// - Deterministic by default: with no adapter and no brief copy, values
//   resolve from the pack's copy_defaults substituted with facts — no model
//   call, no cost, identical output every time (copy_source
//   'template-default').
// - Exactly one propose_copy call per render; the adapter receives a frozen
//   read-only copy of the facts and may not add services, hours, claims or
//   contact details — facts are never model output.
// - A proposal obeys the same shape rules as operator copy (declared slots,
//   final strings up to 500 characters), else the render fails closed:
//   slot_unknown for undeclared slots, brief_invalid for bad values.
// - Budget caps are enforced per render (maxAdapterCostUsd); an over-budget
//   render fails with budget_exceeded rather than shipping half-generated
//   copy or degrading to defaults.
// - A model source is labeled copy_source 'model:<adapter>/<model>' and the
//   adapter's id, model, cost, prompt version and tokens are recorded.

const copySourcePattern = /^(?:operator|template-default|model:[a-z0-9][a-z0-9._/-]{0,63})$/;
const hasSlotToken = /\{\{\s*[^{}]*?\s*\}\}/;

// Resolves every declared copy slot for a render. Returns
// { values: { [slot]: { text, safe } }, source, adapter } where `safe` marks
// values that are already HTML-safe (the defaults path escapes facts as they
// land); every other value is escaped at substitution.
export const resolveCopy = (pack, brief, options = {}) => {
  const declared = pack.slots.copy;
  const where = pack.template_id + ':copy';

  // Operator or model-labeled copy already in the brief (validated by §4).
  if (typeof brief.copy !== 'undefined') {
    const values = {};
    for (const [slot, text] of Object.entries(brief.copy))
      values[slot] = { text, safe: false };
    return { values, source: brief.copy_source, adapter: null };
  }

  // §6 adapter port.
  const adapter = options.copyAdapter;
  if (typeof adapter !== 'undefined' && adapter !== null) {
    if (typeof adapter !== 'object' || Array.isArray(adapter)
      || typeof adapter.id !== 'string' || typeof adapter.model !== 'string'
      || typeof adapter.proposeCopy !== 'function')
      throw new RenderError('adapter_invalid', 'copy adapter needs string id, string model, and a proposeCopy(facts) function');
    const source = 'model:' + adapter.id + '/' + adapter.model;
    if (!copySourcePattern.test(source))
      throw new RenderError('adapter_invalid', 'adapter id/model produce an invalid copy_source label: ' + source);

    const facts = Object.freeze({ ...brief.facts });
    const proposal = adapter.proposeCopy(facts);
    const proposed = proposal && typeof proposal === 'object' ? (proposal.values ?? {}) : null;
    if (!proposed || typeof proposed !== 'object' || Array.isArray(proposed))
      throw new RenderError('brief_invalid', where + ': adapter proposal must be { values: { slot: string } }');
    for (const slot of Object.keys(proposed))
      if (!declared.includes(slot))
        throw new RenderError('slot_unknown', where + ': adapter proposed undeclared copy slot: ' + slot);
    const missing = declared.filter((slot) => typeof proposed[slot] !== 'string');
    if (missing.length > 0)
      throw new RenderError('brief_invalid', where + ': adapter copy is missing declared slots: ' + missing.join(', '));
    for (const slot of declared) {
      const value = proposed[slot];
      if (value.trim().length === 0 || value.length > 500)
        throw new RenderError('brief_invalid', where + ': adapter copy.' + slot + ' must be a non-empty string up to 500 characters');
      if (hasSlotToken.test(value))
        throw new RenderError('brief_invalid', where + ': adapter copy.' + slot + ' must be final text, not slot tokens');
    }
    const costUsd = proposal.cost_usd ?? 0;
    if (!Number.isFinite(costUsd) || costUsd < 0)
      throw new RenderError('adapter_invalid', where + ': adapter cost_usd must be a non-negative number');
    if (typeof options.maxAdapterCostUsd !== 'undefined' && costUsd > options.maxAdapterCostUsd)
      throw new RenderError('budget_exceeded', where + ': adapter cost $' + costUsd + ' exceeds the $' + options.maxAdapterCostUsd + ' budget for this render');

    const values = {};
    for (const slot of declared) values[slot] = { text: proposed[slot], safe: false };
    const record = { id: adapter.id, model: adapter.model, cost_usd: costUsd };
    if (typeof proposal.prompt_version === 'string') record.prompt_version = proposal.prompt_version;
    if (Number.isInteger(proposal.tokens)) record.tokens = proposal.tokens;
    return { values, source, adapter: record };
  }

  // Deterministic default (§6): copy_defaults substituted with facts. The
  // default text is pack-owned and trusted; the facts inside it are escaped
  // as they land, so the resolved value is already safe and is not re-escaped
  // at substitution. The profile mirrors what the contract allows here: bare
  // fact tokens only — conditionals on repeat slots parse, everything else
  // fails pack_invalid. A default referencing an optional fact this brief
  // omits fails the render closed (omit the reference, never guess).
  const defaultSlots = {
    copy: [],
    facts_required: [...pack.slots.facts_required, ...pack.slots.facts_optional],
    facts_optional: [],
    repeat: pack.slots.repeat
  };
  const defaultContext = {
    resolve(slot, item, tel, at) {
      const value = brief.facts[slot];
      if (typeof value === 'undefined')
        throw new RenderError('brief_invalid', at + ': this brief omits facts.' + slot + ' (omit the reference, never guess)');
      return escapeHtml(tel ? normalizeTel(value, at) : value);
    },
    isPresent(slot) {
      const value = brief.facts[slot];
      if (Array.isArray(value)) return value.length > 0;
      return typeof value !== 'undefined' && String(value).trim() !== '';
    },
    items(slot) {
      const value = brief.facts[slot];
      return Array.isArray(value) ? value : [];
    }
  };
  const values = {};
  for (const slot of declared) {
    const template = pack.copy_defaults[slot];
    if (typeof template !== 'string' || template.length === 0)
      throw new RenderError('pack_invalid', where + ': copy_defaults.' + slot + ' must be a non-empty string');
    const nodes = parseTemplate(template, defaultSlots, pack.template_id + ':copy_defaults.' + slot);
    values[slot] = { text: evaluateTemplate(nodes, defaultContext, pack.template_id + ':copy_defaults.' + slot), safe: true };
  }
  return { values, source: 'template-default', adapter: null };
};
