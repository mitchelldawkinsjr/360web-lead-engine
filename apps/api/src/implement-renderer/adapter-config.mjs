// Deployment configuration for the copy/model adapter port.
//
// The renderer's adapter port (`src/render/copy.mjs`) is the only place model
// text enters a render. This module decides which adapter a deployment uses:
//
//   RENDER_COPY_ADAPTER=ollama            (default) the VPS-local model
//   RENDER_COPY_ADAPTER=template-default  deterministic pack copy, no model
//
// Ollama runs on the owner's VPS next to the API and n8n and must stay on the
// private network (ADR 0006, README "Keep Ollama private"). The default base
// URL is therefore the Docker-network service name, never a public host, and
// nothing here reads a credential: Ollama on that network has none and the API
// never sends one.
//
// `src/config.mjs` is the scaffold's environment boundary and is owned outside
// this slice, so this module performs the same load-and-validate step for the
// renderer's own knobs. The wiring stream may fold it into `loadConfig` later;
// until then `createApp` receives the object through `config.renderer` or this
// module's `loadRendererEnv(process.env)` runs once at registration.

export const DEFAULT_OLLAMA_BASE_URL = 'http://ollama:11434';
export const DEFAULT_OLLAMA_MODEL = 'llama3.1:8b';
export const DEFAULT_OLLAMA_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_ADAPTER_COST_USD = 5;
export const ADAPTER_MODES = Object.freeze(['ollama', 'template-default']);

const positiveInteger = (value, label) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(label + ' must be a positive integer');
  return parsed;
};

const positiveNumber = (value, label) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(label + ' must be a positive number');
  return parsed;
};

function normalizeBaseUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error('RENDER_OLLAMA_URL must be a non-empty http(s) URL');
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('RENDER_OLLAMA_URL must be a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('RENDER_OLLAMA_URL must use http or https');
  }
  return value.replace(/\/+$/, '');
}

/**
 * Read the renderer's adapter knobs from an environment object.
 *
 * Returns `{ copyAdapterMode, ollama: { baseUrl, model, timeoutMs },
 * maxAdapterCostUsd }`. Throws on a malformed value rather than guessing: a
 * broken model endpoint must stop the process at startup, not surface as a
 * half-rendered site.
 */
export function loadRendererEnv(env = process.env) {
  const copyAdapterMode = env.RENDER_COPY_ADAPTER ?? 'ollama';
  if (!ADAPTER_MODES.includes(copyAdapterMode)) {
    throw new Error('RENDER_COPY_ADAPTER must be one of: ' + ADAPTER_MODES.join(', '));
  }
  return {
    copyAdapterMode,
    ollama: {
      baseUrl: normalizeBaseUrl(env.RENDER_OLLAMA_URL ?? DEFAULT_OLLAMA_BASE_URL),
      model: env.RENDER_OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL,
      timeoutMs: positiveInteger(env.RENDER_OLLAMA_TIMEOUT_MS ?? DEFAULT_OLLAMA_TIMEOUT_MS, 'RENDER_OLLAMA_TIMEOUT_MS'),
    },
    maxAdapterCostUsd: positiveNumber(
      env.RENDER_MAX_ADAPTER_COST_USD ?? DEFAULT_MAX_ADAPTER_COST_USD,
      'RENDER_MAX_ADAPTER_COST_USD',
    ),
  };
}
