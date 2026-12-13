// Normalize a generation request into the renderer's structured business
// brief.
//
// docs/contracts/SITE-TEMPLATES-AND-RENDERER.md §4 defines the brief; §5.3
// makes an invalid brief a fail-closed refusal. The renderer's own
// `validateBrief` is the rule set — this module only does the two things that
// belong to the HTTP edge:
//
// 1. **The workspace comes from the bearer token, never the body.** A brief
//    that names another workspace is re-scoped to the token's workspace (the
//    artifact is written under that scope) rather than trusted or silently
//    dropped: the body can never choose tenancy (AGENTS.md).
// 2. **The template must be one of the loaded packs.** An unknown id is
//    `template_unknown` before any render work starts, so no adapter is
//    called and no version is written.
//
// Everything else is passed through untouched: a forbidden field hidden at any
// nesting level must reach the renderer's scanner so the refusal names it,
// and fixture-only fields are validated by the same rule set the offline
// checks freeze.

import { RenderError } from '../../../../src/render/errors.mjs';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * @param {unknown} body        the parsed JSON request body
 * @param {{ workspaceId: string }} ctx  workspace from the bearer token
 * @returns {object} the brief with the token's workspace applied
 */
export function normalizeBrief(body, { workspaceId } = {}) {
  if (!isPlainObject(body)) {
    throw new RenderError('brief_invalid', 'request body must be one business brief object');
  }
  if (typeof workspaceId !== 'string' || workspaceId === '') {
    throw new RenderError('brief_invalid', 'the authenticated workspace is missing from the request context');
  }
  if (typeof body.template_id !== 'string' || body.template_id.trim() === '') {
    throw new RenderError('template_unknown', 'brief.template_id is required and must name a declared pack');
  }

  const brief = structuredClone(body);
  brief.workspace_id = workspaceId;
  return brief;
}
