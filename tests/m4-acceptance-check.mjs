// M4 acceptance wiring check (workstream H, verification-first).
//
// The milestone gate runs the api and dashboard suites and tests/*-check.mjs,
// but not apps/preview, where this milestone's AC-001 preview-byte and
// AC-003 no-purchase-at-the-preview tests live. This check:
//
//   1. requires every M4 acceptance test to be named with its AC id, so a
//      renaming cannot quietly drop the trace from a milestone line to a
//      test;
//   2. requires AC-001, AC-002 and AC-003 each to have a named test under
//      apps/api/test/m4 or apps/preview/test/m4;
//   3. runs the preview M4 suite, so the gate proves the preview half too.
//
// The wiring stream (I) mounted the M4 routes in the shipped apps and enabled
// the tests. Every test still has to load, be named and run green; the
// preview half is executed here because the milestone command does not call
// apps/preview directly.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

const suites = ['apps/api/test/m4', 'apps/preview/test/m4'];
const sources = suites.flatMap((dir) => {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) {
    failures.push(`${dir}: M4 acceptance directory is missing`);
    return [];
  }
  return fs.readdirSync(absolute)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => ({
      file: `${dir}/${name}`,
      text: fs.readFileSync(path.join(absolute, name), 'utf8'),
    }));
});

if (sources.length === 0) failures.push(`no M4 acceptance test files under ${suites.join(', ')}`);

const ids = ['AC-001', 'AC-002', 'AC-003'];
for (const id of ids) {
  const named = sources.filter(({ file, text }) => file.includes(id.toLowerCase()) && text.includes(`test('${id}`));
  if (named.length === 0) failures.push(`${id}: no test named with its AC id under ${suites.join(', ')}`);
}

// Every test in the M4 suites names one of this milestone's lines. This is
// intentionally stricter than "at least one per id": an unnamed test would
// not be traceable from an acceptance line even if another named test exists.
for (const { file, text } of sources) {
  const names = [...text.matchAll(/test\(\s*['"]([^'"]+)/g)].map((match) => match[1]);
  if (names.length === 0) failures.push(`${file}: no tests found`);
  for (const name of names) {
    if (!ids.some((id) => name.startsWith(id))) {
      failures.push(`${file}: test is not named with an M4 AC id: ${JSON.stringify(name)}`);
    }
  }
}

// The M4 surfaces index must match what the shipped servers mount. Every
// apps/<app>/src/<slice>/ module linked in the wiring matrix's router column
// resolves, and that slice is imported by apps/<app>/src/server.mjs, unless
// the row says "not mounted". In that case it must NOT be imported, so the
// index cannot claim a surface runs when it doesn't, or the other way round.
const indexFile = 'docs/architecture/M4-CLAIM-AND-LO-SURFACES.md';
const indexText = fs.readFileSync(path.join(root, indexFile), 'utf8');
const matrix = indexText.split('## Wiring matrix')[1]?.split('\n## ')[0] ?? '';
const rows = matrix.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| M4 stream') && !line.startsWith('|---'));
if (rows.length === 0) failures.push(`${indexFile}: wiring matrix has no rows`);
// One `;`-separated clause per surface: "not mounted" binds to its clause.
const clauses = rows.flatMap((row) => (row.split(' | ')[2] ?? '').split(';'));
for (const clause of clauses) {
  const unmounted = /not mounted/i.test(clause);
  for (const [, target] of clause.matchAll(/\]\(\.\.\/\.\.\/(apps\/[^)]+)\)/g)) {
    if (!fs.existsSync(path.join(root, target))) {
      failures.push(`${indexFile}: link does not resolve: ${target}`);
      continue;
    }
    const slice = /^apps\/([^/]+)\/src\/([^/]+)\//.exec(target);
    if (!slice) continue; // server.mjs itself
    const server = fs.readFileSync(path.join(root, 'apps', slice[1], 'src', 'server.mjs'), 'utf8');
    const imported = server.includes(`from './${slice[2]}/`);
    if (unmounted && imported) failures.push(`${indexFile}: ${target} is marked not mounted but apps/${slice[1]}/src/server.mjs imports it`);
    if (!unmounted && !imported) failures.push(`${indexFile}: ${target} is listed as wired but apps/${slice[1]}/src/server.mjs never imports ./${slice[2]}/`);
  }
}

// Run the preview half explicitly. List the files: `node --test <glob>` only
// expands globs on Node 22+, and this check must run under whatever Node the
// gate uses. The preview route slice suite runs too: it carries the served-
// page chrome and relative-reference regressions AC-001's preview bytes rest on.
const previewDir = path.join(root, 'apps/preview');
const previewSuite = path.join(previewDir, 'test', 'm4');
const previewTests = fs.existsSync(previewSuite)
  ? [
    ...fs.readdirSync(previewSuite)
      .filter((name) => name.endsWith('.test.mjs'))
      .sort()
      .map((name) => path.join('test', 'm4', name)),
    path.join('test', 'apps-preview', 'preview-routes.test.mjs'),
  ]
  : [];
if (previewTests.length === 0) {
  failures.push('apps/preview/test/m4: no preview acceptance tests found');
} else {
  const preview = spawnSync(process.execPath, ['--test', ...previewTests], {
    cwd: previewDir,
    encoding: 'utf8',
  });
  if (preview.status !== 0) {
    failures.push(`apps/preview M4 suite failed (exit ${preview.status})\n${preview.stdout}${preview.stderr}`);
  }
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('m4-acceptance-check: AC-001..AC-003 named in apps/*/test/m4; M4 index matches mounted servers; apps/preview M4 and route suites green');
