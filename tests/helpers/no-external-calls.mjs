// Outbound-network guard for M1 acceptance tests (workstream AZ).
//
// "Operator can qualify a lead without external calls"
// (docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md §6: a qualification
// action reads recorded evidence only and performs no external calls) is
// proven by making every standard outbound path throw and asserting the
// action still succeeds — plus recording every attempt so a silent call
// fails the test even when it is caught and ignored by app code.
//
// Guarded layers — three, because Node's named ESM imports snapshot the
// module functions at link time: patching the module objects alone cannot
// see `import { request } from 'node:http'` (verified on Node 22/24), so
// the guard also intercepts the one step every outbound client request
// still takes at call time, whatever reference the app holds:
//   1. `globalThis.fetch` — every fetch() call, whatever pool it uses.
//   2. `request`/`get` on the `node:http` and `node:https` module
//      objects — the default-export and require() surface.
//   3. `Agent.prototype.createConnection` on both modules' `Agent`
//      classes — the socket-creation step every agent-backed request
//      resolves through the prototype when it RUNS, which is also where
//      named-import snapshots of `request`/`get` land (the original
//      functions still ask their agent for the connection at call time).
// An allowed call may therefore be recorded twice (the call and its
// socket); both entries are allowed, and only calls beyond the allowed
// origins fail a test.
//
// Allowed origins are compared as EXACT effective origins (URL parse →
// origin), never string prefixes: a different port on the same host, or
// a hostname that merely starts with the allowed origin, never passes.
// A URL that cannot be parsed is never allowed — fail closed — but is
// still recorded, so the attempt is visible in the failure message.
//
// The test driver sits deliberately OUTSIDE all three layers:
// tests/helpers/http-app.mjs captures a pristine `fetch` at module load
// and drives the apps through it, so the guard counts app egress only,
// never the test's own requests to the app under test (undici keeps its
// own sockets and never touches the patched surfaces).
//
// Scope note: this guard covers the standard outbound HTTP surface at
// call time. A reference captured before the guard installs (like the
// driver's) or a raw socket opened without the HTTP/agent machinery is
// outside what it can observe — a zero-dependency app has no reason to
// use either for a read-evidence-and-write-audit action, and the
// acceptance line is about the app making no external calls, which this
// guard observes completely at the HTTP layer. Inbound `createServer`
// sockets are never touched.

import http from 'node:http';
import https from 'node:https';

function urlFromFetchInput(input) {
  try {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    if (input && typeof input.url === 'string') return input.url; // Request
  } catch {
    /* fall through */
  }
  return String(input);
}

// Options-object calls carry no protocol of their own when the caller
// relies on the module (`https.request({ host, port })` is https): the
// module's default protocol fills it in so the effective origin is true.
function urlFromRequestArgs(urlOrOptions, options, defaultProtocol) {
  try {
    if (typeof urlOrOptions === 'string') return urlOrOptions;
    if (urlOrOptions instanceof URL) return urlOrOptions.href;
    const opts = urlOrOptions && typeof urlOrOptions === 'object' ? urlOrOptions : options;
    if (opts && typeof opts === 'object') {
      const protocol = opts.protocol || defaultProtocol;
      const host = opts.host || opts.hostname || 'localhost';
      const port = opts.port != null ? `:${opts.port}` : '';
      const basePath = opts.path || '/';
      return `${protocol}//${host}${port}${basePath}`;
    }
  } catch {
    /* fall through */
  }
  return String(urlOrOptions);
}

// The agent layer sees socket options, not URLs: build the effective URL
// the same way, with the owning module's protocol when none is present.
function urlFromAgentOptions(options, defaultProtocol) {
  const protocol = options?.protocol || defaultProtocol;
  const host = options?.host || options?.hostname || 'localhost';
  const port = options?.port != null ? `:${options.port}` : '';
  return `${protocol}//${host}${port}${options?.path || '/'}`;
}

/** The exact effective origin of a URL string, or null when unparseable. */
function effectiveOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Install the outbound guard. Returns:
 *   - `calls`: every attempted call, allowed or not, as { kind, url }
 *   - `assertNone(label)`: throws when any call was attempted at all
 *   - `assertNoneBeyondAllowed(label)`: throws when any call outside the
 *     allowed origins was attempted
 *   - `restore()`: puts every patched function back — always call it
 *     (wrap tests in try/finally)
 */
export function guardOutbound({ allow = [] } = {}) {
  const calls = [];

  // Exact effective origins only (review BH): a string-prefix allowlist
  // would let `http://127.0.0.1:87871` pass for `http://127.0.0.1:8787`.
  const allowedOrigins = new Set(
    allow.map((base) => effectiveOrigin(String(base))).filter((origin) => origin !== null),
  );

  const isAllowedUrl = (url) => {
    if (allowedOrigins.size === 0) return false;
    const origin = effectiveOrigin(url);
    return origin !== null && allowedOrigins.has(origin);
  };

  const refuseOrPass = (kind, url, passThrough, args, thisArg) => {
    calls.push({ kind, url });
    if (!isAllowedUrl(url)) {
      throw new Error(
        `AC-001 guard: unexpected external ${kind} call to "${url}" — the qualification path must make no external calls`,
      );
    }
    return thisArg === undefined ? passThrough(...args) : passThrough.apply(thisArg, args);
  };

  // Layer 1: the global fetch surface.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = function guardedFetch(input, init) {
    return refuseOrPass('fetch', urlFromFetchInput(input), originalFetch, [input, init]);
  };

  const restoreFns = [];

  // Layer 2: the module functions (default-export and require() surface).
  const patchModuleFunctions = (mod, label, defaultProtocol) => {
    for (const name of ['request', 'get']) {
      const original = mod[name];
      mod[name] = function guardedModuleCall(urlOrOptions, ...rest) {
        return refuseOrPass(
          `${label}.${name}`,
          urlFromRequestArgs(urlOrOptions, rest[0], defaultProtocol),
          original,
          [urlOrOptions, ...rest],
        );
      };
      restoreFns.push(() => {
        mod[name] = original;
      });
    }
  };
  patchModuleFunctions(http, 'http', 'http:');
  patchModuleFunctions(https, 'https', 'https:');

  // Layer 3: the agent socket-creation step. `Agent.prototype.createConnection`
  // is resolved through the prototype when a request RUNS, so this layer
  // also catches named-import snapshots and pre-guard destructured
  // references of request/get — the calls layer 2 can no longer see.
  const patchAgentConnection = (mod, label, defaultProtocol) => {
    const proto = mod.Agent.prototype;
    const original = proto.createConnection;
    proto.createConnection = function guardedAgentCreateConnection(options, ...rest) {
      return refuseOrPass(
        `${label}.agent`,
        urlFromAgentOptions(options, defaultProtocol),
        original,
        [options, ...rest],
        this,
      );
    };
    restoreFns.push(() => {
      proto.createConnection = original;
    });
  };
  patchAgentConnection(http, 'http', 'http:');
  patchAgentConnection(https, 'https', 'https:');

  return {
    calls,
    assertNone(label = 'AC-001') {
      if (calls.length > 0) {
        throw new Error(
          `${label}: expected zero outbound calls, got ${calls.length}: ` +
            calls.map((call) => `${call.kind} → ${call.url}`).join('; '),
        );
      }
    },
    assertNoneBeyondAllowed(label = 'AC-001') {
      const disallowed = calls.filter((call) => !isAllowedUrl(call.url));
      if (disallowed.length > 0) {
        throw new Error(
          `${label}: ${disallowed.length} call(s) beyond the allowed origins: ` +
            disallowed.map((call) => `${call.kind} → ${call.url}`).join('; '),
        );
      }
    },
    restore() {
      globalThis.fetch = originalFetch;
      for (const restore of restoreFns) restore();
    },
  };
}

/**
 * Run `fn` with the outbound network guarded, always restoring the patched
 * functions. Asserts zero calls beyond `allow` before returning.
 */
export async function withNoExternalCalls(options, label, fn) {
  const guard = guardOutbound(options);
  try {
    const result = await fn(guard);
    guard.assertNoneBeyondAllowed(label);
    return { result, calls: guard.calls };
  } finally {
    guard.restore();
  }
}

export default { guardOutbound, withNoExternalCalls };
