// Harness for the G3 approval slice.
//
// The API app is the real `createApp` (real SQLite store, real bearer edge,
// frozen clock from ../helpers.mjs). The slice is mounted the way the wiring
// stream will mount it — one `registerG3ApproveRoutes({ router, config })`
// call — so the tests exercise the same route matcher and authentication the
// running process uses.
//
// Versions are written in the frozen artifact-directory layout (storage
// contract §2) so the reader is tested against the bytes the renderer's store
// produces. Everything is fictional: UUIDs are generated per test, the host
// never leaves loopback and no outbound transport is touched.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

import { createApp } from '../../src/server.mjs';
import { registerG3ApproveRoutes } from '../../src/g3-approve/routes.mjs';
import {
  buildDeterministicZip,
  bundleDigest,
} from '../../../../tests/helpers/zip.mjs';
import { frozenRules, testConfig, TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';

export { TOKENS, WORKSPACE, OTHER_WORKSPACE };

export const REVIEWER = 'Dana H.';
export const DECIDED_AT = '2026-12-12T15:00:00.000Z';
export const GENERATED_AT = '2026-12-12T12:00:00.000Z';
export const LEAD_REF = 'mi:meadowline lawn care:hastings';

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function createTempDir(prefix = 'g3-approve-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTempDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

export function defaultFiles() {
  return [
    { path: 'index.html', text: '<!doctype html><html lang="en"><head><title>Fixture</title></head><body><h1>Fixture site</h1></body></html>' },
    { path: 'css/site.css', text: 'body{font:15px system-ui,sans-serif}\n' },
    { path: 'LICENSES.txt', text: 'Delivered site — rights summary\nAll files: generated-original.\n' },
  ];
}

/**
 * Write one immutable version in the frozen storage layout.
 * Returns `{ artifactId, bundleSha256, files }` for the test's own assertions.
 */
export function writeVersion(root, {
  workspaceId = WORKSPACE,
  artifactId = randomUUID(),
  leadRef = LEAD_REF,
  ordinal = 1,
  supersedes = null,
  approvalState = 'draft',
  qaResult = 'pass',
  costMicroUsd = 100000,
  templateId = 'landscaping',
  files = defaultFiles(),
  generatedAt = GENERATED_AT,
  approvalAt = null,
} = {}) {
  const directory = path.join(root, workspaceId, artifactId);
  fs.mkdirSync(path.join(directory, 'files'), { recursive: true });

  const normalized = files.map((file) => {
    const source = Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.text ?? '', 'utf8');
    // Give every version distinct bytes even when it reuses the fixture copy,
    // so a stale hash from another attempt cannot accidentally match.
    const bytes = file.path === 'index.html'
      ? Buffer.concat([source, Buffer.from(`\n<!-- artifact:${artifactId} -->\n`, 'utf8')])
      : source;
    return { path: file.path, bytes, sha256: sha256Hex(bytes) };
  }).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const file of normalized) {
    const target = path.join(directory, 'files', ...file.path.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.bytes);
  }

  const bundle = buildDeterministicZip(normalized.map((file) => ({ path: file.path, bytes: file.bytes })));
  fs.writeFileSync(path.join(directory, 'bundle.zip'), bundle);
  const bundleSha256 = sha256Hex(bundle);

  const manifest = {
    schema_version: 1,
    kind: 'site-bundle-manifest',
    generator: '360web-lead-engine',
    workspace_id: workspaceId,
    artifact_id: artifactId,
    lead_ref: leadRef,
    entry_point: 'index.html',
    generated_at: generatedAt,
    files: normalized.map((file) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: file.sha256 })),
    bundle_sha256: bundleDigest(normalized),
  };
  fs.writeFileSync(path.join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const generation = {
    schema_version: 1,
    kind: 'artifact-generation-record',
    generator: '360web-lead-engine',
    workspace_id: workspaceId,
    artifact_id: artifactId,
    lead_ref: leadRef,
    lineage_ordinal: ordinal,
    supersedes,
    template_id: templateId,
    template_version: '1.0.0',
    renderer_version: '0.1.0',
    model: 'fixture',
    model_version: 'fixture-1',
    adapter_id: 'fixture',
    seed: `fixture-${ordinal}`,
    cost_micro_usd: costMicroUsd,
    generated_at: generatedAt,
    qa: {
      result: qaResult,
      checks: [{ id: 'root-index-html', result: qaResult }, { id: 'relative-paths', result: qaResult }],
      qa_version: '0.1.0',
      finished_at: generatedAt,
    },
    approval_state: approvalState,
    approval_at: approvalAt,
    bundle_zip_sha256: bundleSha256,
  };
  fs.writeFileSync(path.join(directory, 'generation.json'), `${JSON.stringify(generation, null, 2)}\n`);

  const licenses = {
    schema_version: 1,
    kind: 'artifact-asset-licenses',
    generator: '360web-lead-engine',
    workspace_id: workspaceId,
    artifact_id: artifactId,
    lead_ref: leadRef,
    assets: normalized.map((file) => ({
      path: file.path,
      license_id: 'generated-original',
      provenance: { source: 'generated', source_url: null, note: 'Fixture work product.' },
    })),
  };
  fs.writeFileSync(path.join(directory, 'asset-licenses.json'), `${JSON.stringify(licenses, null, 2)}\n`);

  return { artifactId, bundleSha256, files: normalized };
}

export function buildDecision(artifactId, {
  decision = 'approve',
  reviewer = REVIEWER,
  decidedAt = DECIDED_AT,
  reason,
  bundleZipSha256,
} = {}) {
  return {
    schema_version: 1,
    kind: 'generation-approval-decision',
    artifact_id: artifactId,
    decision,
    reviewer,
    decided_at: decidedAt,
    ...(reason === undefined ? {} : { reason }),
    ...(bundleZipSha256 === undefined ? {} : { bundle_zip_sha256: bundleZipSha256 }),
  };
}

/**
 * Start the real API app with the slice registered. `run` receives the HTTP
 * client, the base URL and the app itself; the temporary artifact directory is
 * removed afterwards unless the caller owns it.
 */
export async function withApprovalApi(run, { artifactsDir, ...overrides } = {}) {
  const ownsDir = !artifactsDir;
  const root = artifactsDir ?? createTempDir();
  const config = testConfig({ artifactsDir: root, ...overrides });
  const app = createApp(config, {
    now: () => '2026-12-12T15:00:00.000Z',
    rules: frozenRules,
  });
  registerG3ApproveRoutes({ router: app.router, config });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;

  const call = async (method, pathname, { token = TOKENS.admin, body } = {}) => {
    const response = await fetch(base + pathname, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };

  const raw = async (pathname, { token = TOKENS.admin } = {}) => {
    const response = await fetch(base + pathname, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, headers: response.headers, bytes, text: bytes.toString('utf8') };
  };

  try {
    return await run({ app, base, call, raw, config, artifactsDir: root });
  } finally {
    await app.close();
    if (ownsDir) removeTempDir(root);
  }
}

export const artifactPath = (artifactId) => `/v1/artifacts/${encodeURIComponent(artifactId)}`;
export const decisionsPath = (artifactId) => `${artifactPath(artifactId)}/decisions`;
export const filePath = (artifactId, path) => `${artifactPath(artifactId)}/files/${path.split('/').map(encodeURIComponent).join('/')}`;
export const bundlePath = (artifactId) => `${artifactPath(artifactId)}/bundle.zip`;

/**
 * Write a raw decision record outside the normal route (used only to prove
 * the read model fails closed on a tampered/corrupt log).
 */
export function writeRawDecision(root, workspaceId, artifactId, record, ordinal = 1) {
  const directory = path.join(root, '.approval', workspaceId, artifactId);
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, `${String(ordinal).padStart(6, '0')}-${randomUUID()}.json`);
  fs.writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`);
  return target;
}
