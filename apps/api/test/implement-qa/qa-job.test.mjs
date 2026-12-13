// QA and ZIP safety job — the running pipeline over the frozen QA fixture.
//
// These tests drive the same code `apps/api` calls: createQaService().run()
// spawns the isolated worker (src/qa/src/implement-qa/run.mjs), which applies
// src/qa/qa-rules.mjs to the delivered bytes. The fixture is the contract's
// own fictional site (Demo Cleaning Co / Wyoming), so the expected verdicts
// are independent of the implementation under test.

import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  QA_RULES_VERSION,
  validateQaResult,
  validateSiteSmoke,
  validateZipEntries,
  validateZipActualSizes
} from '../../../../src/qa/qa-rules.mjs';
import {
  buildCanonicalZip
} from '../../../../src/qa/src/implement-qa/zip-writer.mjs';
import {
  extractZipEntries,
  readZipEntries
} from '../../../../src/qa/src/implement-qa/zip-reader.mjs';
import { runQaJob } from '../../../../src/qa/src/implement-qa/run.mjs';
import { loadPack, renderSite } from '../../../../src/render/render.mjs';
import { BRIEFS } from '../../../../tests/helpers/m2-fixture.mjs';
import { createQaService } from '../../src/implement-qa/qa-service.mjs';
import {
  ARTIFACT_ID,
  PAGES,
  REPO_ROOT,
  SCREENSHOTS,
  SITE_FILES,
  WORKSPACE_ID,
  buildZip,
  fixtureEvidence,
  qaRequest
} from './support.mjs';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

const archiveVerdict = () => {
  const zip = buildCanonicalZip(SITE_FILES);
  const read = readZipEntries(zip);
  assert.equal(read.ok, true);
  assert.equal(validateZipEntries(read.entries).ok, true);
  const extraction = extractZipEntries(zip, read.entries);
  assert.equal(validateZipActualSizes(extraction.records).ok, true);
  return { entries: read.entries, extracted: extraction };
};

const screenshotFor = (page, viewport) => SCREENSHOTS[page + '|' + viewport] ?? null;

test('QA job: the frozen fixture site passes all seven gates and produces a faithful envelope', async () => {
  const answer = await runQaJob(qaRequest());
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const report = answer.result;
  assert.equal(answer.archive.source, 'rebuilt', 'an export-stage pass rehearses the canonical archive');
  assert.equal(answer.archive.extracted, true);

  assert.equal(report.schema_version, 1);
  assert.equal(report.kind, 'site-qa-result');
  assert.equal(report.qa_rules_version, QA_RULES_VERSION);
  assert.equal(report.workspace_id, WORKSPACE_ID);
  assert.equal(report.artifact_id, ARTIFACT_ID);
  assert.equal(report.verdict, 'pass');
  assert.deepEqual(report.violations, []);
  assert.equal(report.environment.runtime, 'isolated-qa-worker');
  assert.equal(report.environment.egress, 'none');
  assert.equal(report.environment.browser, 'chromium-fixture');
  assert.equal(report.budget.pages, PAGES.length);
  assert.equal(report.budget.screenshots, PAGES.length * 2);
  assert.equal(report.screenshots.length, PAGES.length * 2);
  assert.deepEqual(report.checks.map((check) => check.code), [
    'zip_safety', 'lo_compatibility', 'navigation', 'accessibility',
    'responsiveness', 'broken_links', 'screenshot_quality'
  ]);
  assert.ok(report.checks.every((check) => check.verdict === 'pass'));

  // Independent faithfulness check: the report agrees with the rules over the
  // same bytes, including the exact screenshot hashes.
  const archive = archiveVerdict();
  const verdict = validateQaResult(report, {
    pages: PAGES,
    getScreenshot: screenshotFor,
    siteSmoke: validateSiteSmoke(SITE_FILES),
    zipSafety: { violations: [...validateZipEntries(archive.entries).violations] }
  });
  assert.equal(verdict.ok, true, JSON.stringify(verdict.violations));
});

test('QA job (API seam): apps/api runs the isolated worker with the token workspace and browser evidence', async () => {
  const service = createQaService();
  const answer = await service.run({
    workspaceId: WORKSPACE_ID,
    artifactId: ARTIFACT_ID,
    generatedAt: '2026-12-13T12:00:00.000Z',
    files: SITE_FILES,
    evidence: fixtureEvidence()
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.result.verdict, 'pass');
  assert.equal(answer.result.workspace_id, WORKSPACE_ID);
  assert.match(answer.result.artifact_id, UUID);
  assert.equal(answer.result.screenshots.length, 4);
});

test('QA job (API seam): no browser evidence fails closed instead of pretending a site was seen', async () => {
  const service = createQaService();
  const answer = await service.run({
    workspaceId: WORKSPACE_ID,
    artifactId: ARTIFACT_ID,
    files: SITE_FILES
  });
  assert.equal(answer.ok, true, 'a failed QA pass is still a result, not a worker error');
  assert.equal(answer.result.verdict, 'fail');
  assert.equal(answer.result.environment.browser, 'none');
  assert.ok(answer.result.violations.some((violation) => violation.code === 'screenshot_missing'));
  assert.equal(answer.result.checks.find((check) => check.code === 'screenshot_quality').verdict, 'fail');
});

test('QA job (API seam): a browser port supplies evidence when the caller did not attach it', async () => {
  let captured = false;
  const service = createQaService({
    browserPort: {
      capture: async () => {
        captured = true;
        return fixtureEvidence();
      }
    }
  });
  const answer = await service.run({ workspaceId: WORKSPACE_ID, artifactId: ARTIFACT_ID, files: SITE_FILES });
  assert.equal(captured, true);
  assert.equal(answer.ok, true);
  assert.equal(answer.result.verdict, 'pass');
});

test('QA job: navigation, broken links and accessibility smoke fail a bad site faithfully', async () => {
  const files = [
    ...SITE_FILES,
    {
      path: 'gallery.html',
      bytes: Buffer.from([
        '<!doctype html><html lang="en"><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>Gallery</title></head><body>',
        '<h2>Skipped heading</h2>',
        '<img src="assets/logo.svg">',
        '<a href="#gone">Gone</a>',
        '</body></html>'
      ].join(''))
    }
  ];
  const answer = await runQaJob(qaRequest({
    files: files.map((file) => ({ path: file.path, bytes_base64: file.bytes.toString('base64') })),
    evidence: fixtureEvidence({ pages: [...PAGES, 'gallery.html'] })
  }));
  assert.equal(answer.ok, true, JSON.stringify(answer));
  const report = answer.result;
  assert.equal(report.verdict, 'fail');
  const codes = new Set(report.violations.map((violation) => violation.code));
  for (const code of ['orphan_page', 'missing_h1', 'img_missing_alt', 'broken_fragment', 'screenshot_missing']) {
    assert.ok(codes.has(code), 'expected ' + code + ' in ' + [...codes].join(', '));
  }
  assert.equal(report.checks.find((check) => check.code === 'navigation').verdict, 'fail');
  assert.equal(report.checks.find((check) => check.code === 'accessibility').verdict, 'fail');
  assert.equal(report.checks.find((check) => check.code === 'broken_links').verdict, 'fail');
  assert.equal(report.checks.find((check) => check.code === 'screenshot_quality').verdict, 'fail');
});

test('QA job: a path-traversal archive is refused at its metadata before any entry is inflated', async () => {
  const archive = buildZip([
    { name: 'index.html', bytes: Buffer.from('<!doctype html><h1>ok</h1>') },
    { name: '../evil.html', bytes: Buffer.from('<h1>escape</h1>') }
  ]);
  const answer = await runQaJob(qaRequest({ archive: archive.toString('base64') }));
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.archive.source, 'delivered');
  assert.equal(answer.archive.extracted, false, 'the metadata gate must stop extraction');
  assert.equal(answer.result.verdict, 'fail');
  assert.ok(answer.result.violations.some((violation) => violation.code === 'zip_path_traversal'));
  assert.equal(answer.result.checks.find((check) => check.code === 'zip_safety').verdict, 'fail');
});

test('QA job: a forged small header over a huge stream is caught at the extraction cap', async () => {
  const archive = buildZip([
    { name: 'index.html', bytes: Buffer.from('<!doctype html><h1>ok</h1>') },
    {
      name: 'pad.png',
      bytes: Buffer.alloc(3 * 1024 * 1024, 65),
      method: 8,
      declaredUncompressed: 100
    }
  ]);
  const read = readZipEntries(archive);
  assert.equal(read.ok, true);
  // The forged header passes the declared-size gate; only real extraction
  // catches the lie.
  assert.equal(validateZipEntries(read.entries).ok, true);

  const answer = await runQaJob(qaRequest({ archive: archive.toString('base64') }));
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.archive.extracted, false);
  assert.ok(answer.result.violations.some((violation) => violation.code === 'zip_actual_size_mismatch'));
});

test('QA job: a declared per-file limit refuses the archive before extraction', async () => {
  const archive = buildZip([
    { name: 'index.html', bytes: Buffer.from('<!doctype html><h1>ok</h1>') },
    { name: 'big.png', bytes: Buffer.alloc(2 * 1024 * 1024 + 1, 65) }
  ]);
  const read = readZipEntries(archive);
  assert.equal(read.ok, true);
  const metadata = validateZipEntries(read.entries);
  assert.equal(metadata.ok, false);
  assert.ok(metadata.violations.some((violation) => violation.code === 'file_bytes_limit'));

  const answer = await runQaJob(qaRequest({ archive: archive.toString('base64') }));
  assert.equal(answer.ok, true);
  assert.equal(answer.archive.extracted, false);
  assert.ok(answer.result.violations.some((violation) => violation.code === 'file_bytes_limit'));
  assert.equal(answer.result.checks.find((check) => check.code === 'lo_compatibility').verdict, 'fail');
});

test('QA job: workspace and artifact identity come from the caller and are never defaulted', async () => {
  const service = createQaService();
  const noWorkspace = await service.run({ artifactId: ARTIFACT_ID, files: SITE_FILES, evidence: fixtureEvidence() });
  assert.equal(noWorkspace.ok, false);
  assert.equal(noWorkspace.error, 'request_invalid');

  const otherWorkspace = await service.run({
    workspaceId: '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52',
    artifactId: ARTIFACT_ID,
    files: SITE_FILES,
    evidence: fixtureEvidence()
  });
  assert.equal(otherWorkspace.ok, true);
  assert.equal(otherWorkspace.result.workspace_id, '6e2d3f45-1b8e-4f69-9c30-4d1e5f0a3b52', 'the record is scoped to the caller workspace');
});

test('QA job: a supplied archive is the bytes validated, not the rebuilt export set', async () => {
  const archive = buildZip([
    { name: 'index.html', bytes: Buffer.from('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>X</title></head><body><h1>Archived</h1></body></html>') },
    { name: 'assets/logo.svg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>') }
  ]);
  const answer = await runQaJob(qaRequest({
    archive: archive.toString('base64'),
    evidence: fixtureEvidence({ pages: ['index.html'] })
  }));
  assert.equal(answer.ok, true);
  assert.equal(answer.archive.source, 'delivered');
  assert.equal(answer.result.budget.pages, 1, 'the delivered archive has one HTML page, not the export set\'s two');
  assert.deepEqual(answer.result.screenshots.map((shot) => shot.page), ['index.html', 'index.html']);
});

test('QA job: every rendered template pack clears the static gates; only missing captures fail', async () => {
  // The AC-001 acceptance line is proved end-to-end once the generation route
  // lands. This test keeps the QA half honest for all three industry packs in
  // the meantime: the renderer's own output passes ZIP, L&O, navigation,
  // accessibility and broken-link checks; without a sandbox capture the
  // screenshot gate is the only one that fails, and the record is partial.
  for (const templateId of ['landscaping', 'cleaning', 'auto-detailing']) {
    const pack = loadPack(path.join(REPO_ROOT, 'templates', 'sites', templateId));
    const rendered = renderSite(pack, BRIEFS[templateId]);
    const files = rendered.files.map((file) => ({
      path: file.path,
      bytes_base64: Buffer.from(file.text ?? file.bytes).toString('base64')
    }));
    const answer = await runQaJob({
      schema_version: 1,
      kind: 'site-qa-request',
      workspace_id: WORKSPACE_ID,
      artifact_id: ARTIFACT_ID,
      generated_at: '2026-12-13T12:00:00.000Z',
      files
    });
    assert.equal(answer.ok, true, templateId + ': ' + JSON.stringify(answer));
    assert.equal(answer.result.verdict, 'fail', templateId + ' has no browser capture');
    assert.equal(answer.result.partial, true);
    assert.deepEqual(
      answer.result.checks.filter((check) => check.verdict === 'fail').map((check) => check.code),
      ['screenshot_quality'],
      templateId + ' must fail only the screenshot gate without evidence'
    );
    assert.deepEqual(
      [...new Set(answer.result.violations.map((violation) => violation.code))],
      ['screenshot_missing']
    );
  }
});

test('QA job: a screenshot for a page outside the site is refused rather than trusted', async () => {
  const evidence = fixtureEvidence();
  evidence.screenshots.push({
    page: 'ghost.html',
    viewport: 'mobile',
    bytes: SCREENSHOTS['index.html|mobile'],
    non_blank: true,
    horizontal_overflow: false
  });
  const answer = await runQaJob(qaRequest({ evidence }));
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.result.verdict, 'fail');
  assert.ok(answer.result.violations.some((violation) => violation.code === 'report_invalid'));
  assert.equal(answer.result.screenshots.some((shot) => shot.page === 'ghost.html'), false);
});

test('QA job: a screenshot captured at the wrong viewport fails the dimensions rule', async () => {
  const evidence = fixtureEvidence();
  evidence.screenshots = evidence.screenshots.map((shot) => (
    shot.page === 'index.html' && shot.viewport === 'desktop'
      ? { ...shot, bytes: SCREENSHOTS['index.html|mobile'] }
      : shot
  ));
  const answer = await runQaJob(qaRequest({ evidence }));
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.result.verdict, 'fail');
  assert.ok(answer.result.violations.some((violation) => violation.code === 'screenshot_dimensions'));
  assert.equal(answer.result.checks.find((check) => check.code === 'screenshot_quality').verdict, 'fail');
});

test('QA job: a capture recording blank pixels and horizontal overflow fails the browser gates', async () => {
  const evidence = fixtureEvidence({
    mutate: (shot) => ({ ...shot, non_blank: false, horizontal_overflow: true })
  });
  const answer = await runQaJob(qaRequest({ evidence }));
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.result.verdict, 'fail');
  const codes = new Set(answer.result.violations.map((violation) => violation.code));
  assert.ok(codes.has('blank_screenshot'));
  assert.ok(codes.has('horizontal_overflow'));
  assert.equal(answer.result.checks.find((check) => check.code === 'responsiveness').verdict, 'fail');
});

test('QA job: the source module the API imports exists under the documented path', () => {
  const file = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../src/implement-qa/qa-service.mjs');
  assert.equal(fs.existsSync(file), true);
});
