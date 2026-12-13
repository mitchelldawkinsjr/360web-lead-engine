// The pre-storage QA gate for one rendered file set.
//
// docs/contracts/SITE-QA-AND-ZIP-SAFETY.md §7 freezes seven checks, and
// ARTIFACT-VERSIONS-AND-STORAGE.md stores the verdict (`pass | fail`) in a
// write-once record, so all seven are obtained before the version is written.
// Five run offline here:
//
//   zip_safety        the deterministic archive builds and fits the ZIP cap
//   lo_compatibility  the export passes Launch & Own's import-path rules
//   navigation        every page is reachable from the root entry point
//   accessibility     lang/title/viewport/headings/alt/labels/anchors
//   broken_links      internal references and fragments resolve
//
// The other two need the isolated browser worker (the QA workstream), reached
// through the injected `qaWorker` port:
//
//   qaWorker(files: [{ path, bytes }], { workspaceId, artifactId, generatedAt }) → Promise<[{ id, result }]>
//
// A browser verdict is never invented: no worker, a worker that throws, or
// anything but an explicit `pass` records that check as `fail`.
//
// The rules themselves are not restated here: `src/export/portable-rules.mjs`
// and `src/qa/qa-rules.mjs` are the executable contracts.

import { CHECK_CODES, MAX_ZIP_BYTES, QA_RULES_VERSION, validateSiteSmoke } from '../../../../src/qa/qa-rules.mjs';
import { validateExport } from '../../../../src/export/portable-rules.mjs';
import { buildDeterministicZip } from '../implement-versioned/zip.mjs';

export const BROWSER_CHECK_IDS = Object.freeze(['responsiveness', 'screenshot_quality']);

const ACCESSIBILITY_CODES = new Set([
  'img_missing_alt', 'unlabeled_control', 'missing_h1', 'multiple_h1',
  'heading_skip', 'missing_viewport_meta', 'empty_link_text',
]);
const BROKEN_LINK_CODES = new Set(['broken_fragment']);
const NAVIGATION_CODES = new Set(['orphan_page']);

const has = (violations, codes) => violations.some((violation) => codes.has(violation.code));
const check = (id, ok) => ({ id, result: ok ? 'pass' : 'fail' });

async function browserChecks(files, qaWorker, context) {
  let verdicts = [];
  if (qaWorker) {
    try {
      // Copies: the worker judges the bytes, it must not be able to change them.
      // shortcut: no timeout here; the worker enforces QA_BUDGET.wallClockMaxMs.
      const answer = await qaWorker(files.map((file) => ({ path: file.path, bytes: Buffer.from(file.bytes) })), context);
      if (Array.isArray(answer)) verdicts = answer;
    } catch (error) {
      console.error('implement-renderer: QA worker failed: ' + (error?.message ?? String(error)));
    }
  }
  return BROWSER_CHECK_IDS.map((id) => {
    const own = verdicts.filter((verdict) => verdict?.id === id);
    return check(id, own.length > 0 && own.every((verdict) => verdict.result === 'pass'));
  });
}

/**
 * Run all seven gate checks over a complete delivered file set.
 *
 * `files` is `[{ path, bytes }]` — exactly the bytes that will be stored and
 * later served from the preview route and the ZIP. Returns
 * `{ result, checks, violations, zip }` where `result` is `pass` only when
 * every check passes.
 */
export async function runQa(files, qaWorker, context = {}) {
  const exportResult = validateExport(files);
  const smoke = validateSiteSmoke(files);
  const zip = buildDeterministicZip(files);

  const byId = [
    check('zip_safety', zip.byteLength <= MAX_ZIP_BYTES),
    check('lo_compatibility', exportResult.ok),
    check('navigation', !has(smoke.violations, NAVIGATION_CODES)),
    check('accessibility', !has(smoke.violations, ACCESSIBILITY_CODES)),
    check('broken_links', !has(smoke.violations, BROKEN_LINK_CODES)),
    ...await browserChecks(files, qaWorker, context),
  ];
  // Contract order; a gate check with no verdict is a `fail`, never a silent pass.
  const checks = CHECK_CODES.map((id) => byId.find((entry) => entry.id === id) ?? check(id, false));

  return {
    result: checks.every((entry) => entry.result === 'pass') ? 'pass' : 'fail',
    checks,
    violations: [...exportResult.violations, ...smoke.violations],
    zip,
    qa_rules_version: QA_RULES_VERSION,
  };
}
