// The configurable copy/model adapter: Ollama on the VPS private network by
// default, deterministic template copy when a deployment opts out.
//
// docs/contracts/SITE-TEMPLATES-AND-RENDERER.md §6 is the frozen port:
//
//   adapter = { id, model, proposeCopy(facts) → { values, cost_usd? } }
//
// The renderer calls it exactly once per render, hands it a frozen read-only
// copy of the brief's verified facts, refuses any proposed slot the pack did
// not declare, and labels the output `model:<adapter>/<model>`. This module
// supplies only the transport half of that port; it never writes to `facts`,
// never adds services/hours/contact details/claims, and never inspects or
// edits the rendered files.
//
// Resolution order (most specific first):
//   1. `config.copyAdapter` — an adapter object or a `(pack) => adapter`
//      factory injected by a caller (the acceptance budget test uses this);
//   2. `config.renderer.copyAdapterMode` / `RENDER_COPY_ADAPTER`;
//   3. the deployment default: Ollama at the private Docker-network address.
//
// A transport failure is `adapter_unavailable`, not a degraded render: the
// contract requires that a model failure refuses the render rather than
// shipping default copy that no one chose (fail closed, §6 budget rule's
// spirit). A proposal that violates the port's shape is thrown by the renderer
// itself with its own vocabulary (`slot_unknown` / `brief_invalid`).

import { RenderError } from '../../../../src/render/errors.mjs';
import {
  ADAPTER_MODES,
  DEFAULT_MAX_ADAPTER_COST_USD,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_OLLAMA_TIMEOUT_MS,
  loadRendererEnv,
} from './adapter-config.mjs';

export const PROMPT_VERSION = 'ollama-copy-v1';
export const OLLAMA_ADAPTER_ID = 'ollama';

// The renderer labels model copy `model:<adapter>/<model>` and its own
// validation allows only `[a-z0-9._/-]` after the prefix (SITE-TEMPLATES-AND-
// RENDERER.md §4/§6). Ollama model names carry a tag separator
// (`llama3.1:8b`), which is not in that set, so the adapter exposes a
// label-safe model id while the wire request keeps the real tag. The generated
// provenance records the same label the copy_source carries, so the two can
// never disagree.
export const modelLabel = (model) => {
  const label = String(model ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 63);
  return label || 'ollama-model';
};

const COPY_RULES = [
  'Return one JSON object and nothing else.',
  'One key per requested copy slot, each value a final plain-text string of at most 500 characters.',
  'Use only the facts in the user message. Never add services, hours, prices, contact details,',
  'reviews, ratings, testimonials, awards, certifications, licences, insurance, bonds,',
  'guarantees or credentials. Never invent a fact that is not supplied.',
  'No HTML, no slot tokens such as {{name}}, and no mention of AI, templates or this prompt.',
].join(' ');

const buildPrompt = (slots) => [
  'You write marketing copy for a small local business website.',
  COPY_RULES,
  'Requested copy slots: ' + slots.join(', ') + '.',
  'Answer as {"<slot>": "<text>", ...}.',
].join(' ');

/**
 * Create the Ollama copy adapter for one pack's copy slots.
 *
 * `slots` comes from the pack manifest, so the model is asked for exactly the
 * declared copy slots and nothing else. `fetchImpl` is injectable so a test can
 * prove the request/response contract without a network.
 */
export function createOllamaCopyAdapter({
  slots,
  baseUrl = DEFAULT_OLLAMA_BASE_URL,
  model = DEFAULT_OLLAMA_MODEL,
  timeoutMs = DEFAULT_OLLAMA_TIMEOUT_MS,
  id = OLLAMA_ADAPTER_ID,
  fetchImpl = globalThis.fetch,
  deploymentDefault = false,
} = {}) {
  if (!Array.isArray(slots) || slots.length === 0) {
    throw new RenderError('adapter_invalid', 'ollama copy adapter needs the pack copy slots');
  }
  if (typeof fetchImpl !== 'function') {
    throw new RenderError('adapter_invalid', 'ollama copy adapter needs a fetch implementation');
  }
  const endpoint = String(baseUrl).replace(/\/+$/, '') + '/api/chat';
  const wireModel = model;
  const label = modelLabel(model);

  return {
    id,
    model: label,
    wire_model: wireModel,
    baseUrl,
    // Marks the adapter this module builds from deployment configuration (as
    // opposed to one injected by a caller). The generation runtime may fall
    // back to the pack's deterministic copy when *this* adapter's endpoint is
    // unreachable; an explicitly configured adapter fails closed instead.
    deployment_default: deploymentDefault,
    prompt_version: PROMPT_VERSION,
    async proposeCopy(facts) {
      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            model: wireModel,
            stream: false,
            format: 'json',
            options: { temperature: 0 },
            messages: [
              { role: 'system', content: buildPrompt(slots) },
              { role: 'user', content: JSON.stringify(facts) },
            ],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new RenderError('adapter_unavailable', 'ollama request failed: ' + error.message);
      }
      if (!response.ok) {
        throw new RenderError('adapter_unavailable', 'ollama answered HTTP ' + response.status);
      }
      let payload;
      try {
        payload = await response.json();
      } catch (error) {
        throw new RenderError('adapter_unavailable', 'ollama answer is not JSON: ' + error.message);
      }
      const content = payload?.message?.content;
      if (typeof content !== 'string' || content.trim() === '') {
        throw new RenderError('adapter_unavailable', 'ollama answer carries no message.content');
      }
      let parsed;
      try {
        parsed = JSON.parse(content);
      } catch (error) {
        throw new RenderError('adapter_unavailable', 'ollama copy is not a JSON object: ' + error.message);
      }
      const values = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.values
        ? parsed.values
        : parsed;
      const tokens = Number(payload?.prompt_eval_count ?? 0) + Number(payload?.eval_count ?? 0);
      return {
        values,
        cost_usd: 0, // VPS-local inference: no metered provider spend
        prompt_version: PROMPT_VERSION,
        ...(Number.isInteger(tokens) && tokens > 0 ? { tokens } : {}),
      };
    },
  };
}

/**
 * Resolve the adapter for one pack, or `null` for the deterministic default.
 *
 * `env` is a validated `loadRendererEnv()` result (defaults are read lazily so
 * a caller that only uses deterministic copy never validates the model knobs).
 */
export function resolveCopyAdapter({ config = {}, env, pack } = {}) {
  const explicit = config.copyAdapter;
  if (explicit === null || explicit === false || explicit === 'none' || explicit === 'template-default') {
    return null;
  }
  if (typeof explicit === 'function') return explicit(pack);
  if (explicit !== undefined) return explicit;

  const renderer = config.renderer ?? {};
  const settings = env ?? loadRendererEnv(renderer.env ?? process.env);
  const mode = renderer.copyAdapterMode ?? settings.copyAdapterMode;
  if (!ADAPTER_MODES.includes(mode)) {
    throw new RenderError('adapter_invalid', 'copy adapter mode must be one of: ' + ADAPTER_MODES.join(', '));
  }
  if (mode === 'template-default') return null;

  return createOllamaCopyAdapter({
    slots: pack?.slots?.copy,
    ...settings.ollama,
    ...(renderer.ollama ?? {}),
    deploymentDefault: true,
  });
}

/** The per-render cap the renderer enforces on an adapter proposal. */
export function adapterBudget(config = {}, env) {
  const renderer = config.renderer ?? {};
  if (typeof renderer.maxAdapterCostUsd === 'number') return renderer.maxAdapterCostUsd;
  if (typeof config.maxAdapterCostUsd === 'number') return config.maxAdapterCostUsd;
  const settings = env ?? loadRendererEnv(renderer.env ?? process.env);
  return settings.maxAdapterCostUsd ?? DEFAULT_MAX_ADAPTER_COST_USD;
}

export { DEFAULT_MAX_ADAPTER_COST_USD, DEFAULT_OLLAMA_BASE_URL, DEFAULT_OLLAMA_MODEL, DEFAULT_OLLAMA_TIMEOUT_MS };
