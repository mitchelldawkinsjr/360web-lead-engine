// Config for the dashboard app. Every knob is read from the environment;
// nothing an operator may need to change per environment is hardcoded, and no
// credential ever lives here (AGENTS.md: read credentials from the
// environment, never commit them). See .env.example at the repo root.
//
// The dashboard reaches the API over HTTP at API_ORIGIN with an admin-scoped
// API_TOKEN and never by importing API code (.seos/bans.json:
// apps-talk-over-http). Operators sign in with HTTP Basic credentials
// (DASHBOARD_USER / DASHBOARD_PASSWORD); with either unset every page
// answers 401, so a misconfigured dashboard fails closed.

const DEFAULT_HOST = '127.0.0.1'; // loopback: the VPS reverse proxy terminates TLS in front of it
const DEFAULT_PORT = 8788;
const DEFAULT_API_ORIGIN = 'http://127.0.0.1:8787'; // the API's default listener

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
  return {
    host,
    port,
    apiOrigin,
    apiToken: env.API_TOKEN ?? '',
    user: env.DASHBOARD_USER ?? '',
    password: env.DASHBOARD_PASSWORD ?? '',
  };
}
