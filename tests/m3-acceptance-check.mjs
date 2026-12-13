// M3 acceptance wiring check (workstream G).
//
// The milestone gate runs the api and dashboard suites and tests/*-check.mjs,
// but not apps/preview, where AC-001 lives. This check runs the preview suite
// so the gate proves AC-001, and fails if any M3 acceptance id loses its tests.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

const suites = ['apps/api/test/m3', 'apps/dashboard/test/m3', 'apps/preview/test/m3'];
const sources = suites.flatMap((dir) => fs.readdirSync(path.join(root, dir))
  .filter((name) => name.endsWith('.test.mjs'))
  .map((name) => ({ file: `${dir}/${name}`, text: fs.readFileSync(path.join(root, dir, name), 'utf8') })));

for (const id of ['AC-001', 'AC-002', 'AC-003']) {
  const named = sources.filter(({ file, text }) => file.includes(id.toLowerCase()) && text.includes(`test('${id}`));
  if (named.length === 0) failures.push(`${id}: no test named with its AC id under ${suites.join(', ')}`);
}

// List the files explicitly: `node --test <glob>` only expands globs on Node 22+,
// and this check must run under whatever Node the gate uses.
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
console.log('m3-acceptance-check: AC-001..AC-003 named; apps/preview suite green');
