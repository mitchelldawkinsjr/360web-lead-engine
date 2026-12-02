// Executable rules for docs/contracts/SITE-QA-AND-ZIP-SAFETY.md
// (schema_version: 1). The QA gate between a generated site `draft` and the
// `validated` artifact state: ZIP safety at the archive layer, L&O
// compatibility, navigation, accessibility smoke, responsiveness evidence
// (screenshots), and the QA result record G3 site approval consumes.
//
// Pure and offline by design: no filesystem, no network, no clock. Callers
// pass file sets / archive entries as plain data and read back violations
// with stable codes. The isolated QA worker and tests/qa-check.mjs import
// this same module so the contract cannot drift from its enforcement — the
// role src/lead-rules.js plays for V1 and src/export/portable-rules.mjs for
// the export contract.
//
// Layering: the portable site export contract owns the export file-set shape
// (importable paths, relative references, self-contained runtime, HTML
// baseline, secrets). This module never restates those rules; it assumes a
// passing export and adds only what the browser-facing QA layer owns. Every
// code below is therefore new vocabulary, not a second opinion on the
// export contract.

import { createHash } from 'node:crypto';

export const QA_RULES_VERSION = 1;

// Limits mirrored from the site bundle contract §2, which mirrors Launch &
// Own's shipped importer; tests/handoff-check.mjs keeps another copy. Keep
// the copies in sync by contract review, not by drift.
export const MAX_SITE_FILES = 128;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_SITE_BYTES = 8 * 1024 * 1024;
export const MAX_ZIP_BYTES = 6 * 1024 * 1024;

// QA budget (contract §6): every field is enforced fail-closed.
export const QA_BUDGET = {
  pageLoadMaxMs: 15000,                    // per page, per viewport, in the sandbox browser
  wallClockMaxMs: 600000,                  // per site QA pass
  peakRssMaxBytes: 512 * 1024 * 1024,      // QA worker process cap
  minScreenshotBytes: 1024,                // a full-viewport PNG under 1 KiB is almost certainly blank
  maxCompressionRatio: 100                 // archive-bomb heuristic on top of the absolute caps
};

// Frozen viewport matrix (contract §4). Screenshot entries declare these by
// name; the PNG's own IHDR must agree.
export const QA_VIEWPORTS = {
  mobile: { width: 390, height: 844 },
  desktop: { width: 1280, height: 800 }
};

// The frozen gate set (contract §7): the milestone's seven checks, reported
// one-per in every QA result.
export const CHECK_CODES = [
  'zip_safety',
  'lo_compatibility',
  'navigation',
  'accessibility',
  'responsiveness',
  'broken_links',
  'screenshot_quality'
];

// Runtime-recorded browser verdicts (contract §§4, 6): the sandbox browser
// computes them; the envelope validates they are inside the vocabulary.
const runtimeCodes = new Set(['horizontal_overflow', 'page_timeout', 'js_error', 'blank_screenshot']);

const types = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8', rsc: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8', xml: 'application/xml', rss: 'application/rss+xml', atom: 'application/atom+xml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  pdf: 'application/pdf', wasm: 'application/wasm', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg',
  wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', vtt: 'text/vtt; charset=utf-8'
};
const contentType = (p) => {
  const extension = /\.([a-z0-9]+)$/i.exec(p)?.[1].toLowerCase();
  return Object.hasOwn(types, extension) ? types[extension] : null;
};
const namePattern = /^[a-z0-9_][a-z0-9 _.,+@()[\]~-]{0,119}$/i;
const specialName = /^(?:functions|_worker\.js|_headers|_redirects|_routes\.json|wrangler\.(?:jsonc?|toml))$/i;
const safeSegment = (s) => namePattern.test(s) && !/[. ]$/.test(s) && !specialName.test(s)
  && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s);
const isSitePath = (p) => typeof p === 'string' && p.length <= 240
  && p.split('/').every(safeSegment) && !!contentType(p);

const encode = (bytes) => (typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes);
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const decodeText = (bytes) => {
  try { return textDecoder.decode(bytes); } catch { return null; }
};

const isHtmlPath = (p) => /\.html?$/i.test(p);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

const sortViolations = (violations) => violations.sort((a, b) =>
  (a.path < b.path ? -1 : a.path > b.path ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

// §2 ZIP safety, archive layer, phase one (declared metadata). Entries
// mirror exactly what a ZIP central directory provides: { name,
// isDirectory, method, flags, versionNeeded, uncompressedSize,
// compressedSize, unixMode }. Nothing is extracted to run these rules, and
// that is the point — a hostile archive is rejected before a single byte
// of it is inflated. Declared sizes are still claims, not facts;
// validateZipActualSizes below is the extraction phase that counts real
// bytes and verifies them.
export function validateZipEntries(entries) {
  const violations = [];
  const add = (code, path, detail) => violations.push({ code, path: String(path), detail: String(detail) });
  if (!Array.isArray(entries)) {
    return { ok: false, violations: [{ code: 'zip_unreadable', path: '(archive)', detail: 'entries must be an array from the central directory' }] };
  }
  const seen = new Map();
  let fileCount = 0;
  let declaredBytes = 0;
  for (const entry of entries) {
    const name = entry?.name;
    if (typeof name !== 'string' || name.length === 0) { add('zip_empty_name', '(archive)', 'entry without a name'); continue; }
    if (name.startsWith('/')) { add('zip_absolute_path', name, 'absolute entry names are rejected'); continue; }
    if (name.includes('\\')) { add('zip_backslash_path', name, 'backslash separators are rejected'); continue; }
    const isDirectory = entry.isDirectory === true || name.endsWith('/');
    const segments = name.replace(/\/+$/, '').split('/');
    if (segments.some((s) => s === '..')) { add('zip_path_traversal', name, 'a .. segment can climb above the ZIP root'); continue; }
    if (isDirectory) {
      if (segments.some((s) => s && !safeSegment(s))) { add('non_importable_path', name, 'directory segment is not bundle §2 name-safe'); continue; }
    } else if (!isSitePath(name)) { add('non_importable_path', name, 'not an importable bundle §2 path'); continue; }
    const lower = name.toLowerCase();
    if (seen.has(lower)) add('zip_duplicate_entry', name, 'case-insensitive duplicate of ' + seen.get(lower));
    else seen.set(lower, name);
    // Unix mode bits as the central directory stores them (upper 16 of
    // external attributes). Missing attrs (pure DOS archive) read as 0.
    const modeBits = Number.isInteger(entry.unixMode) ? (entry.unixMode >> 16) & 0xf000 : 0;
    if (modeBits !== 0 && modeBits !== 0x8000 && modeBits !== 0x4000)
      add('zip_entry_kind', name, 'only regular files and directories; symlinks and devices are rejected');
    if ((entry.flags & 1) !== 0) add('zip_encrypted', name, 'encrypted entries are rejected');
    if (entry.method !== 0 && entry.method !== 8) add('zip_method', name, 'method ' + entry.method + ' is not stored (0) or deflate (8)');
    if (entry.versionNeeded >= 45) add('zip64', name, 'version-needed ' + entry.versionNeeded + ' means ZIP64');
    if (!isDirectory) {
      fileCount += 1;
      const declared = Number(entry.uncompressedSize);
      if (!(declared <= MAX_FILE_BYTES))
        add('file_bytes_limit', name, declared + ' declared bytes exceeds ' + MAX_FILE_BYTES);
      else declaredBytes += declared;
      const ratio = declared / Math.max(1, Number(entry.compressedSize) || 1);
      if (declared > 0 && ratio > QA_BUDGET.maxCompressionRatio)
        add('zip_bomb_suspect', name, 'compression ratio ' + Math.floor(ratio) + ':1 exceeds ' + QA_BUDGET.maxCompressionRatio + ':1');
    }
  }
  if (fileCount > MAX_SITE_FILES) add('file_count_limit', '(archive)', fileCount + ' file entries exceeds ' + MAX_SITE_FILES);
  if (declaredBytes > MAX_SITE_BYTES) add('site_bytes_limit', '(archive)', declaredBytes + ' declared bytes exceeds ' + MAX_SITE_BYTES);
  sortViolations(violations);
  return { ok: violations.length === 0, violations };
}

// §2 ZIP safety, archive layer, phase two (extraction). Runs on what the
// sandbox's streaming extractor actually produced, after validateZipEntries
// has gated the declared metadata. The extractor streams each entry under
// hard abort caps — MAX_FILE_BYTES per file, MAX_SITE_BYTES total, the same
// constants the metadata gate enforces on declared sizes — and records the
// actual inflated count per file entry as actualUncompressedSize. A ZIP
// header is a claim: an entry with no recorded count (its stream was
// aborted at a cap, or never terminated at its declared size) or with a
// count that differs from the declared size is a forged header and rejects
// the archive — a bomb is caught at the caps, never after the bytes it
// lied about.
export function validateZipActualSizes(entries) {
  const violations = [];
  const add = (code, path, detail) => violations.push({ code, path: String(path), detail: String(detail) });
  if (!Array.isArray(entries)) {
    return { ok: false, violations: [{ code: 'zip_unreadable', path: '(archive)', detail: 'extraction records must be an array from the streaming extractor' }] };
  }
  let actualBytes = 0;
  for (const entry of entries) {
    const name = entry?.name;
    if (typeof name !== 'string' || name.length === 0) { add('zip_empty_name', '(archive)', 'extraction record without a name'); continue; }
    if (entry.isDirectory === true || name.endsWith('/')) continue;
    const declared = Number(entry.uncompressedSize);
    const actual = entry.actualUncompressedSize;
    if (!Number.isInteger(actual) || actual < 0) {
      add('zip_actual_size_mismatch', name, 'no actual inflated-byte count — the stream was aborted at a cap or never terminated at its declared ' + declared + ' bytes');
      continue;
    }
    if (actual !== declared)
      add('zip_actual_size_mismatch', name, 'declared ' + declared + ' bytes but inflated ' + actual);
    if (actual > MAX_FILE_BYTES)
      add('file_bytes_limit', name, actual + ' actual bytes exceeds ' + MAX_FILE_BYTES);
    actualBytes += actual;
  }
  if (actualBytes > MAX_SITE_BYTES)
    add('site_bytes_limit', '(archive)', actualBytes + ' actual bytes exceeds ' + MAX_SITE_BYTES);
  sortViolations(violations);
  return { ok: violations.length === 0, violations };
}

// Attribute values, same extraction surface the export contract scans.
const attributePattern = /\b(?:xlink:)?(?:href|src|srcset|action|poster|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const allowedScheme = /^(?:mailto|tel):/i;
const anyScheme = /^[a-z][a-z0-9+.-]*:/i;

// Resolve a relative reference against the referring file's own directory.
const resolveRef = (fromPath, ref) => {
  const segments = (fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')).split('/') : []);
  for (const segment of ref.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') { if (!segments.length) return null; segments.pop(); }
    else segments.push(segment);
  }
  return segments.join('/');
};

const stripFragmentAndQuery = (value) => value.split('#')[0].split('?')[0];
const idsIn = (html) => {
  const ids = new Set();
  const collect = (match) => ids.add(match[1] ?? match[2] ?? match[3]);
  for (const match of html.matchAll(/\bid\s*=\s*(?:"([^"]+)"|'([^']+)'|[^\s>]+)/gi)) collect(match);
  for (const match of html.matchAll(/<a\b[^>]*\bname\s*=\s*(?:"([^"]+)"|'([^']+)'|[^\s>]+)/gi)) collect(match);
  return ids;
};
const tagAttribute = (tag, name) => {
  const match = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null;
};

// §3 one HTML page's smoke rules. Only what this contract owns: anchors,
// link text, image alt, control labels, heading structure, viewport meta.
const scanHtmlPage = (path, html, pages, add) => {
  const ids = idsIn(html);

  // Fragment targets: same-page and cross-page in-page anchors.
  for (const match of html.matchAll(attributePattern)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!value.startsWith('#') && !value.includes('#')) continue;
    const fragment = value.slice(value.indexOf('#') + 1);
    if (!fragment) continue;
    if (value.startsWith('#')) {
      if (!ids.has(fragment)) add('broken_fragment', path, '#' + fragment + ' has no target on this page');
    } else if (!allowedScheme.test(value) && !anyScheme.test(value)) {
      const target = stripFragmentAndQuery(value);
      const resolved = resolveRef(path, target);
      if (resolved && pages.has(resolved) && !idsIn(pages.get(resolved)).has(fragment))
        add('broken_fragment', path, value + ' — ' + resolved + ' has no #' + fragment);
    }
  }

  // Link text: every link needs accessible text (inner text, aria-label,
  // aria-labelledby, title, or an image with non-empty alt inside it).
  for (const link of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    if (!/\bhref\s*=/i.test(link[1])) continue;
    const innerText = link[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const innerAlt = /<img\b[^>]*\balt\s*=\s*(?:"[^"]+"|'[^']+'|[^\s>]+)/i.exec(link[2]);
    const labelled = innerText.length > 0
      || tagAttribute(link[1], 'aria-label') || tagAttribute(link[1], 'aria-labelledby')
      || tagAttribute(link[1], 'title')
      || (innerAlt && (innerAlt[0].replace(/^.*?\balt\s*=\s*["']?/i, '').trim().length > 0));
    if (!labelled) add('empty_link_text', path, '<a href="' + (tagAttribute(link[1], 'href') ?? '') + '"> has no accessible text');
  }

  // Images: alt is mandatory (empty alt is the correct form for decoration).
  for (const img of html.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\balt\s*=/i.test(img[0])) add('img_missing_alt', path, '<img> without an alt attribute');
  }

  // Form controls: text-like inputs, textareas and selects need a programmatic
  // label (label for=id, aria-label, aria-labelledby or title on the control).
  for (const control of html.matchAll(/<(input|textarea|select)\b([^>]*)>/gi)) {
    const kind = control[1].toLowerCase();
    const attrs = control[2];
    if (kind === 'input') {
      const type = (tagAttribute(attrs, 'type') ?? 'text').toLowerCase();
      if (['hidden', 'submit', 'reset', 'button'].includes(type)) continue;
    }
    const id = tagAttribute(attrs, 'id');
    const escaped = id ? id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
    const labelled = tagAttribute(attrs, 'aria-label') || tagAttribute(attrs, 'aria-labelledby')
      || tagAttribute(attrs, 'title')
      || (id && new RegExp('<label\\b[^>]*\\bfor\\s*=\\s*(?:"' + escaped + '"|\'' + escaped + '\')', 'i').test(html));
    if (!labelled) add('unlabeled_control', path, '<' + kind + '> without a programmatic label');
  }

  // Heading structure: exactly one h1, no downward level skips.
  const levels = [...html.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
  if (levels.filter((l) => l === 1).length === 0) add('missing_h1', path, 'no <h1> on the page');
  if (levels.filter((l) => l === 1).length > 1) add('multiple_h1', path, 'more than one <h1> on the page');
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] > levels[i - 1] + 1) add('heading_skip', path, 'h' + levels[i - 1] + ' followed by h' + levels[i]);
  }

  // Viewport meta: required for the mobile viewport rehearsal to mean
  // anything (without it phones render a shrunken desktop layout).
  const viewportMeta = /<meta\b[^>]*\bname\s*=\s*(?:"viewport"|'viewport'|viewport)[^>]*>/i.exec(html);
  if (!viewportMeta || !/\bwidth\s*=\s*device-width/i.test(tagAttribute(viewportMeta[0], 'content') ?? ''))
    add('missing_viewport_meta', path, 'every page must declare <meta name="viewport" content="width=device-width…">');
};

// §3 navigation: every HTML page must be reachable from the root entry point
// by following internal links — a page nothing links to is a broken
// information architecture even if every reference resolves.
export function validateSiteSmoke(files) {
  const violations = [];
  const add = (code, path, detail) => violations.push({ code, path: String(path), detail: String(detail) });
  const entries = files.map((file) => ({ path: file.path, bytes: encode(file.bytes) }));
  const pages = new Map();
  for (const file of entries) {
    if (!isHtmlPath(file.path)) continue;
    const text = decodeText(file.bytes);
    if (text === null) { add('non_utf8_text', file.path, 'page does not decode as UTF-8'); continue; }
    pages.set(file.path, text);
  }
  if (!pages.has('index.html')) {
    add('missing_entry_point', '(site)', 'index.html missing at the site root');
    sortViolations(violations);
    return { ok: false, violations };
  }

  // Reachability: breadth-first from index.html over internal page links.
  const visited = new Set(['index.html']);
  const queue = ['index.html'];
  while (queue.length) {
    const current = queue.shift();
    for (const match of pages.get(current).matchAll(attributePattern)) {
      const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
      if (!value || value.startsWith('#') || allowedScheme.test(value) || anyScheme.test(value)) continue;
      const resolved = resolveRef(current, stripFragmentAndQuery(value));
      if (resolved && pages.has(resolved) && !visited.has(resolved)) { visited.add(resolved); queue.push(resolved); }
    }
  }
  for (const path of pages.keys()) {
    if (!visited.has(path)) add('orphan_page', path, 'not reachable from index.html by internal links');
  }

  for (const [path, html] of pages) scanHtmlPage(path, html, pages, add);
  sortViolations(violations);
  return { ok: violations.length === 0, violations };
}

// §4 screenshot quality, offline-validatable part: PNG signature, IHDR
// dimensions equal to the frozen viewport, byte floor. The non-blank verdict
// (pixel variance) and the horizontal-overflow verdict are runtime facts the
// sandbox browser records; this function validates bytes only.
export function validateScreenshot(bytes, viewport) {
  const violations = [];
  const add = (code, detail) => violations.push({ code, path: '(screenshot)', detail: String(detail) });
  const b = encode(bytes);
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  // IHDR is compared numerically because b may be a plain Uint8Array (from
  // fetch/arrayBuffer or a worker message), where toString('latin1', start,
  // end) is a Buffer-only method that plain typed arrays do not implement.
  const ihdr = [0x49, 0x48, 0x44, 0x52];
  if (b.byteLength < 24 || signature.some((byte, i) => b[i] !== byte) || ihdr.some((byte, i) => b[12 + i] !== byte)) {
    add('screenshot_signature', 'not a PNG (signature or IHDR missing)');
    return { ok: false, violations };
  }
  const width = (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0;
  const height = (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0;
  if (width !== viewport.width || height !== viewport.height)
    add('screenshot_dimensions', width + 'x' + height + ' does not match the ' + viewport.width + 'x' + viewport.height + ' viewport');
  if (b.byteLength < QA_BUDGET.minScreenshotBytes)
    add('screenshot_size_floor', b.byteLength + ' bytes is under the ' + QA_BUDGET.minScreenshotBytes + ' byte non-blank floor');
  return { ok: violations.length === 0, violations };
}

// §7 QA result envelope. `context` supplies everything the record must agree
// with: { pages: string[] (the site's HTML paths, sorted),
// getScreenshot(page, viewport) -> bytes | null, siteSmoke: the
// validateSiteSmoke verdict for the same file set, zipSafety: the
// validateZipEntries verdict for the same archive }. A faithful FAILED
// result validates ok — QA failing a bad site is the system working; the
// envelope's job is to record that verdict truthfully.
export function validateQaResult(report, context) {
  const violations = [];
  const add = (code, detail) => violations.push({ code, path: '(report)', detail: String(detail) });
  const bad = (detail) => add('report_invalid', detail);

  if (report?.schema_version !== 1) bad('schema_version must be 1');
  if (report?.kind !== 'site-qa-result') bad('kind must be site-qa-result');
  if (report?.qa_rules_version !== QA_RULES_VERSION) bad('qa_rules_version must equal the rules revision ' + QA_RULES_VERSION);
  if (!uuid.test(report?.workspace_id ?? '')) bad('workspace_id must be a lowercase uuid');
  if (!uuid.test(report?.artifact_id ?? '')) bad('artifact_id must be a lowercase uuid');
  if (!Number.isFinite(Date.parse(report?.generated_at ?? ''))) bad('generated_at is not an instant');

  const environment = report?.environment;
  if (environment?.runtime !== 'isolated-qa-worker') bad('environment.runtime must be isolated-qa-worker — browser QA never runs elsewhere');
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(environment?.qa_worker_version ?? '')) bad('environment.qa_worker_version must be semver');
  if (environment?.egress !== 'none') bad('environment.egress must be none — the sandbox serves the export locally');
  if (!environment?.browser) bad('environment.browser must record the sandbox browser');

  const verdict = report?.verdict;
  if (verdict !== 'pass' && verdict !== 'fail') bad('verdict must be pass | fail');
  const reported = report?.violations;
  if (!Array.isArray(reported)) bad('violations must be an array');
  else {
    for (const violation of reported) {
      if (typeof violation?.code !== 'string') { bad('each violation needs a code'); continue; }
      if (!knownCodes.has(violation.code)) bad('unknown violation code: ' + violation.code);
      if (typeof violation.path !== 'string' || typeof violation.detail !== 'string')
        bad('violation ' + violation.code + ' needs string path and detail');
    }
  }

  const checks = report?.checks;
  if (!Array.isArray(checks)) bad('checks must be an array');
  else {
    const codes = checks.map((c) => c?.code);
    if (JSON.stringify([...codes].sort()) !== JSON.stringify([...CHECK_CODES].sort()))
      bad('checks must be exactly the frozen gate set: ' + CHECK_CODES.join(', '));
    for (const check of checks) {
      if (check?.verdict !== 'pass' && check?.verdict !== 'fail') bad('check ' + check?.code + ' verdict must be pass | fail');
    }
  }

  // Screenshots: exactly one per page x viewport, hashes pinned to real bytes.
  const shots = report?.screenshots;
  const viewportNames = Object.keys(QA_VIEWPORTS);
  if (!Array.isArray(shots)) bad('screenshots must be an array');
  else {
    // No entries outside the frozen matrix first: a screenshot for a page
    // the site does not have, or a viewport outside QA_VIEWPORTS, is a
    // report describing a pass that never ran.
    for (const shot of shots) {
      if (!context.pages.includes(shot?.page) || !Object.hasOwn(QA_VIEWPORTS, shot?.viewport))
        bad((shot?.page ?? '(report)') + ' @ ' + (shot?.viewport ?? '(report)') + ' is not a page x viewport of the QA pass');
    }
    for (const page of context.pages) {
      for (const viewport of viewportNames) {
        const found = shots.filter((s) => s?.page === page && s?.viewport === viewport);
        if (found.length === 0) add('screenshot_missing', page + ' @ ' + viewport + ' has no screenshot');
        if (found.length > 1) add('screenshot_duplicate', page + ' @ ' + viewport + ' has more than one screenshot');
        for (const shot of found) {
          if (shot.non_blank !== true && !reported?.some((v) => v.code === 'blank_screenshot'))
            bad(shot.page + ' @ ' + shot.viewport + ': non_blank false must be recorded as a blank_screenshot violation');
          if (shot.horizontal_overflow === true && !reported?.some((v) => v.code === 'horizontal_overflow'))
            bad(shot.page + ' @ ' + shot.viewport + ': horizontal overflow must be recorded as a horizontal_overflow violation');
          const bytes = context.getScreenshot?.(page, viewport);
          if (!bytes) { add('screenshot_missing', 'no screenshot bytes provided for ' + page + ' @ ' + viewport); continue; }
          if (sha256Hex(encode(bytes)) !== shot.sha256 || encode(bytes).byteLength !== shot.bytes)
            add('screenshot_hash_mismatch', page + ' @ ' + viewport + ' bytes/sha256 do not match the pinned screenshot');
          const rules = validateScreenshot(bytes, QA_VIEWPORTS[viewport]);
          for (const violation of rules.violations) add(violation.code, page + ' @ ' + viewport + ': ' + violation.detail);
        }
      }
    }
  }

  // Budget: declared usage inside the frozen limits, breaches recorded.
  const budget = report?.budget;
  if (budget?.pages !== context.pages.length) bad('budget.pages must equal the site page count');
  if (budget?.screenshots !== context.pages.length * viewportNames.length)
    bad('budget.screenshots must equal pages x viewports');
  const breached = Number(budget?.wall_clock_ms) > QA_BUDGET.wallClockMaxMs
    || Number(budget?.peak_rss_bytes) > QA_BUDGET.peakRssMaxBytes;
  if (breached && !reported?.some((v) => v.code === 'qa_budget_exceeded'))
    bad('budget breach must be recorded as a qa_budget_exceeded violation');

  // Faithfulness: the verdict must agree with the rules and with itself.
  // siteSmoke and zipSafety get the same check — every violation the rules
  // found on the same bytes must be reported.
  for (const source of [context.siteSmoke, context.zipSafety]) {
    for (const violation of source?.violations ?? []) {
      if (!reported?.some((v) => v.code === violation.code))
        bad('verdict disagrees with the rules: ' + violation.code + ' on ' + violation.path + ' is not reported');
    }
  }
  if (verdict === 'pass') {
    if (reported?.length) bad('verdict pass with reported violations');
    if (checks?.some((c) => c.verdict !== 'pass')) bad('verdict pass with a failing check');
  } else if (verdict === 'fail') {
    if (!reported?.length) bad('verdict fail without a reported violation');
    if (!checks?.some((c) => c?.verdict === 'fail')) bad('verdict fail without a failing check');
  }

  sortViolations(violations);
  return { ok: violations.length === 0, violations };
}

// The stable failure vocabulary this contract owns (contract §8), plus the
// runtime-recorded browser codes. The freeze-time content-match codes
// (zip_content_mismatch, manifest_mismatch) live in the contract text and are
// rehearsed by the handoff and mock-adapter checks' digest recomputation.
const knownCodes = new Set([
  'zip_unreadable', 'zip_empty_name', 'zip_absolute_path', 'zip_backslash_path', 'zip_path_traversal',
  'zip_duplicate_entry', 'zip_entry_kind', 'zip_encrypted', 'zip_method', 'zip64', 'zip_bomb_suspect',
  'zip_actual_size_mismatch',
  'non_importable_path', 'file_bytes_limit', 'site_bytes_limit', 'file_count_limit',
  'missing_entry_point', 'non_utf8_text',
  'orphan_page', 'broken_fragment', 'empty_link_text',
  'img_missing_alt', 'unlabeled_control', 'missing_h1', 'multiple_h1', 'heading_skip', 'missing_viewport_meta',
  'screenshot_missing', 'screenshot_duplicate', 'screenshot_signature', 'screenshot_dimensions',
  'screenshot_size_floor', 'screenshot_hash_mismatch',
  'qa_budget_exceeded',
  'report_invalid',
  ...runtimeCodes
]);
export const VIOLATION_CODES = Object.freeze([...knownCodes].sort());

export { contentType, isSitePath };
