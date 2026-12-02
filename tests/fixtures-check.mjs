import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Freezes V1 scoring behavior (src/lead-rules.js) as a regression fixture and
// keeps the embedded Code copies in workflows/ in sync with the source file.
// Expected fixture values are generated under the clock frozen at frozen_at.
// After a deliberate, reviewed contract change, re-freeze with:
//   node tests/fixtures-check.mjs --update
// and include the full fixture diff in the pull request.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = path.join(root, 'tests', 'fixtures', 'v1-scoring.json');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

const rulesSource = fs.readFileSync(path.join(root, 'src', 'lead-rules.js'), 'utf8');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const update = process.argv.includes('--update');

const frozenAt = Date.parse(fixture.frozen_at);
if (!Number.isFinite(frozenAt)) fail('fixture.frozen_at is not a valid instant: ' + fixture.frozen_at);

// The rules call Date.now() and new Date(); inject a Date whose now() is frozen
// so every fixture case replays identically on any machine, on any day.
const RealDate = Date;
class FrozenDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [frozenAt])); }
  static now() { return frozenAt; }
}
const { normalize, qualify, key, sheetSafe } =
  new Function('Date', rulesSource + '\n;return {normalize,qualify,key,sheetSafe};')(FrozenDate);

// 1. The five rule-bearing Code nodes must embed src/lead-rules.js byte-identically.
const ruleNodes = [
  ['00-demo.json', 'Demo leads and scoring'],
  ['02-research.json', 'Prepare Research'],
  ['02-research.json', 'Score and draft'],
  ['03-gmail-draft.json', 'Select one approved lead'],
  ['04-requalify.json', 'Requalify reviewed rows'],
];
for (const [file, nodeName] of ruleNodes) {
  const workflow = JSON.parse(fs.readFileSync(path.join(root, 'workflows', file)));
  const node = workflow.nodes.find((n) => n.name === nodeName);
  if (!node) fail(file + ' is missing Code node "' + nodeName + '"');
  if (!node.parameters.jsCode.includes(rulesSource))
    fail(file + ' :: ' + nodeName + ' no longer embeds src/lead-rules.js byte-identically; update the embedded copy (README "Version control and validation")');
}

// 2. Replay every frozen case under the frozen clock.
const computed = new Map();
for (const c of fixture.scoring_cases) {
  const normalized = normalize(c.input);
  computed.set(c, { expected_normalized: normalized, expected_qualified: normalized === null ? null : qualify(normalized) });
}
for (const c of fixture.key_cases) computed.set(c, { expected: key(c.input) });
for (const c of fixture.sheet_safe_cases) computed.set(c, { expected: sheetSafe(c.input) });

if (update) {
  for (const c of fixture.scoring_cases) Object.assign(c, computed.get(c));
  for (const c of fixture.key_cases) Object.assign(c, computed.get(c));
  for (const c of fixture.sheet_safe_cases) Object.assign(c, computed.get(c));
  fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2) + '\n');
  console.log('UPDATED: ' + path.relative(root, fixturePath) + ' — '
    + fixture.scoring_cases.length + ' scoring, ' + fixture.key_cases.length + ' key, '
    + fixture.sheet_safe_cases.length + ' sheetSafe case(s) re-frozen at ' + fixture.frozen_at);
  console.log('Expected values were regenerated from src/lead-rules.js. Review the full diff before committing.');
} else {
  for (const c of fixture.scoring_cases) {
    if (!('expected_normalized' in c) || !('expected_qualified' in c))
      fail(c.name + ': fixture has no expected values; run with --update and review');
    assert.deepStrictEqual(computed.get(c).expected_normalized, c.expected_normalized, c.name + ': normalized');
    assert.deepStrictEqual(computed.get(c).expected_qualified, c.expected_qualified, c.name + ': qualified');
  }
  for (const c of fixture.key_cases) {
    if (!('expected' in c)) fail(c.name + ': fixture has no expected value; run with --update and review');
    assert.strictEqual(computed.get(c).expected, c.expected, c.name + ': key');
  }
  for (const c of fixture.sheet_safe_cases) {
    if (!('expected' in c)) fail(c.name + ': fixture has no expected value; run with --update and review');
    assert.deepStrictEqual(computed.get(c).expected, c.expected, c.name + ': sheetSafe');
  }
  console.log('PASS: ' + fixture.scoring_cases.length + ' scoring, ' + fixture.key_cases.length
    + ' key, ' + fixture.sheet_safe_cases.length + ' sheetSafe case(s) replay identically at '
    + fixture.frozen_at + '; embedded rule copies in sync with src/lead-rules.js');
}
