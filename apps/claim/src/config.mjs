// Config for the claim app. Every knob is read from the environment; nothing
// an operator may need to change per environment is hardcoded, and no
// credential ever lives here (AGENTS.md: read credentials from the
// environment, never commit them). See .env.example at the repo root.
//
// The claim origin is the authenticated owner origin
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §1): its own host,
// its own session cookie, its own service token to the API. It never shares
// a host, cookie or key with the preview, dashboard or API origins.

const DEFAULT_HOST = '127.0.0.1'; // loopback: the VPS reverse proxy is the only public edge
const DEFAULT_PORT = 8791;
const HEX64 = /^[0-9a-f]{64}$/;

// The four knobs the owner surface needs. All or none: a bare process starts
// for /healthz, and a half-configured one refuses to start rather than
// serving a claim page that cannot sign anyone in.
const CLAIM_KNOBS = ['CLAIM_ORIGIN', 'API_ORIGIN', 'CLAIM_API_TOKEN', 'CLAIM_SESSION_KEY_HEX'];

function originOf(value, label, { allowHttp }) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} must be an absolute origin`);
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  const httpOk = allowHttp || local;
  if (!(url.protocol === 'https:' || (httpOk && url.protocol === 'http:'))) {
    throw new Error(`${label} must use https`);
  }
  if (url.origin !== String(value).replace(/\/$/, '')) throw new Error(`${label} must be an origin with no path`);
  return url.origin;
}

export function loadConfig(env = process.env) {
  const host = env.HOST ?? DEFAULT_HOST;
  const port = Number(env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer between 0 and 65535, got: ${env.PORT}`);
  }

  const present = CLAIM_KNOBS.filter((name) => env[name] !== undefined && env[name] !== '');
  if (present.length === 0) return { host, port };
  if (present.length !== CLAIM_KNOBS.length) {
    const missing = CLAIM_KNOBS.filter((name) => !present.includes(name));
    throw new Error(`claim origin is half configured; also set ${missing.join(', ')}`);
  }
  if (!HEX64.test(env.CLAIM_SESSION_KEY_HEX)) {
    throw new Error('CLAIM_SESSION_KEY_HEX must be 64 lowercase hex characters');
  }
  if (!String(env.CLAIM_API_TOKEN).trim()) throw new Error('CLAIM_API_TOKEN must be non-empty');

  return {
    host,
    port,
    claim: {
      origin: originOf(env.CLAIM_ORIGIN, 'CLAIM_ORIGIN', { allowHttp: false }),
      // The API listens on loopback or the private network beside this
      // process, so plain http is allowed for it.
      apiOrigin: originOf(env.API_ORIGIN, 'API_ORIGIN', { allowHttp: true }),
      apiToken: env.CLAIM_API_TOKEN,
      sessionKeyHex: env.CLAIM_SESSION_KEY_HEX,
    },
  };
}
