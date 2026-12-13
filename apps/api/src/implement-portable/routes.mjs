// HTTP surface of the portable site export stage (M2, third bullet).
//
// The scaffold owns the HTTP edge (src/server.mjs): bearer authentication,
// token scopes and workspace scoping happen once there. This module exposes
// one registration seam — `registerPortableExportRoutes({ add, scoped,
// withJson, config })` — so the wiring stream adds one call inside `createApp`
// and no export route exists outside the admin scope.
//
//   POST /v1/portable-exports
//     body: { schema_version: 1, kind: "site-export-request",
//             files: [{ path, text } | { path, base64 }] }
//     -> 201 { schema_version: 1, kind: "portable-site-export",
//              workspace_id, export_id, entry_point: "index.html",
//              export_rules_version, created_at, files: [...],
//              export_digest }
//
//   GET  /v1/portable-exports?export_id=<uuid>
//     -> 200 the same record plus the delivered text for text files, after the
//            stored bytes have been re-hashed and re-validated
//
// The workspace and actor come from the token; the request body names no
// workspace, lead, artifact, preview URL, price or deploy target. The input is
// the renderer's output — the renderer runtime owns facts → files, this stage
// owns the portable export boundary. Refusals use the portable-export
// contract's own violation vocabulary plus the small envelope vocabulary here.

import {
  EXPORT_REFUSALS,
  PORTABLE_EXPORT_ENTRY_POINT,
  PORTABLE_EXPORT_KIND,
  PORTABLE_EXPORT_SCHEMA_VERSION,
  buildPortableExport,
  normalizeExportRequest,
  withFileText,
} from './export.mjs';
import { readPortableExport, resolveExportRoot, writePortableExport } from './storage.mjs';

export const PORTABLE_EXPORT_PATHS = Object.freeze({
  exports: '/v1/portable-exports',
});

/** The declared surface, for the wiring stream and the scope probe. */
export const PORTABLE_EXPORT_ROUTES = Object.freeze([
  Object.freeze({ method: 'POST', path: PORTABLE_EXPORT_PATHS.exports, scope: 'admin', body: true }),
  Object.freeze({ method: 'GET', path: PORTABLE_EXPORT_PATHS.exports, scope: 'admin', body: false }),
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const QUERY_FIELDS = Object.freeze(['export_id']);

const refusal = (code, extra = {}) => ({
  status: EXPORT_REFUSALS[code] ?? 422,
  body: { error: code, ...extra },
});

function strictQuery(url) {
  for (const key of url.searchParams.keys()) {
    if (!QUERY_FIELDS.includes(key)) return null;
  }
  const values = url.searchParams.getAll('export_id');
  if (values.length !== 1 || !UUID.test(values[0])) return null;
  return values[0];
}

/**
 * Register the export stage's routes on the scaffold router.
 *
 * `add`, `scoped` and `withJson` are the scaffold edge's own helpers, passed
 * in by src/server.mjs, so authentication and workspace scoping are not
 * re-implemented here. `config.portableExportsDir` (or the existing
 * `artifactsDir` fallback) is the private storage root; without one the route
 * fails closed rather than writing a site somewhere unplanned.
 */
export function registerPortableExportRoutes({ add, scoped, withJson, config = {} } = {}) {
  if (typeof add !== 'function' || typeof scoped !== 'function' || typeof withJson !== 'function') {
    throw new Error('registerPortableExportRoutes needs the scaffold edge: add, scoped, withJson');
  }
  const root = resolveExportRoot(config);

  const create = (ctx, body) => {
    const normalized = normalizeExportRequest(body);
    if (!normalized.ok) return refusal(normalized.refusal, { detail: normalized.detail });
    if (!root) return refusal('export_store_unconfigured');
    const built = buildPortableExport(normalized.files, {
      workspaceId: ctx.workspaceId,
      now: typeof ctx.now === 'function' ? ctx.now : () => new Date().toISOString(),
    });
    if (!built.ok) {
      return refusal(built.refusal, built.violations
        ? { violations: built.violations }
        : { detail: built.detail });
    }
    const written = writePortableExport(root, built.record, built.files);
    if (!written.ok) return refusal(written.refusal);
    return { status: 201, body: built.record };
  };

  const read = (ctx, url) => {
    if (!root) return refusal('export_store_unconfigured');
    const exportId = strictQuery(url);
    if (exportId === null) {
      return refusal('export_request_invalid', { detail: 'query must be exactly ?export_id=<lowercase uuid>' });
    }
    const stored = readPortableExport(root, ctx.workspaceId, exportId);
    if (!stored.ok) return refusal(stored.refusal);
    if (!stored.found) return refusal('export_not_found');
    return { status: 200, body: withFileText(stored.record, stored.files) };
  };

  add('POST', PORTABLE_EXPORT_PATHS.exports, scoped('admin', withJson(create)));
  add('GET', PORTABLE_EXPORT_PATHS.exports, scoped('admin', (ctx, _req, url) => read(ctx, url)));

  return {
    root,
    paths: PORTABLE_EXPORT_PATHS,
    routes: PORTABLE_EXPORT_ROUTES,
    constants: {
      schemaVersion: PORTABLE_EXPORT_SCHEMA_VERSION,
      kind: PORTABLE_EXPORT_KIND,
      entryPoint: PORTABLE_EXPORT_ENTRY_POINT,
    },
  };
}

export {
  EXPORT_REFUSALS,
  PORTABLE_EXPORT_ENTRY_POINT,
  PORTABLE_EXPORT_KIND,
  PORTABLE_EXPORT_SCHEMA_VERSION,
  buildPortableExport,
  normalizeExportRequest,
  readPortableExport,
  resolveExportRoot,
  writePortableExport,
};
