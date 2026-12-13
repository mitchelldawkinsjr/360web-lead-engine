// AC-002 acceptance — an expired, revoked, replayed or foreign handoff never
// delivers an artifact (M4 workstream E).
//
// Acceptance line (milestone M4): "unauthorized/expired/replayed claims cannot
// access artifacts."
//
// The adapter port's consume order is the contract's own
// (docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md §4–§5 and
// docs/contracts/SITE-BUNDLE-AND-CLAIM-HANDOFF.md §4). The tests run the mock
// adapter against the frozen claim bundle and the fixture-only rehearsal key;
// no network, account or publication is involved.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { sealRecord } from '../../../../tests/helpers/m4-fixture.mjs';
import {
  LAUNCH_ADAPTER_STEPS,
  assertLaunchAdapter,
} from '../../src/implement-l/adapter-port.mjs';
import {
  HANDOFF_AAD,
  openHandoffTicket,
  createMockLaunchAdapter,
  bundleDigest,
  validateTicketClaims,
} from '../../src/implement-l/mock-adapter.mjs';
import {
  BUNDLE_SHA256,
  CLAIM_MANIFEST,
  MOCK_HANDOFF_KEY_HEX,
  TICKET,
  fixtureFiles,
  withLaunchApi,
} from './support.mjs';

const NOW = Date.parse('2026-12-02T12:30:00.000Z');
const EXP_MS = TICKET.exp * 1000;

function frozenArtifact() {
  return { frozen: true, files: fixtureFiles(), manifest: CLAIM_MANIFEST };
}

function tamperedArtifact() {
  const artifact = frozenArtifact();
  const files = artifact.files.map((file, index) => (index === 0
    ? { ...file, bytes: Buffer.concat([file.bytes, Buffer.from('tampered')]) }
    : file));
  return { ...artifact, files };
}

function makeAdapter(overrides = {}) {
  return createMockLaunchAdapter({
    keyHex: MOCK_HANDOFF_KEY_HEX,
    now: () => NOW,
    fetchBundle: () => frozenArtifact(),
    ...overrides,
  });
}

test('AC-002: the ticket seals and opens under the one frozen AAD; a foreign purpose or key is invalid', () => {
  const adapter = makeAdapter();
  const sealed = adapter.seal_handoff({ claim: TICKET });
  assert.equal(sealed.ok, true, JSON.stringify(sealed));
  assert.equal(sealed.aad, HANDOFF_AAD);
  assert.match(sealed.ticket, /^[A-Za-z0-9_-]+$/, 'one base64url blob');

  const opened = openHandoffTicket(sealed.ticket, { keyHex: MOCK_HANDOFF_KEY_HEX });
  assert.equal(opened.ok, true);
  assert.deepEqual(opened.claims, TICKET, 'the round trip changes nothing');

  const wrongKey = openHandoffTicket(sealed.ticket, {
    keyHex: 'f'.repeat(64),
  });
  assert.deepEqual(wrongKey, { ok: false, refusal: 'ticket_invalid' });

  const foreignAad = sealRecord(TICKET, 'lead-engine-claim-exchange-token:v1', MOCK_HANDOFF_KEY_HEX);
  assert.deepEqual(openHandoffTicket(foreignAad, { keyHex: MOCK_HANDOFF_KEY_HEX }),
    { ok: false, refusal: 'ticket_invalid' }, 'a seal for another purpose cannot be a ticket');

  // The consume step refuses the same foreign seal before any artifact read.
  let fetched = 0;
  const consuming = makeAdapter({ fetchBundle: () => { fetched += 1; return frozenArtifact(); } });
  assert.deepEqual(consuming.consume_handoff({ ticket: foreignAad, at: NOW }),
    { ok: false, refusal: 'ticket_invalid' });
  assert.equal(fetched, 0, 'nothing is fetched for an invalid ticket');
});

test('AC-002: the ticket shape is the handoff allowlist; an invented field or overlong life is invalid', () => {
  assert.equal(validateTicketClaims(TICKET), true);
  assert.equal(validateTicketClaims({ ...TICKET, account_email: 'owner@example.invalid' }), false,
    'no identity or account field can ride the ticket');
  assert.equal(validateTicketClaims({ ...TICKET, exp: TICKET.iat + 86401 }), false,
    'the owner-facing lifetime is at most 24 h');
  assert.equal(validateTicketClaims({ ...TICKET, exp: TICKET.iat }), false);
  assert.equal(validateTicketClaims({ ...TICKET, tier: 'platinum' }), false);
  assert.equal(validateTicketClaims({ ...TICKET, claim_id: 'claim_not-hex' }), false);

  const adapter = makeAdapter();
  for (const claim of [
    { ...TICKET, account_email: 'owner@example.invalid' },
    { ...TICKET, exp: TICKET.iat + 86401 },
    { ...TICKET, tier: 'platinum' },
  ]) {
    assert.deepEqual(adapter.seal_handoff({ claim }), { ok: false, refusal: 'ticket_invalid' });
  }
  assert.deepEqual(makeAdapter({ keyHex: null }).seal_handoff({ claim: TICKET }),
    { ok: false, refusal: 'ticket_invalid' }, 'no configured key fails closed');
});

test('AC-002: consumption is single-use; a replay is claim_consumed and the ledger survives a new adapter', () =>
  withLaunchApi(async ({ db }) => {
    const sealed = makeAdapter().seal_handoff({ claim: TICKET }).ticket;

    const first = makeAdapter({ db }).consume_handoff({ ticket: sealed, at: NOW });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.bundle_sha256, BUNDLE_SHA256);
    assert.deepEqual(first.claims, TICKET);

    const replay = makeAdapter({ db }).consume_handoff({ ticket: sealed, at: NOW });
    assert.deepEqual(replay, { ok: false, refusal: 'claim_consumed' },
      'a new adapter over the same store sees the same single use');

    const row = db.prepare('SELECT count(*) AS n FROM lo_adapter_consumption').get();
    assert.equal(row.n, 1, 'exactly one consumption row');
  }));

test('AC-002: revocation outranks expiry, and expiry, missing bytes and tampered bytes each fail closed', () => {
  const sealed = makeAdapter().seal_handoff({ claim: TICKET }).ticket;

  assert.deepEqual(makeAdapter().consume_handoff({
    ticket: sealed,
    at: EXP_MS + 1,
    revoked: true,
  }), { ok: false, refusal: 'revoked_claim' }, 'revocation is checked first');

  assert.deepEqual(makeAdapter().consume_handoff({ ticket: sealed, at: EXP_MS }),
    { ok: false, refusal: 'ticket_expired' }, 'exp is exclusive');

  assert.deepEqual(makeAdapter({ fetchBundle: () => null }).consume_handoff({ ticket: sealed, at: NOW }),
    { ok: false, refusal: 'bundle_unavailable' });
  assert.deepEqual(makeAdapter({ fetchBundle: () => ({ frozen: false, files: fixtureFiles() }) })
    .consume_handoff({ ticket: sealed, at: NOW }),
  { ok: false, refusal: 'bundle_unavailable' });

  assert.deepEqual(makeAdapter({ fetchBundle: tamperedArtifact }).consume_handoff({ ticket: sealed, at: NOW }),
    { ok: false, refusal: 'bundle_mismatch' });

  assert.deepEqual(makeAdapter({ isRevoked: () => true }).consume_handoff({ ticket: sealed, at: NOW }),
    { ok: false, refusal: 'revoked_claim' });
});

test('AC-002: a failed digest check consumes nothing; restoring the bytes lets the same ticket deliver first', () => {
  const sealed = makeAdapter().seal_handoff({ claim: TICKET }).ticket;
  let artifact = tamperedArtifact();
  const adapter = makeAdapter({ fetchBundle: () => artifact });

  assert.deepEqual(adapter.consume_handoff({ ticket: sealed, at: NOW }),
    { ok: false, refusal: 'bundle_mismatch' });

  artifact = frozenArtifact();
  const delivered = adapter.consume_handoff({ ticket: sealed, at: NOW });
  assert.equal(delivered.ok, true, 'the failed attempt spent nothing');
  assert.equal(delivered.bundle_sha256, BUNDLE_SHA256);

  assert.deepEqual(adapter.consume_handoff({ ticket: sealed, at: NOW }),
    { ok: false, refusal: 'claim_consumed' }, 'only the successful delivery consumed it');
});

test('AC-002: validate_bundle recomputes the cross-product identity and needs no handoff key', () => {
  const adapter = makeAdapter({ keyHex: null });
  const files = fixtureFiles();
  assert.equal(bundleDigest(files), BUNDLE_SHA256, 'independent recomputation matches the frozen manifest');

  assert.deepEqual(adapter.validate_bundle({ files, bundle_sha256: BUNDLE_SHA256 }), {
    ok: true,
    kind: 'launch-bundle-validated',
    schema_version: 1,
    bundle_sha256: BUNDLE_SHA256,
    file_count: files.length,
    total_bytes: files.reduce((sum, file) => sum + file.bytes.byteLength, 0),
  });

  assert.deepEqual(adapter.validate_bundle({ files, bundle_sha256: '0'.repeat(64) }),
    { ok: false, refusal: 'bundle_mismatch' });
  assert.deepEqual(adapter.validate_bundle({ files: tamperedArtifact().files, bundle_sha256: BUNDLE_SHA256 }),
    { ok: false, refusal: 'bundle_mismatch' });
  assert.deepEqual(adapter.validate_bundle({ files: [], bundle_sha256: BUNDLE_SHA256 }),
    { ok: false, refusal: 'bundle_mismatch' });
});

test('AC-002: report_outcome is versioned, workspace-scoped and deterministic', () => {
  const adapter = makeAdapter();
  const occurredAt = '2026-12-03T09:15:00.000Z';
  const first = adapter.report_outcome({ claim: TICKET, status: 'launched', occurred_at: occurredAt });
  assert.equal(first.ok, true);
  assert.match(first.event.event_id, /^evt_[0-9a-f]{20}$/);
  assert.deepEqual(first.event, {
    event_id: first.event.event_id,
    schema_version: 1,
    type: 'launch_outcome',
    workspace_id: TICKET.workspace_id,
    claim_id: TICKET.claim_id,
    artifact_id: TICKET.artifact_id,
    bundle_sha256: TICKET.bundle_sha256,
    status: 'launched',
    occurred_at: occurredAt,
  });
  assert.deepEqual(adapter.report_outcome({ claim: TICKET, status: 'launched', occurred_at: occurredAt }),
    first, 'a repeated report is the same fact');

  const abandoned = adapter.report_outcome({ claim: TICKET, status: 'abandoned', occurred_at: occurredAt });
  assert.equal(abandoned.event.status, 'abandoned');
  assert.notEqual(abandoned.event.event_id, first.event.event_id);

  assert.deepEqual(adapter.report_outcome({ claim: TICKET, status: 'deployed' }),
    { ok: false, refusal: 'outcome_malformed' });
  assert.deepEqual(adapter.report_outcome({ claim: { ...TICKET, tier: 'platinum' } }),
    { ok: false, refusal: 'outcome_malformed' });
});

test('AC-002: the port is exactly the four provider steps and cannot fetch, provision or deploy', () => {
  const adapter = makeAdapter();
  assert.deepEqual(Object.keys(adapter).sort(), ['consume_handoff', 'id', 'report_outcome',
    'schema_version', 'seal_handoff', 'validate_bundle']);
  for (const step of LAUNCH_ADAPTER_STEPS) assert.equal(typeof adapter[step], 'function');
  assert.equal(assertLaunchAdapter(adapter), adapter);

  assert.throws(() => assertLaunchAdapter({ id: 'partial', schema_version: 1 }),
    /missing the validate_bundle port step/);
  assert.throws(() => assertLaunchAdapter({ ...adapter, schema_version: 2 }),
    /schema_version must be 1/);

  for (const forbidden of ['fetch', 'deploy', 'provision', 'authorize_account', 'create_repository']) {
    assert.equal(adapter[forbidden], undefined, `the adapter cannot ${forbidden}`);
  }
});
