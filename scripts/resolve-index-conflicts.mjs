#!/usr/bin/env node
// Union additive index conflicts left when two branches each append a check,
// a contract bullet, or a fixture clause to the same shared file.
//
// After `git merge origin/main` stops with conflicts:
//   node scripts/resolve-index-conflicts.mjs
// Resolved files are staged. Any hunk this cannot prove is additive is left
// marked, and the command exits 1.
//
// As a git merge driver (optional; not enabled until configured locally):
//   git config merge.additive.driver "node scripts/resolve-index-conflicts.mjs --driver %O %A %B"
//   # then a .gitattributes line: AGENTS.md merge=additive

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const CMD_SOURCE = '`node tests\\/[a-z0-9.-]+\\.mjs`';
const FIXTURE_SOURCE = 'and the frozen [^(]+ \\(see the \\[[^\\]]+\\]\\([^)]+\\)\\)';

function commandPattern() {
  return new RegExp(CMD_SOURCE, 'g');
}

function fixturePattern() {
  return new RegExp(FIXTURE_SOURCE, 'g');
}
const HUNK = /<<<<<<<[^\n]*\n([\s\S]*?)(?:\|\|\|\|\|\|\|[^\n]*\n([\s\S]*?))?=======\n([\s\S]*?)>>>>>>>[^\n]*\n/g;

function splitLines(block) {
  if (block === '') return [];
  const parts = block.split('\n');
  if (parts.at(-1) === '') parts.pop();
  return parts;
}

function coreLine(line) {
  return line.trim().replace(/^[-|]\s*/, '');
}

function similar(a, b) {
  const x = coreLine(a);
  const y = coreLine(b);
  if (!x || !y) return false;
  if (x === y) return true;
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  // Long shared prefix means one line was edited, not a new list item.
  return i >= 60;
}

function commandsIn(line) {
  return [...line.matchAll(commandPattern())].map((match) => match[0]);
}

function formatCommands(commands) {
  if (commands.length <= 1) return commands[0] ?? '';
  if (commands.length === 2) return `${commands[0]} and ${commands[1]}`;
  return `${commands.slice(0, -1).join(', ')} and ${commands.at(-1)}`;
}

function unionCommands(lines) {
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    for (const command of commandsIn(line)) {
      if (!seen.has(command)) {
        seen.add(command);
        out.push(command);
      }
    }
  }
  return out;
}

function fixtureClauses(line) {
  return [...line.matchAll(fixturePattern())].map((match) => match[0]);
}

function replaceCommandList(line, commands) {
  const formatted = formatCommands(commands);
  const start = line.indexOf('`node tests/');
  const workflows = line.indexOf('. Workflows');
  if (start < 0 || workflows < 0 || workflows < start) return null;
  const region = line.slice(start, workflows);
  const last = region.lastIndexOf('.mjs`');
  if (last < 0) return null;
  const end = start + last + '.mjs`'.length;
  return line.slice(0, start) + formatted + line.slice(end);
}

function insertClauses(line, clauses) {
  if (clauses.length === 0) return line;
  const at = line.indexOf('not actual');
  const inserted = clauses.join(', ');
  if (at < 0) return line.replace(/\.\s*$/, `, ${inserted}.`);
  const before = line.slice(0, at).replace(/[,\s—–-]+$/u, '');
  return `${before}, ${inserted}, ${line.slice(at)}`;
}

// Two long index lines that each extend a shared sentence: keep every check
// command and every "and the frozen … fixture" clause, preferring the incoming
// (main) line as the skeleton so already-landed wording stays put.
function spliceMiddles(left, right) {
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < left.length - prefix &&
    suffix < right.length - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const oursMid = left.slice(prefix, left.length - suffix);
  const theirsMid = right.slice(prefix, right.length - suffix);
  const shared = prefix + suffix;
  if (
    !oursMid ||
    !theirsMid ||
    oursMid.length >= 220 ||
    theirsMid.length >= 220 ||
    prefix < 80 ||
    shared <= oursMid.length ||
    shared <= theirsMid.length
  ) {
    return null;
  }
  const tail = left.slice(left.length - suffix);
  const head = left.slice(0, prefix);
  const joiner = /(?:— |and )the $/.test(head) ? ' — and the ' : ' ';
  return head + theirsMid + joiner + oursMid + tail + '\n';
}

export function mergeProseLines(ours, theirs) {
  const left = ours.replace(/\n$/, '');
  const right = theirs.replace(/\n$/, '');
  if (left.includes('\n') || right.includes('\n')) return null;

  const spliced = spliceMiddles(left, right);
  if (spliced) return spliced;

  const commands = unionCommands([right, left]);
  if (commands.length > 0) {
    const replaced = replaceCommandList(right, commands);
    if (replaced) {
      const extra = fixtureClauses(left).filter((clause) => !replaced.includes(clause));
      return insertClauses(replaced, extra) + '\n';
    }
  }

  // Same sentence, but one side repaired a table row (`|`) and the other kept
  // the list marker (`-`). Compare the text and keep the table marker.
  const leftCore = coreLine(left);
  const rightCore = coreLine(right);
  if (leftCore === left && rightCore === right) return null;
  const coreSpliced = spliceMiddles(leftCore, rightCore);
  if (!coreSpliced) return null;
  const marker = /^\s*\|/.test(left) || /^\s*\|/.test(right) ? '| ' : '- ';
  return marker + coreSpliced.replace(/^\s+/, '');
}

function lineUnion(ours, theirs) {
  const oursLines = splitLines(ours);
  const theirsLines = splitLines(theirs);
  if (oursLines.length === 0 && theirsLines.length === 0) return '';
  for (const a of oursLines) {
    for (const b of theirsLines) {
      if (a !== b && similar(a, b)) return null;
    }
  }
  const seen = new Set(theirsLines);
  const merged = [...theirsLines];
  for (const line of oursLines) {
    if (!seen.has(line)) merged.push(line);
  }
  return merged.join('\n') + '\n';
}

function listish(line) {
  return /^\s*(?:[-*]|\d+\.)\s/.test(line) || /^\s*- run:/.test(line) || /^\s*node tests\//.test(line);
}

export function resolveHunk(ours, theirs) {
  const oursLines = splitLines(ours);
  const theirsLines = splitLines(theirs);
  if (oursLines.length === 1 && theirsLines.length === 1) {
    if (similar(oursLines[0], theirsLines[0])) return mergeProseLines(oursLines[0], theirsLines[0]);
    if (!listish(oursLines[0]) || !listish(theirsLines[0])) return null;
  }
  return lineUnion(ours, theirs);
}

export function resolveMarked(text) {
  let unresolved = 0;
  const resolved = text.replace(HUNK, (full, ours, _base, theirs) => {
    const next = resolveHunk(ours ?? '', theirs ?? '');
    if (next == null) {
      unresolved += 1;
      return full;
    }
    return next;
  });
  return { text: resolved, unresolved };
}

function unmergedFiles() {
  const out = spawnSync('git', ['diff', '--name-only', '--diff-filter=U'], { encoding: 'utf8' });
  if (out.status !== 0) {
    console.error(out.stderr || 'git diff failed');
    process.exit(2);
  }
  return out.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

function drive(basePath, oursPath, theirsPath) {
  const merged = spawnSync(
    'git',
    ['merge-file', '-p', '--diff3', '-L', 'ours', '-L', 'base', '-L', 'theirs', oursPath, basePath, theirsPath],
    { encoding: 'utf8' },
  );
  if (merged.stdout == null) {
    console.error(merged.stderr || 'git merge-file failed');
    process.exit(2);
  }
  const { text, unresolved } = resolveMarked(merged.stdout);
  if (unresolved > 0 || text.includes('<<<<<<<')) {
    console.error(`unresolved additive merge for ${oursPath}`);
    process.exit(1);
  }
  fs.writeFileSync(oursPath, text);
}

function resolveWorktree() {
  const files = unmergedFiles();
  if (files.length === 0) {
    console.log('no unmerged files');
    return;
  }
  const left = [];
  for (const file of files) {
    const original = fs.readFileSync(file, 'utf8');
    if (!original.includes('<<<<<<<')) {
      left.push(file);
      continue;
    }
    const { text, unresolved } = resolveMarked(original);
    if (unresolved > 0 || text.includes('<<<<<<<')) {
      fs.writeFileSync(file, text);
      left.push(file);
      continue;
    }
    fs.writeFileSync(file, text);
    execFileSync('git', ['add', '--', file]);
    console.log(`resolved ${file}`);
  }
  if (left.length) {
    console.error(`left marked: ${left.join(', ')}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));

if (isMain) {
  if (process.argv[2] === '--driver') {
    const [base, ours, theirs] = process.argv.slice(3);
    if (!base || !ours || !theirs) {
      console.error('usage: --driver <base> <ours> <theirs>');
      process.exit(2);
    }
    drive(base, ours, theirs);
  } else {
    resolveWorktree();
  }
}
