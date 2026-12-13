// Config for the preview app. Every knob is read from the environment;
// nothing an operator may need to change per environment is hardcoded, and no
// credential ever lives here (AGENTS.md: read credentials from the
// environment, never commit them).
//
// The preview origin is the untrusted public origin: it serves concept pages
// to anyone holding a link and never shares a host, cookie or secret with the
// admin, API or claim origins (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md).
// The scaffold therefore holds no auth or provider credentials at all. The M3
// preview-link and origin-separation slices extend this config when their
// contracts need a value; they do not read process.env directly.

const DEFAULT_HOST = '127.0.0.1'; // loopback: the VPS reverse proxy is the only public edge
const DEFAULT_PORT = 8789;

export function loadConfig(env = process.env) {
  const host = env.HOST ?? DEFAULT_HOST;
  const port = Number(env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got: ${env.PORT}`);
  }
  // The preview link/serve knobs. They stay absent until configured so the
  // scaffold still starts for /healthz without inventing an artifact root.
  const preview = {
    projectionFile: env.PREVIEW_PROJECTION_FILE ?? null,
    artifactRoot: env.PREVIEW_ARTIFACT_ROOT ?? null,
    now: env.PREVIEW_NOW ?? null,
    ...(env.PREVIEW_ACTIVITY_LOG_DIR ? { activityLogDir: env.PREVIEW_ACTIVITY_LOG_DIR } : {}),
  };
  const hasPreview = Object.values(preview).some((value) => value !== null);
  return { host, port, ...(hasPreview ? { preview } : {}) };
}
