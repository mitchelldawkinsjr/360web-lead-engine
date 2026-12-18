// M5 acceptance wiring check (workstream G).
//
// The milestone gate runs the api and dashboard suites and every
// tests/*-check.mjs. This check proves the wiring claim itself:
//
//   1. every M5 acceptance test is named with its AC id and enabled, so a
//      renamed or re-skipped test cannot quietly drop the trace from a
//      milestone line to running code;
//   2. the M5 surfaces index exists, its relative links resolve, and it names
//      each stream's router, config, migration or lazy-schema, test and
//      non-applicable surfaces;
//   3. the shipped servers import and register exactly the M5 slices the
//      index says are mounted, including the claim reader the order gate uses;
//   4. the new M5 checks are reachable from the existing CI entry points
//      (.github/workflows/validate.yml for checks, apps.yml for app suites);
//   5. the M5 contracts and frozen fixtures are linked from the shared docs.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const exists = (relative) => fs.existsSync(path.join(root, relative));
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

// 1. Acceptance tests: named with an AC id, and enabled.
const suites = ['apps/api/test/m5', 'apps/dashboard/test/m5'];
const sources = suites.flatMap((directory) => {
  if (!exists(directory)) {
    failures.push(`${directory}: M5 acceptance directory is missing`);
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

if (sources.length === 0) failures.push(`no M5 acceptance test files under ${suites.join(', ')}`);

const ids = ['AC-001', 'AC-002'];
for (const id of ids) {
  const named = sources.filter(({ file, text }) => file.includes(id.toLowerCase()) && text.includes(`test('${id}`));
  if (named.length === 0) failures.push(`${id}: no test named with its AC id under ${suites.join(', ')}`);
}

for (const { file, text } of sources) {
  const names = [...text.matchAll(/test\(\s*['"]([^'"]+)/g)].map((match) => match[1]);
  if (names.length === 0) failures.push(`${file}: no tests found`);
  for (const name of names) {
    if (!ids.some((id) => name.startsWith(id))) {
      failures.push(`${file}: test is not named with an M5 AC id: ${JSON.stringify(name)}`);
    }
  }

  const skips = (text.match(/\bskip\s*:|\btest\.(skip|todo)\s*\(|\btodo\s*:/g) ?? []).length;
  if (skips !== 0) failures.push(`${file}: M5 acceptance tests must all be enabled, found ${skips} skip/todo marker(s)`);
}

// 2. The surfaces index exists, links resolve, and names each stream's paths.
const indexFile = 'docs/architecture/M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md';
if (!exists(indexFile)) {
  failures.push(`${indexFile}: M5 surfaces index is missing`);
} else {
  const indexText = read(indexFile);
  for (const [, raw] of indexText.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = raw.trim().replace(/^<|>$/g, '').split('#')[0].split('?')[0];
    if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
    const resolved = path.resolve(path.dirname(path.join(root, indexFile)), decodeURIComponent(target));
    if (!fs.existsSync(resolved)) failures.push(`${indexFile}: link does not resolve: ${target}`);
  }

  const requiredPaths = [
    'apps/api/src/implement-guided/guided.mjs',
    'apps/api/src/implement-manual/routes.mjs',
    'apps/api/src/implement-manual/orders.mjs',
    'apps/api/src/implement-manual/schema.mjs',
    'apps/api/src/funnel-views/funnel-views.mjs',
    'apps/api/src/implement-cost/routes.mjs',
    'apps/api/src/implement-cost/store.mjs',
    'apps/api/src/implement-cost/report.mjs',
    'apps/api/src/implement-cost/schema.sql',
    'apps/dashboard/src/funnel-views/funnel-views.mjs',
    'apps/dashboard/src/implement-cost/report-view.mjs',
    'migrations/0003_guided_service_intent.sql',
    'tests/helpers/m5-fixture.mjs',
    'tests/m5-acceptance-check.mjs',
  ];
  for (const required of requiredPaths) {
    if (!exists(required)) failures.push(`${indexFile}: required path does not exist: ${required}`);
    if (!indexText.includes(required)) failures.push(`${indexFile}: does not link or name: ${required}`);
  }
}

// 3. The shipped servers register the slices the matrix calls mounted.
const mountProof = [
  ['apps/api/src/server.mjs', './implement-guided/guided.mjs', 'registerGuidedRoutes'],
  ['apps/api/src/server.mjs', './implement-manual/routes.mjs', 'registerManualOrderRoutes'],
  ['apps/api/src/server.mjs', './funnel-views/funnel-views.mjs', 'registerFunnelViews'],
  ['apps/api/src/server.mjs', './implement-cost/routes.mjs', 'registerCostReportingRoutes'],
  ['apps/dashboard/src/server.mjs', './funnel-views/funnel-views.mjs', 'registerFunnelViews'],
  ['apps/dashboard/src/server.mjs', './implement-cost/report-view.mjs', 'createEconomicsRoute'],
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

// The order acceptance gate reads the M4 claim log through the shared reader,
// not a second claim table or a request body.
const apiServer = exists('apps/api/src/server.mjs') ? read('apps/api/src/server.mjs') : '';
if (!apiServer.includes('listClaimRecords')) failures.push('apps/api/src/server.mjs: manual orders do not read the M4 claim log through listClaimRecords');
if (!/registerManualOrderRoutes\(\{[\s\S]*?\bclaims:\s*\(?workspaceId\)?\s*=>\s*listClaimRecords\(db,\s*workspaceId\)/.test(apiServer)) {
  failures.push('apps/api/src/server.mjs: registerManualOrderRoutes does not receive claims: (workspaceId) => listClaimRecords(db, workspaceId)');
}
if (!/router\.add\('GET',\s*'\/reports\/economics',\s*createEconomicsRoute\(api\)\)/.test(
  exists('apps/dashboard/src/server.mjs') ? read('apps/dashboard/src/server.mjs') : '',
)) {
  failures.push('apps/dashboard/src/server.mjs: GET /reports/economics is not mounted with createEconomicsRoute(api)');
}

// 4. Existing CI entry points carry the new suites.
const validate = exists('.github/workflows/validate.yml') ? read('.github/workflows/validate.yml') : '';
for (const command of [
  'node tests/orders-check.mjs',
  'node tests/funnel-check.mjs',
  'node tests/economics-check.mjs',
  'node tests/m5-acceptance-check.mjs',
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

// 5. The M5 contracts and shared indexes point at the M5 surfaces.
const contractsIndex = exists('docs/contracts/README.md') ? read('docs/contracts/README.md') : '';
for (const contract of [
  'SERVICE-ORDERS-AND-PAID-TRACKING.md',
  'FUNNEL-METRICS.md',
  'UNIT-ECONOMICS.md',
]) {
  if (!exists(`docs/contracts/${contract}`)) failures.push(`missing M5 contract: docs/contracts/${contract}`);
  if (!contractsIndex.includes(contract)) failures.push(`docs/contracts/README.md: does not link ${contract}`);
}
for (const file of ['README.md', 'AGENTS.md', 'docs/README.md']) {
  if (!exists(file)) continue;
  if (!read(file).includes('M5-REVENUE-CONVERSION-AND-MEASURED-PILOT-SURFACES.md')) {
    failures.push(`${file}: does not link the M5 surfaces index`);
  }
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('m5-acceptance-check: AC-001..AC-002 named and enabled; M5 index links resolve; shipped servers mount the M5 slices; CI entry points carry the new suites');
