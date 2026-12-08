// Outbound-network guard for M1 acceptance tests (workstream AZ).
//
// "Operator can qualify a lead without external calls"
// (docs/contracts/LEAD-QUERY-AND-OPERATOR-VIEWS.md §6: a qualification
// action reads recorded evidence only and performs no external calls) is
// proven by making every standard outbound path throw and asserting the
// action still succeeds — plus recording every attempt so a silent call
// fails the test even when it is caught and ignored by app code.
//
// Guarded paths: `globalThis.fetch`, and `request`/`get` on the default
// export objects of `node:http` and `node:https` (the outbound surface a
// zero-dependency Node app uses; inbound `createServer` is untouched).
// Calls to allowed origins (for example the app's own API origin, when a
// dashboard proxies a qualification) are recorded but pass through to the
// real network.
//
// Scope note: this guard covers the standard outbound HTTP surface. It
// does not claim to block raw sockets or DNS — a zero-dependency app has
// no reason to use them for a read-evidence-and-write-audit action, and the
// acceptance line is about the app making no external calls, which this
// guard observes completely at the HTTP layer.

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

function urlFromRequestArgs(urlOrOptions, options) {
  try {
    if (typeof urlOrOptions === 'string') return urlOrOptions;
    if (urlOrOptions instanceof URL) return urlOrOptions.href;
    const opts = urlOrOptions && typeof urlOrOptions === 'object' ? urlOrOptions : options;
    if (opts && typeof opts === 'object') {
      const protocol = opts.protocol || 'http:';
      const host = opts.host || opts.hostname || 'localhost';
      const port = opts.port ? `:${opts.port}` : '';
      const basePath = opts.path || '/';
      return `${protocol}//${host}${port}${basePath}`;
    }
  } catch {
    /* fall through */
  }
  return String(urlOrOptions);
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

  const isAllowed = (url) => {
    if (allow.length === 0) return false;
    return allow.some((base) => typeof url === 'string' && url.startsWith(base));
  };

  const refuseOrPass = (kind, url, passThrough, args) => {
    calls.push({ kind, url });
    if (!isAllowed(url)) {
      throw new Error(
        `AC-001 guard: unexpected external ${kind} call to "${url}" — the qualification path must make no external calls`,
      );
    }
    return passThrough(...args);
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = function guardedFetch(input, init) {
    return refuseOrPass('fetch', urlFromFetchInput(input), originalFetch, [input, init]);
  };

  const originals = new Map();
  const patchModule = (mod, label) => {
    for (const name of ['request', 'get']) {
      const original = mod[name];
      originals.set(`${label}.${name}`, original);
      mod[name] = function guardedModuleCall(urlOrOptions, ...rest) {
        return refuseOrPass(
          `${label}.${name}`,
          urlFromRequestArgs(urlOrOptions, rest[0]),
          original,
          [urlOrOptions, ...rest],
        );
      };
    }
  };
  patchModule(http, 'http');
  patchModule(https, 'https');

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
      const disallowed = calls.filter((call) => !isAllowed(call.url));
      if (disallowed.length > 0) {
        throw new Error(
          `${label}: ${disallowed.length} call(s) beyond the allowed origins: ` +
            disallowed.map((call) => `${call.kind} → ${call.url}`).join('; '),
        );
      }
    },
    restore() {
      globalThis.fetch = originalFetch;
      for (const [key, original] of originals) {
        const [moduleName, name] = key.split('.');
        (moduleName === 'http' ? http : https)[name] = original;
      }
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
