// Portable site export runtime — M2 workstream C.
//
// Acceptance line (milestone M2): the generator emits a portable static export
// — root `index.html`, relative references only, no proprietary runtime, no
// unbuilt SPA/project markers, no secret-bearing files — and the bytes that are
// frozen are the bytes the next stage reads back. The suite drives the real
// apps/api HTTP edge (bearer auth included) and the real private directory.
//
// The positive fixture is the contract's frozen six-file export
// (tests/fixtures/export/site/); every negative case is synthetic and built so
// the intended violation code is the one under test. No real contact, token or
// credential appears anywhere.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';
import { EXPORT_RULES_VERSION, validateExport } from '../../../../src/export/portable-rules.mjs';
import { loadPack, renderSite } from '../../../../src/render/render.mjs';
import { BRIEFS, REPO_ROOT, TEMPLATE_IDS } from '../../../../tests/helpers/m2-fixture.mjs';
import { buildPortableExport, exportDigest } from '../../src/implement-portable/export.mjs';
import {
  EXPORT_FILES_DIR,
  EXPORT_MANIFEST_FILE,
  resolveExportRoot,
  writePortableExport,
} from '../../src/implement-portable/storage.mjs';
import { PORTABLE_EXPORT_PATHS } from '../../src/implement-portable/routes.mjs';
import {
  exportBody,
  readFixtureFiles,
  sha256Hex,
  withPortableExportApi,
} from './support.mjs';

const FILLER = 'Fictional fixture content for the portable export contract. ';
const PAGE = (body = `<p>${FILLER.repeat(4)}</p>`) => '<!doctype html>\n'
  + '<html lang="en">\n<head>\n<meta charset="utf-8">\n'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
  + '<title>Fixture page</title>\n</head>\n<body>\n'
  + body
  + '\n</body>\n</html>';
const minimal = (body) => [{ path: 'index.html', text: PAGE(body) }];

const exportedDir = (exportsDir, workspaceId, exportId) =>
  path.join(exportsDir, workspaceId, exportId);

const filesOnDisk = (filesRoot) => {
  const walk = (current, base = '') => {
    const found = [];
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const relative = base ? base + '/' + entry.name : entry.name;
      if (entry.isDirectory()) found.push(...walk(path.join(current, entry.name), relative));
      else found.push(relative);
    }
    return found.sort();
  };
  return walk(filesRoot);
};

async function create(call, files, options = {}) {
  const token = Object.hasOwn(options, 'token') ? options.token : TOKENS.admin;
  return call('POST', PORTABLE_EXPORT_PATHS.exports, {
    token: token ?? undefined,
    body: options.body ?? exportBody(files),
  });
}

async function expectRefused(call, files, expectedCode) {
  const response = await create(call, files);
  assert.equal(response.status, 422, JSON.stringify(response.body));
  assert.equal(response.body.error, 'export_not_portable');
  assert.ok(
    Array.isArray(response.body.violations)
      && response.body.violations.some((violation) => violation.code === expectedCode),
    `expected ${expectedCode}; got ${JSON.stringify(response.body.violations)}`,
  );
}

test('the frozen portable export fixture is accepted, stored at a root index.html and read back byte-identically', () =>
  withPortableExportApi(async ({ call, exportsDir }) => {
    const fixture = readFixtureFiles();
    // The fixture itself is contract data: the slice must not be the only
    // place that thinks it is portable.
    assert.equal(validateExport(fixture.map((file) => ({ path: file.path, bytes: file.text }))).ok, true);

    const response = await create(call, fixture);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const record = response.body;
    assert.equal(record.schema_version, 1);
    assert.equal(record.kind, 'portable-site-export');
    assert.equal(record.workspace_id, WORKSPACE, 'the workspace comes from the token');
    assert.match(record.export_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.equal(record.entry_point, 'index.html');
    assert.equal(record.export_rules_version, EXPORT_RULES_VERSION);
    assert.match(record.export_digest, /^[0-9a-f]{64}$/);
    assert.deepEqual(
      record.files.map((file) => file.path),
      fixture.map((file) => file.path),
      'the file set is the delivered set, sorted by path',
    );
    for (const file of record.files) {
      const source = fixture.find((candidate) => candidate.path === file.path);
      assert.equal(file.bytes, Buffer.byteLength(source.text));
      assert.equal(file.sha256, sha256Hex(Buffer.from(source.text)));
    }
    assert.equal(
      record.export_digest,
      exportDigest(fixture.map((file) => ({ path: file.path, bytes: Buffer.from(file.text) }))),
    );

    const root = exportedDir(exportsDir, WORKSPACE, record.export_id);
    const filesRoot = path.join(root, EXPORT_FILES_DIR);
    assert.ok(fs.statSync(filesRoot).isDirectory());
    assert.ok(fs.existsSync(path.join(filesRoot, 'index.html')), 'index.html is at the export root');
    assert.ok(fs.statSync(path.join(filesRoot, 'index.html')).size > 0);
    assert.ok(fs.existsSync(path.join(root, EXPORT_MANIFEST_FILE)), 'the manifest sits beside files/, not inside it');
    assert.ok(!fs.existsSync(path.join(filesRoot, EXPORT_MANIFEST_FILE)), 'no generation metadata rides inside the delivered site');
    assert.deepEqual(filesOnDisk(filesRoot), record.files.map((file) => file.path));
    assert.equal(
      fs.readFileSync(path.join(filesRoot, 'index.html'), 'utf8'),
      fixture.find((file) => file.path === 'index.html').text,
      'the stored bytes are the submitted bytes',
    );
    assert.equal(fs.statSync(path.join(filesRoot, 'index.html')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(filesRoot).mode & 0o777, 0o700);

    const read = await call('GET', `${PORTABLE_EXPORT_PATHS.exports}?export_id=${record.export_id}`, { token: TOKENS.admin });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.export_id, record.export_id);
    assert.equal(read.body.workspace_id, WORKSPACE);
    assert.equal(read.body.export_digest, record.export_digest);
    for (const file of read.body.files) {
      const source = fixture.find((candidate) => candidate.path === file.path);
      assert.equal(file.sha256, sha256Hex(source.text));
      assert.equal(file.text, source.text, `${file.path} is served back verbatim`);
    }
  }));

test('the three frozen template briefs render through src/render and pass the export stage', () =>
  withPortableExportApi(async ({ call }) => {
    for (const templateId of TEMPLATE_IDS) {
      const pack = loadPack(path.join(REPO_ROOT, 'templates', 'sites', templateId));
      const rendered = renderSite(pack, BRIEFS[templateId]);
      const files = rendered.files.map((file) => ({ path: file.path, text: file.text }));
      const response = await create(call, files);
      assert.equal(response.status, 201, `${templateId}: ${JSON.stringify(response.body)}`);
      assert.deepEqual(response.body.files.map((file) => file.path), ['index.html', 'styles.css']);
      const index = response.body.files.find((file) => file.path === 'index.html');
      assert.ok(index.bytes > 0, `${templateId} has a non-empty root index.html`);
      assert.equal(validateExport(files.map((file) => ({ path: file.path, bytes: file.text }))).ok, true);
    }
  }));

test('an export is scoped to the token workspace, and the body cannot name another tenant', () =>
  withPortableExportApi(async ({ call }) => {
    const fixture = readFixtureFiles();
    const first = await create(call, fixture, { token: TOKENS.admin });
    const second = await create(call, fixture, { token: TOKENS.otherAdmin });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(first.body.workspace_id, WORKSPACE);
    assert.equal(second.body.workspace_id, OTHER_WORKSPACE);
    assert.notEqual(first.body.export_id, second.body.export_id);

    const crossed = await call('GET', `${PORTABLE_EXPORT_PATHS.exports}?export_id=${first.body.export_id}`, { token: TOKENS.otherAdmin });
    assert.equal(crossed.status, 404);
    assert.equal(crossed.body.error, 'export_not_found');
    const crossedBack = await call('GET', `${PORTABLE_EXPORT_PATHS.exports}?export_id=${second.body.export_id}`, { token: TOKENS.admin });
    assert.equal(crossedBack.status, 404);

    // The request envelope is exact: a workspace field is an undeclared field,
    // not a tenancy input to be ignored.
    const smuggled = await create(call, fixture, {
      body: { ...exportBody(fixture), workspace_id: OTHER_WORKSPACE },
    });
    assert.equal(smuggled.status, 400);
    assert.equal(smuggled.body.error, 'export_request_invalid');
  }));

test('an unconfigured private export root fails closed instead of writing somewhere unplanned', () =>
  withPortableExportApi(async ({ call }) => {
    const response = await create(call, readFixtureFiles());
    assert.equal(response.status, 503);
    assert.equal(response.body.error, 'export_store_unconfigured');
    assert.equal(response.body.export_id, undefined);
  }, { config: { portableExportsDir: undefined, artifactsDir: undefined } }));

test('the artifact root fallback gets its own portable-exports child', () => {
  assert.equal(resolveExportRoot({}), null);
  assert.equal(resolveExportRoot({ portableExportsDir: '/tmp/portable' }), '/tmp/portable');
  assert.equal(resolveExportRoot({ artifactsDir: '/tmp/artifacts' }), '/tmp/artifacts/portable-exports');
});

test('anonymous and ingest callers are refused before the export stage, and malformed envelopes fail closed', () =>
  withPortableExportApi(async ({ call }) => {
    const fixture = readFixtureFiles();
    assert.equal((await create(call, fixture, { token: undefined })).status, 401);
    assert.equal((await create(call, fixture, { token: TOKENS.ingest })).status, 403);

    const invalidJson = await call('POST', PORTABLE_EXPORT_PATHS.exports, {
      token: TOKENS.admin,
      rawBody: '{',
    });
    assert.equal(invalidJson.status, 400);
    assert.equal(invalidJson.body.error, 'invalid_json');

    const cases = [
      { label: 'schema version', body: { ...exportBody(fixture), schema_version: 2 } },
      { label: 'kind', body: { ...exportBody(fixture), kind: 'site-export' } },
      { label: 'empty files', body: exportBody([]) },
      { label: 'file object', body: exportBody([{ path: 'index.html' }]) },
      { label: 'both content fields', body: exportBody([{ path: 'index.html', text: PAGE(), base64: Buffer.from(PAGE()).toString('base64') }]) },
      { label: 'unknown file field', body: exportBody([{ path: 'index.html', text: PAGE(), sha256: '0'.repeat(64) }]) },
      { label: 'non-canonical base64', body: exportBody([{ path: 'index.html', base64: 'AB==' }]) },
      { label: 'undeclared field', body: { ...exportBody(fixture), preview_url: 'https://preview.example.invalid' } },
    ];
    for (const item of cases) {
      const response = await call('POST', PORTABLE_EXPORT_PATHS.exports, { token: TOKENS.admin, body: item.body });
      assert.equal(response.status, 400, `${item.label}: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.error, 'export_request_invalid', item.label);
    }

    const noId = await call('GET', PORTABLE_EXPORT_PATHS.exports, { token: TOKENS.admin });
    assert.equal(noId.status, 400);
    const extraQuery = await call('GET', `${PORTABLE_EXPORT_PATHS.exports}?export_id=${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}&workspace_id=${WORKSPACE}`, { token: TOKENS.admin });
    assert.equal(extraQuery.status, 400);
    const badId = await call('GET', `${PORTABLE_EXPORT_PATHS.exports}?export_id=not-a-uuid`, { token: TOKENS.admin });
    assert.equal(badId.status, 400);
    const unknown = await call('GET', `${PORTABLE_EXPORT_PATHS.exports}?export_id=${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}`, { token: TOKENS.admin });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error, 'export_not_found');
  }));

test('root, absolute, protocol-relative, escaping, missing and data references are refused with the contract codes', () =>
  withPortableExportApi(async ({ call, exportsDir }) => {
    const cases = [
      ['<link rel="stylesheet" href="/styles.css">', 'root_relative_reference'],
      ['<script src="https://cdn.example.invalid/lib.js"></script>', 'absolute_reference'],
      ['<link rel="stylesheet" href="//cdn.example.invalid/styles.css">', 'external_origin'],
      ['<a href="../outside.html">outside</a>', 'reference_escapes_export'],
      ['<img src="missing.png" alt="missing">', 'missing_reference_target'],
      ['<a href="data:text/html;base64,PHNjcmlwdD4=">data</a>', 'absolute_reference'],
      ['<a href="javascript:alert(1)">script</a>', 'absolute_reference'],
      ['<a href="file:///etc/passwd">file</a>', 'absolute_reference'],
    ];
    for (const [markup, code] of cases) {
      await expectRefused(call, minimal(markup), code);
    }
    assert.deepEqual(fs.readdirSync(exportsDir), [], 'a refused export writes nothing at all');
  }));

test('mailto, tel, fragment-only references and a second page resolve inside the export', () =>
  withPortableExportApi(async ({ call }) => {
    const files = [
      {
        path: 'index.html',
        text: PAGE(`<p>${FILLER.repeat(4)}</p>`
          + '<a href="mailto:hello@example.invalid">mail</a>'
          + '<a href="tel:+15550001234">call</a>'
          + '<a href="#services">services</a>'
          + '<a href="services.html#top">second page</a>'),
      },
      {
        path: 'services.html',
        text: PAGE(`<p id="top">${FILLER.repeat(4)}</p><p id="services">Services</p>`),
      },
      { path: 'assets/styles.css', text: 'body { color: #111; }' },
    ];
    const response = await create(call, files);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.deepEqual(response.body.files.map((file) => file.path), ['assets/styles.css', 'index.html', 'services.html']);
  }));

test('the export entry point must be a non-empty index.html at the root', () =>
  withPortableExportApi(async ({ call }) => {
    const cases = [
      [[{ path: 'styles.css', text: 'body { color: #111; }' }], 'missing_entry_point'],
      [[{ path: 'index.html', text: '' }], 'empty_entry_point'],
      [[{ path: 'site/index.html', text: PAGE() }], 'missing_entry_point'],
      [[{ path: 'Index.html', text: PAGE() }], 'missing_entry_point'],
      [[{ path: 'index.htm', text: PAGE() }], 'missing_entry_point'],
    ];
    for (const [files, code] of cases) await expectRefused(call, files, code);
  }));

test('the HTML baseline (doctype, lang, title) and strict UTF-8 text encoding are enforced', () =>
  withPortableExportApi(async ({ call }) => {
    await expectRefused(call, [{ path: 'index.html', text: PAGE().replace('<!doctype html>\n', '') }], 'missing_doctype');
    await expectRefused(call, [{ path: 'index.html', text: PAGE().replace(' lang="en"', '') }], 'missing_lang');
    await expectRefused(call, [{ path: 'index.html', text: PAGE().replace('<title>Fixture page</title>', '') }], 'missing_title');
    // 0xff 0xfe is not UTF-8; a text-bearing file must decode strictly.
    await expectRefused(call, [...minimal(), { path: 'notes.txt', base64: '//4=' }], 'non_utf8_text');
  }));

test('the contract file-count limit is refused with the contract vocabulary and writes nothing', () =>
  withPortableExportApi(async ({ call, exportsDir }) => {
    await expectRefused(call, [
      { path: 'index.html', text: PAGE() },
      ...Array.from({ length: 128 }, (_, index) => ({ path: `page-${index}.html`, text: PAGE() })),
    ], 'file_count_limit');
    assert.deepEqual(fs.readdirSync(exportsDir), []);
  }));

test('unbuilt project markers, hosting config and an unimportable source file are refused', () =>
  withPortableExportApi(async ({ call }) => {
    const cases = [
      ['package.json', '{"name":"site"}', 'unbuilt_spa_marker'],
      ['node_modules/lib/index.js', 'export default 1;', 'unbuilt_spa_marker'],
      ['vite.config.js', 'export default {};', 'unbuilt_spa_marker'],
      ['_headers', '/*\n  X-Test: 1\n', 'hosting_config'],
      ['_redirects', '/* /index.html 200\n', 'hosting_config'],
      ['app.ts', 'export const x = 1;', 'non_importable_path'],
      ['app.scss', '$x: 1;', 'non_importable_path'],
    ];
    for (const [filePath, text, code] of cases) {
      await expectRefused(call, [...minimal(), { path: filePath, text }], code);
    }
  }));

test('proprietary runtime and network-dependent delivered JS are refused', () =>
  withPortableExportApi(async ({ call }) => {
    const cases = [
      ['fetch', 'assets/site.js', 'fetch("/data.json");', 'js_network_api'],
      ['xhr', 'assets/site.js', 'new XMLHttpRequest();', 'js_network_api'],
      ['websocket', 'assets/site.js', 'new WebSocket("wss://example.invalid");', 'js_network_api'],
      ['bare import', 'assets/site.js', 'import value from "library";', 'js_bare_import'],
      ['dynamic bare import', 'assets/site.js', 'import("library");', 'js_bare_import'],
      ['commonjs', 'assets/site.js', 'const value = require("library");', 'js_commonjs_require'],
      ['external literal', 'assets/site.js', 'const url = "https://example.invalid";', 'external_origin'],
      ['inline handler', 'index.html', null, 'js_network_api'],
      ['external script', 'index.html', null, 'absolute_reference'],
      ['svg script', 'assets/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'svg_script'],
      ['svg handler', 'assets/logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>', 'svg_event_handler'],
    ];
    for (const [label, filePath, content, code] of cases) {
      let files;
      if (label === 'inline handler') {
        files = minimal('<button onclick="fetch(\'/x\')">Go</button>');
      } else if (label === 'external script') {
        files = minimal('<script src="https://cdn.example.invalid/app.js"></script>');
      } else {
        files = [...minimal(), { path: filePath, text: content }];
      }
      await expectRefused(call, files, code);
    }
  }));

test('secret-bearing files, secret content, preview chrome and internal identifiers are refused', () =>
  withPortableExportApi(async ({ call }) => {
    const secretFiles = [
      ['.env', 'API_TOKEN=not-a-real-value\n', 'secret_file'],
      ['.env.local', 'API_TOKEN=not-a-real-value\n', 'secret_file'],
      ['id_rsa', 'not a real key\n', 'secret_file'],
      ['certs/site.pem', 'not a real key\n', 'secret_file'],
      ['.npmrc', '//registry.example.invalid/:_authToken=not-real\n', 'secret_file'],
    ];
    for (const [filePath, text, code] of secretFiles) {
      await expectRefused(call, [...minimal(), { path: filePath, text }], code);
    }

    const contentCases = [
      // Built at runtime so the source itself carries no credential-shaped
      // literal; the synthetic value still exercises the AWS key detector.
      ['notes.txt', 'AKIA' + 'ABCDEFGHIJKLMNOP' + '\n', 'secret_content'],
      ['notes.txt', 'api_key = "abcd1234efgh"\n', 'secret_content'],
      ['notes.txt', '-----BEGIN PRIVATE KEY-----\nnot a real key\n-----END PRIVATE KEY-----\n', 'secret_content'],
      ['notes.txt', 'ghp_' + 'a'.repeat(36) + '\n', 'secret_content'],
      ['notes.txt', 'Authorization: Bearer ' + 'a'.repeat(24) + '\n', 'secret_content'],
      ['notes.txt', 'workspace_id: 5f1c2b34-9a7d-4e58-8b21-3c0d6e9f2a41\n', 'internal_identifier'],
    ];
    for (const [filePath, text, code] of contentCases) {
      await expectRefused(call, [...minimal(), { path: filePath, text }], code);
    }

    await expectRefused(call, minimal('<meta name="robots" content="noindex">'), 'preview_chrome');
    await expectRefused(call, minimal('<div id="app"></div>'), 'spa_shell_html');
    await expectRefused(call, minimal('<p>short</p><script>navigator.sendBeacon("/x");</script>'), 'preview_chrome');
  }));

test('duplicate paths are refused case-insensitively', () =>
  withPortableExportApi(async ({ call }) => {
    await expectRefused(call, [
      { path: 'index.html', text: PAGE() },
      { path: 'Index.html', text: PAGE() },
    ], 'duplicate_path');
    await expectRefused(call, [
      { path: 'index.html', text: PAGE() },
      { path: 'index.html', text: PAGE('<p>other</p>') },
    ], 'duplicate_path');
  }));

test('binary assets travel as canonical base64 and stay hash-only on read', () =>
  withPortableExportApi(async ({ call, exportsDir }) => {
    // A 1x1 transparent PNG, a fictional placeholder asset.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';
    const response = await create(call, [
      { path: 'index.html', text: PAGE() },
      { path: 'assets/pixel.png', base64: png },
    ]);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const record = response.body;
    const stored = path.join(exportsDir, WORKSPACE, record.export_id, EXPORT_FILES_DIR, 'assets', 'pixel.png');
    assert.ok(fs.readFileSync(stored).equals(Buffer.from(png, 'base64')));

    const read = await call('GET', `${PORTABLE_EXPORT_PATHS.exports}?export_id=${record.export_id}`, { token: TOKENS.admin });
    assert.equal(read.status, 200);
    const pngRecord = read.body.files.find((file) => file.path === 'assets/pixel.png');
    assert.equal(pngRecord.sha256, sha256Hex(Buffer.from(png, 'base64')));
    assert.equal(Object.hasOwn(pngRecord, 'text'), false, 'binary bytes are not projected as text');
  }));

test('a changed byte, a missing file, an extra file or a doctored manifest is detected as tampering', () =>
  withPortableExportApi(async ({ call, exportsDir }) => {
    const fixture = readFixtureFiles();
    const created = await create(call, fixture);
    assert.equal(created.status, 201);
    const root = exportedDir(exportsDir, WORKSPACE, created.body.export_id);
    const filesRoot = path.join(root, EXPORT_FILES_DIR);
    const url = `${PORTABLE_EXPORT_PATHS.exports}?export_id=${created.body.export_id}`;

    const index = path.join(filesRoot, 'index.html');
    fs.appendFileSync(index, '\n<p>tampered</p>\n');
    const changed = await call('GET', url, { token: TOKENS.admin });
    assert.equal(changed.status, 409);
    assert.equal(changed.body.error, 'export_tampered');
    assert.equal(changed.body.files, undefined, 'a tampered export serves no file text');

    // Restore the byte, then drop a different file.
    fs.writeFileSync(index, fixture.find((file) => file.path === 'index.html').text);
    fs.rmSync(path.join(filesRoot, 'services.html'));
    const missing = await call('GET', url, { token: TOKENS.admin });
    assert.equal(missing.status, 409);
    assert.equal(missing.body.error, 'export_tampered');

    // Restore the set, then add an extra file.
    fs.writeFileSync(path.join(filesRoot, 'services.html'), fixture.find((file) => file.path === 'services.html').text);
    fs.writeFileSync(path.join(filesRoot, 'extra.txt'), 'extra\n');
    const extra = await call('GET', url, { token: TOKENS.admin });
    assert.equal(extra.status, 409);
    assert.equal(extra.body.error, 'export_tampered');

    // A manifest whose digest no longer describes the files is refused too.
    fs.rmSync(path.join(filesRoot, 'extra.txt'));
    const manifestPath = path.join(root, EXPORT_MANIFEST_FILE);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.export_digest = '0'.repeat(64);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    const doctored = await call('GET', url, { token: TOKENS.admin });
    assert.equal(doctored.status, 409);
    assert.equal(doctored.body.error, 'export_tampered');
  }));

test('a frozen export is write-once at its id and a second write is refused without changing the first', () =>
  withPortableExportApi(async ({ exportsDir }) => {
    const fixture = readFixtureFiles().map((file) => ({ path: file.path, bytes: Buffer.from(file.text) }));
    const built = buildPortableExport(fixture, {
      workspaceId: WORKSPACE,
      exportId: '11111111-2222-4333-8444-555555555555',
      now: () => '2026-12-13T12:00:00.000Z',
    });
    assert.equal(built.ok, true);
    const mismatched = built.files.map((file) => (file.path === 'index.html'
      ? { ...file, bytes: Buffer.from('not the frozen index') }
      : file));
    const refused = writePortableExport(exportsDir, built.record, mismatched);
    assert.equal(refused.ok, false);
    assert.equal(refused.refusal, 'export_request_invalid');
    assert.equal(fs.existsSync(path.join(exportsDir, WORKSPACE, built.record.export_id)), false);

    const first = writePortableExport(exportsDir, built.record, built.files);
    assert.equal(first.ok, true);
    const second = writePortableExport(exportsDir, built.record, built.files);
    assert.equal(second.ok, false);
    assert.equal(second.refusal, 'export_exists');
    assert.equal(
      fs.readFileSync(path.join(exportsDir, WORKSPACE, built.record.export_id, EXPORT_FILES_DIR, 'index.html'), 'utf8'),
      fixture.find((file) => file.path === 'index.html').bytes.toString('utf8'),
      'the first frozen bytes are unchanged',
    );
  }));

test('the core refuses the contract file, count and total-size limits with the contract vocabulary', () => {
  const now = () => '2026-12-13T12:00:00.000Z';
  const tooBig = buildPortableExport([
    { path: 'index.html', bytes: Buffer.from(PAGE()) },
    { path: 'assets/big.txt', bytes: Buffer.alloc(2 * 1024 * 1024 + 1, 0x61) },
  ], { workspaceId: WORKSPACE, now });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.refusal, 'export_not_portable');
  assert.ok(tooBig.violations.some((violation) => violation.code === 'file_bytes_limit'));

  const tooMany = buildPortableExport([
    { path: 'index.html', bytes: Buffer.from(PAGE()) },
    ...Array.from({ length: 128 }, (_, index) => ({ path: `page-${index}.html`, bytes: Buffer.from(PAGE()) })),
  ], { workspaceId: WORKSPACE, now });
  assert.equal(tooMany.ok, false);
  assert.ok(tooMany.violations.some((violation) => violation.code === 'file_count_limit'));

  const tooHeavy = buildPortableExport([
    { path: 'index.html', bytes: Buffer.from(PAGE()) },
    ...Array.from({ length: 5 }, (_, index) => ({
      path: `assets/part-${index}.txt`,
      bytes: Buffer.alloc(2 * 1024 * 1024, 0x61),
    })),
  ], { workspaceId: WORKSPACE, now });
  assert.equal(tooHeavy.ok, false);
  assert.ok(tooHeavy.violations.some((violation) => violation.code === 'site_bytes_limit'));
});
