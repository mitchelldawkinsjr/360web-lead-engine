// Renderer failure type. Every failure is fail-closed: a render either
// returns a complete file set or throws one of these — never a partial site
// (docs/contracts/SITE-TEMPLATES-AND-RENDERER.md §5.3).
//
// Codes: 'brief_invalid' (the brief violates §4, or a copy proposal breaks
// the §6 copy rules), 'pack_invalid' (the pack violates §2/§3), 'slot_unknown'
// and 'budget_exceeded' (the §6 adapter port's failure vocabulary), and
// 'adapter_invalid' (a malformed adapter object passed by the caller).
export class RenderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RenderError';
    this.code = code;
  }
}

export const fail = (code, message) => { throw new RenderError(code, message); };
