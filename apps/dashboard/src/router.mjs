// Scaffold router: exact method + path matching, nothing more. Feature slices
// register an area's routes from src/server.mjs (see src/README.md) so
// matching stays centralized: authentication and workspace scoping can then
// be added once at the HTTP edge by the owning M1 stream, instead of per
// route.
//
// The scaffold answers 404 for anything unmatched, including a known path
// with the wrong method; a 405 distinction can arrive with the first real
// area if a contract needs it. Query strings are not part of matching — the
// server strips them before lookup.
//
// Duplicated from apps/api on purpose at scaffold size: sharing happens
// through packages/ when a real shared module earns it, never by importing
// across apps (.seos/bans.json: apps-talk-over-http).

export function createRouter() {
  const routes = [];

  const router = {
    add(method, path, handler) {
      routes.push({ method: String(method).toUpperCase(), path, handler });
      return router;
    },
    find(method, path) {
      return routes.find((route) => route.method === method && route.path === path) ?? null;
    },
    get routes() {
      return routes.slice();
    },
  };

  return router;
}
