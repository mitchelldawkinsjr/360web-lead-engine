// AC-001 acceptance foundation — pure renderer, export and import properties.
//
// The acceptance line is "three template types pass fixtures/QA and L&O mock
// import". The runtime face of that line is exercised over HTTP by
// ac-001.templates-qa-lo.test.mjs once the M2 generation route lands. This
// file runs today over the exported renderer and rule modules the route must
// call, so the foundation cannot rot while the route is being built.
//
// Everything is fictional. The packs and briefs are the frozen contract
// fixtures; the mock importer is in tests/helpers/m2-fixture.mjs and enforces
// Launch & Own's rules independently of the production modules.

import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { loadPack, renderSite, RenderError } from '../../../../src/render/render.mjs';
import { validateExport } from '../../../../src/export/portable-rules.mjs';
import { validateSiteSmoke } from '../../../../src/qa/qa-rules.mjs';
import { buildDeterministicZip, parseDeterministicZip } from '../../../../tests/artifact-check.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import {
  BRIEFS,
  REJECTED_BRIEF,
  REPO_ROOT,
  TEMPLATE_IDS,
  buildBrief,
  buildManifest,
  mockLoImport,
  normalizeFiles,
  sha256Hex,
} from '../../../../tests/helpers/m2-fixture.mjs';

const packsDir = path.join(REPO_ROOT, 'templates', 'sites');
const PACKS = Object.freeze(Object.fromEntries(
  TEMPLATE_IDS.map((templateId) => [templateId, loadPack(path.join(packsDir, templateId))]),
));

const render = (templateId, brief = BRIEFS[templateId]) => {
  const result = renderSite(PACKS[templateId], brief);
  return { ...result, files: normalizeFiles(result.files) };
};

const titleCase = (text) => text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

const CITIES = ['Hastings', 'Grand Rapids', 'Kentwood'];
const HOUR_DAYS = ['Monday–Friday', 'Saturday', 'Sunday'];

const genService = {
  name: 'service',
  draw: (rng) => ({ name: titleCase(gen.words({ minWords: 1, maxWords: 3 }).draw(rng)) }),
};

const genValidBrief = {
  name: 'validBrief',
  draw: (rng) => {
    const templateId = gen.pick(TEMPLATE_IDS).draw(rng);
    const businessName = titleCase(gen.words({ minWords: 2, maxWords: 3 }).draw(rng));
    const city = gen.pick(CITIES).draw(rng);
    const services = gen.array(genService, { min: 1, max: 6, name: 'services' }).draw(rng);
    const hasPhone = rng() < 0.75;
    const hasEmail = !hasPhone || rng() < 0.5;
    const hasHours = rng() < 0.6;
    const hasServiceArea = rng() < 0.5;
    const facts = {
      business_name: businessName,
      city,
      state: 'Michigan',
      services,
      ...(hasPhone ? { phone: `(269) 555-01${String(gen.int(10, 99).draw(rng)).padStart(2, '0')}` } : {}),
      ...(hasEmail ? { email: `hello@${gen.letters({ min: 4, max: 10 }).draw(rng)}.example.invalid` } : {}),
      ...(hasHours
        ? {
          hours: [{
            days: gen.pick(HOUR_DAYS).draw(rng),
            open: '9:00 AM',
            close: '5:00 PM',
          }],
        }
        : {}),
      ...(hasServiceArea ? { service_area: titleCase(gen.words({ minWords: 2, maxWords: 4 }).draw(rng)) } : {}),
    };
    return { templateId, brief: buildBrief(templateId, { facts }) };
  },
};

test('AC-001: each frozen template brief renders, passes export/QA and the L&O mock import', () => {
  for (const templateId of TEMPLATE_IDS) {
    const first = render(templateId);
    const second = render(templateId);
    assert.deepEqual(second.files, first.files, `${templateId} renders byte-identically on repeat`);
    assert.deepEqual(
      first.files.map((file) => file.path),
      PACKS[templateId].files.map((file) => file.path),
      `${templateId} emits exactly the pack file set`,
    );

    assert.equal(validateExport(first.files).ok, true, `${templateId} passes the portable export rules`);
    assert.equal(validateSiteSmoke(first.files).ok, true, `${templateId} passes the QA smoke floor`);

    const manifest = buildManifest({
      artifactId: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b',
      leadRef: BRIEFS[templateId].lead_ref,
      files: first.files,
    });
    const imported = mockLoImport(first.files, manifest);
    assert.equal(imported.accepted, true, `${templateId} is accepted by the L&O mock import: ${imported.code}`);

    const zip = buildDeterministicZip(first.files);
    const entries = parseDeterministicZip(zip);
    assert.deepEqual(entries.map((entry) => entry.path), first.files.map((file) => file.path));
    for (const entry of entries) {
      const file = first.files.find((candidate) => candidate.path === entry.path);
      assert.equal(file.sha256, sha256Hex(entry.bytes), `${templateId}/${entry.path} keeps its hash inside the ZIP`);
    }
  }
});

test('AC-001 (property): generated valid briefs render deterministically and remain export/QA/import clean', () => {
  forAll(
    'AC-001: a valid brief renders deterministic, importable, QA-clean files',
    { seed: 20261222, cases: 120 },
    [genValidBrief],
    ({ templateId, brief }) => {
      const first = render(templateId, brief);
      const second = render(templateId, brief);
      assert.deepEqual(second.files, first.files);
      assert.deepEqual(
        first.files.map((file) => file.path),
        PACKS[templateId].files.map((file) => file.path),
      );
      assert.equal(validateExport(first.files).ok, true);
      assert.equal(validateSiteSmoke(first.files).ok, true);

      for (const file of first.files) {
        const text = file.bytes.toString('utf8');
        assert.ok(!text.includes('{{'), `${file.path} keeps no unsubstituted slot token`);
        assert.ok(!text.includes('undefined'), `${file.path} invents no missing value`);
      }

      if (!brief.facts.hours) {
        for (const file of first.files) {
          const text = file.bytes.toString('utf8');
          for (const day of HOUR_DAYS) assert.ok(!text.includes(day), `${file.path} omits unknown hours`);
        }
      }

      const manifest = buildManifest({ artifactId: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', leadRef: brief.lead_ref, files: first.files });
      assert.equal(mockLoImport(first.files, manifest).accepted, true);
    },
  );
});

test('AC-001 (property): operator copy is HTML-escaped in every delivered file', () => {
  const genCopy = {
    name: 'copy',
    draw: (rng) => ({
      headline: `${gen.words({ minWords: 2, maxWords: 4 }).draw(rng)} <script>alert(1)</script>`,
      about: `${gen.words({ minWords: 3, maxWords: 8 }).draw(rng)} & "quoted" text`,
    }),
  };
  forAll(
    'AC-001: copy values are escaped before they reach the page',
    { seed: 20261223, cases: 40 },
    [gen.pick(TEMPLATE_IDS), genCopy],
    (templateId, copy) => {
      const brief = buildBrief(templateId, { copy });
      const rendered = render(templateId, brief);
      let sawEscaped = false;
      for (const file of rendered.files) {
        const text = file.bytes.toString('utf8');
        assert.ok(!text.includes('<script>alert(1)</script>'), `${templateId}/${file.path} never emits raw copy markup`);
        if (text.includes('&lt;script&gt;alert(1)&lt;/script&gt;')) sawEscaped = true;
      }
      assert.ok(sawEscaped, `${templateId} escapes the copy markup that reaches the page`);
    },
  );
});

test('AC-001 (property): a forbidden review, claim or credential is rejected fail-closed wherever it hides', () => {
  const forbidden = ['reviews', 'testimonial', 'award', 'certification', 'licensed', 'insurance', 'guarantee', 'credentials'];
  forAll(
    'AC-001: the renderer refuses every forbidden fact field',
    { seed: 20261224, cases: 80 },
    [gen.pick(TEMPLATE_IDS), gen.pick(forbidden), gen.int(0, 2)],
    (templateId, field, placement) => {
      const brief = buildBrief(templateId);
      if (placement === 0) brief.facts[field] = 'invented';
      else if (placement === 1) brief.facts.services[0][field] = 'invented';
      else brief.facts.hours = [{ days: 'Monday', open: '9:00 AM', close: '5:00 PM', [field]: 'invented' }];
      assert.throws(
        () => renderSite(PACKS[templateId], brief),
        (error) => error instanceof RenderError && error.code === 'brief_invalid',
        `the renderer must refuse ${field}`,
      );
    },
  );
});

test('AC-001 (property): tel: hrefs carry digits and an optional leading plus only', () => {
  const genPhone = {
    name: 'phone',
    draw: (rng) => {
      const digits = `26955501${String(gen.int(10, 99).draw(rng))}`;
      return gen.pick([
        `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`,
        `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`,
        `+1 ${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`,
      ]).draw(rng);
    },
  };
  forAll(
    'AC-001: every tel: href is normalized',
    { seed: 20261225, cases: 40 },
    [genPhone],
    (phone) => {
      const brief = buildBrief('landscaping', { facts: { phone } });
      const rendered = render('landscaping', brief);
      const html = rendered.files.find((file) => file.path === 'index.html').bytes.toString('utf8');
      const hrefs = [...html.matchAll(/href="(tel:[^"]*)"/g)].map((match) => match[1]);
      assert.ok(hrefs.length > 0, 'the landscaping pack renders a telephone link');
      for (const href of hrefs) assert.match(href, /^tel:\+?\d+$/);
      const digits = phone.replace(/\D/g, '');
      const expected = (phone.trim().startsWith('+') ? '+' : '') + digits;
      assert.ok(hrefs.some((href) => href === `tel:${expected}`), `expected tel:${expected}`);
    },
  );
});

test('AC-001: the mock L&O import refuses a tampered, missing or oversized file set', () => {
  const rendered = render('landscaping');
  const manifest = buildManifest({ artifactId: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b', leadRef: BRIEFS.landscaping.lead_ref, files: rendered.files });

  const withoutHome = rendered.files.filter((file) => file.path !== 'index.html');
  assert.equal(mockLoImport(withoutHome, null).code, 'missing_entry_point');

  const tampered = rendered.files.map((file) => (
    file.path === 'index.html' ? { ...file, bytes: Buffer.from(`${file.bytes.toString('utf8')} `, 'utf8') } : file
  ));
  assert.equal(mockLoImport(tampered, manifest).code, 'manifest_mismatch');

  assert.equal(mockLoImport([...rendered.files, { path: '../escape.html', text: 'x' }], null).code, 'non_importable_path');

  const oversized = [...rendered.files, { path: 'huge.txt', bytes: Buffer.alloc(2 * 1024 * 1024 + 1) }];
  assert.equal(mockLoImport(oversized, null).code, 'file_bytes_limit');
});

test('AC-001: the deliberately invalid fake-review brief produces no output', () => {
  assert.throws(
    () => renderSite(PACKS[REJECTED_BRIEF.template_id], REJECTED_BRIEF),
    (error) => error instanceof RenderError && error.code === 'brief_invalid',
  );
});
