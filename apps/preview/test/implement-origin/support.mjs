// Harness for the origin-separation slice's own HTTP tests.
//
// The origin is started as the wiring stream will start it: `createPreviewOrigin`
// on a real Node listener, answering through `handle(req, res, url)`. The
// fixture is the preview links contract's own fictional projection and the
// artifact storage contract's own frozen bytes (`tests/helpers/m3-fixture.mjs`),
// never a parallel copy.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { createPreviewOrigin } from '../../src/implement-origin/origin.mjs';
import { PREVIEW_PROJECTION_FIELDS } from '../../../../src/origin/origin-separation-rules.mjs';
import { ARTIFACTS_ROOT, PREVIEW, createPreviewFixtureDir } from '../../../../tests/helpers/m3-fixture.mjs';

export const ENTRY_ARTIFACT = path.join(ARTIFACTS_ROOT, PREVIEW.artifact_id);

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * The stored link record pruned to the contract's §2 allowlist. The M3
 * acceptance fixture publishes the stored records verbatim; a control plane
 * push may carry that envelope, and the origin refuses any part of it that
 * carries a value (revocation identity or reason). Tests that assert the
 * resolution guards' own codes use this canonical shape.
 */
export function pruneProjection(projection) {
  return {
    schema_version: projection.schema_version,
    kind: projection.kind,
    links: projection.links.map((entry) => ({
      link: Object.fromEntries(PREVIEW_PROJECTION_FIELDS.link.map((field) => [field, entry.link[field]])),
      version: { approval_state: entry.version.approval_state, qa_result: entry.version.qa_result },
      lead: { suppressed: entry.lead.suppressed },
      files: entry.files.map((file) => ({ path: file.path, sha256: file.sha256 })),
    })),
  };
}

export function readProjection(projectionPath) {
  return JSON.parse(fs.readFileSync(projectionPath, 'utf8'));
}

export function writeProjection(projectionPath, projection) {
  fs.writeFileSync(projectionPath, `${JSON.stringify(projection, null, 2)}\n`);
  return projection;
}

/** Mutate the published projection in place, the way a control-plane push would. */
export function updateProjection(projectionPath, mutate) {
  const projection = readProjection(projectionPath);
  mutate(projection);
  return writeProjection(projectionPath, projection);
}

/** A private copy of the frozen version, so a test can corrupt or extend it. */
export function cloneArtifactRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'origin-artifacts-'));
  const target = path.join(dir, PREVIEW.artifact_id);
  fs.cpSync(ENTRY_ARTIFACT, target, { recursive: true });
  return {
    root: dir,
    artifactDir: target,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

/**
 * Rewrite one delivered file in a cloned version and re-pin its digest in the
 * projection, so the only failing guard is the one the test is exercising.
 */
export function rewriteDeliveredFile({ artifactDir, projectionPath, assetPath, transform }) {
  const filePath = path.join(artifactDir, 'files', ...assetPath.split('/'));
  const before = fs.readFileSync(filePath, 'utf8');
  const after = transform(before);
  fs.writeFileSync(filePath, after);
  const digest = sha256(fs.readFileSync(filePath));
  updateProjection(projectionPath, (projection) => {
    for (const entry of projection.links) {
      const file = entry.files.find((candidate) => candidate.path === assetPath);
      if (file) file.sha256 = digest;
    }
  });
  return digest;
}

/** Corrupt one delivered file without re-pinning it: the hash mismatch case. */
export function corruptDeliveredFile({ artifactDir, assetPath }) {
  const filePath = path.join(artifactDir, 'files', ...assetPath.split('/'));
  const bytes = fs.readFileSync(filePath);
  const corrupted = Buffer.from(bytes);
  corrupted[0] = corrupted[0] === 0x3c ? 0x3e : 0x3c;
  fs.writeFileSync(filePath, corrupted);
}

export async function withPreviewOrigin(run, {
  projectionPath,
  artifactRoot,
  now = () => PREVIEW.now,
  env,
  authenticatedSecretValues,
  rawProjection = false,
} = {}) {
  const fixture = createPreviewFixtureDir();
  // Publish the contract-shaped projection unless a test deliberately wants
  // the acceptance fixture's verbatim stored-record transport.
  if (!rawProjection) writeProjection(fixture.projectionPath, pruneProjection(readProjection(fixture.projectionPath)));
  const log = [];
  const origin = createPreviewOrigin({
    projectionFile: projectionPath ?? fixture.projectionPath,
    artifactRoot: artifactRoot ?? fixture.artifactRoot,
    now,
    log: (event) => log.push(event),
    env,
    authenticatedSecretValues,
  });
  const server = http.createServer((req, res) => {
    const url = URL.canParse(req.url, 'http://localhost') ? new URL(req.url, 'http://localhost') : null;
    origin.handle(req, res, url);
  });
  const address = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address()));
  });
  const base = `http://127.0.0.1:${address.port}`;
  try {
    return await run({
      base,
      origin,
      log,
      fixture,
      projectionPath: projectionPath ?? fixture.projectionPath,
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (!projectionPath) fixture.cleanup();
  }
}

export function refusals(log) {
  return log.filter((event) => event.event === 'preview_refusal').map((event) => event.code);
}

export default {
  cloneArtifactRoot,
  corruptDeliveredFile,
  readProjection,
  refusals,
  rewriteDeliveredFile,
  updateProjection,
  withPreviewOrigin,
  writeProjection,
};
