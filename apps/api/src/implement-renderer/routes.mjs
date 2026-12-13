// HTTP surface of the renderer runtime (M2, first bullet).
//
// One route, exact-path, registered from the scaffold's authenticated edge:
//
//   POST /v1/generation/drafts   (admin scope)
//     body: the contract's business brief (SITE-TEMPLATES-AND-RENDERER.md §4)
//     → 200 the immutable artifact record for the rendered version
//     → 400/409/422/502 { error } from the renderer's own vocabulary
//          (brief_invalid, template_unknown, pack_invalid, slot_unknown,
//           budget_exceeded, adapter_unavailable, cap_exhausted,
//           budget_exhausted, artifacts_unconfigured)
//
// The workspace and actor come from the bearer token via the edge's `scoped`
// wrapper — the route never reads them from the body, and the request body is
// parsed by the edge's `withJson` (one JSON object, size-capped). A refused
// brief writes nothing: the render, the offline QA gate and the store commit
// all happen after every refusal has been decided.
//
// The scaffold owns the HTTP edge (`src/server.mjs`) and the wiring stream adds
// the one registration call inside `createApp` after the store is open:
//
//   registerRendererRoutes({
//     add: (method, path, handler) => router.add(method, path, handler),
//     scoped, withJson, db, config, now,
//   });
//
// `db` is accepted for symmetry with the other areas and intentionally unused:
// this slice writes no D1 mirror (the storage contract defers that to the
// platform workstream), so generation needs no table and no migration.
//
// Artifact reads (list/read, preview files, bundle.zip, decisions) are the
// artifact and approval streams' surface; this registration writes the version
// those routes read, in the layout `implement-versioned/storage.mjs` already
// verifies.

import { createArtifactStore } from './artifact-store.mjs';
import { createGenerationService } from './generation.mjs';
import { createPackRegistry } from './packs.mjs';

export const RENDERER_PATHS = Object.freeze({
  generation: '/v1/generation/drafts',
});

export const RENDERER_ROUTES = Object.freeze([
  Object.freeze({ method: 'POST', path: RENDERER_PATHS.generation, scope: 'admin', body: 'business-brief' }),
]);

export function registerRendererRoutes({
  add,
  scoped,
  withJson,
  config = {},
  now,
  service,
  store,
  packRegistry,
  env,
  db: _db,
} = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerRendererRoutes needs the scaffold edge: add, scoped and withJson');
  }

  const registry = packRegistry ?? createPackRegistry({ packDir: config.renderer?.packsDir });
  const artifactStore = store ?? createArtifactStore({ artifactsDir: config.artifactsDir });
  const generation = service ?? createGenerationService({
    packRegistry: registry,
    store: artifactStore,
    config,
    now,
    env,
  });

  add(
    'POST',
    RENDERER_PATHS.generation,
    scoped('admin', withJson((ctx, body) => generation.generate(ctx, body))),
  );

  return { generation, store: artifactStore, packs: registry, paths: RENDERER_PATHS };
}
