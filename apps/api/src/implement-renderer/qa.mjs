// Offline QA gate for one rendered file set.
//
// docs/contracts/SITE-QA-AND-ZIP-SAFETY.md §7 freezes seven checks. Two of
// them (responsive screenshots, visual quality) need the isolated browser
// worker — that is the QA workstream, called after generation, and this slice
// never fakes a browser verdict. The five checks below are the offline portion
// the generation route can truthfully run on the bytes it is about to store:
//
//   zip_safety        the deterministic archive builds and fits the ZIP cap
//   lo_compatibility  the export passes Launch & Own's import-path rules
//   navigation        every page is reachable from the root entry point
//   accessibility     lang/title/viewport/headings/alt/labels/anchors
//   broken_links      internal references and fragments resolve
//
// The rules themselves are not restated here: `src/export/portable-rules.mjs`
// and `src/qa/qa-rules.mjs` are the executable contracts, the same modules the
// offline checks (`tests/export-check.mjs`, `tests/qa-check.mjs`) freeze. This
// module only attributes their violations to the frozen check ids and decides
// the overall result. A check that fails makes the whole result `fail`, and a
// failed render is stored as `qa_failed` — never presented for approval and
// never outreach-eligible.

import { CHECK_CODES, MAX_ZIP_BYTES, QA_RULES_VERSION, validateSiteSmoke } from '../../../../src/qa/qa-rules.mjs';
import { validateExport } from '../../../../src/export/portable-rules.mjs';
import { buildDeterministicZip } from '../implement-versioned/zip.mjs';

export const OFFLINE_CHECK_IDS = Object.freeze([
  'zip_safety',
  'lo_compatibility',
  'navigation',
  'accessibility',
  'broken_links',
]);

// Every id above is from the contract's frozen gate set; a rename here would
// invent vocabulary the QA records do not speak.
if (!OFFLINE_CHECK_IDS.every((id) => CHECK_CODES.includes(id))) {
  throw new Error('implement-renderer: offline QA check ids must come from the QA contract gate set');
}

const ACCESSIBILITY_CODES = new Set([
  'img_missing_alt', 'unlabeled_control', 'missing_h1', 'multiple_h1',
  'heading_skip', 'missing_viewport_meta', 'empty_link_text',
]);
const BROKEN_LINK_CODES = new Set(['broken_fragment']);
const NAVIGATION_CODES = new Set(['orphan_page']);

const has = (violations, codes) => violations.some((violation) => codes.has(violation.code));

/**
 * Run the offline QA checks over a complete delivered file set.
 *
 * `files` is `[{ path, bytes }]` — exactly the bytes that will be stored and
 * later served from the preview route and the ZIP. Returns
 * `{ result, checks, violations, zip }` where `result` is `pass` only when
 * every check passes.
 */
export function runOfflineQa(files) {
  const exportResult = validateExport(files);
  const smoke = validateSiteSmoke(files);
  const zip = buildDeterministicZip(files);
  const zipOk = zip.byteLength <= MAX_ZIP_BYTES;
  const check = (id, ok) => ({ id, result: ok ? 'pass' : 'fail' });

  const checks = [
    check('zip_safety', zipOk),
    check('lo_compatibility', exportResult.ok),
    check('navigation', !has(smoke.violations, NAVIGATION_CODES)),
    check('accessibility', !has(smoke.violations, ACCESSIBILITY_CODES)),
    check('broken_links', !has(smoke.violations, BROKEN_LINK_CODES)),
  ];

  // `pass` means every frozen gate check passed (contract §7). Only the five
  // offline checks ran here, so a clean render is `pending` until the isolated
  // browser worker records responsiveness and screenshot_quality; the QA
  // stream alone upgrades it. G3 refuses to approve anything but `pass`
  // (approve_requires_qa_pass), and outreach eligibility needs `pass` too.
  const ranAll = CHECK_CODES.every((id) => checks.some((entry) => entry.id === id));
  const anyFail = checks.some((entry) => entry.result === 'fail');
  const result = anyFail ? 'fail' : ranAll ? 'pass' : 'pending';

  return {
    result,
    checks,
    violations: [...exportResult.violations, ...smoke.violations],
    zip,
    qa_rules_version: QA_RULES_VERSION,
  };
}
