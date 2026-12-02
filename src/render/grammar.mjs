import { RenderError } from './errors.mjs';

// §3 slot grammar (docs/contracts/SITE-TEMPLATES-AND-RENDERER.md): the three
// constructs templates may use — substitution {{slot}}, conditional
// {{#slot}}…{{/slot}}, repeat {{#each slot}}…{{/each}} — with the bounded
// nesting pattern (a repeat block inside a conditional on the same slot) and
// nothing else. Parsing enforces the same discipline tests/render-check.mjs
// freezes on the packs; evaluation escapes every substituted value (templates
// are trusted, brief values are not) and normalizes tel: hrefs (§5.6).

const tokenPattern = /\{\{\s*([^{}]*?)\s*\}\}/g;

// Every untrusted value lands HTML-escaped: brief facts, brief copy, adapter
// copy, and repeat item fields.
export const escapeHtml = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

// §5.6 scheme-safe hrefs: inside a tel: href the phone becomes digits plus an
// optional leading +. A phone with no digits at all fails the render closed
// rather than emitting an empty tel: link.
export const normalizeTel = (raw, where) => {
  const trimmed = String(raw).trim();
  const digits = trimmed.replace(/\D+/g, '');
  if (!digits) throw new RenderError('brief_invalid', where + ': tel: href produced no digits from "' + raw + '"');
  return (trimmed.startsWith('+') ? '+' : '') + digits;
};

// Parses one template body into a checked node tree:
//   { type: 'text', value } | { type: 'sub', slot, tel }
//   { type: 'cond', slot, children } | { type: 'each', slot, children }
// `slots` is the pack's declaration ({ copy, facts_required, facts_optional,
// repeat }); `where` names the file for error messages. Any §3 violation
// throws pack_invalid — the renderer never guesses or degrades.
export const parseTemplate = (source, slots, where) => {
  const repeatSlotNames = new Set(Object.keys(slots.repeat ?? {}));
  const itemFieldOwner = new Map();
  for (const [slot, rule] of Object.entries(slots.repeat ?? {}))
    for (const field of rule.item_fields) itemFieldOwner.set(field, slot);

  const root = { type: 'root', slot: null, children: [] };
  const stack = [root];
  let cursor = 0;

  for (const match of source.matchAll(tokenPattern)) {
    const preceding = source.slice(cursor, match.index);
    const top = stack[stack.length - 1];
    if (preceding) top.children.push({ type: 'text', value: preceding });
    cursor = match.index + match[0].length;
    const raw = match[1];

    const each = /^#each ([a-z][a-z0-9_]*)$/.exec(raw);
    if (each) {
      const slot = each[1];
      if (!repeatSlotNames.has(slot))
        throw new RenderError('pack_invalid', where + ': repeat block on undeclared slot ' + slot);
      if (!(stack.length === 1 || (stack.length === 2 && top.type === 'cond' && top.slot === slot)))
        throw new RenderError('pack_invalid', where + ': repeat block on ' + slot + ' nests deeper than the §3 pattern allows');
      const node = { type: 'each', slot, children: [] };
      top.children.push(node);
      stack.push(node);
      continue;
    }
    if (raw === '/each') {
      if (top.type !== 'each')
        throw new RenderError('pack_invalid', where + ': {{/each}} without an open repeat block');
      stack.pop();
      continue;
    }
    const conditional = /^#([a-z][a-z0-9_]*)$/.exec(raw);
    if (conditional) {
      const slot = conditional[1];
      if (!(slots.facts_optional.includes(slot) || repeatSlotNames.has(slot)))
        throw new RenderError('pack_invalid', where + ': conditional {{#' + slot + '}} must target an optional fact or a repeat slot');
      const node = { type: 'cond', slot, children: [] };
      top.children.push(node);
      stack.push(node);
      continue;
    }
    const close = /^\/([a-z][a-z0-9_]*)$/.exec(raw);
    if (close) {
      const slot = close[1];
      if (top.type === 'root')
        throw new RenderError('pack_invalid', where + ': {{/' + slot + '}} closes a block that was never opened');
      if (top.type !== 'cond' || top.slot !== slot)
        throw new RenderError('pack_invalid', where + ': conditional close mismatch, expected {{/' + top.slot + '}}');
      stack.pop();
      continue;
    }
    if (/^[a-z][a-z0-9_]*$/.test(raw)) {
      if (repeatSlotNames.has(raw))
        throw new RenderError('pack_invalid', where + ': repeat slot {{' + raw + '}} used bare (§3)');
      if (slots.facts_optional.includes(raw)) {
        if (!(top.type === 'cond' && top.slot === raw))
          throw new RenderError('pack_invalid', where + ': optional slot {{' + raw + '}} may appear only inside its own conditional');
      } else if (itemFieldOwner.has(raw)) {
        if (!(top.type === 'each' && top.slot === itemFieldOwner.get(raw)))
          throw new RenderError('pack_invalid', where + ': item field {{' + raw + '}} appears outside its repeat block');
      } else if (!slots.copy.includes(raw) && !slots.facts_required.includes(raw)) {
        throw new RenderError('pack_invalid', where + ': undeclared slot {{' + raw + '}}');
      }
      // §5.6: a substitution directly following `tel:` is the href value.
      top.children.push({ type: 'sub', slot: raw, tel: preceding.endsWith('tel:') });
      continue;
    }
    throw new RenderError('pack_invalid', where + ': unknown grammar token {{' + raw + '}}');
  }
  const tail = source.slice(cursor);
  if (tail) stack[stack.length - 1].children.push({ type: 'text', value: tail });
  if (stack.length !== 1)
    throw new RenderError('pack_invalid', where + ': unclosed block {{' + stack[stack.length - 1].slot + '}}');
  return root.children;
};

// Evaluates a parsed tree against a context:
//   resolve(slot, item, tel, where) → escaped output string
//   isPresent(slot) → conditional/repeat visibility (§3: present and non-empty)
//   items(slot) → array bound inside a repeat block
// Conditionals omit their block when a fact is unknown; repeats emit one block
// per item. Everything else is a plain substitution — no invention.
export const evaluateTemplate = (nodes, context, where) => {
  const parts = [];
  const walk = (children, item) => {
    for (const node of children) {
      if (node.type === 'text') parts.push(node.value);
      else if (node.type === 'sub') parts.push(context.resolve(node.slot, item, node.tel, where));
      else if (node.type === 'cond') {
        if (context.isPresent(node.slot)) walk(node.children, item);
      } else if (node.type === 'each') {
        for (const entry of context.items(node.slot)) walk(node.children, entry);
      }
    }
  };
  walk(nodes, undefined);
  return parts.join('');
};
