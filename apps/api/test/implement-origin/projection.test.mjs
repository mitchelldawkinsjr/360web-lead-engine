// The control plane's read-only projection for the untrusted preview origin
// (docs/contracts/ORIGIN-SEPARATION-AND-SERVE-SANDBOX.md §2).
//
// The build prunes the stored link record to the frozen allowlist, refuses any
// field beyond it, and the publish is one atomic mode-0600 replacement. No
// contact channel, revocation identity or reason, suppression reason, claim
// ticket field, cost figure or credential ever lands in the file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {
  PREVIEW_PROJECTION_FIELDS,
  checkProjection,
} from '../../../../src/origin/origin-separation-rules.mjs';
import { safeFailureResponse } from '../../../../src/preview/preview-link-rules.mjs';
import {
  ARTIFACTS_ROOT,
  ELIGIBLE_FILES,
  ELIGIBLE_VERSION,
  PREVIEW,
  PREVIEW_LINKS_FIXTURE,
  buildLinkRecord,
  previewLinkRecord,
} from '../../../../tests/helpers/m3-fixture.mjs';
import { createPreviewOrigin } from '../../../preview/src/implement-origin/origin.mjs';
import {
  PREVIEW_PROJECTION_KIND,
  PREVIEW_PROJECTION_SCHEMA_VERSION,
  buildPreviewProjection,
  previewProjectionDigest,
  publishPreviewProjection,
} from '../../src/implement-origin/projection.mjs';

const liveEntry = () => ({
  link: previewLinkRecord('live-link'),
  version: { ...ELIGIBLE_VERSION },
  lead: { suppressed: false },
  files: ELIGIBLE_FILES.map((file) => ({ ...file })),
});

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'preview-projection-'));
}

function keys(value) {
  return Object.keys(value ?? {});
}

test('the projection is pruned to the frozen §2 allowlist and carries no record envelope', () => {
  const built = buildPreviewProjection({ links: [liveEntry()] });
  assert.equal(built.ok, true);
  const projection = built.projection;

  assert.equal(projection.schema_version, PREVIEW_PROJECTION_SCHEMA_VERSION);
  assert.equal(projection.kind, PREVIEW_PROJECTION_KIND);
  const [entry] = projection.links;

  assert.deepEqual(keys(entry), ['link', 'version', 'lead', 'files']);
  assert.deepEqual(keys(entry.link).sort(), [...PREVIEW_PROJECTION_FIELDS.link].sort());
  assert.deepEqual(keys(entry.version), ['approval_state', 'qa_result']);
  assert.deepEqual(keys(entry.lead), ['suppressed']);
  for (const file of entry.files) assert.deepEqual(keys(file), ['path', 'sha256']);

  for (const field of ['schema_version', 'kind', 'supersedes', 'revoked_by', 'revoke_reason']) {
    assert.equal(field in entry.link, false, `${field} is pruned before publication`);
  }
  assert.equal(checkProjection(entry).ok, true, 'the contract gate accepts the entry');
  assert.equal(previewProjectionDigest(projection), previewProjectionDigest(built.projection), 'the digest is stable');
});

test('every over-shaped field refuses the build instead of being trimmed silently', () => {
  const cases = [
    ['a contact channel', (entry) => { entry.link.contact_email = 'hello@example.invalid'; }],
    ['a claim ticket key', (entry) => { entry.link.claim_ticket_key = '64hexsharedkey'; }],
    ['an unknown link field', (entry) => { entry.link.revoked_by_email = 'dana@example.invalid'; }],
    ['a wrong record kind', (entry) => { entry.link.kind = 'claim-ticket'; }],
    ['a suppression reason', (entry) => { entry.lead.suppression_reason = 'Requested no further contact.'; }],
    ['a cost figure', (entry) => { entry.version.cost_micro_usd = 1000000; }],
    ['an extra section', (entry) => { entry.evidence = { rows: [] }; }],
  ];
  for (const [label, mutate] of cases) {
    const entry = liveEntry();
    mutate(entry);
    const built = buildPreviewProjection({ links: [entry] });
    assert.equal(built.ok, false, `${label}: refused`);
    assert.equal(built.refusal, 'projection_overprivileged', `${label}: code`);
  }
});

test('incomplete or ambiguous entries refuse: no guessing at serve time', () => {
  assert.equal(buildPreviewProjection({}).ok, false);
  assert.equal(buildPreviewProjection({ links: [] }).ok, true);

  const missingSuppression = liveEntry();
  delete missingSuppression.lead;
  assert.equal(buildPreviewProjection({ links: [missingSuppression] }).ok, false);

  const badHash = liveEntry();
  badHash.files[0].sha256 = 'not-a-digest';
  assert.equal(buildPreviewProjection({ links: [badHash] }).ok, false);

  const duplicate = buildPreviewProjection({ links: [liveEntry(), liveEntry()] });
  assert.equal(duplicate.ok, false, 'one entry per token hash');
  assert.equal(duplicate.field, 'link.token_sha256');
});

test('publish writes one atomic mode-0600 snapshot the origin can read', () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, 'nested', 'projection.json');
    const first = publishPreviewProjection(file, buildPreviewProjection({ links: [liveEntry()] }).projection);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.links, 1);

    const stats = fs.statSync(file);
    assert.equal(stats.mode & 0o777, 0o600, 'only the origin process may read the projection');
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp')), [], 'no temporary file left behind');

    const published = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(published.kind, PREVIEW_PROJECTION_KIND);
    assert.equal(published.links.length, 1);
    assert.equal(previewProjectionDigest(published), first.sha256);

    const again = publishPreviewProjection(file, first.projection);
    assert.equal(again.sha256, first.sha256, 'republishing the same snapshot is byte-identical');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).links.length, 1, 'replacement, never append');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a credential value never lands in the projection file', () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, 'projection.json');
    const secret = liveEntry().link.token_sha256;
    const refused = publishPreviewProjection(file, buildPreviewProjection({ links: [liveEntry()] }).projection, {
      credentialValues: [secret],
    });
    assert.deepEqual(refused, { ok: false, refusal: 'credential_in_projection' });
    assert.equal(fs.existsSync(file), false, 'nothing is written on refusal');

    const clean = publishPreviewProjection(file, buildPreviewProjection({ links: [liveEntry()] }).projection, {
      credentialValues: ['a-different-session-key'],
    });
    assert.equal(clean.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a refused build is never published', () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, 'projection.json');
    const entry = liveEntry();
    entry.link.contact_email = 'hello@example.invalid';
    const refused = publishPreviewProjection(file, { links: [entry] });
    assert.equal(refused.ok, false);
    assert.equal(fs.existsSync(file), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const STORED_ENVELOPE_VALUES = ['supersedes', 'revoked_by', 'revoke_reason'];
const entryFor = (link) => ({ ...liveEntry(), link });

test('F-002: every frozen stored link record builds; revocation identity, reason and supersession are pruned', () => {
  const records = PREVIEW_LINKS_FIXTURE.stored_links;
  assert.ok(records.some(({ record }) => record.revoked_by !== null), 'the fixture holds a revoked record');
  assert.ok(records.some(({ record }) => record.supersedes !== null), 'the fixture holds a replacement record');
  const built = buildPreviewProjection({ links: records.map(({ record }) => entryFor(structuredClone(record))) });
  assert.equal(built.ok, true, JSON.stringify(built));
  assert.equal(built.projection.links.length, records.length);
  for (const [index, { record }] of records.entries()) {
    const link = built.projection.links[index].link;
    for (const field of STORED_ENVELOPE_VALUES) assert.equal(field in link, false, `${field} never crosses`);
    assert.equal(link.revoked_at, record.revoked_at, 'revoked_at crosses so the origin can refuse');
  }
});

async function serve(projectionFile, run) {
  const origin = createPreviewOrigin({ projectionFile, artifactRoot: ARTIFACTS_ROOT, now: () => PREVIEW.now });
  const server = http.createServer((req, res) => origin.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('F-002: revoke-and-rotate republishes, the old token fails safely and the replacement serves', async () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, 'projection.json');
    const original = previewLinkRecord('live-link');
    const first = publishPreviewProjection(file, { links: [entryFor(structuredClone(original))] });
    assert.equal(first.ok, true, JSON.stringify(first));
    await serve(file, async (base) => {
      assert.equal((await fetch(`${base}/p/${PREVIEW.live_token}`)).status, 200, 'live before rotation');
    });

    // The operator revokes and rotates: the stored records now carry who, why and what replaced it.
    const replacementToken = 'Rq7vN2mXr4Tb7Wc1Kd5Hs8JfYp3L';
    const revoked = {
      ...original,
      revoked_at: '2026-12-06T11:00:00.000Z',
      revoked_by: 'operator:fixture',
      revoke_reason: 'Rotated by operator.',
    };
    const replacement = buildLinkRecord({
      token: replacementToken,
      supersedes: original.token_sha256,
      liveLink: original.token_sha256,
    });
    const second = publishPreviewProjection(file, { links: [entryFor(revoked), entryFor(replacement)] });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.notEqual(second.sha256, first.sha256, 'the snapshot was replaced');

    const text = fs.readFileSync(file, 'utf8');
    for (const field of STORED_ENVELOPE_VALUES) assert.equal(text.includes(`"${field}"`), false, `${field} is not in the file`);
    assert.equal(text.includes('operator:fixture'), false);
    assert.equal(text.includes('Rotated by operator.'), false);

    await serve(file, async (base) => {
      const old = await fetch(`${base}/p/${PREVIEW.live_token}`);
      assert.equal(old.status, 404, 'the revoked token gets the safe failure');
      assert.equal(await old.text(), safeFailureResponse().html);
      assert.equal((await fetch(`${base}/p/${replacementToken}`)).status, 200, 'the replacement serves');
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
