// Local evidence runner for the claim chrome (M4 workstream A).
//
// The production entry point is the claim origin's server, which the wiring
// stream mounts on the claim host; this runner boots the same
// `createClaimCtaSurface` on a bare Node listener so the page and its two
// controls can be exercised with curl. It is the smallest way to see the
// chrome serve — the milestone requirement names something that must run.
//
//   CLAIM_CTA_FILE=<composed-claim-cta.json> \
//     node apps/preview/src/serve-claim/demo.mjs
//
// The file is a composed `claim-cta` record (the API's `{ cta }` body). The
// session and the record callbacks are fictional in-memory ones for local
// evidence only: no credential, cookie or owner data is held, and the runner
// is not a public deployment.

import fs from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

import { createClaimCtaSurface } from './surface.mjs';

export const DEMO_SESSION = Object.freeze({
  workspace_id: '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41',
  lead_ref: 'mi:harbor light repair:hastings',
  artifact_id: 'b7d4e6a1-2c59-4f83-9d0a-6e1b3c5d7f92',
  claim_id: 'claim_4f9c1e2b7a6d5f0e3c8b',
  csrf_token: 'fictional-demo-csrf-token',
});

export function createDemoServer({ ctaFile, log = console.log } = {}) {
  if (typeof ctaFile !== 'string' || ctaFile === '') {
    throw new Error('the demo needs CLAIM_CTA_FILE (a composed claim-cta JSON record)');
  }
  const parsed = JSON.parse(fs.readFileSync(ctaFile, 'utf8'));
  const cta = parsed.cta ?? parsed;
  const surface = createClaimCtaSurface({
    authorize: (req) => (req.headers.cookie ? DEMO_SESSION : null),
    loadCta: () => ({ ok: true, cta }),
    recordTierChoice: ({ choice }) => {
      log(`tier choice recorded: ${JSON.stringify(choice)}`);
      return { ok: true, choice };
    },
    recordAssistance: ({ record }) => {
      log(`assistance request recorded: ${JSON.stringify(record)}`);
      return { ok: true, record };
    },
    now: () => '2026-12-02T13:00:00.000Z',
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://claim.invalid');
    surface.handle(req, res, url).catch((error) => {
      console.error('claim demo request failed:', error.message);
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'internal_error' }));
      }
    });
  });
  return { surface, server, cta };
}

export async function main(env = process.env) {
  const ctaFile = env.CLAIM_CTA_FILE ?? process.argv[2];
  const { surface, server } = createDemoServer({ ctaFile });
  const host = env.HOST ?? '127.0.0.1';
  const port = Number(env.PORT ?? 8799);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  console.log(`claim chrome listening on http://${address.address}:${address.port}`);
  console.log(`routes: ${surface.routes.map((route) => `${route.method} ${route.path}`).join(', ')}`);
  return { surface, server, address };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('claim chrome failed to start:', error.message);
    process.exitCode = 1;
  });
}
