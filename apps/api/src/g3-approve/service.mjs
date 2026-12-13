// The G3 approval service: the one place the decision table in
// docs/contracts/GENERATION-APPROVAL.md becomes an HTTP-visible state change.
//
// It composes three parts:
// - the read-only artifact store/directory (immutable versions and lineage);
// - the append-only decision log (the human decisions);
// - `src/approval/approval-rules.mjs`, the executable contract, so the route
//   cannot drift from the fixture rehearsal in tests/approval-check.mjs.
//
// The stored `approval_state` in `generation.json` is the version's initial
// state; the human decision log is replayed on every read to derive the
// current state. Approval state is therefore never trusted from a caller and
// never written back over immutable bytes. A version is outreach-eligible
// only when the derived state is `approved` AND the recorded QA result is
// `pass`; every other path — rejected, revoked, QA-failed, draft, a corrupted
// record — answers false, so rejected output cannot be contacted by
// construction.
//
// Decisions are serialized per artifact in-process (ADR 0006: one API process
// on the VPS). A duplicate or concurrent decision re-reads the derived state
// under that lock, so exactly one record wins and the other is refused
// `already_decided`.

import {
  DECISIONS,
  decide,
  outreachEligible,
} from '../../../../src/approval/approval-rules.mjs';
import { createArtifactReader, sha256Hex } from './artifact-reader.mjs';
import { createDecisionLog, DECISION_KIND } from './decision-log.mjs';

export { DECISION_KIND };
export const VERSION_KIND = 'artifact-version';

const CONTENT_TYPES = Object.freeze({
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  pdf: 'application/pdf',
  webmanifest: 'application/manifest+json',
});

export const contentTypeFor = (filePath) => {
  const extension = /\.([a-z0-9]+)$/i.exec(String(filePath))?.[1]?.toLowerCase();
  return CONTENT_TYPES[extension] ?? 'application/octet-stream';
};

const qaResultOf = (version) => {
  const result = version?.generation?.qa?.result;
  return result === 'pass' || result === 'fail' ? result : 'fail';
};

// Replay the append-only decision records through the contract's own
// `decide()` so the read model and the write gate share one source of truth.
// A record that no longer replays is ignored (the state stays fail-closed for
// eligibility); only a recorded approve can ever produce `approved`.
export function deriveApproval(version, { decisions = [], valid = true } = {}) {
  const initial = version?.generation?.approval_state;
  let state = initial;
  let approvalAt = version?.generation?.approval_at ?? null;
  let replayFailed = !valid;
  const qaResult = qaResultOf(version);
  const storedHash = version?.generation?.bundle_zip_sha256;

  for (const record of decisions) {
    const result = decide(
      { approval_state: state, qa_result: qaResult, bundle_zip_sha256: storedHash },
      record,
      { attempts: 0, spent_micro_usd: 0 },
    );
    if (!result.ok) {
      // A stored record that no longer replays is a tampered/corrupt log.
      // Keep the derived state where it is and force eligibility closed.
      replayFailed = true;
      continue;
    }
    if (record.decision !== 'regenerate') approvalAt = record.decided_at;
    state = result.state;
  }

  return {
    approval_state: state,
    approval_at: approvalAt,
    qa_result: qaResult,
    replay_valid: !replayFailed,
    outreach_eligible: !replayFailed && outreachEligible({ approval_state: state, qa_result: qaResult }),
  };
}

export function buildDecisionRecord({ workspaceId, artifactId, leadRef, body }) {
  const record = {
    schema_version: 1,
    kind: DECISION_KIND,
    workspace_id: workspaceId,
    lead_ref: leadRef,
    artifact_id: artifactId,
    decision: body?.decision,
    reviewer: typeof body?.reviewer === 'string' ? body.reviewer : '',
    decided_at: typeof body?.decided_at === 'string' ? body.decided_at : '',
  };
  if (typeof body?.reason === 'string') record.reason = body.reason;
  if (typeof body?.bundle_zip_sha256 === 'string') record.bundle_zip_sha256 = body.bundle_zip_sha256;
  return record;
}

function versionRecord(version, log, { includeText = true } = {}) {
  const derived = deriveApproval(version, log);
  const generation = {
    ...version.generation,
    approval_state: derived.approval_state,
    approval_at: derived.approval_at,
  };
  const files = version.files.map((file) => ({
    path: file.path,
    bytes: file.bytes.byteLength,
    sha256: file.sha256,
    ...(includeText ? { text: file.text } : {}),
  }));
  return {
    schema_version: 1,
    kind: VERSION_KIND,
    workspace_id: version.generation.workspace_id,
    artifact_id: version.artifact_id,
    lead_ref: version.generation.lead_ref,
    template_id: version.generation.template_id,
    template_version: version.generation.template_version,
    lineage_ordinal: version.generation.lineage_ordinal,
    supersedes: version.generation.supersedes ?? null,
    approval_state: derived.approval_state,
    approval_at: derived.approval_at,
    generated_at: version.generation.generated_at,
    bundle_zip_sha256: version.generation.bundle_zip_sha256,
    qa: generation.qa,
    manifest: version.manifest,
    generation,
    files,
    decisions: log.decisions,
    outreach_eligible: derived.outreach_eligible,
  };
}

function lockKey(workspaceId, artifactId) {
  return `${workspaceId}:${artifactId}`;
}

/**
 * Build the approval service over one artifact directory, or an injected
 * store of the same shape (the renderer's `createArtifactStore`).
 */
export function createApprovalService({
  store,
  artifactsDir,
  decisionsDir,
} = {}) {
  const artifactStore = store ?? createArtifactReader({ artifactsDir });
  const log = createDecisionLog({ artifactsDir: decisionsDir ?? artifactsDir });
  const locks = new Map();

  const configured = Boolean(artifactStore && log);

  function withLock(key, run) {
    const previous = locks.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const queued = previous.then(() => gate);
    locks.set(key, queued);
    return previous
      .then(run)
      .finally(() => {
        release();
        if (locks.get(key) === queued) locks.delete(key);
      });
  }

  const readLog = (workspaceId, artifactId) => log.read(workspaceId, artifactId);

  const readVersion = (workspaceId, artifactId) => artifactStore.readVersion(workspaceId, artifactId);

  return {
    configured,
    readVersion,

    /** Every version of the token workspace, newest lineage first. */
    listArtifacts(workspaceId) {
      if (!configured) return { ok: false, refusal: 'artifacts_unconfigured' };
      const records = artifactStore.listVersions(workspaceId).map((summary) => {
        const version = artifactStore.readVersion(workspaceId, summary.artifact_id);
        if (!version) return null;
        return versionRecord(version, readLog(workspaceId, version.artifact_id), { includeText: false });
      }).filter(Boolean);
      return { ok: true, artifacts: records };
    },

    /** One version with its derived state, or `null` for unknown/other tenant. */
    getArtifact(workspaceId, artifactId) {
      if (!configured) return { ok: false, refusal: 'artifacts_unconfigured' };
      const version = artifactStore.readVersion(workspaceId, artifactId);
      if (!version) return { ok: false, notFound: true };
      return {
        ok: true,
        artifact: versionRecord(version, readLog(workspaceId, artifactId)),
      };
    },

    /** The append-only decision log for one version, or `null` if it is unknown. */
    listDecisions(workspaceId, artifactId) {
      if (!configured) return { ok: false, refusal: 'artifacts_unconfigured' };
      const version = artifactStore.readVersion(workspaceId, artifactId);
      if (!version) return { ok: false, notFound: true };
      return { ok: true, decisions: readLog(workspaceId, artifactId).decisions };
    },

    /**
     * Apply one G3 decision. Returns `{ ok: true, result }` or a stable
     * refusal from the approval contract; a refusal writes nothing.
     */
    decide(workspaceId, artifactId, body) {
      if (!configured) return Promise.resolve({ ok: false, refusal: 'artifacts_unconfigured' });
      return withLock(lockKey(workspaceId, artifactId), () => {
        const version = artifactStore.readVersion(workspaceId, artifactId);
        if (!version) return { ok: false, notFound: true };

        const current = deriveApproval(version, readLog(workspaceId, artifactId));
        // An unreadable or unreplayable log hides the real state: decide nothing.
        if (!current.replay_valid) return { ok: false, refusal: 'decision_log_invalid' };
        const lineage = artifactStore.readLineage(workspaceId, version.generation.lead_ref);
        const record = buildDecisionRecord({
          workspaceId,
          artifactId,
          leadRef: version.generation.lead_ref,
          body,
        });

        const verdict = decide(
          {
            approval_state: current.approval_state,
            qa_result: current.qa_result,
            bundle_zip_sha256: version.generation.bundle_zip_sha256,
          },
          record,
          lineage,
        );
        if (!verdict.ok) return { ok: false, refusal: verdict.refusal };

        if (verdict.authorized_attempt !== undefined) record.authorizes_attempt = verdict.authorized_attempt;
        try {
          log.append(workspaceId, artifactId, record);
        } catch (error) {
          return { ok: false, refusal: error.code === 'decision_log_conflict' ? 'already_decided' : 'decision_log_unavailable' };
        }

        return {
          ok: true,
          result: {
            artifact_id: artifactId,
            approval_state: verdict.state,
            approval_at: verdict.state === 'approved' ? verdict.decided_at : current.approval_at,
            decision: record.decision,
            decided_at: verdict.decided_at,
            ...(record.authorizes_attempt === undefined ? {} : { authorizes_attempt: record.authorizes_attempt }),
          },
        };
      });
    },

    /** One preview file's bytes, only for a draft or approved version. */
    readFile(workspaceId, artifactId, requestedPath) {
      if (!configured) return { ok: false, refusal: 'artifacts_unconfigured' };
      const version = artifactStore.readVersion(workspaceId, artifactId);
      if (!version) return { ok: false, notFound: true };
      const derived = deriveApproval(version, readLog(workspaceId, artifactId));
      if (!derived.replay_valid || (derived.approval_state !== 'draft' && derived.approval_state !== 'approved')) {
        return { ok: false, refusal: 'version_not_previewable' };
      }
      let decoded;
      try {
        decoded = decodeURIComponent(requestedPath);
      } catch {
        return { ok: false, refusal: 'file_not_found' };
      }
      const file = version.files.find((candidate) => candidate.path === decoded);
      if (!file) return { ok: false, refusal: 'file_not_found' };
      return {
        ok: true,
        bytes: file.bytes,
        sha256: file.sha256,
        contentType: contentTypeFor(file.path),
        path: file.path,
      };
    },

    /** The stored ZIP, only when the derived state is outreach-eligible. */
    readBundle(workspaceId, artifactId) {
      if (!configured) return { ok: false, refusal: 'artifacts_unconfigured' };
      const version = artifactStore.readVersion(workspaceId, artifactId);
      if (!version) return { ok: false, notFound: true };
      const derived = deriveApproval(version, readLog(workspaceId, artifactId));
      if (!derived.outreach_eligible) return { ok: false, refusal: 'version_not_eligible' };
      if (!version.bundle_zip) return { ok: false, refusal: 'bundle_unavailable' };
      const digest = version.generation.bundle_zip_sha256;
      if (typeof digest !== 'string') return { ok: false, refusal: 'bundle_mismatch' };
      if (sha256Hex(version.bundle_zip) !== digest) return { ok: false, refusal: 'bundle_mismatch' };
      return { ok: true, bytes: version.bundle_zip, sha256: digest, contentType: 'application/zip' };
    },

    /** Exposed for the wiring stream and tests; never used to write bytes. */
    get store() { return artifactStore; },
    get decisionLog() { return log; },
  };
}

export { DECISIONS };
export default { createApprovalService, deriveApproval };
