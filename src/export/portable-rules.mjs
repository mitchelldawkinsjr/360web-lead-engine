// Executable rules for docs/contracts/PORTABLE-SITE-EXPORT.md (schema_version: 1).
// A portable site export is the directory that becomes the site bundle ZIP root
// (docs/contracts/SITE-BUNDLE-AND-CLAIM-HANDOFF.md §2) unchanged: root
// index.html, relative references only, self-contained at runtime, no unbuilt
// SPA markers, no preview chrome or internal identifiers, no secret-bearing
// files.
//
// Pure and offline by design: no filesystem, no network, no clock. Callers pass
// the export as [{ path, bytes }] and read back violations with stable codes.
// The website generator's export validation and tests/export-check.mjs import
// this same module so the contract cannot drift from its enforcement — the
// role src/lead-rules.js plays for V1.

export const EXPORT_RULES_VERSION = 1;

// Limits and importable-path rules mirror the site bundle contract §2, which
// mirrors Launch & Own's shipped importer; tests/handoff-check.mjs keeps the
// same constants. Keep the copies in sync by contract review, not by drift.
export const MAX_SITE_FILES = 128;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_SITE_BYTES = 8 * 1024 * 1024;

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
const safeName = (name) => namePattern.test(name) && !/[. ]$/.test(name) && !specialName.test(name)
  && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
const isSitePath = (p) => typeof p === 'string' && p.length <= 240
  && p.split('/').every(safeName) && !!contentType(p);

// §4: the export is built output, not a project; §5: secret-bearing names.
// Checked before isSitePath so the more specific diagnosis wins (an `.env`
// reports secret_file, not merely "not importable").
const nameRules = [
  { code: 'secret_file', test: (s) => /^\.env(?:\.|$)/i.test(s) || /\.(?:pem|key|p12|pfx)$/i.test(s)
    || /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)(?:\.|$)/i.test(s)
    || /^(?:\.npmrc|\.netrc|\.htpasswd)$/i.test(s)
    || /^(?:credentials|secrets?)(?:[._-][^/]*)?$/i.test(s)
    || /^(?:\.git|\.ssh)$/i.test(s) },
  { code: 'unbuilt_spa_marker', test: (s) => /^(?:node_modules|_next|\.nuxt)$/i.test(s)
    || /^(?:package(?:-lock)?|npm-shrinkwrap|tsconfig|jsconfig)\.json$/i.test(s)
    || /^(?:next|nuxt|vite|webpack|rollup|svelte|astro|remix|gatsby|vue|esbuild|tailwind)\.config\.[cm]?[jt]s$/i.test(s) },
  { code: 'hosting_config', test: (s) => specialName.test(s) }
];

// §5 defense-in-depth content scan. Heuristic: the filename gate and G3 human
// review are the real barriers; these exist so an accident fails offline.
const secretPatterns = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, 'PEM private key block'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key id'],
  [/\bsk-[A-Za-z0-9_-]{16,}/, 'model provider key'],
  [/\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{30,}\b/, 'GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}\b/, 'GitHub fine-grained token'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/, 'Google API key'],
  [/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\./, 'JWT literal'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/, 'bearer literal'],
  [/\b(?:api[_-]?key|secret|token|password|passwd)\b\s*[:=]\s*["'][^"']{8,}["']/, 'credential assignment']
];

// §3 reference surfaces. HTML/SVG fetch-ish attributes (object data, appcache
// manifest, and the space-separated ping list included), CSS url()/@import —
// run over *.css files, inline <style> bodies, and style="" attributes — and
// on* handler values (§4).
const attributePattern = /\b(?:xlink:)?(?:href|src|srcset|action|poster|formaction|data|manifest|ping)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const styleBlockPattern = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const styleAttributePattern = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const handlerAttributePattern = /\bon[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const cssUrlPattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\s*\)/gi;
const cssImportPattern = /@import\s+(?:"([^"]*)"|'([^']*)'|url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\s*\))/gi;
const allowedScheme = /^(?:mailto|tel):/i;
const anyScheme = /^[a-z][a-z0-9+.-]*:/i;

// §4 delivered JS: plain browser ECMAScript, progressive enhancement only.
// Bare specifiers are rejected in static and dynamic form alike: the dynamic
// branch covers import("x"); the static branch's character class excludes
// parens so an import(...) call cannot cross-match a later from-clause.
const bareImportPattern = /\bimport\s*(?:\(\s*(?:"([^"]+)"|'([^']+)')\s*\)|(?:[^'";()]*?\sfrom\s*)?(?:"([^"]+)"|'([^']+)'))/g;
const bareImportSpecifier = (match) => match[1] ?? match[2] ?? match[3] ?? match[4] ?? null;
const jsRules = [
  { code: 'js_network_api', test: (t) => /\bfetch\s*\(/.test(t) || /\bXMLHttpRequest\b/.test(t)
    || /\bWebSocket\b/.test(t) || /\bEventSource\b/.test(t)
    || /\bsendBeacon\b/.test(t) || /\bimportScripts\b/.test(t) },
  { code: 'js_bare_import', test: (t) => [...t.matchAll(bareImportPattern)]
    .some((m) => { const specifier = bareImportSpecifier(m); return specifier !== null && !/^(?:\.\/|\.\.\/|\/)/.test(specifier); }) },
  { code: 'js_commonjs_require', test: (t) => /\brequire\s*\(/.test(t) },
  { code: 'external_origin', test: (t) => /https?:\/\//i.test(t) }
];

// §2: internal identifiers never appear in delivered files — the names alone
// are the leak; the values live only in the out-of-band manifest (bundle §3).
// The preview-chrome half of §2 (noindex/noarchive robots meta, sendBeacon)
// is enforced in scanHtml.
const internalIdPattern = /\b(?:workspace[_-]?id|artifact[_-]?id|lead[_-]?ref)\b/i;

const MIN_VISIBLE_TEXT = 120; // §8 open point 1: complete-page bar

const textDecoder = new TextDecoder('utf-8', { fatal: true });
const decodeText = (bytes) => {
  try { return textDecoder.decode(bytes); } catch { return null; }
};

const encode = (bytes) => (typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes);

// Resolve a relative reference against the referring file's own directory.
// Returns the normalized export-rooted path, or null when it climbs above the
// export root (reference_escapes_export).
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

// §3 for one extracted reference value. Returns a violation { code, detail }
// or null when allowed (relative-and-present, mailto:, tel:, fragment-only).
const referenceViolation = (fileMap, fromPath, rawValue) => {
  const value = rawValue.trim();
  if (!value || value.startsWith('#') || allowedScheme.test(value)) return null;
  if (value.startsWith('//')) return { code: 'external_origin', detail: value };
  if (anyScheme.test(value)) return { code: 'absolute_reference', detail: value };
  if (value.startsWith('/')) return { code: 'root_relative_reference', detail: value };
  const target = stripFragmentAndQuery(value);
  if (!target) return null;
  const resolved = resolveRef(fromPath, target);
  if (resolved === null) return { code: 'reference_escapes_export', detail: value };
  if (!fileMap.has(resolved)) return { code: 'missing_reference_target', detail: resolved };
  return null;
};

const extractReferences = (kind, text) => {
  const refs = [];
  if (kind === 'html') {
    for (const match of text.matchAll(attributePattern)) {
      const value = match[1] ?? match[2] ?? match[3] ?? '';
      const attribute = match[0].toLowerCase();
      if (attribute.startsWith('srcset')) {
        for (const candidate of value.split(',')) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url) refs.push(url);
        }
      } else if (attribute.startsWith('ping')) {
        // <a ping> is a space-separated list of tracking URLs.
        for (const url of value.split(/\s+/)) if (url) refs.push(url);
      } else refs.push(value);
    }
    // Inline CSS is a reference surface too: every <style> body and every
    // style="" attribute goes through the same CSS extraction, resolved
    // against the page's own directory.
    for (const match of text.matchAll(styleBlockPattern)) refs.push(...extractReferences('css', match[1]));
    for (const match of text.matchAll(styleAttributePattern)) refs.push(...extractReferences('css', match[1] ?? match[2] ?? ''));
    // <meta http-equiv="refresh" content="0; url=…"> hides a reference no
    // attribute scan above would catch.
    for (const tag of text.matchAll(/<meta\b[^>]*>/gi)) {
      if (!/http-equiv\s*=\s*["']?refresh/i.test(tag[0])) continue;
      const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[0]);
      const url = content && /url\s*=\s*(.*)$/i.exec(content[1] ?? content[2] ?? content[3] ?? '');
      if (url) refs.push(url[1].trim().replace(/["'>]+$/, ''));
    }
  } else if (kind === 'css') {
    for (const match of text.matchAll(cssUrlPattern)) refs.push(match[1] ?? match[2] ?? match[3] ?? '');
    for (const match of text.matchAll(cssImportPattern)) refs.push(match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '');
  } else if (kind === 'svg') {
    for (const match of text.matchAll(attributePattern)) {
      const value = match[1] ?? match[2] ?? match[3] ?? '';
      if (!match[0].toLowerCase().startsWith('srcset')) refs.push(value);
    }
  }
  return refs;
};

// §2 complete pages: visible text measured on <body> outside
// scripts/templates/styles/comments.
const visibleTextLength = (html) => {
  const body = /<body\b[\s\S]*?<\/body>/i.exec(html)?.[0] ?? html;
  const text = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|template|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return text.replace(/\s+/g, ' ').trim().length;
};

const scanSecrets = (text, path, add) => {
  for (const [pattern, label] of secretPatterns) {
    const match = pattern.exec(text);
    if (match) add('secret_content', path, label + ': ' + match[0].slice(0, 40));
  }
};

// The whole-content scan every text-bearing file passes through: §5 secrets
// plus §2 internal identifiers. A delivered file publishes to the customer's
// live site, so a workspace/lead/artifact key is a violation by name alone,
// value or not.
const scanText = (text, path, add) => {
  scanSecrets(text, path, add);
  const id = internalIdPattern.exec(text);
  if (id) add('internal_identifier', path, id[0] + ' belongs only in the out-of-band manifest (bundle §3)');
};

const scanHtml = (text, path, fileMap, add) => {
  if (!/^\s*<!doctype\s+html/i.test(text)) add('missing_doctype', path, 'must start with <!doctype html>');
  if (!/<html\b[^>]*\blang\s*=\s*(?:"[^"]+"|'[^']+'|[^\s>]+)/i.test(text)) add('missing_lang', path, '<html> must declare lang');
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(text);
  if (!title || !title[1].trim()) add('missing_title', path, 'every page needs a non-empty <title>');
  // §2 preview chrome: a robots meta that suppresses indexing or archiving,
  // and sendBeacon anywhere in the page. A beacon inside a <script> body
  // additionally reports js_network_api.
  for (const tag of text.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\b(?:name|http-equiv)\s*=\s*["']?\brobots\b/i.test(tag[0])) continue;
    const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag[0]);
    const directives = (content?.[1] ?? content?.[2] ?? content?.[3] ?? '').toLowerCase().split(/[\s,]+/);
    if (directives.includes('noindex') || directives.includes('noarchive'))
      add('preview_chrome', path, 'robots meta: ' + directives.filter(Boolean).join(' '));
  }
  if (/\bsendbeacon\b/i.test(text)) add('preview_chrome', path, 'sendBeacon is preview chrome; a delivered page never calls it');
  for (const reference of extractReferences('html', text)) {
    const violation = referenceViolation(fileMap, path, reference);
    if (violation) add(violation.code, path, violation.detail);
  }
  for (const script of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(script[1])) continue; // external script src already scanned as a reference
    scanJs(script[2], path, add);
  }
  // §4 delivered JS includes inline handlers: on* attribute values get the
  // same jsRules as <script> bodies and .js files.
  for (const match of text.matchAll(handlerAttributePattern)) scanJs(match[1] ?? match[2] ?? '', path, add);
  if (visibleTextLength(text) < MIN_VISIBLE_TEXT) {
    add('spa_shell_html', path, 'visible text outside scripts/templates is under ' + MIN_VISIBLE_TEXT + ' characters');
  }
  scanText(text, path, add);
};

const scanJs = (text, path, add) => {
  for (const rule of jsRules) if (rule.test(text)) add(rule.code, path, 'delivered JS must be self-contained');
  scanText(text, path, add);
};

const scanCss = (text, path, fileMap, add) => {
  for (const reference of extractReferences('css', text)) {
    const violation = referenceViolation(fileMap, path, reference);
    if (violation) add(violation.code, path, violation.detail);
  }
  scanText(text, path, add);
};

const scanSvg = (text, path, fileMap, add) => {
  if (/<script\b/i.test(text)) add('svg_script', path, 'delivered SVGs are images; scripts are forbidden');
  if (/\bon[a-z]+\s*=/i.test(text)) add('svg_event_handler', path, 'delivered SVGs must not carry on* handlers');
  for (const reference of extractReferences('svg', text)) {
    const violation = referenceViolation(fileMap, path, reference);
    if (violation) add(violation.code, path, violation.detail);
  }
  scanText(text, path, add);
};

// Validate a portable site export. `files` is an array of
// { path, bytes } where bytes is a Uint8Array (or a string, encoded as UTF-8).
// Returns { ok, violations } with violations sorted deterministically:
// [{ code, path, detail }]. Codes are the contract's stable vocabulary.
export function validateExport(files) {
  const violations = [];
  const add = (code, path, detail) => violations.push({ code, path, detail: String(detail) });
  const entries = files.map((file) => ({ path: file.path, bytes: encode(file.bytes) }));

  const fileMap = new Map();
  const lowerSeen = new Map();
  let totalBytes = 0;
  for (const file of entries) {
    const lower = file.path.toLowerCase();
    if (lowerSeen.has(lower)) add('duplicate_path', file.path, 'case-insensitive duplicate of ' + lowerSeen.get(lower));
    else lowerSeen.set(lower, file.path);
    fileMap.set(file.path, file.bytes);
    totalBytes += file.bytes.byteLength;
    if (file.bytes.byteLength > MAX_FILE_BYTES) add('file_bytes_limit', file.path, file.bytes.byteLength + ' bytes exceeds ' + MAX_FILE_BYTES);
  }
  if (entries.length > MAX_SITE_FILES) add('file_count_limit', '(export)', entries.length + ' files exceeds ' + MAX_SITE_FILES);
  if (totalBytes > MAX_SITE_BYTES) add('site_bytes_limit', '(export)', totalBytes + ' bytes exceeds ' + MAX_SITE_BYTES);

  for (const file of entries) {
    let rejected = false;
    for (const segment of file.path.split('/')) {
      for (const rule of nameRules) {
        if (rule.test(segment)) { add(rule.code, file.path, segment); rejected = true; break; }
      }
      if (rejected) break;
    }
    if (!rejected && !isSitePath(file.path)) { add('non_importable_path', file.path, 'not an importable bundle §2 path'); rejected = true; }
    if (rejected) continue; // already rejected by name/path rules; content scans would only add noise

    const type = contentType(file.path);
    const isText = type === null ? false : /text\/|json|xml|manifest|vtt/.test(type);
    let text = null;
    if (isText) {
      text = decodeText(file.bytes);
      if (text === null) { add('non_utf8_text', file.path, 'file does not decode as UTF-8'); continue; }
    }
    if (type?.startsWith('text/html')) scanHtml(text, file.path, fileMap, add);
    else if (type === 'text/javascript; charset=utf-8') scanJs(text, file.path, add);
    else if (type === 'text/css; charset=utf-8') scanCss(text, file.path, fileMap, add);
    else if (type === 'image/svg+xml') scanSvg(text, file.path, fileMap, add);
    else if (text !== null) scanText(text, file.path, add);
  }

  const home = fileMap.get('index.html');
  if (!home) add('missing_entry_point', '(export)', 'index.html missing at the export root');
  else if (home.byteLength === 0) add('empty_entry_point', '(export)', 'index.html is empty');

  violations.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { ok: violations.length === 0, violations };
}

export { contentType, isSitePath };
