// Append-only G3 decision log.
//
// docs/contracts/GENERATION-APPROVAL.md §2 makes every decision a durable,
// append-only record; a correction is a new decision, never an edit. §7
// leaves the persistence location open between the D1 mirror and the artifact
// directory, and the storage contract's write-once version prefixes must not
// gain mutable files. This log therefore lives beside the versions, not
// inside one:
//
//   <artifactsRoot>/.approval/<workspace_id>/<artifact_id>/<ordinal>-<uuid>.json
//
// The `.approval` segment is not a UUID, so the artifact reader never mistakes
// it for a workspace. The workspace id is always in the path, and every read
// re-checks the record's own `workspace_id` and `artifact_id`, so a crafted
// path cannot read or append across tenants.
//
// A record is written once with `flag: 'wx'`; the service serializes decisions
// per artifact in-process (ADR 0006: one API process on the VPS) and re-reads
// the current state under that lock, so a duplicate or concurrent decision
// yields exactly one durable record.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { isArtifactId } from './artifact-reader.mjs';

export const DECISION_KIND = 'generation-approval-decision';
const DECISION_DIR = '.approval';
const ORDER = /^(\d{6})-[0-9a-f-]{36}\.json$/;

function containedPath(base, ...segments) {
  const resolved = path.resolve(base, ...segments);
  const prefix = path.resolve(base) + path.sep;
  return resolved.startsWith(prefix) ? resolved : null;
}

function readJson(target) {
  try {
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
}

function decisionDir(root, workspaceId, artifactId) {
  if (!isArtifactId(workspaceId) || !isArtifactId(artifactId)) return null;
  return containedPath(root, DECISION_DIR, workspaceId, artifactId);
}

/**
 * Create the append-only decision log for one artifact directory.
 * Returns `null` when no directory is configured (callers fail closed).
 */
export function createDecisionLog({ artifactsDir } = {}) {
  if (typeof artifactsDir !== 'string' || artifactsDir.trim() === '') return null;
  const root = path.resolve(artifactsDir);

  /** Decisions in append order; `valid` is false if any record file is unusable. */
  function read(workspaceId, artifactId) {
    const directory = decisionDir(root, workspaceId, artifactId);
    const decisions = [];
    let valid = true;
    if (!directory || !fs.existsSync(directory)) return { decisions, valid };
    for (const name of fs.readdirSync(directory).sort()) {
      if (!ORDER.test(name)) continue;
      // Skipping a bad file could drop a revoke, so it fails the whole log.
      const record = readJson(path.join(directory, name));
      if (record?.schema_version === 1 && record.kind === DECISION_KIND
        && record.workspace_id === workspaceId && record.artifact_id === artifactId) {
        decisions.push(record);
      } else {
        valid = false;
      }
    }
    return { decisions, valid };
  }

  /**
   * Append exactly one record. Throws `decision_log_unconfigured`,
   * `decision_log_invalid` or `decision_log_conflict`; the caller maps those
   * to a refusal and writes no partial record.
   */
  function append(workspaceId, artifactId, record) {
    const directory = decisionDir(root, workspaceId, artifactId);
    if (!directory) throw Object.assign(new Error('decision log is not configured'), { code: 'decision_log_unconfigured' });
    if (!record || record.workspace_id !== workspaceId || record.artifact_id !== artifactId) {
      throw Object.assign(new Error('decision record does not match its path'), { code: 'decision_log_invalid' });
    }
    fs.mkdirSync(directory, { recursive: true });
    const existing = fs.readdirSync(directory).filter((name) => ORDER.test(name)).length;
    // Write aside, then hard-link: the record appears complete or not at all,
    // and `link` never overwrites.
    const temp = path.join(directory, `.${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx', flush: true });
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const ordinal = String(existing + 1 + attempt).padStart(6, '0');
        try {
          fs.linkSync(temp, path.join(directory, `${ordinal}-${randomUUID()}.json`));
          return record;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      throw Object.assign(new Error('could not append a unique decision record'), { code: 'decision_log_conflict' });
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  return { root, read, append };
}

export { DECISION_DIR };
export default { createDecisionLog };
