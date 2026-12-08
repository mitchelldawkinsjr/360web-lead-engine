// Scaffold config for the dashboard app. Every knob is read from the
// environment; nothing an operator may need to change per environment is
// hardcoded, and no credential ever lives here (AGENTS.md: read credentials
// from the environment, never commit them).
//
// This is skeleton config only. API_ORIGIN is the one forward-looking knob:
// the dashboard reaches the API over HTTP and never by importing API code
// (.seos/bans.json: apps-talk-over-http). The scaffold itself never calls
// the API — feature slices read this value when they add operator views.

const DEFAULT_HOST = '127.0.0.1'; // loopback only: the scaffold has no authentication yet
const DEFAULT_PORT = 8788;
const DEFAULT_API_ORIGIN = 'http://127.0.0.1:8787'; // the API scaffold's default listener

export function loadConfig(env = process.env) {
  const host = env.HOST ?? DEFAULT_HOST;
  const port = Number(env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got: ${env.PORT}`);
  }
  const apiOrigin = env.API_ORIGIN ?? DEFAULT_API_ORIGIN;
  try {
    new URL(apiOrigin);
  } catch {
    throw new Error(`API_ORIGIN must be an absolute URL, got: ${apiOrigin}`);
  }
  return { host, port, apiOrigin };
}
