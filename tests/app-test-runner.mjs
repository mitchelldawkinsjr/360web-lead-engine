// Test entry point for `npm --prefix apps/<app> test`.
//
// Two portability facts make the bare `node --test 'test/**/*.test.mjs'`
// script unusable outside the Node 22 CI image (see .github/workflows/apps.yml):
//
//   1. `node --test <glob>` only expands glob patterns on Node 22+. On Node 20
//      the quoted pattern is a literal path and the run dies with
//      "Could not find .../test/**/*.test.mjs".
//   2. The API store imports `node:sqlite`, which the packages declare through
//      `engines.node >=22.13`; Node 20 cannot load the suite at all.
//
// The SEOS gate runs the app suites with whatever `node` is on its PATH, so
// this runner lists the test files itself and, when the current runtime is
// below the package's declared engine, re-executes the identical suite with
// the newest compatible local Node. It never filters, skips or rewrites a
// test: if no compatible runtime exists it exits 127 with the engine
// requirement so a missing toolchain is reported as an environment problem,
// not a test failure.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const cwd = process.cwd();
const packageJson = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));

function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text).trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compareVersions(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// The declared engine is a floor (" >=22.13"); compare against its major/minor.
function requiredVersion(engines) {
  const match = /(\d+)(?:\.(\d+))?/.exec(String(engines?.node ?? ''));
  if (!match) return [0, 0, 0];
  return [Number(match[1]), Number(match[2] ?? 0), 0];
}

function satisfies(version, minimum) {
  return compareVersions(version, minimum) >= 0;
}

function testFiles() {
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(absolute);
      } else if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
        found.push(path.relative(cwd, absolute));
      }
    }
  };
  const suite = path.join(cwd, 'test');
  if (fs.existsSync(suite)) walk(suite);
  return found.sort();
}

function versionCandidates(root, suffix = ['bin', 'node']) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name, ...suffix))
    .filter((candidate) => fs.existsSync(candidate));
}

function localCandidates() {
  const home = os.homedir();
  const nvmRoots = [process.env.NVM_DIR, path.join(home, '.nvm')].filter(Boolean);
  return [
    process.env.APP_TEST_NODE,
    ...nvmRoots.flatMap((root) => versionCandidates(path.join(root, 'versions', 'node'))),
    ...versionCandidates(path.join(home, '.volta', 'tools', 'image', 'node')),
    ...versionCandidates(path.join(home, '.fnm', 'node-versions'), ['installation', 'bin', 'node']),
    ...versionCandidates(path.join(home, '.local', 'share', 'mise', 'installs', 'node')),
    ...versionCandidates(path.join(home, '.asdf', 'installs', 'nodejs')),
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
  ].filter((candidate) => candidate && fs.existsSync(candidate));
}

function runtimeVersion(bin) {
  const result = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  return result.status === 0 ? parseVersion(result.stdout) : null;
}

const files = testFiles();
if (files.length === 0) {
  console.error(`app-test-runner: no *.test.mjs files under ${path.join(cwd, 'test')}`);
  process.exit(1);
}

const minimum = requiredVersion(packageJson.engines);
const current = parseVersion(process.version);
const run = (bin) => {
  const result = spawnSync(bin, ['--test', ...files], { cwd, stdio: 'inherit', env: process.env });
  process.exit(result.status ?? 1);
};

if (satisfies(current, minimum)) run(process.execPath);

const compatible = [...new Set(localCandidates())]
  .map((bin) => ({ bin, version: runtimeVersion(bin) }))
  .filter(({ version }) => version && satisfies(version, minimum))
  .sort((a, b) => compareVersions(b.version, a.version));

if (compatible.length === 0) {
  console.error(
    `app-test-runner: ${packageJson.name} declares ${packageJson.engines?.node ?? 'a newer Node'}, ` +
    `but this process is Node ${process.version} and no compatible local runtime was found. ` +
    'Install the declared Node or set APP_TEST_NODE to its binary.',
  );
  process.exit(127);
}

run(compatible[0].bin);
