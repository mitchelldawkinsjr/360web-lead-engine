// Scaffold config for the API app. Every knob is read from the environment;
// nothing an operator may need to change per environment is hardcoded, and no
// credential ever lives here (AGENTS.md: read credentials from the
// environment, never commit them).
//
// This is skeleton config only: it knows how to bind a listener and nothing
// else. Feature slices extend this module with their area's settings instead
// of reading process.env directly, so every knob stays visible in one place.

const DEFAULT_HOST = '127.0.0.1'; // loopback only: the scaffold has no authentication yet
const DEFAULT_PORT = 8787;

export function loadConfig(env = process.env) {
  const host = env.HOST ?? DEFAULT_HOST;
  const port = Number(env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got: ${env.PORT}`);
  }
  return { host, port };
}
