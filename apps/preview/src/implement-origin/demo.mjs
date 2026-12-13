// Local evidence runner for the untrusted preview origin.
//
// The production entry point is src/server.mjs (wiring stream). This runner
// boots the same `createPreviewOrigin` surface on a bare Node listener so the
// sandbox can be exercised with curl — the M3 requirement names something that
// must run, and this is the smallest way to see it serve.
//
//   PREVIEW_PROJECTION_FILE=<file> PREVIEW_ARTIFACT_ROOT=<dir> \
//     node apps/preview/src/implement-origin/demo.mjs
//
// It holds no secret: the environment is checked at boot with
// `assertOriginEnvironment`, and a credential belonging to an authenticated
// origin refuses startup. It is not a public deployment.

import http from 'node:http';
import { pathToFileURL } from 'node:url';

import { createPreviewOrigin } from './origin.mjs';

export function createDemoServer(env = process.env) {
  // The provisioned environment, not the ambient shell: the untrusted origin
  // may hold exactly these settings (capabilities.mjs).
  const provisioned = {
    HOST: env.HOST,
    PORT: env.PORT,
    PREVIEW_PROJECTION_FILE: env.PREVIEW_PROJECTION_FILE,
    PREVIEW_ARTIFACT_ROOT: env.PREVIEW_ARTIFACT_ROOT,
    PREVIEW_NOW: env.PREVIEW_NOW,
  };
  const origin = createPreviewOrigin({
    projectionFile: env.PREVIEW_PROJECTION_FILE,
    artifactRoot: env.PREVIEW_ARTIFACT_ROOT,
    now: env.PREVIEW_NOW ? () => env.PREVIEW_NOW : undefined,
    env: provisioned,
    log: (event) => console.log(JSON.stringify(event)),
  });
  const server = http.createServer((req, res) => {
    origin.handle(req, res, URL.canParse(req.url, 'http://localhost') ? new URL(req.url, 'http://localhost') : null);
  });
  return { origin, server };
}

export async function main(env = process.env) {
  const { origin, server } = createDemoServer(env);
  const host = env.HOST ?? '127.0.0.1';
  const port = Number(env.PORT ?? 8799);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  console.log(`preview origin listening on http://${address.address}:${address.port}`);
  console.log(`routes: ${origin.routes.map((route) => `${route.method} ${route.path}`).join(', ')}`);
  console.log(`capabilities: ${JSON.stringify(origin.capabilities)}`);
  return { origin, server, address };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('preview origin failed to start:', error.message);
    process.exitCode = 1;
  });
}
