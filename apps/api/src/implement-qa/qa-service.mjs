// API-facing seam for the isolated QA and ZIP safety job.
//
// The generation/artifact stream calls `createQaService(...).run(...)` between
// rendering and storing a version. The service:
//
//   - pins the record to the caller's workspace and artifact id (the same
//     values the bearer token scopes every other model by),
//   - serializes the delivered bytes and any sandbox-browser evidence,
//   - hands the pass to `runQaJob`, which starts the worker as a separate,
//     resource-limited process (src/qa/src/implement-qa/run.mjs),
//   - returns the worker's faithful `site-qa-result` envelope, or a refusal.
//
// Nothing here renders markup, evaluates delivered JS, reads a credential or
// writes storage. The only environment this module touches is the sandbox
// capture hook the wiring stream injects (`browserPort`), and that hook must
// run the separate sandbox host — see browser-port.mjs.

import { budgetResult, runQaJob } from'../../../../src/qa/src/implement-qa/run.mjs';
import { normalizeEvidence } from './browser-port.mjs';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const REQUEST_SCHEMA_VERSION = 1;
const REQUEST_KIND = 'site-qa-request';

const toBytes = (file, index) => {
  if (Buffer.isBuffer(file?.bytes)) return file.bytes;
  if (file?.bytes instanceof Uint8Array) return Buffer.from(file.bytes);
  if (typeof file?.text === 'string') return Buffer.from(file.text, 'utf8');
  if (typeof file?.bytes_base64 === 'string') {
    const bytes = Buffer.from(file.bytes_base64, 'base64');
    if (bytes.byteLength === 0) throw new TypeError('files[' + index + '].bytes_base64 is not valid base64');
    return bytes;
  }
  throw new TypeError('files[' + index + '] needs bytes, text or bytes_base64');
};

const normalizeFiles = (files) => {
  if (!Array.isArray(files) || files.length === 0) throw new TypeError('files must be a non-empty array');
  return files.map((file, index) => {
    if (typeof file?.path !== 'string' || file.path.length === 0) throw new TypeError('files[' + index + '].path is required');
    return { path: file.path, bytes_base64: toBytes(file, index).toString('base64') };
  });
};

const normalizeArchive = (archive) => {
  if (archive === null || archive === undefined) return null;
  if (Buffer.isBuffer(archive) || archive instanceof Uint8Array) {
    const bytes = Buffer.isBuffer(archive) ? archive : Buffer.from(archive);
    return bytes.byteLength === 0 ? null : { bytes_base64: bytes.toString('base64') };
  }
  if (typeof archive === 'string' && archive.length > 0) return { bytes_base64: archive };
  if (typeof archive?.bytes_base64 === 'string' && archive.bytes_base64.length > 0) {
    return { bytes_base64: archive.bytes_base64 };
  }
  if (typeof archive?.bytes === 'string' && archive.bytes.length > 0) return { bytes_base64: archive.bytes };
  if (archive?.bytes instanceof Uint8Array) return { bytes_base64: Buffer.from(archive.bytes).toString('base64') };
  throw new TypeError('archive must be a ZIP buffer, base64 string or { bytes_base64 }');
};

const badRequest = (detail) => ({ ok: false, error: 'request_invalid', detail });

/**
 * @param {object} [options]
 * @param {() => string} [options.now] the clock the API injects elsewhere
 * @param {Function} [options.run] runQaJob; a test seam, production default
 * @param {Function} [options.runQa] alias accepted for readability at wiring
 * @param {object} [options.browserPort] { id, capture } hook to the sandbox host
 * @param {object} [options.limits] host overrides for the worker (tests only)
 */
export function createQaService({
  now = () => new Date().toISOString(),
  run,
  runQa,
  browserPort = null,
  limits = {}
} = {}) {
  const invoke = run ?? runQa ?? runQaJob;
  if (typeof invoke !== 'function') throw new TypeError('createQaService needs a run function');
  if (browserPort !== null) {
    if (typeof browserPort?.capture !== 'function') throw new TypeError('browserPort.capture must be a function');
  }

  return {
    /**
     * Run one QA pass.
     *
     * Input is the generation stream's own data:
     *   { workspaceId, artifactId, generatedAt, files: [{path, bytes|text|bytes_base64}],
     *     archive?: Buffer|base64|{bytes_base64},
     *     evidence?: browser evidence, capture?: () => evidence }
     *
     * `workspaceId` must be the token's workspace, never a body field: the
     * caller (the generation route) owns that derivation.
     */
    async run(input = {}) {
      const workspaceId = input.workspaceId;
      const artifactId = input.artifactId;
      if (!UUID.test(workspaceId ?? '')) return badRequest('workspaceId must be a lowercase uuid from the token');
      if (!UUID.test(artifactId ?? '')) return badRequest('artifactId must be a lowercase uuid');

      let files;
      let archive;
      let evidence;
      try {
        files = normalizeFiles(input.files);
        archive = normalizeArchive(input.archive);
        let supplied = input.evidence ?? (input.capture ? await input.capture() : null);
        if (!supplied && browserPort) {
          supplied = await browserPort.capture({ workspaceId, artifactId, generatedAt: input.generatedAt, files });
        }
        evidence = normalizeEvidence(supplied);
      } catch (error) {
        if (error?.code === 'qa_budget_exceeded') {
          // §6: a killed pass is a recorded fail, never a silent skip.
          return {
            ok: false,
            error: error.code,
            breach: error.breach,
            detail: error.message,
            result: budgetResult(
              { workspace_id: workspaceId, artifact_id: artifactId, generated_at: input.generatedAt ?? now(), files },
              error.breach,
              error.measured
            )
          };
        }
        if (error?.code === 'qa_browser_failed') return { ok: false, error: error.code, detail: error.message };
        return badRequest(error?.message ?? 'invalid QA input');
      }

      const request = {
        schema_version: REQUEST_SCHEMA_VERSION,
        kind: REQUEST_KIND,
        workspace_id: workspaceId,
        artifact_id: artifactId,
        generated_at: Number.isFinite(Date.parse(input.generatedAt ?? '')) ? input.generatedAt : now(),
        files,
        ...(archive ? { archive } : {}),
        ...(evidence ? { evidence } : {})
      };

      const answer = await invoke(request, limits);
      if (answer?.ok === true) {
        return { ok: true, result: answer.result, archive: answer.archive };
      }
      return {
        ok: false,
        error: typeof answer?.error === 'string' ? answer.error : 'qa_worker_failed',
        ...(typeof answer?.detail === 'string' ? { detail: answer.detail } : {}),
        ...(answer?.breach ? { breach: answer.breach } : {}),
        ...(answer?.result ? { result: answer.result } : {}),
        ...(Array.isArray(answer?.violations) ? { violations: answer.violations } : {})
      };
    }
  };
}

export { normalizeEvidence };
