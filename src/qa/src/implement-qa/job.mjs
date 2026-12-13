// The isolated QA worker's job executor.
//
// This module runs *inside* the child process spawned by run.mjs. It receives
// a serializable job request, applies the frozen QA rules to the delivered
// bytes, and returns one faithful `site-qa-result` envelope
// (docs/contracts/SITE-QA-AND-ZIP-SAFETY.md §7).
//
// Trust boundary: every delivered byte stays data. No site file is written to
// disk, imported, evaluated, passed to `vm`, or handed to a browser from this
// process. Browser-side verdicts (horizontal overflow, page timeout, JS error,
// blank pixels) arrive as evidence from the sandbox host and are validated
// against pinned bytes here — the worker never renders untrusted markup
// itself, and `run.mjs` starts this process with string code generation
// disabled.
//
// The checker runs in two phases and never reverses them: central-directory
// metadata first, bounded extraction only after every metadata rule passes.

import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import {
  CHECK_CODES,
  MAX_ZIP_BYTES,
  QA_BUDGET,
  QA_RULES_VERSION,
  QA_VIEWPORTS,
  validateQaResult,
  validateScreenshot,
  validateSiteSmoke,
  validateZipActualSizes,
  validateZipEntries
} from '../../qa-rules.mjs';
import { validateExport } from '../../../export/portable-rules.mjs';
import { extractZipEntries, readZipEntries } from './zip-reader.mjs';
import { buildCanonicalZip } from './zip-writer.mjs';

export const QA_WORKER_VERSION = '0.1.0';
export const QA_REQUEST_SCHEMA_VERSION = 1;
export const QA_REQUEST_KIND = 'site-qa-request';

// One code can fail more than one gate (a per-file size claim breaks both the
// archive layer and L&O's importer). A gate still reports its own verdict.
const GATE_CODES = Object.freeze({
  zip_safety: [
    'zip_unreadable', 'zip_empty_name', 'zip_absolute_path', 'zip_backslash_path',
    'zip_path_traversal', 'zip_duplicate_entry', 'zip_entry_kind', 'zip_encrypted',
    'zip_method', 'zip64', 'zip_bomb_suspect', 'zip_actual_size_mismatch',
    'file_bytes_limit', 'site_bytes_limit', 'file_count_limit'
  ],
  lo_compatibility: [
    'non_importable_path', 'file_bytes_limit', 'site_bytes_limit', 'file_count_limit',
    'missing_entry_point', 'non_utf8_text'
  ],
  navigation: ['orphan_page'],
  accessibility: [
    'empty_link_text', 'img_missing_alt', 'unlabeled_control', 'missing_h1',
    'multiple_h1', 'heading_skip', 'missing_viewport_meta'
  ],
  responsiveness: ['horizontal_overflow', 'page_timeout', 'js_error'],
  broken_links: ['broken_fragment'],
  screenshot_quality: [
    'screenshot_missing', 'screenshot_duplicate', 'screenshot_signature',
    'screenshot_dimensions', 'screenshot_size_floor', 'screenshot_hash_mismatch',
    'blank_screenshot'
  ]
});

// Export-contract verdicts that mean "this link or asset does not load". They
// are outside the closed QA vocabulary, so they refuse the pass instead.
const DEAD_REFERENCE_CODES = new Set([
  'missing_reference_target', 'reference_escapes_export', 'root_relative_reference'
]);

const sameFileSet = (a, b) => a.length === b.length
  && a.every((file, index) => file.path === b[index].path && file.bytes.equals(b[index].bytes));

const isHtmlPath = (path) => /\.html?$/i.test(path);
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const encodeBytes = (value) => {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  return Buffer.from(value ?? []);
};

const decodeFiles = (files) => {
  if (!Array.isArray(files) || files.length === 0) {
    const error = new Error('files must be a non-empty array');
    error.code = 'request_invalid';
    throw error;
  }
  return files
    .map((file) => {
      if (typeof file?.path !== 'string' || file.path.length === 0) {
        const error = new Error('every file needs a path');
        error.code = 'request_invalid';
        throw error;
      }
      return { path: file.path, bytes: encodeBytes(file.bytes_base64) };
    })
    .sort(byPath);
};

const instantOrNow = (value) => (Number.isFinite(Date.parse(value ?? '')) ? value : new Date().toISOString());

const peakRssBytes = () => {
  const live = process.memoryUsage.rss();
  const recorded = typeof process.resourceUsage === 'function' ? process.resourceUsage().maxRSS : 0;
  return Math.max(live, Number.isFinite(recorded) ? recorded * 1024 : 0);
};

const gateVerdicts = (violations) => {
  const failing = new Set();
  for (const violation of violations) {
    for (const [gate, codes] of Object.entries(GATE_CODES)) {
      if (codes.includes(violation.code)) failing.add(gate);
    }
    if (violation.code === 'report_invalid' || violation.code === 'qa_budget_exceeded') {
      for (const gate of CHECK_CODES) failing.add(gate);
    }
  }
  return CHECK_CODES.map((code) => ({ code, verdict: failing.has(code) ? 'fail' : 'pass' }));
};

const asViolation = (code, path, detail) => ({ code, path: String(path), detail: String(detail) });

// Evidence is the sandbox host's half of the browser pass: one entry per page
// x viewport with the captured PNG and the runtime verdicts. It is validated
// here; anything outside the frozen matrix is refused rather than trusted.
function collectScreenshots(pages, evidence, addViolation) {
  const shots = Array.isArray(evidence?.screenshots) ? evidence.screenshots : [];
  const viewportNames = Object.keys(QA_VIEWPORTS);
  const byKey = new Map();
  const entries = [];
  const bytesByKey = new Map();

  for (const shot of shots) {
    const page = shot?.page;
    const viewport = shot?.viewport;
    if (!pages.includes(page) || !Object.hasOwn(QA_VIEWPORTS, viewport)) {
      addViolation('report_invalid', typeof page === 'string' ? page : '(evidence)',
        'screenshot ' + String(page) + ' @ ' + String(viewport) + ' is outside this pass\'s page x viewport matrix');
      continue;
    }
    const key = page + '|' + viewport;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(shot);
  }

  for (const page of pages) {
    for (const viewport of viewportNames) {
      const key = page + '|' + viewport;
      const found = byKey.get(key) ?? [];
      if (found.length === 0) {
        addViolation('screenshot_missing', page, page + ' @ ' + viewport + ' has no screenshot');
        continue;
      }
      if (found.length > 1) {
        addViolation('screenshot_duplicate', page, page + ' @ ' + viewport + ' has more than one screenshot');
      }
      const shot = found[0];
      const bytes = encodeBytes(shot.bytes_base64 ?? shot.bytes);
      const expected = QA_VIEWPORTS[viewport];
      const rules = validateScreenshot(bytes, expected);
      for (const violation of rules.violations) {
        addViolation(violation.code, page, page + ' @ ' + viewport + ': ' + violation.detail);
      }
      if (shot.non_blank !== true) {
        addViolation('blank_screenshot', page, page + ' @ ' + viewport + ': the capture did not record non-blank pixels');
      }
      if (shot.horizontal_overflow === true) {
        addViolation('horizontal_overflow', page, page + ' @ ' + viewport + ': document.scrollWidth exceeded the viewport');
      }
      if (shot.page_timeout === true) {
        addViolation('page_timeout', page, page + ' @ ' + viewport + ': the page did not load inside its budget');
      }
      if (shot.js_error === true || (typeof shot.js_error === 'string' && shot.js_error.length > 0)) {
        addViolation('js_error', page, page + ' @ ' + viewport + ': delivered JS threw during enhancement');
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      entries.push({
        page,
        viewport,
        bytes: bytes.byteLength,
        sha256,
        non_blank: shot.non_blank === true,
        horizontal_overflow: shot.horizontal_overflow === true
      });
      bytesByKey.set(key, bytes);
    }
  }
  return { entries, bytesByKey };
}

// Validate the archive (delivered at freeze/claim, rebuilt at export stage)
// and return both the file bytes the rest of QA validates and the two archive
// verdicts.
function archivePhase(archiveBytes, requestFiles) {
  const source = archiveBytes ? 'delivered' : 'rebuilt';
  const zip = archiveBytes ?? buildCanonicalZip(requestFiles);

  // Launch & Own's upload limit (bundle §2), before a single entry is read.
  if (zip.byteLength > MAX_ZIP_BYTES) {
    return {
      source,
      fileSet: requestFiles,
      metadata: {
        ok: false,
        violations: [asViolation('site_bytes_limit', '(archive)',
          'archive is ' + zip.byteLength + ' bytes, over the ' + MAX_ZIP_BYTES + ' byte upload limit')]
      },
      actual: { ok: false, violations: [] },
      extracted: false
    };
  }

  const read = readZipEntries(zip);
  if (!read.ok) {
    return {
      source,
      fileSet: requestFiles,
      metadata: { ok: false, violations: read.violations },
      actual: { ok: false, violations: [] },
      extracted: false
    };
  }

  // Phase one: declared metadata. Nothing is inflated unless every rule
  // passes. A hostile archive is refused at its claims.
  const metadata = validateZipEntries(read.entries);
  if (!metadata.ok) {
    return { source, fileSet: requestFiles, metadata, actual: { ok: false, violations: [] }, extracted: false };
  }

  // Phase two: bounded extraction, real byte counts against the declarations.
  const extraction = extractZipEntries(zip, read.entries);
  const actual = validateZipActualSizes(extraction.records);
  const fileSet = actual.ok
    ? [...extraction.files.entries()].map(([path, bytes]) => ({ path, bytes })).sort(byPath)
    : requestFiles;
  return { source, fileSet, metadata, actual, extracted: actual.ok };
}

export function executeQaJob(request) {
  const started = performance.now();

  if (request?.schema_version !== QA_REQUEST_SCHEMA_VERSION || request?.kind !== QA_REQUEST_KIND) {
    return { ok: false, error: 'request_invalid', detail: 'expected a schema_version 1 site-qa-request' };
  }
  const workspaceId = request.workspace_id;
  const artifactId = request.artifact_id;
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
  if (!uuid.test(workspaceId ?? '') || !uuid.test(artifactId ?? '')) {
    return { ok: false, error: 'request_invalid', detail: 'workspace_id and artifact_id must be lowercase uuids' };
  }

  let requestFiles;
  try {
    requestFiles = decodeFiles(request.files);
  } catch (error) {
    return { ok: false, error: error.code ?? 'request_invalid', detail: error.message };
  }

  const archiveValue = typeof request.archive === 'string'
    ? request.archive
    : request.archive?.bytes_base64;
  const archiveBytes = archiveValue === undefined || archiveValue === null || archiveValue === ''
    ? null
    : encodeBytes(archiveValue);
  const archive = archivePhase(archiveBytes, requestFiles);
  const files = archive.fileSet;

  // §2 content match: what ships must be byte for byte what was previewed.
  if (archive.source === 'delivered' && archive.extracted && !sameFileSet(files, requestFiles)) {
    return { ok: false, error: 'zip_content_mismatch', detail: 'the delivered archive differs from the export set' };
  }

  const dead = validateExport(requestFiles).violations.filter((v) => DEAD_REFERENCE_CODES.has(v.code));
  if (dead.length > 0) {
    return {
      ok: false,
      error: 'export_reference_broken',
      detail: dead.map((v) => v.path + ': ' + v.detail).join('; ').slice(0, 500),
      violations: dead
    };
  }

  const violations = [];
  const addViolation = (code, path, detail) => violations.push(asViolation(code, path, detail));

  // Archive declarations and actual counts are both part of the zip gate, and
  // the size/importable codes are also L&O's limits.
  for (const violation of archive.metadata.violations) addViolation(violation.code, violation.path, violation.detail);
  for (const violation of archive.actual.violations) addViolation(violation.code, violation.path, violation.detail);

  // §3/§4: navigation, fragments, link text, alt, labels, headings, viewport.
  const siteSmoke = validateSiteSmoke(files);
  for (const violation of siteSmoke.violations) addViolation(violation.code, violation.path, violation.detail);

  // L&O compatibility is not a second export opinion: it is the archive's
  // importability floor (path/type/limits, root entry point, UTF-8 HTML) run
  // by the same rules. Every violation above already carries the L&O gate's
  // codes; nothing extra is invented.

  const pages = files.filter((file) => isHtmlPath(file.path)).map((file) => file.path).sort();
  const evidence = request.evidence ?? null;
  const { entries: screenshots, bytesByKey } = collectScreenshots(pages, evidence, addViolation);

  const elapsed = Math.max(0, Math.round(performance.now() - started));
  const rss = peakRssBytes();
  const wallLimit = Math.min(
    QA_BUDGET.wallClockMaxMs,
    Number.isFinite(request.budget?.wall_clock_ms) ? Math.max(1, request.budget.wall_clock_ms) : QA_BUDGET.wallClockMaxMs
  );
  const rssLimit = Math.min(
    QA_BUDGET.peakRssMaxBytes,
    Number.isFinite(request.budget?.peak_rss_bytes) ? Math.max(1, request.budget.peak_rss_bytes) : QA_BUDGET.peakRssMaxBytes
  );
  if (elapsed > wallLimit) {
    addViolation('qa_budget_exceeded', '(qa)', 'wall clock ' + elapsed + 'ms exceeds ' + wallLimit + 'ms');
  }
  if (rss > rssLimit) {
    addViolation('qa_budget_exceeded', '(qa)', 'peak RSS ' + rss + ' bytes exceeds ' + rssLimit + ' bytes');
  }

  const checks = gateVerdicts(violations);
  const verdict = violations.length === 0 && checks.every((check) => check.verdict === 'pass') ? 'pass' : 'fail';

  const report = {
    schema_version: 1,
    kind: 'site-qa-result',
    qa_rules_version: QA_RULES_VERSION,
    workspace_id: workspaceId,
    artifact_id: artifactId,
    generated_at: instantOrNow(request.generated_at),
    verdict,
    environment: {
      runtime: 'isolated-qa-worker',
      browser: typeof evidence?.browser === 'string' && evidence.browser.trim() ? evidence.browser.trim() : 'none',
      qa_worker_version: QA_WORKER_VERSION,
      egress: 'none'
    },
    budget: {
      pages: pages.length,
      screenshots: pages.length * Object.keys(QA_VIEWPORTS).length,
      wall_clock_ms: elapsed,
      peak_rss_bytes: rss
    },
    checks,
    screenshots,
    violations
  };

  // Faithfulness is part of the contract: validate the envelope against the
  // same bytes and the same rule verdicts before it leaves the worker. A
  // complete report must validate. A report that is failing *because* the
  // screenshot evidence is incomplete or unreadable cannot satisfy the
  // envelope's completeness requirement by construction; it is returned as an
  // explicit partial fail record (§6's "partial evidence") instead of being
  // dressed up as a pass.
  const validated = validateQaResult(report, {
    pages,
    getScreenshot: (page, viewport) => bytesByKey.get(page + '|' + viewport) ?? null,
    siteSmoke,
    zipSafety: {
      violations: [...archive.metadata.violations, ...archive.actual.violations]
    }
  });
  if (!validated.ok) {
    const screenshotOnly = validated.violations.every((violation) => violation.code.startsWith('screenshot_'));
    if (report.verdict !== 'fail' || report.violations.length === 0 || !screenshotOnly) {
      return {
        ok: false,
        error: 'qa_report_invalid',
        detail: 'the generated QA record is not a faithful envelope',
        violations: validated.violations
      };
    }
    return {
      ok: true,
      result: { ...report, partial: true },
      archive: { source: archive.source, extracted: archive.extracted }
    };
  }

  return { ok: true, result: report, archive: { source: archive.source, extracted: archive.extracted } };
}

export { GATE_CODES };
