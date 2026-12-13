// AC-003 (G3 half) — approve / reject / regenerate operator flow.
//
// Acceptance line (milestone M2): "rejected output cannot be contacted".
// The API's contribution is the decision table, the derived outreach
// eligibility and the preview/ZIP refusals; the dashboard's half lives in
// apps/dashboard/test/g3-approve. Every test drives the real API app through
// its bearer edge and the real artifact-directory layout, and uses the
// outbound-call guard to prove a decision contacts nobody.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BUDGET_MICRO_USD_PER_LEAD,
  MAX_ATTEMPTS_PER_LEAD,
} from '../../../../src/approval/approval-rules.mjs';
import { withOutboundGuard } from '../../../../tests/helpers/m2-fixture.mjs';
import { parseDeterministicZip } from '../../../../tests/helpers/zip.mjs';
import {
  LEAD_REF,
  TOKENS,
  WORKSPACE,
  artifactPath,
  buildDecision,
  bundlePath,
  decisionsPath,
  filePath,
  sha256Hex,
  withApprovalApi,
  writeVersion,
  writeRawDecision,
} from './support.mjs';

const listOf = (body) => body.artifacts ?? body.results ?? body.rows ?? [];

const decide = (call, artifactId, body, token = TOKENS.admin) =>
  call('POST', decisionsPath(artifactId), { token, body });

const readArtifact = (call, artifactId, token = TOKENS.admin) =>
  call('GET', artifactPath(artifactId), { token });

const stateOf = async (call, artifactId) => (await readArtifact(call, artifactId)).body.approval_state;
const eligibleOf = async (call, artifactId) => (await readArtifact(call, artifactId)).body.outreach_eligible;

const approve = async (call, artifactId, hash) => decide(call, artifactId, buildDecision(artifactId, {
  decision: 'approve',
  bundleZipSha256: hash,
}));

test('AC-003: a rejected version refuses approval, preview, ZIP and eligibility; its approved sibling stays eligible', () =>
  withApprovalApi(async ({ call, base, raw, artifactsDir }) => {
    const first = writeVersion(artifactsDir, { ordinal: 1 });
    const second = writeVersion(artifactsDir, { ordinal: 2, supersedes: first.artifactId });

    await withOutboundGuard({ allow: [base] }, async () => {
      assert.equal((await approve(call, first.artifactId, first.bundleSha256)).status, 200);
      assert.equal(await eligibleOf(call, first.artifactId), true);

      const rejected = await decide(call, second.artifactId, buildDecision(second.artifactId, {
        decision: 'reject',
        reason: 'Wrong city in the footer contact block.',
      }));
      assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
      assert.equal((await readArtifact(call, second.artifactId)).body.approval_state, 'rejected');
      assert.equal(await eligibleOf(call, second.artifactId), false, 'rejected output is never outreach-eligible');

      // The closed version cannot be reopened and no byte of it may be served.
      const reopen = await approve(call, second.artifactId, second.bundleSha256);
      assert.equal(reopen.status, 409);
      assert.equal(reopen.body.error, 'already_decided');
      assert.equal(await stateOf(call, second.artifactId), 'rejected');
      assert.equal(await eligibleOf(call, second.artifactId), false);
      assert.equal((await raw(filePath(second.artifactId, 'index.html'))).status, 409);
      assert.equal((await raw(bundlePath(second.artifactId))).status, 409);

      // The approved sibling is untouched: the only eligible version.
      assert.equal(await eligibleOf(call, first.artifactId), true);
      const bundle = await raw(bundlePath(first.artifactId));
      assert.equal(bundle.status, 200);
      assert.equal(bundle.headers.get('content-type'), 'application/zip');
      assert.equal(bundle.headers.get('x-artifact-bundle-sha256'), first.bundleSha256);
    });
  }));

test('AC-003: a stale or substituted approval hash never authorizes the bytes', () =>
  withApprovalApi(async ({ call, artifactsDir }) => {
    const first = writeVersion(artifactsDir, { ordinal: 1 });
    const second = writeVersion(artifactsDir, { ordinal: 2, supersedes: first.artifactId });

    const stale = await approve(call, second.artifactId, 'a'.repeat(64));
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'hash_mismatch');
    assert.equal(await stateOf(call, second.artifactId), 'draft');
    assert.equal(await eligibleOf(call, second.artifactId), false);

    // The first attempt's hash cannot pin the second attempt's bytes.
    const substituted = await approve(call, second.artifactId, first.bundleSha256);
    assert.equal(substituted.status, 409);
    assert.equal(substituted.body.error, 'hash_mismatch');

    // The second version approves with its own pin, then the first is revoked.
    assert.equal((await approve(call, second.artifactId, second.bundleSha256)).status, 200);
    assert.equal((await approve(call, first.artifactId, first.bundleSha256)).status, 200);
    const revoked = await decide(call, first.artifactId, buildDecision(first.artifactId, {
      decision: 'revoke',
      reason: 'Superseded by the newer approved version.',
    }));
    assert.equal(revoked.status, 200);
    assert.equal(await stateOf(call, first.artifactId), 'revoked');
    assert.equal(await eligibleOf(call, first.artifactId), false);
    assert.equal(await eligibleOf(call, second.artifactId), true);
  }));

test('AC-003: duplicate and concurrent decisions produce one durable record', () =>
  withApprovalApi(async ({ call, artifactsDir }) => {
    const generated = writeVersion(artifactsDir);
    const reject = () => decide(call, generated.artifactId, buildDecision(generated.artifactId, {
      decision: 'reject',
      reason: 'Duplicate delivery check.',
    }));
    const results = await Promise.all([reject(), reject()]);
    assert.equal(results.filter((result) => result.status === 200).length, 1, 'exactly one decision wins');
    assert.equal(
      results.filter((result) => result.status === 409 && result.body.error === 'already_decided').length,
      1,
    );
    assert.equal(await stateOf(call, generated.artifactId), 'rejected');
    const listed = await call('GET', decisionsPath(generated.artifactId));
    assert.equal(listed.status, 200);
    assert.equal(listed.body.decisions.length, 1, 'the duplicate leaves one decision record');
  }));

test('AC-003: the five-attempt cap refuses a regenerate decision and writes nothing', () =>
  withApprovalApi(async ({ call, artifactsDir }) => {
    assert.equal(MAX_ATTEMPTS_PER_LEAD, 5, 'the frozen cap this test asserts');
    let previous = null;
    let last;
    for (let ordinal = 1; ordinal <= MAX_ATTEMPTS_PER_LEAD; ordinal += 1) {
      last = writeVersion(artifactsDir, { ordinal, supersedes: previous, costMicroUsd: 1000 });
      previous = last.artifactId;
    }

    const refused = await decide(call, last.artifactId, buildDecision(last.artifactId, {
      decision: 'regenerate',
      reason: 'One more try past the cap.',
    }));
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error, 'cap_exhausted');
    assert.equal(await stateOf(call, last.artifactId), 'draft', 'a refusal changes no state');
    const listed = await call('GET', decisionsPath(last.artifactId));
    assert.deepEqual(listed.body.decisions, [], 'a refused regeneration records no decision');
    assert.equal((await call('GET', '/v1/artifacts')).status, 200);
  }));

test('AC-003: the $5.00 lineage budget refuses a regenerate before any new version or model call', () =>
  withApprovalApi(async ({ call, base, artifactsDir }) => {
    assert.equal(BUDGET_MICRO_USD_PER_LEAD, 5_000_000, 'the frozen budget this test asserts');
    const first = writeVersion(artifactsDir, { ordinal: 1, costMicroUsd: 2_500_000 });
    const second = writeVersion(artifactsDir, { ordinal: 2, supersedes: first.artifactId, costMicroUsd: 2_500_000 });

    await withOutboundGuard({ allow: [base] }, async () => {
      const before = (await call('GET', '/v1/artifacts')).body.artifacts.length;
      const refused = await decide(call, second.artifactId, buildDecision(second.artifactId, {
        decision: 'regenerate',
        reason: 'One more try past the budget.',
      }));
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error, 'budget_exhausted');
      assert.equal(await stateOf(call, second.artifactId), 'draft');
      assert.equal((await call('GET', '/v1/artifacts')).body.artifacts.length, before, 'a refused attempt writes no version');
      const listed = await call('GET', decisionsPath(second.artifactId));
      assert.deepEqual(listed.body.decisions, [], 'a refused attempt records no decision');
    });
  }));

test('AC-003: regenerate rejects an open version and keeps an approved one approved', () =>
  withApprovalApi(async ({ call, artifactsDir }) => {
    const draft = writeVersion(artifactsDir, { ordinal: 1 });
    const regenerated = await decide(call, draft.artifactId, buildDecision(draft.artifactId, {
      decision: 'regenerate',
      reason: 'Broken links; regenerate.',
    }));
    assert.equal(regenerated.status, 200, JSON.stringify(regenerated.body));
    assert.equal(regenerated.body.authorizes_attempt, 2);
    assert.equal(await stateOf(call, draft.artifactId), 'rejected');
    assert.equal(await eligibleOf(call, draft.artifactId), false);

    const approved = writeVersion(artifactsDir, { ordinal: 2, supersedes: draft.artifactId });
    assert.equal((await approve(call, approved.artifactId, approved.bundleSha256)).status, 200);
    const whileApproved = await decide(call, approved.artifactId, buildDecision(approved.artifactId, {
      decision: 'regenerate',
      reason: 'Try a stronger licensed hero; keep serving this one meanwhile.',
    }));
    assert.equal(whileApproved.status, 200);
    assert.equal(whileApproved.body.authorizes_attempt, 3);
    assert.equal(await stateOf(call, approved.artifactId), 'approved', 'approved stays approved while regenerating');
    assert.equal(await eligibleOf(call, approved.artifactId), true);
  }));

test('AC-003: revoke kills serving and is terminal for regeneration', () =>
  withApprovalApi(async ({ call, raw, artifactsDir }) => {
    const version = writeVersion(artifactsDir);
    assert.equal((await approve(call, version.artifactId, version.bundleSha256)).status, 200);

    const revoked = await decide(call, version.artifactId, buildDecision(version.artifactId, {
      decision: 'revoke',
      reason: 'Owner objected to the preview; kill the link.',
    }));
    assert.equal(revoked.status, 200);
    assert.equal(await stateOf(call, version.artifactId), 'revoked');
    assert.equal(await eligibleOf(call, version.artifactId), false);
    assert.equal((await raw(filePath(version.artifactId, 'index.html'))).status, 409);
    assert.equal((await raw(bundlePath(version.artifactId))).status, 409);

    const regenerate = await decide(call, version.artifactId, buildDecision(version.artifactId, {
      decision: 'regenerate',
      reason: 'Try again.',
    }));
    assert.equal(regenerate.status, 409);
    assert.equal(regenerate.body.error, 'revoked_is_terminal');

    const revokeAgain = await decide(call, version.artifactId, buildDecision(version.artifactId, {
      decision: 'revoke',
      reason: 'Kill it again.',
    }));
    assert.equal(revokeAgain.status, 409);
    assert.equal(revokeAgain.body.error, 'revoke_requires_approved');
  }));

test('AC-003: human-only, reason, instant and QA gates all refuse and write nothing', () =>
  withApprovalApi(async ({ call, artifactsDir }) => {
    const draft = writeVersion(artifactsDir, { ordinal: 1 });
    const failed = writeVersion(artifactsDir, { ordinal: 2, qaResult: 'fail', approvalState: 'qa_failed' });

    const automation = await decide(call, draft.artifactId, buildDecision(draft.artifactId, {
      decision: 'approve',
      reviewer: 'automation',
      bundleZipSha256: draft.bundleSha256,
    }));
    assert.equal(automation.status, 409);
    assert.equal(automation.body.error, 'decision_requires_human');

    const noReason = await decide(call, draft.artifactId, buildDecision(draft.artifactId, {
      decision: 'reject',
    }));
    assert.equal(noReason.status, 409);
    assert.equal(noReason.body.error, 'reason_required');

    const noInstant = await decide(call, draft.artifactId, buildDecision(draft.artifactId, {
      decision: 'reject',
      reason: 'No recorded instant.',
      decidedAt: '',
    }));
    assert.equal(noInstant.status, 409);
    assert.equal(noInstant.body.error, 'decided_at_required');

    const qaGate = await approve(call, failed.artifactId, failed.bundleSha256);
    assert.equal(qaGate.status, 409);
    assert.equal(qaGate.body.error, 'approve_requires_qa_pass');
    assert.equal(await stateOf(call, failed.artifactId), 'qa_failed');

    const unknown = await decide(call, draft.artifactId, buildDecision(draft.artifactId, {
      decision: 'auto_approve',
      reason: 'Let the pipeline decide.',
    }));
    assert.equal(unknown.status, 409);
    assert.equal(unknown.body.error, 'unknown_decision');

    for (const artifactId of [draft.artifactId, failed.artifactId]) {
      const listed = await call('GET', decisionsPath(artifactId));
      assert.deepEqual(listed.body.decisions, [], 'no refused decision leaves a record');
    }
    assert.equal(await stateOf(call, draft.artifactId), 'draft', 'no refusal changes state');
  }));

test('AC-003: cross-tenant identifiers cannot read, decide, serve or list another workspace', () =>
  withApprovalApi(async ({ call, raw, artifactsDir }) => {
    const version = writeVersion(artifactsDir);
    assert.equal((await approve(call, version.artifactId, version.bundleSha256)).status, 200);

    assert.equal((await readArtifact(call, version.artifactId, TOKENS.otherAdmin)).status, 404);
    assert.equal((await call('GET', decisionsPath(version.artifactId), { token: TOKENS.otherAdmin })).status, 404);
    assert.equal((await decide(call, version.artifactId, buildDecision(version.artifactId, {
      decision: 'revoke',
      reason: 'Cross-tenant attempt.',
    }), TOKENS.otherAdmin)).status, 404);
    assert.equal((await raw(filePath(version.artifactId, 'index.html'), { token: TOKENS.otherAdmin })).status, 404);
    assert.equal((await raw(bundlePath(version.artifactId), { token: TOKENS.otherAdmin })).status, 404);
    const listed = await call('GET', '/v1/artifacts', { token: TOKENS.otherAdmin });
    assert.equal(listed.status, 200);
    assert.deepEqual(listOf(listed.body), [], 'workspace B lists nothing of A');

    // The owning workspace still sees the approved version untouched.
    assert.equal(await stateOf(call, version.artifactId), 'approved');
    assert.equal((await call('GET', decisionsPath(version.artifactId))).body.decisions.length, 1);
    assert.equal(await eligibleOf(call, version.artifactId), true);
  }));

test('AC-003: preview serves only the manifest bytes of an open version and refuses traversal', () =>
  withApprovalApi(async ({ call, raw, artifactsDir }) => {
    const draft = writeVersion(artifactsDir, { ordinal: 1 });
    const preview = await raw(filePath(draft.artifactId, 'index.html'));
    assert.equal(preview.status, 200);
    assert.match(preview.text, /Fixture site/);
    assert.equal(preview.headers.get('x-content-type-options'), 'nosniff');
    assert.match(preview.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.equal(preview.headers.get('x-artifact-sha256'), draft.files.find((f) => f.path === 'index.html').sha256);

    assert.equal((await raw(filePath(draft.artifactId, '..%2Fgeneration.json'))).status, 404);
    assert.equal((await raw(filePath(draft.artifactId, 'not-a-manifest-file.txt'))).status, 404);

    const failed = writeVersion(artifactsDir, { ordinal: 2, qaResult: 'fail', approvalState: 'qa_failed' });
    assert.equal((await raw(filePath(failed.artifactId, 'index.html'))).status, 409, 'QA-failed bytes are not previewable');
  }));

test('AC-003: the path artifact id is authoritative; a substituted body id cannot decide another version', () =>
  withApprovalApi(async ({ call, artifactsDir }) => {
    const first = writeVersion(artifactsDir, { ordinal: 1 });
    const second = writeVersion(artifactsDir, { ordinal: 2, supersedes: first.artifactId });
    const body = {
      ...buildDecision(first.artifactId, { decision: 'approve', bundleZipSha256: first.bundleSha256 }),
      artifact_id: second.artifactId,
    };
    const response = await decide(call, first.artifactId, body);
    assert.equal(response.status, 200);
    assert.equal(response.body.artifact_id, first.artifactId);

    const firstLog = await call('GET', decisionsPath(first.artifactId));
    const secondLog = await call('GET', decisionsPath(second.artifactId));
    assert.equal(firstLog.body.decisions.length, 1);
    assert.equal(firstLog.body.decisions[0].artifact_id, first.artifactId);
    assert.deepEqual(secondLog.body.decisions, []);
    assert.equal(await stateOf(call, second.artifactId), 'draft');
  }));

test('AC-003: the G3 surface is admin-only; unauthenticated and ingest tokens are refused', () =>
  withApprovalApi(async ({ call, raw, artifactsDir }) => {
    const version = writeVersion(artifactsDir);
    assert.equal((await call('GET', '/v1/artifacts', { token: null })).status, 401);
    assert.equal((await call('GET', '/v1/artifacts', { token: TOKENS.ingest })).status, 403);
    assert.equal((await call('POST', decisionsPath(version.artifactId), {
      token: TOKENS.ingest,
      body: buildDecision(version.artifactId, { decision: 'approve', bundleZipSha256: version.bundleSha256 }),
    })).status, 403);
    assert.equal((await raw(filePath(version.artifactId, 'index.html'), { token: TOKENS.ingest })).status, 403);
    assert.equal((await raw(bundlePath(version.artifactId), { token: TOKENS.ingest })).status, 403);
  }));

test('AC-003: unknown artifact ids fail closed', () =>
  withApprovalApi(async ({ call }) => {
    const missing = '00000000-0000-4000-8000-000000000000';
    assert.equal((await call('GET', artifactPath(missing))).status, 404);
    assert.equal((await call('GET', decisionsPath(missing))).status, 404);
    assert.equal((await call('POST', decisionsPath(missing), {
      body: buildDecision(missing, { decision: 'approve', bundleZipSha256: 'a'.repeat(64) }),
    })).status, 404);
  }));

// The helper above always supplies a directory; this test exercises the
// fail-closed branch directly with no `artifactsDir` in config.
test('AC-003: no artifact directory answers 503 rather than searching another location', async () => {
  const { createApp } = await import('../../src/server.mjs');
  const { registerG3ApproveRoutes } = await import('../../src/g3-approve/routes.mjs');
  const { testConfig, TOKENS, WORKSPACE } = await import('../helpers.mjs');
  const config = testConfig();
  delete config.artifactsDir;
  const app = createApp(config);
  registerG3ApproveRoutes({ router: app.router, config });
  const address = await app.listen();
  const base = `http://${address.address}:${address.port}`;
  try {
    const response = await fetch(`${base}/v1/artifacts`, {
      headers: { authorization: `Bearer ${TOKENS.admin}` },
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'artifacts_unconfigured');
    assert.ok(WORKSPACE);
  } finally {
    await app.close();
  }
});

// Keep the table's own fixture relationship visible: a version is only
// eligible from `approved` + QA `pass`, never from a QA-failed approved record.
test('AC-003: an approved record whose QA is not a pass is not eligible (fail closed)', () =>
  withApprovalApi(async ({ call, artifactsDir }) => {
    const inconsistent = writeVersion(artifactsDir, { approvalState: 'approved', qaResult: 'fail' });
    const record = await readArtifact(call, inconsistent.artifactId);
    assert.equal(record.status, 200);
    assert.equal(record.body.approval_state, 'approved');
    assert.equal(record.body.outreach_eligible, false);
    assert.equal((await call('GET', artifactPath(inconsistent.artifactId))).body.generation.qa.result, 'fail');
    assert.equal(await eligibleOf(call, inconsistent.artifactId), false);
  }));

// A version is only eligible from `approved` + QA `pass`, never from a
// QA-failed approved record.

test('AC-003: preview file hashes equal the ZIP entry hashes and the manifest', () =>
  withApprovalApi(async ({ call, raw, artifactsDir }) => {
    const version = writeVersion(artifactsDir);
    assert.equal((await approve(call, version.artifactId, version.bundleSha256)).status, 200);
    const artifact = await readArtifact(call, version.artifactId);
    const listed = artifact.body.manifest.files;

    const bundle = await raw(bundlePath(version.artifactId));
    assert.equal(bundle.status, 200);
    assert.equal(sha256Hex(bundle.bytes), version.bundleSha256, 'the served ZIP is the pinned bytes');
    const entries = parseDeterministicZip(bundle.bytes);
    assert.deepEqual(entries.map((entry) => entry.path), listed.map((file) => file.path));

    for (const entry of entries) {
      const manifestFile = listed.find((file) => file.path === entry.path);
      assert.equal(sha256Hex(entry.bytes), manifestFile.sha256, `${entry.path} ZIP == manifest`);
      const preview = await raw(filePath(version.artifactId, entry.path));
      assert.equal(preview.status, 200);
      assert.equal(sha256Hex(preview.bytes), manifestFile.sha256, `${entry.path} preview == manifest`);
      assert.equal(sha256Hex(entry.bytes), sha256Hex(preview.bytes), `${entry.path} ZIP == preview`);
    }
  }));

test('AC-003: substituted ZIP bytes and a corrupt decision log fail closed', () =>
  withApprovalApi(async ({ call, raw, artifactsDir }) => {
    const approved = writeVersion(artifactsDir, { approvalState: 'approved' });
    // The stored ZIP no longer matches its pinned hash: never deliver it.
    fs.writeFileSync(path.join(artifactsDir, WORKSPACE, approved.artifactId, 'bundle.zip'), Buffer.from('substituted zip bytes'));
    const bundle = await raw(bundlePath(approved.artifactId));
    assert.equal(bundle.status, 409);
    assert.equal(JSON.parse(bundle.text).error, 'bundle_mismatch');

    // A hand-written reject record that cannot replay against the stored
    // state is a corrupt log: the version is not eligible despite its
    // `approved` spelling.
    const tampered = writeVersion(artifactsDir, { approvalState: 'approved', ordinal: 2 });
    writeRawDecision(artifactsDir, WORKSPACE, tampered.artifactId, {
      schema_version: 1,
      kind: 'generation-approval-decision',
      workspace_id: WORKSPACE,
      lead_ref: LEAD_REF,
      artifact_id: tampered.artifactId,
      decision: 'reject',
      reviewer: 'Dana H.',
      decided_at: '2026-12-12T16:00:00.000Z',
      reason: 'Tampered log record.',
    });
    const record = await readArtifact(call, tampered.artifactId);
    assert.equal(record.status, 200);
    assert.equal(record.body.outreach_eligible, false, 'a corrupt decision log is not eligible');
    assert.equal((await raw(bundlePath(tampered.artifactId))).status, 409);
  }));

test('AC-003: an unreadable or schema-invalid decision record closes eligibility, preview, ZIP and further decisions', () =>
  withApprovalApi(async ({ call, raw, artifactsDir }) => {
    const bad = [
      ['truncated', '{"schema_version":1,"kind":"generation-appro'],
      ['null record', 'null'],
      ['foreign workspace', '{"schema_version":1,"kind":"generation-approval-decision","workspace_id":"x"}'],
    ];
    for (const [index, [label, contents]] of bad.entries()) {
      const version = writeVersion(artifactsDir, { ordinal: index + 1 });
      assert.equal((await approve(call, version.artifactId, version.bundleSha256)).status, 200);
      const directory = path.join(artifactsDir, '.approval', WORKSPACE, version.artifactId);
      assert.equal(fs.readdirSync(directory).length, 1, 'the append leaves no temp file behind');
      fs.writeFileSync(path.join(directory, '000002-00000000-0000-4000-8000-000000000000.json'), contents);

      assert.equal(await eligibleOf(call, version.artifactId), false, label);
      assert.equal((await raw(bundlePath(version.artifactId))).status, 409, label);
      assert.equal((await raw(filePath(version.artifactId, 'index.html'))).status, 409, label);
      const refused = await decide(call, version.artifactId, buildDecision(version.artifactId, { decision: 'revoke', reason: 'Retry.' }));
      assert.equal(refused.status, 409, label);
      assert.equal(refused.body.error, 'decision_log_invalid', label);
      assert.equal(fs.readdirSync(directory).length, 2, `${label}: a refusal appends nothing`);
    }
  }));
