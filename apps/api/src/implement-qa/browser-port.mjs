// Browser-evidence port for the QA job.
//
// The contract (SITE-QA-AND-ZIP-SAFETY.md §5–§6) splits one browser pass in
// two:
//
//   - a sandbox host serves the frozen export from a local static server with
//     no network egress, renders every page at 390x844 and 1280x800, and
//     records one PNG plus the runtime verdicts per page x viewport;
//   - the isolated worker validates the evidence and folds it into the QA
//     record.
//
// This module is the seam between them. An in-process render would put
// untrusted markup in the privileged API runtime, which §6 forbids, so the
// production port (createSandboxBrowserPort) runs the separate, disposable
// sandbox host (src/qa/src/implement-qa/capture.mjs: no credentials, no
// egress). No port means no browser pass ran, and the job fails closed with
// `screenshot_missing` rather than pretending a site was seen.

import { captureSite } from '../../../../src/qa/src/implement-qa/capture.mjs';

export const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
export const MAX_EVIDENCE_BYTES = 8 * 1024 * 1024;

function toBase64(value, label) {
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  if (typeof value === 'string' && value.length > 0) {
    // Already base64 from the sandbox host; keep it opaque here and let the
    // worker validate the decoded PNG bytes.
    const decoded = Buffer.from(value, 'base64');
    if (decoded.byteLength === 0) throw new TypeError(label + ' is not valid base64 or bytes');
    return value;
  }
  throw new TypeError(label + ' must be bytes or base64');
}

/**
 * Validate and serialize one browser-evidence object for the worker.
 * Throws a TypeError on a shape the worker could not honestly validate.
 */
export function normalizeEvidence(evidence) {
  if (evidence === null || evidence === undefined) return null;
  if (typeof evidence !== 'object') throw new TypeError('evidence must be an object');
  const browser = evidence.browser;
  if (typeof browser !== 'string' || browser.trim() === '') {
    throw new TypeError('evidence.browser must be the sandbox browser name');
  }
  const screenshots = evidence.screenshots;
  if (!Array.isArray(screenshots)) throw new TypeError('evidence.screenshots must be an array');

  let total = 0;
  const normalized = screenshots.map((shot, index) => {
    const label = 'evidence.screenshots[' + index + ']';
    if (typeof shot?.page !== 'string' || shot.page.length === 0) throw new TypeError(label + '.page is required');
    if (typeof shot?.viewport !== 'string' || shot.viewport.length === 0) throw new TypeError(label + '.viewport is required');
    if (typeof shot?.non_blank !== 'boolean') throw new TypeError(label + '.non_blank must be boolean');
    if (typeof shot?.horizontal_overflow !== 'boolean') throw new TypeError(label + '.horizontal_overflow must be boolean');
    if (shot.page_timeout !== undefined && typeof shot.page_timeout !== 'boolean') {
      throw new TypeError(label + '.page_timeout must be boolean when present');
    }
    if (shot.js_error !== undefined && typeof shot.js_error !== 'boolean' && typeof shot.js_error !== 'string') {
      throw new TypeError(label + '.js_error must be boolean or a message string when present');
    }
    const bytesBase64 = toBase64(shot.bytes_base64 ?? shot.bytes, label + '.bytes');
    const bytes = Buffer.from(bytesBase64, 'base64');
    if (bytes.byteLength === 0) throw new TypeError(label + '.bytes is empty');
    if (bytes.byteLength > MAX_SCREENSHOT_BYTES) throw new TypeError(label + ' exceeds ' + MAX_SCREENSHOT_BYTES + ' bytes');
    total += bytes.byteLength;
    if (total > MAX_EVIDENCE_BYTES) throw new TypeError('evidence exceeds ' + MAX_EVIDENCE_BYTES + ' bytes');
    return {
      page: shot.page,
      viewport: shot.viewport,
      bytes_base64: bytesBase64,
      non_blank: shot.non_blank,
      horizontal_overflow: shot.horizontal_overflow,
      ...(shot.page_timeout === undefined ? {} : { page_timeout: shot.page_timeout }),
      ...(shot.js_error === undefined ? {} : { js_error: shot.js_error })
    };
  });
  return { browser: browser.trim(), screenshots: normalized };
}

/**
 * A capture hook is trusted configuration, not request data: it is supplied by
 * the wiring stream (the VPS sandbox-host runner), never by an HTTP body.
 */
export function createBrowserPort({ id, capture }) {
  if (typeof id !== 'string' || id.trim() === '') throw new TypeError('browser port needs an id');
  if (typeof capture !== 'function') throw new TypeError('browser port needs a capture function');
  return Object.freeze({ id: id.trim(), capture });
}

/** The production port: real Chromium in the sandbox host. `options` is trusted config. */
export function createSandboxBrowserPort(options) {
  return createBrowserPort({ id: 'sandbox-chromium', capture: (input) => captureSite(input, options) });
}
