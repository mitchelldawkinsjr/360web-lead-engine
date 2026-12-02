import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

const required = [
  'AGENTS.md',
  'docs/README.md',
  'docs/architecture/V2-ARCHITECTURE.md',
  'docs/architecture/OWNERSHIP-BOUNDARIES.md',
  'docs/architecture/LIFECYCLE-AND-REVIEW-GATES.md',
  'docs/adr/README.md',
];
for (const relative of required) {
  if (!fs.existsSync(path.join(root, relative))) fail('missing required doc: ' + relative);
}

const markdownFiles = [];
const walk = (directory) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walk(full);
    } else if (entry.name.endsWith('.md')) {
      markdownFiles.push(full);
    }
  }
};
walk(root);

const adrDirectory = path.join(root, 'docs', 'adr');
const adrNumbers = new Set();
for (const name of fs.readdirSync(adrDirectory)) {
  if (name === 'README.md') continue;
  const match = /^(\d{4})-[a-z0-9-]+\.md$/.exec(name);
  if (!match) fail('ADR filename must match NNNN-short-title.md: ' + name);
  if (adrNumbers.has(match[1])) fail('duplicate ADR number: ' + match[1]);
  adrNumbers.add(match[1]);
  const body = fs.readFileSync(path.join(adrDirectory, name), 'utf8');
  if (!/\*\*Status:\*\*|^## Status/m.test(body)) fail(name + ' is missing Status');
  for (const heading of ['## Context', '## Decision', '## Consequences']) {
    if (!body.includes(heading)) fail(name + ' is missing ' + heading);
  }
}

const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g;
for (const file of markdownFiles) {
  const body = fs.readFileSync(file, 'utf8');
  for (const [, raw] of body.matchAll(linkPattern)) {
    const target = raw.trim().replace(/^<|>$/g, '').split('#')[0].split('?')[0];
    if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
    const resolved = path.resolve(path.dirname(file), decodeURIComponent(target));
    if (!fs.existsSync(resolved)) {
      fail(path.relative(root, file) + ' links to missing path: ' + target);
    }
  }
}

console.log('PASS: required docs, ADR format, and relative links');
