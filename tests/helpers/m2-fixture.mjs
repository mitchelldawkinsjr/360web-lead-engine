// Shared fictional fixtures and builders for the M2 acceptance suites.
//
// M2's acceptance lines are proved through the apps' public surfaces. The
// builders here carry the fictional briefs already frozen in
// tests/fixtures/templates/, the artifact versions frozen in
// tests/fixtures/artifacts/, and the approval decisions frozen in
// tests/fixtures/approval/. The mock Launch & Own importer enforces the
// handoff contract's shipped import rules independently of the production
// rule modules, so a feature stream cannot make the acceptance test pass by
// deleting a guard from the module under test.
//
// Everything here is fictional. Domains use example.invalid (RFC 2606),
// phone numbers use the 555-01xx range, and tokens are rehearsal constants,
// never issued to anyone.

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');

const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'));

export const WORKSPACE_A = '5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41'; // M1 fixture workspace
export const WORKSPACE_B = '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52'; // second fictional workspace
export const REVIEWER = 'Dana H.';
export const DECIDED_AT = '2026-12-02T15:00:00.000Z';
export const TEMPLATE_IDS = Object.freeze(['landscaping', 'cleaning', 'auto-detailing']);
export const AUTOMATION_REVIEWERS = Object.freeze(['agent', 'automation', 'auto', 'bot', 'pipeline', 'system', 'workflow', 'ai']);

// The three frozen briefs, loaded from the contract fixtures rather than
// re-typed, so the acceptance suite moves with the reviewed fixture.
export const BRIEFS = Object.freeze(Object.fromEntries(
  TEMPLATE_IDS.map((templateId) => [
    templateId,
    readJson(`tests/fixtures/templates/${templateId}/brief.json`),
  ]),
));

export const REJECTED_BRIEF = readJson('tests/fixtures/templates/landscaping/brief-rejected-fake-review.json');
export const APPROVAL_FIXTURE = readJson('tests/fixtures/approval/generation-approval.json');
export const QA_FIXTURE = readJson('tests/fixtures/qa/qa-report.json');
export const INGESTION_FIXTURE = readJson('tests/fixtures/n8n-ingestion.json');

const artifactVersion = (name) => {
  const artifactId = name === 'approved'
    ? 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b'
    : 'c9e8d1f0-5a6b-4c7d-9e0f-1a2b3c4d5e6f';
  return {
    artifactId,
    manifest: readJson(`tests/fixtures/artifacts/${artifactId}/manifest.json`),
    generation: readJson(`tests/fixtures/artifacts/${artifactId}/generation.json`),
    licenses: readJson(`tests/fixtures/artifacts/${artifactId}/asset-licenses.json`),
  };
};

export const ARTIFACT_APPROVED = Object.freeze(artifactVersion('approved'));
export const ARTIFACT_REJECTED = Object.freeze(artifactVersion('rejected'));

export const SEED_ITEM = INGESTION_FIXTURE.cases
  .find((candidate) => candidate.name === 'create_eligible_from_intake').request.items[0];

export const ROUTES = Object.freeze({
  generation: '/v1/generation/drafts',
  artifacts: '/v1/artifacts',
  artifact: (artifactId) => `/v1/artifacts/${encodeURIComponent(artifactId)}`,
  artifactFile: (artifactId, filePath) =>
    `/v1/artifacts/${encodeURIComponent(artifactId)}/files/${filePath.split('/').map(encodeURIComponent).join('/')}`,
  artifactBundle: (artifactId) => `/v1/artifacts/${encodeURIComponent(artifactId)}/bundle.zip`,
  artifactDecisions: (artifactId) => `/v1/artifacts/${encodeURIComponent(artifactId)}/decisions`,
});

const clone = (value) => structuredClone(value);
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

export const provisionalLeadRef = (businessName, city) =>
  `mi:${String(businessName).toLowerCase()}:${String(city).toLowerCase()}`;

export function templateBrief(templateId) {
  if (!BRIEFS[templateId]) throw new Error(`unknown template fixture: ${templateId}`);
  return clone(BRIEFS[templateId]);
}

// Produces a valid business brief for one pack. Facts override the frozen
// fixture field by field; the lead_ref is always recomputed from the facts so
// the brief passes the renderer's own key-shape rule.
export function buildBrief(templateId, { workspaceId = WORKSPACE_A, facts = {}, copy, copySource } = {}) {
  const brief = templateBrief(templateId);
  brief.workspace_id = workspaceId;
  Object.assign(brief.facts, clone(facts));
  if (copy === null) {
    delete brief.copy;
    delete brief.copy_source;
  } else if (copy !== undefined) {
    brief.copy = clone(copy);
    brief.copy_source = copySource ?? 'operator';
  }
  brief.lead_ref = provisionalLeadRef(brief.facts.business_name, brief.facts.city);
  return brief;
}

export function buildBriefFromIntake(intake, templateId = 'landscaping', overrides = {}) {
  const facts = {
    business_name: intake.business_name,
    city: intake.city,
    ...(intake.public_email ? { email: intake.public_email } : {}),
    ...(intake.public_phone ? { phone: intake.public_phone } : {}),
    ...overrides,
  };
  return buildBrief(templateId, { facts });
}

export function buildGenerationRequest(brief) {
  return clone(brief);
}

export function seedIngestionBody() {
  return { schema_version: 1, items: [clone(SEED_ITEM)] };
}

export function buildDecision({
  artifactId,
  decision = 'approve',
  reviewer = REVIEWER,
  decidedAt = DECIDED_AT,
  reason,
  bundleZipSha256,
  authorizesAttempt,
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
    ...(authorizesAttempt === undefined ? {} : { authorizes_attempt: authorizesAttempt }),
  };
}

// A recording stub for the renderer's existing copy/model adapter port
// (`src/render/copy.mjs`, SITE-TEMPLATES-AND-RENDERER.md §6): fixed copy at
// a fixed per-call cost. `calls` counts proposeCopy invocations, so a test
// can prove a refused generation never reached the (paid) model.
export function createStubCopyAdapter({ costUsd = 0, id = 'stub', model = 'fixture-1' } = {}) {
  const adapter = {
    id,
    model,
    calls: 0,
    proposeCopy(facts) {
      adapter.calls += 1;
      return {
        values: {
          headline: `Local service in ${facts.city}`,
          about: `${facts.business_name} is a fictional fixture business; no customer is contacted.`,
        },
        cost_usd: costUsd,
      };
    },
  };
  return adapter;
}

// --- file-set helpers ----------------------------------------------------

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function normalizeFiles(files) {
  return files.map((file) => {
    const bytes = Buffer.isBuffer(file.bytes)
      ? file.bytes
      : Buffer.from(file.text ?? file.content ?? '', 'utf8');
    return { path: file.path, bytes, sha256: sha256Hex(bytes) };
  }).sort(byPath);
}

// The shared digest exactly as Launch & Own stages a bundle (handoff §3):
// entries {path, offset, size, hash} in that key order, paths sorted
// ascending, offset = cumulative byte sum.
export function manifestDigest(files) {
  const normalized = normalizeFiles(files);
  let offset = 0;
  const staged = [];
  for (const file of normalized) {
    staged.push({ path: file.path, offset, size: file.bytes.byteLength, hash: file.sha256 });
    offset += file.bytes.byteLength;
  }
  return sha256Hex(Buffer.from(JSON.stringify([1, staged]), 'utf8'));
}

export function buildManifest({
  workspaceId = WORKSPACE_A,
  artifactId,
  leadRef,
  generatedAt = '2026-12-02T12:34:56.000Z',
  files,
}) {
  const normalized = normalizeFiles(files);
  return {
    schema_version: 1,
    kind: 'site-bundle-manifest',
    generator: '360web-lead-engine',
    workspace_id: workspaceId,
    artifact_id: artifactId,
    lead_ref: leadRef,
    entry_point: 'index.html',
    generated_at: generatedAt,
    files: normalized.map((file) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: file.sha256 })),
    bundle_sha256: manifestDigest(normalized),
  };
}

// --- independent Launch & Own mock import -------------------------------

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SITE_BYTES = 8 * 1024 * 1024;
const MAX_ZIP_BYTES = 6 * 1024 * 1024;
const MAX_SITE_FILES = 128;
const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8', rsc: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8', xml: 'application/xml', rss: 'application/rss+xml', atom: 'application/atom+xml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  pdf: 'application/pdf', wasm: 'application/wasm', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg',
  wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', vtt: 'text/vtt; charset=utf-8',
};
const NAME_PATTERN = /^[a-z0-9_][a-z0-9 _.,+@()[\]~-]{0,119}$/i;
const SPECIAL_NAME = /^(?:functions|_worker\.js|_headers|_redirects|_routes\.json|wrangler\.(?:jsonc?|toml))$/i;

const contentType = (filePath) => {
  const extension = /\.([a-z0-9]+)$/i.exec(filePath)?.[1].toLowerCase();
  return Object.hasOwn(TYPES, extension) ? TYPES[extension] : null;
};

const safeSegment = (name) => NAME_PATTERN.test(name)
  && !/[. ]$/.test(name)
  && !SPECIAL_NAME.test(name)
  && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);

export const isImportablePath = (filePath) => typeof filePath === 'string'
  && filePath.length <= 240
  && filePath.split('/').every(safeSegment)
  && Boolean(contentType(filePath));

const reject = (code, detail) => ({ accepted: false, code, detail });

// A provider-side mock: it accepts only the import rules Launch & Own ships
// (handoff §2) and the out-of-band manifest's own digest. It never renders,
// never executes a delivered byte and never reaches the network.
export function mockLoImport(files, manifest = null) {
  const normalized = normalizeFiles(files);
  if (normalized.length === 0) return reject('empty_site', 'no files');
  if (normalized.length > MAX_SITE_FILES) return reject('file_count_limit', `${normalized.length} files`);
  let totalBytes = 0;
  const seen = new Set();
  for (const file of normalized) {
    if (!isImportablePath(file.path)) return reject('non_importable_path', file.path);
    const identity = file.path.toLowerCase();
    if (seen.has(identity)) return reject('duplicate_entry', file.path);
    seen.add(identity);
    if (file.bytes.byteLength > MAX_FILE_BYTES) return reject('file_bytes_limit', file.path);
    totalBytes += file.bytes.byteLength;
    if (totalBytes > MAX_SITE_BYTES) return reject('site_bytes_limit', file.path);
    if (totalBytes > MAX_ZIP_BYTES) return reject('zip_bytes_limit', file.path);
  }
  const home = normalized.find((file) => file.path === 'index.html');
  if (!home) return reject('missing_entry_point', 'index.html');
  if (!home.bytes.toString('utf8').trim()) return reject('empty_entry_point', 'index.html');

  if (manifest) {
    const listed = (manifest.files ?? []).map((file) => ({
      path: file.path,
      bytes: file.bytes,
      sha256: file.sha256,
    }));
    const computed = normalized.map((file) => ({
      path: file.path,
      bytes: file.bytes.byteLength,
      sha256: file.sha256,
    }));
    if (JSON.stringify(listed) !== JSON.stringify(computed)) {
      return reject('manifest_mismatch', 'manifest files differ from the imported bytes');
    }
    if (manifest.bundle_sha256 !== manifestDigest(normalized)) {
      return reject('manifest_mismatch', 'bundle_sha256 does not match the imported bytes');
    }
  }

  return {
    accepted: true,
    code: 'ok',
    bundle_sha256: manifestDigest(normalized),
    files: normalized.map((file) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: file.sha256 })),
  };
}

// --- HTTP and outbound-call harnesses -----------------------------------

const driverFetch = globalThis.fetch;

const normalizeHost = (address) => (!address || address === '0.0.0.0' || address === '::' ? '127.0.0.1' : address);

export async function withHttpApp(app, run) {
  const address = await app.listen();
  const base = `http://${normalizeHost(address.address)}:${address.port}`;
  try {
    return await run(base);
  } finally {
    await app.close();
  }
}

export async function jsonFetch(base, pathname, { method = 'GET', headers = {}, body } = {}) {
  const response = await driverFetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: response.status, headers: response.headers, text, json };
}

export async function startStubServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://stub.invalid');
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = null;
        }
      }
      const record = {
        method: req.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        url: req.url,
        headers: req.headers,
        body,
      };
      requests.push(record);
      const result = handler ? handler(record) : null;
      const status = result?.status ?? 404;
      const payload = JSON.stringify(result?.json ?? { error: 'not_found' });
      res.writeHead(status, {
        'content-type': result?.contentType ?? 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
      });
      res.end(payload);
    });
  });
  const address = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address()));
  });
  return {
    base: `http://${normalizeHost(address.address)}:${address.port}`,
    requests,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

// Makes every standard outbound path record and refuse, except requests to
// the loopback origins named in `allow` (the app under test and a local
// stub). A test drives the app with the captured driver fetch, so an app
// that tries to reach a model provider or any other origin fails loudly.
export async function withOutboundGuard({ allow = [] }, run) {
  const attempts = [];
  const allowed = (target) => allow.some((prefix) => String(target).startsWith(prefix));
  const originalFetch = globalThis.fetch;
  const originalHttpRequest = http.request;
  const originalHttpGet = http.get;
  const originalHttpsRequest = https.request;
  const originalHttpsGet = https.get;
  const record = (transport, target) => attempts.push({ transport, target: String(target) });

  globalThis.fetch = async (input, init) => {
    const target = typeof input === 'string' ? input : input.url;
    if (allowed(target)) return driverFetch(input, init);
    record('fetch', target);
    throw new Error(`outbound call refused: ${target}`);
  };
  http.request = (...args) => {
    const target = typeof args[0] === 'string' ? args[0] : args[0]?.href ?? args[0]?.host ?? '';
    if (allowed(target)) return originalHttpRequest(...args);
    record('http.request', target);
    throw new Error(`outbound call refused: ${target}`);
  };
  http.get = (...args) => {
    const target = typeof args[0] === 'string' ? args[0] : args[0]?.href ?? args[0]?.host ?? '';
    if (allowed(target)) return originalHttpGet(...args);
    record('http.get', target);
    throw new Error(`outbound call refused: ${target}`);
  };
  https.request = (...args) => {
    const target = typeof args[0] === 'string' ? args[0] : args[0]?.href ?? args[0]?.host ?? '';
    if (allowed(target)) return originalHttpsRequest(...args);
    record('https.request', target);
    throw new Error(`outbound call refused: ${target}`);
  };
  https.get = (...args) => {
    const target = typeof args[0] === 'string' ? args[0] : args[0]?.href ?? args[0]?.host ?? '';
    if (allowed(target)) return originalHttpsGet(...args);
    record('https.get', target);
    throw new Error(`outbound call refused: ${target}`);
  };

  try {
    const result = await run({ fetch: driverFetch, attempts });
    return { result, attempts };
  } finally {
    globalThis.fetch = originalFetch;
    http.request = originalHttpRequest;
    http.get = originalHttpGet;
    https.request = originalHttpsRequest;
    https.get = originalHttpsGet;
  }
}

export function createTempDir(prefix = 'm2-acceptance-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeTempDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

export default {
  APPROVAL_FIXTURE,
  ARTIFACT_APPROVED,
  ARTIFACT_REJECTED,
  AUTOMATION_REVIEWERS,
  BRIEFS,
  DECIDED_AT,
  QA_FIXTURE,
  REJECTED_BRIEF,
  REVIEWER,
  ROUTES,
  SEED_ITEM,
  TEMPLATE_IDS,
  WORKSPACE_A,
  WORKSPACE_B,
  buildBrief,
  buildBriefFromIntake,
  buildDecision,
  buildGenerationRequest,
  buildManifest,
  createStubCopyAdapter,
  createTempDir,
  isImportablePath,
  jsonFetch,
  manifestDigest,
  mockLoImport,
  normalizeFiles,
  provisionalLeadRef,
  removeTempDir,
  seedIngestionBody,
  sha256Hex,
  startStubServer,
  templateBrief,
  withHttpApp,
  withOutboundGuard,
};
