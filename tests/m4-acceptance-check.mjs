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
// The tests are currently skipped (the M4 feature streams remove the skip as
// each surface lands). Skipped tests still have to load, be named and run
// their suite green; a feature stream that enables one gets the real
// assertions here without changing the gate.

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

// Run the preview half explicitly. List the files: `node --test <glob>` only
// expands globs on Node 22+, and this check must run under whatever Node the
// gate uses.
const previewDir = path.join(root, 'apps/preview');
const previewSuite = path.join(previewDir, 'test', 'm4');
const previewTests = fs.existsSync(previewSuite)
  ? fs.readdirSync(previewSuite)
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => path.join('test', 'm4', name))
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
console.log('m4-acceptance-check: AC-001..AC-003 named in apps/*/test/m4; apps/preview M4 suite green');
