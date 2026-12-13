// M3 acceptance wiring check (workstream H).
//
// The milestone gate runs the api and dashboard suites and every
// tests/*-check.mjs, but not apps/preview, where AC-001 lives. This check
// proves the wiring claim itself:
//
//   1. every M3 acceptance test is named with its AC id and enabled, so a
//      renamed or re-skipped test cannot quietly drop the trace from a
//      milestone line to running code;
//   2. the M3 surfaces index exists, its relative links resolve, and it names
//      each stream's router, config, lazy schema/migration and test paths;
//   3. the shipped servers import and register exactly the slices the index
//      says are mounted (and the reference-only origin flow stays unmounted);
//   4. the new M3 checks and app suites are reachable from the existing CI
//      entry points;
//   5. the preview suite runs here, so the milestone gate proves AC-001 too.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const exists = (relative) => fs.existsSync(path.join(root, relative));
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

// 1. Acceptance tests: named with an AC id, and enabled.
const suites = ['apps/api/test/m3', 'apps/dashboard/test/m3', 'apps/preview/test/m3'];
const sources = suites.flatMap((dir) => {
  if (!exists(dir)) {
    failures.push(`${dir}: M3 acceptance directory is missing`);
    return [];
  }
  return fs.readdirSync(path.join(root, dir))
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => ({ file: `${dir}/${name}`, text: read(`${dir}/${name}`) }));
});

if (sources.length === 0) failures.push(`no M3 acceptance test files under ${suites.join(', ')}`);

for (const id of ['AC-001', 'AC-002', 'AC-003']) {
  const named = sources.filter(({ file, text }) => file.includes(id.toLowerCase()) && text.includes(`test('${id}`));
  if (named.length === 0) failures.push(`${id}: no test named with its AC id under ${suites.join(', ')}`);
}

for (const { file, text } of sources) {
  if (/\bskip\s*:/.test(text)) failures.push(`${file}: M3 acceptance test is still skipped`);
}

// 2. The surfaces index exists, links resolve, and names each stream's paths.
const indexFile = 'docs/architecture/M3-PREVIEW-ENGAGEMENT-AND-OUTREACH-SURFACES.md';
if (!exists(indexFile)) {
  failures.push(`${indexFile}: M3 surfaces index is missing`);
} else {
  const indexText = read(indexFile);
  for (const [, raw] of indexText.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = raw.trim().replace(/^<|>$/g, '').split('#')[0].split('?')[0];
    if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
    const resolved = path.resolve(path.dirname(path.join(root, indexFile)), decodeURIComponent(target));
    if (!fs.existsSync(resolved)) failures.push(`${indexFile}: link does not resolve: ${target}`);
  }

  const requiredPaths = [
    'apps/preview/src/apps-preview/preview-routes.mjs',
    'apps/preview/src/apps-preview/projection.mjs',
    'apps/preview/src/implement-origin/README.md',
    'apps/preview/src/implement-preview/activity.mjs',
    'apps/api/src/implement-preview/link-routes.mjs',
    'apps/api/src/implement-preview/routes.mjs',
    'apps/api/src/implement-preview/schema.mjs',
    'apps/api/src/implement-preview/collector.mjs',
    'apps/api/src/implement-notifications/routes.mjs',
    'apps/api/src/implement-notifications/notifications.mjs',
    'apps/api/src/implement-outreach/routes.mjs',
    'apps/api/src/implement-outreach/schema.mjs',
    'apps/dashboard/src/implement-notifications/follow-up-queue.mjs',
    'workflows/03-gmail-draft.json',
    'workflows/05-notify-operator.json',
    'tests/m3-acceptance-check.mjs',
  ];
  for (const required of requiredPaths) {
    if (!exists(required)) failures.push(`${indexFile}: required path does not exist: ${required}`);
    if (!indexText.includes(required)) failures.push(`${indexFile}: does not link or name: ${required}`);
  }
}

// 3. The shipped servers register the slices the matrix calls mounted.
const mountProof = [
  ['apps/api/src/server.mjs', './implement-preview/link-routes.mjs', 'registerPreviewLinkRoutes'],
  ['apps/api/src/server.mjs', './implement-preview/routes.mjs', 'registerPreviewActivityRoutes'],
  ['apps/api/src/server.mjs', './implement-notifications/routes.mjs', 'registerNotificationRoutes'],
  ['apps/api/src/server.mjs', './implement-outreach/routes.mjs', 'registerOutreachRoutes'],
  ['apps/preview/src/server.mjs', './apps-preview/preview-routes.mjs', 'registerPreviewRoutes'],
  ['apps/preview/src/apps-preview/preview-routes.mjs', '../implement-preview/activity.mjs', 'appendActivityLog'],
  ['apps/dashboard/src/server.mjs', './implement-notifications/follow-up-queue.mjs', 'registerFollowUpQueueRoutes'],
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

// The origin-separation feature flow under apps/preview/src/implement-origin
// is the capability/response reference; the shipped serve path is the
// apps-preview slice. The index must say so, and the server must not mount a
// second competing implementation.
if (exists(indexFile)) {
  const indexText = read(indexFile);
  if (!/implement-origin[\s\S]{0,200}not mounted/i.test(indexText)) {
    failures.push(`${indexFile}: must record that implement-origin is the reference flow, not a second mount`);
  }
}
if (exists('apps/preview/src/server.mjs') && read('apps/preview/src/server.mjs').includes("from './implement-origin/")) {
  failures.push('apps/preview/src/server.mjs: mounts the reference implement-origin flow beside apps-preview');
}

// 4. Existing CI entry points carry the M3 suites and checks.
const validate = exists('.github/workflows/validate.yml') ? read('.github/workflows/validate.yml') : '';
for (const command of [
  'node tests/preview-links-check.mjs',
  'node tests/origin-separation-check.mjs',
  'node tests/preview-activity-check.mjs',
  'node tests/notifications-check.mjs',
  'node tests/outreach-check.mjs',
  'node tests/m3-acceptance-check.mjs',
]) {
  if (!validate.includes(command)) failures.push(`.github/workflows/validate.yml: missing ${command}`);
}

const appsWorkflow = exists('.github/workflows/apps.yml') ? read('.github/workflows/apps.yml') : '';
for (const command of [
  'npm --prefix apps/api test',
  'npm --prefix apps/preview test',
  'npm --prefix apps/dashboard test',
]) {
  if (!appsWorkflow.includes(command)) failures.push(`.github/workflows/apps.yml: missing ${command}`);
}

// 5. Every M3 contract is linked from the contracts index.
const contractsIndex = exists('docs/contracts/README.md') ? read('docs/contracts/README.md') : '';
for (const contract of [
  'PREVIEW-LINKS-AND-SAFETY.md',
  'ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md',
  'PREVIEW-ACTIVITY-EVENTS.md',
  'NOTIFICATIONS-AND-FOLLOW-UP.md',
  'OUTREACH-DRAFTS-AND-COMPLIANCE.md',
]) {
  if (!exists(`docs/contracts/${contract}`)) failures.push(`missing M3 contract: docs/contracts/${contract}`);
  if (!contractsIndex.includes(contract)) failures.push(`docs/contracts/README.md: does not link ${contract}`);
}

// 6. Run the preview suite. List the files explicitly: `node --test <glob>`
// only expands globs on Node 22+, and this check must run under whatever Node
// the gate uses.
const previewDir = path.join(root, 'apps/preview');
const previewTests = fs.readdirSync(path.join(previewDir, 'test'), { recursive: true })
  .map(String)
  .filter((name) => name.endsWith('.test.mjs'))
  .map((name) => path.join('test', name))
  .sort();
if (previewTests.length === 0) failures.push('apps/preview: no test files found under apps/preview/test');
const preview = spawnSync(process.execPath, ['--test', ...previewTests], {
  cwd: previewDir,
  encoding: 'utf8',
});
if (preview.status !== 0) {
  failures.push(`apps/preview test suite failed (exit ${preview.status})\n${preview.stdout}${preview.stderr}`);
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('m3-acceptance-check: AC-001..AC-003 named and enabled; M3 index links resolve; shipped servers mount the M3 slices; CI entry points carry the new suites; apps/preview suite green');
