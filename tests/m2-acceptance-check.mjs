// M2 acceptance wiring check (workstream I).
//
// The milestone gate runs the api and dashboard suites and every
// tests/*-check.mjs. This check proves the wiring claim itself:
//
//   1. every M2 acceptance test is named with its AC id and enabled, so a
//      renamed or re-skipped test cannot quietly drop the trace from a
//      milestone line to running code (no exception: the outreach probe is
//      enabled, and the API must wire G3 eligibility into outreach);
//   2. the M2 surfaces index exists, its relative links resolve, and it names
//      each stream's router, config, migration and test paths;
//   3. the shipped servers import and register exactly the slices the index
//      says are mounted;
//   4. the new M2 checks are reachable from the existing CI entry points
//      (.github/workflows/validate.yml for checks, apps.yml for app suites).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const exists = (relative) => fs.existsSync(path.join(root, relative));
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

// 1. Acceptance tests: named with an AC id, and enabled.
const suites = ['apps/api/test/m2', 'apps/dashboard/test/m2'];
const sources = suites.flatMap((directory) => {
  if (!exists(directory)) {
    failures.push(`${directory}: M2 acceptance directory is missing`);
    return [];
  }
  return fs.readdirSync(path.join(root, directory))
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => ({
      file: `${directory}/${name}`,
      text: read(`${directory}/${name}`),
    }));
});

if (sources.length === 0) failures.push(`no M2 acceptance test files under ${suites.join(', ')}`);

const ids = ['AC-001', 'AC-002', 'AC-003'];
for (const id of ids) {
  const named = sources.filter(({ file, text }) => file.includes(id.toLowerCase()) && text.includes(`test('${id}`));
  if (named.length === 0) failures.push(`${id}: no test named with its AC id under ${suites.join(', ')}`);
}

for (const { file, text } of sources) {
  const names = [...text.matchAll(/test\(\s*['"]([^'"]+)/g)].map((match) => match[1]);
  if (names.length === 0) failures.push(`${file}: no tests found`);
  for (const name of names) {
    if (!ids.some((id) => name.startsWith(id))) {
      failures.push(`${file}: test is not named with an M2 AC id: ${JSON.stringify(name)}`);
    }
  }

  // No exception remains: the M3 outreach route is mounted, so the outreach
  // probe is enabled like every other M2 acceptance test.
  const skips = (text.match(/\bskip\s*:|\btest\.(skip|todo)\s*\(|\btodo\s*:/g) ?? []).length;
  if (skips !== 0) failures.push(`${file}: M2 acceptance tests must all be enabled, found ${skips} skip/todo marker(s)`);
}

// The outreach probe and its G4 re-read stay named, and the shipped API keeps
// G3's derived eligibility wired into outreach preparation and G4 — the
// composition that makes "rejected output cannot be contacted" hold end to end.
const outreachFile = 'apps/api/test/m2/ac-003.rejected-not-contactable.test.mjs';
if (exists(outreachFile)) {
  const text = read(outreachFile);
  for (const name of [
    'AC-003: a lead whose only version was rejected cannot reach an outreach draft; an approved one can',
    'AC-003: a version revoked after preparation closes G4; no approved snapshot is stored',
  ]) {
    if (!text.includes(`test('${name}'`)) failures.push(`${outreachFile}: missing outreach probe ${JSON.stringify(name)}`);
  }
}
const apiServer = 'apps/api/src/server.mjs';
if (exists(apiServer)) {
  const text = read(apiServer);
  if (!/registerOutreachRoutes\(\{[^}]*\bartifactEligibility\b[^}]*\}\)/.test(text)) {
    failures.push(`${apiServer}: outreach routes are not given G3's artifactEligibility gate`);
  }
  if (!/registerG3ApproveRoutes\(\{[^}]*\bservice:\s*approval\b[^}]*\}\)/.test(text)) {
    failures.push(`${apiServer}: G3 routes and outreach do not share one approval service`);
  }
}

// 2. The surfaces index exists, links resolve, and names each stream's paths.
const indexFile = 'docs/architecture/M2-GENERATION-AND-ARTIFACT-SURFACES.md';
if (!exists(indexFile)) {
  failures.push(`${indexFile}: M2 surfaces index is missing`);
} else {
  const indexText = read(indexFile);
  for (const [, raw] of indexText.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = raw.trim().replace(/^<|>$/g, '').split('#')[0].split('?')[0];
    if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
    const resolved = path.resolve(path.dirname(path.join(root, indexFile)), decodeURIComponent(target));
    if (!fs.existsSync(resolved)) failures.push(`${indexFile}: link does not resolve: ${target}`);
  }

  const requiredPaths = [
    'apps/api/src/implement-renderer/README.md',
    'apps/api/src/implement-verified/README.md',
    'apps/api/src/implement-portable/README.md',
    'apps/api/src/implement-qa/README.md',
    'apps/api/src/implement-immutable/README.md',
    'apps/api/src/g3-approve/README.md',
    'apps/dashboard/src/g3-approve/README.md',
    'migrations/0004_business_facts_and_assets.sql',
    'migrations/0005_artifact_versions.sql',
    'tests/m2-acceptance-check.mjs',
  ];
  for (const required of requiredPaths) {
    if (!exists(required)) failures.push(`${indexFile}: required path does not exist: ${required}`);
    if (!indexText.includes(required)) failures.push(`${indexFile}: does not link or name: ${required}`);
  }
}

// 3. The shipped servers register the slices the matrix calls mounted.
const mountProof = [
  ['apps/api/src/server.mjs', './implement-verified/routes.mjs', 'registerVerifiedFactsRoutes'],
  ['apps/api/src/server.mjs', './implement-renderer/routes.mjs', 'registerRendererRoutes'],
  ['apps/api/src/server.mjs', './implement-portable/routes.mjs', 'registerPortableExportRoutes'],
  ['apps/api/src/server.mjs', './g3-approve/routes.mjs', 'registerG3ApproveRoutes'],
  ['apps/dashboard/src/server.mjs', './g3-approve/routes.mjs', 'registerG3ApproveRoutes'],
  // Stream D is not a router: the server builds the renderer's default qaWorker from it.
  ['apps/api/src/server.mjs', './implement-qa/qa-service.mjs', 'createQaService'],
  ['apps/api/src/server.mjs', './implement-qa/browser-port.mjs', 'createSandboxBrowserPort'],
];
for (const [file, modulePath, registration] of mountProof) {
  if (!exists(file)) {
    failures.push(`${file}: missing server entry point`);
    continue;
  }
  const text = read(file);
  if (!text.includes(`from '${modulePath}'`)) failures.push(`${file}: never imports ${modulePath}`);
  if (!text.includes(`${registration}(`)) failures.push(`${file}: never calls ${registration}`);
}

// The index must not claim the QA job or the immutable store mounts an HTTP
// router: both are non-HTTP streams.
const indexText = exists(indexFile) ? read(indexFile) : '';
for (const absent of ['implement-qa/routes.mjs', 'implement-immutable/routes.mjs']) {
  if (indexText.includes(absent)) failures.push(`${indexFile}: invents a non-existent route module: ${absent}`);
}

// 4. Existing CI entry points carry the new suites.
const validate = exists('.github/workflows/validate.yml') ? read('.github/workflows/validate.yml') : '';
for (const command of [
  'node tests/facts-check.mjs',
  'node tests/artifact-check.mjs',
  'node tests/m2-acceptance-check.mjs',
]) {
  if (!validate.includes(command)) failures.push(`.github/workflows/validate.yml: missing ${command}`);
}

const appsWorkflow = exists('.github/workflows/apps.yml') ? read('.github/workflows/apps.yml') : '';
for (const command of [
  'npm --prefix apps/api test',
  'npm --prefix apps/dashboard test',
]) {
  if (!appsWorkflow.includes(command)) failures.push(`.github/workflows/apps.yml: missing ${command}`);
}

// 5. Every M2 contract is linked from the contracts index.
const contractsIndex = exists('docs/contracts/README.md') ? read('docs/contracts/README.md') : '';
for (const contract of [
  'SITE-TEMPLATES-AND-RENDERER.md',
  'BUSINESS-FACTS-AND-ASSETS.md',
  'PORTABLE-SITE-EXPORT.md',
  'SITE-QA-AND-ZIP-SAFETY.md',
  'ARTIFACT-VERSIONS-AND-STORAGE.md',
  'GENERATION-APPROVAL.md',
]) {
  if (!exists(`docs/contracts/${contract}`)) failures.push(`missing M2 contract: docs/contracts/${contract}`);
  if (!contractsIndex.includes(contract)) failures.push(`docs/contracts/README.md: does not link ${contract}`);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('m2-acceptance-check: AC-001..AC-003 named and enabled; M2 index links resolve; shipped servers mount the M2 slices; CI entry points carry the new suites');
