// Licensed assets (M2): only a transferable, attributed, provenance-recorded
// asset is accepted; everything else is refused and never materialized.
//
// docs/contracts/BUSINESS-FACTS-AND-ASSETS.md §5-§6. The asset decision table
// is exercised through the real store, and a recording outbound guard proves
// the slice records the licensor's page without ever fetching it.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { withOutboundGuard } from '../../../../tests/helpers/m2-fixture.mjs';
import {
  FACTS_FIXTURE,
  WORKSPACE,
  assetRows,
  briefEnvelope,
  briefRows,
  postBrief,
  seedFactsLeads,
  withVerifiedFactsApi,
} from './support.mjs';

const LAWN = FACTS_FIXTURE.briefs[0];
const provenance = {
  source_url: 'https://stock.example.invalid/photos/lawn',
  observed_at: '2026-11-25',
  verified: true,
};

const asset = (overrides) => ({
  kind: 'photo',
  path: 'assets/photo.jpg',
  license: 'CC0-1.0',
  ...provenance,
  ...overrides,
});

test('M2 licensed assets: the allowlist admits only transferable, attributed assets', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const assets = [
    asset({ path: 'assets/cc0.jpg', license: 'CC0-1.0' }),
    asset({ path: 'assets/ccby.svg', kind: 'icon', license: 'CC-BY-4.0', attribution: 'Icon by Demo Set, CC BY 4.0' }),
    asset({ path: 'assets/font.woff2', kind: 'font', license: 'OFL-1.1' }),
    asset({ path: 'assets/purchased.jpg', license: 'purchased-commercial', proof: 'stock.example.invalid order 2026-118' }),
    asset({ path: 'assets/logo.png', kind: 'logo', license: 'CC0-1.0' }),
    asset({ path: 'assets/unknown.jpg', license: 'unknown' }),
    asset({ path: 'assets/no-attribution.svg', kind: 'icon', license: 'CC-BY-4.0', attribution: '' }),
    asset({ path: 'assets/no-proof.jpg', license: 'purchased-commercial', proof: '   ' }),
    asset({ path: 'assets/no-observed.jpg', observed_at: '' }),
    asset({ path: 'assets/unverified.jpg', verified: false }),
    asset({ path: 'assets/not-a-url.jpg', source_url: 'stock.example.invalid/photos/lawn' }),
  ];
  const response = await postBrief(call, briefEnvelope(LAWN, { assets }));
  assert.equal(response.status, 200, JSON.stringify(response.body));

  assert.deepEqual(response.body.assets.map((entry) => entry.path).sort(), [
    'assets/cc0.jpg', 'assets/ccby.svg', 'assets/font.woff2', 'assets/purchased.jpg',
  ]);
  assert.deepEqual(Object.fromEntries(response.body.refused_assets.map((entry) => [entry.path, entry.reason])), {
    'assets/logo.png': 'uncontracted_asset_kind',
    'assets/unknown.jpg': 'license_not_allowed',
    'assets/no-attribution.svg': 'attribution_required',
    'assets/no-proof.jpg': 'proof_required',
    'assets/no-observed.jpg': 'provenance_incomplete_or_unverified',
    'assets/unverified.jpg': 'provenance_incomplete_or_unverified',
    'assets/not-a-url.jpg': 'provenance_incomplete_or_unverified',
  });
  assert.equal(response.body.summary.accepted_assets, 4);
  assert.equal(response.body.summary.refused_assets, 7);

  // Only accepted assets carry license and provenance; the store's decisions
  // match the response and nothing refused was materialized.
  const rows = db.prepare(`
    SELECT path, decision, license, source_url, verified FROM business_asset
    WHERE workspace_id = ? AND brief_id = ? ORDER BY path
  `).all(WORKSPACE, response.body.brief_id);
  const acceptedRows = rows.filter((row) => row.decision === 'accept_asset');
  assert.deepEqual(acceptedRows.map((row) => row.path), [
    'assets/cc0.jpg', 'assets/ccby.svg', 'assets/font.woff2', 'assets/purchased.jpg',
  ]);
  for (const row of acceptedRows) {
    assert.equal(row.verified, 1);
    assert.match(row.source_url, /^https?:\/\//);
    assert.ok(['CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'purchased-commercial'].includes(row.license));
  }
  assert.equal(rows.filter((row) => row.decision === 'refuse_asset').length, 7);
}));

test('M2 licensed assets: an unsafe path is a malformed brief, refused before any write', () => withVerifiedFactsApi(async ({ call, db }) => {
  await seedFactsLeads(call);
  const badPaths = [
    '/etc/passwd',
    '../secrets.png',
    'assets/../../escape.png',
    'assets/a..b.jpg',
    'https://stock.example.invalid/photo.jpg',
    'assets/photo.jpg?copy=1',
    'assets/photo.jpg#top',
    '',
    'assets\\photo.jpg',
    'assets//photo.jpg',
  ];
  for (const path of badPaths) {
    const before = { briefs: briefRows(db), assets: assetRows(db) };
    const response = await postBrief(call, briefEnvelope(LAWN, { assets: [asset({ path })] }));
    assert.equal(response.status, 422, `${JSON.stringify(path)}: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error, 'brief_invalid', `${JSON.stringify(path)}`);
    assert.equal(response.body.field, 'assets[0].path', `${JSON.stringify(path)}`);
    assert.equal(response.body.reason, 'asset_path_invalid', `${JSON.stringify(path)}`);
    assert.equal(briefRows(db), before.briefs, `${JSON.stringify(path)}: no brief row`);
    assert.equal(assetRows(db), before.assets, `${JSON.stringify(path)}: no asset row`);
  }

  const duplicate = await postBrief(call, briefEnvelope(LAWN, {
    assets: [asset({ path: 'assets/same.jpg' }), asset({ path: 'assets/same.jpg' })],
  }));
  assert.equal(duplicate.status, 422);
  assert.equal(duplicate.body.reason, 'duplicate_asset_path');
}));

test('M2 licensed assets: recording an asset never fetches its source and never stores bytes', () => withVerifiedFactsApi(async ({ call, db, base }) => {
  await seedFactsLeads(call);
  const { result: response, attempts } = await withOutboundGuard({ allow: [base] }, async () => postBrief(call, briefEnvelope(LAWN, {
    assets: [
      asset({ path: 'assets/remote.jpg', source_url: 'https://stock.example.invalid/photos/remote' }),
      asset({ path: 'assets/remote2.jpg', source_url: 'https://other.example.invalid/photos/remote' }),
    ],
  })));

  assert.equal(response.status, 200);
  assert.equal(response.body.summary.accepted_assets, 2);
  assert.deepEqual(attempts, [], 'a citation is recorded, never fetched');

  for (const accepted of response.body.assets) {
    for (const forbidden of ['bytes', 'content', 'base64', 'blob']) {
      assert.equal(forbidden in accepted, false, `${accepted.path}: no ${forbidden}`);
    }
  }
  const columns = db.prepare('PRAGMA table_info(business_asset)').all().map((column) => column.name);
  for (const forbidden of ['bytes', 'content', 'base64', 'blob']) {
    assert.equal(columns.includes(forbidden), false, `business_asset has no ${forbidden} column`);
  }
}));
