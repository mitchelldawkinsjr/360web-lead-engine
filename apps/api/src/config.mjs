// Config for the API app. Every knob is read from the environment; nothing
// an operator may need to change per environment is hardcoded, and no
// credential ever lives here (AGENTS.md: read credentials from the
// environment, never commit them). See .env.example at the repo root.

const DEFAULT_HOST = '127.0.0.1'; // loopback: the VPS reverse proxy or n8n's private network reaches it
const DEFAULT_PORT = 8787;
const DEFAULT_DATABASE_PATH = 'data/lead-engine.sqlite';
const SCOPES = new Set(['ingest', 'admin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function loadConfig(env = process.env) {
  const host = env.HOST ?? DEFAULT_HOST;
  const port = Number(env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got: ${env.PORT}`);
  }
  const databasePath = env.DATABASE_PATH ?? DEFAULT_DATABASE_PATH;

  // The one workspace this process provisions at startup (MVP: one internal
  // workspace). Optional so the bare process can start for a health probe.
  let workspace = null;
  if (env.WORKSPACE_ID) {
    if (!UUID.test(env.WORKSPACE_ID)) throw new Error('WORKSPACE_ID must be a lowercase UUID');
    const slug = env.WORKSPACE_SLUG ?? '';
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('WORKSPACE_SLUG must be lowercase letters, digits or dashes');
    workspace = { workspaceId: env.WORKSPACE_ID, slug };
  }

  // API_TOKENS: JSON array of { sha256, scope, actor, workspace_id }. Only the
  // SHA-256 of each bearer token is configured here; the token itself lives in
  // n8n's Header Auth credential or the dashboard's environment.
  let tokens = [];
  if (env.API_TOKENS) {
    try {
      tokens = JSON.parse(env.API_TOKENS);
    } catch {
      throw new Error('API_TOKENS must be a JSON array');
    }
    if (!Array.isArray(tokens)) throw new Error('API_TOKENS must be a JSON array');
    for (const t of tokens) {
      if (!/^[0-9a-f]{64}$/.test(t?.sha256 ?? '')) throw new Error('API_TOKENS: sha256 must be 64 lowercase hex chars');
      if (!SCOPES.has(t.scope)) throw new Error('API_TOKENS: scope must be ingest or admin');
      if (!String(t.actor ?? '').trim()) throw new Error('API_TOKENS: actor is required');
      if (!UUID.test(t.workspace_id ?? '')) throw new Error('API_TOKENS: workspace_id must be a lowercase UUID');
    }
  }
  // The sender every outreach draft is checked against. Blank refuses drafts.
  const sender = {
    business_name: env.SENDER_BUSINESS_NAME ?? '',
    postal_address: env.SENDER_POSTAL_ADDRESS ?? '',
  };
  const configured = env.SENDER_BUSINESS_NAME || env.SENDER_POSTAL_ADDRESS;
  return { host, port, databasePath, workspace, tokens, ...(configured && { sender }) };
}
