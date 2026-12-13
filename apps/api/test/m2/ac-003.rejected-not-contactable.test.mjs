// AC-003 acceptance tests — rejected output cannot be contacted.
//
// Acceptance line (milestone M2): "rejected output cannot be contacted".
// Proven through the M2 entry points only: generation, the G3 decision, the
// artifact read (with its derived `outreach_eligible`), the operator preview
// file route and the bundle ZIP. A version a human rejected has no state a
// preview, delivery or outreach flow may resolve to (GENERATION-APPROVAL.md
// §4), and the retry cap and budget (§5) bind every way a new attempt can
// start — a direct generation as well as a regenerate decision.
//
// The M2 tests depend on no M3 route except the one outreach probe at the end:
// a separate, enabled test that walks the real lead gates to the mounted
// POST /v1/outreach/drafts and uses the M3 suite's frozen request and record
// shapes.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS, withApi } from '../helpers.mjs';
import {
  BUDGET_MICRO_USD_PER_LEAD,
  MAX_ATTEMPTS_PER_LEAD,
} from '../../../../src/approval/approval-rules.mjs';
import { checkOutreachDraftRecord, prepareOutreachDraft } from '../../../../src/outreach/outreach-rules.mjs';
import {
  ROUTES,
  SEED_ITEM,
  buildBrief,
  buildBriefFromIntake,
  buildDecision,
  createStubCopyAdapter,
  createTempDir,
  removeTempDir,
  seedIngestionBody,
  withOutboundGuard,
} from '../../../../tests/helpers/m2-fixture.mjs';
import {
  OUTREACH_DRAFTS_PATH,
  SENDER,
  buildOutreachDraftBody,
  buildOutreachRuleRequest,
} from '../../../../tests/helpers/m3-fixture.mjs';
import { M3_API_CONFIG, approveDraft, secondLeadItem } from '../m3/m3-api.mjs';

const listOf = (body) => body.artifacts ?? body.results ?? body.rows ?? [];

// The isolated browser worker is the QA stream's; without a verdict every
// version is stored `qa_failed` and nothing could be approved.
const qaWorker = async () => [
  { id: 'responsiveness', result: 'pass' },
  { id: 'screenshot_quality', result: 'pass' },
];

// The shipped server registers the M2 generation and G3 routes. The QA
// worker is the QA stream's; this suite supplies the same explicit verdict
// stub the other M2 acceptance suites use through `config.qaWorker`.
const withApprovalApi = (run, overrides = {}) => {
  const artifactsDir = createTempDir('m2-ac-003-');
  return withApi(run, { artifactsDir, qaWorker, copyAdapter: null, ...overrides })
    .finally(() => removeTempDir(artifactsDir));
};

async function ingest(call, item) {
  const response = await call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body: { schema_version: 1, items: [item] } });
  assert.equal(response.status, 200, `seeding the fixture lead failed: ${JSON.stringify(response.body)}`);
  const leadId = response.body.results?.[0]?.lead_id ?? buildBriefFromIntake(item.intake).lead_ref;
  return leadId;
}

async function transition(call, leadId, toState) {
  return call('POST', '/v1/lead/transitions', {
    token: TOKENS.admin,
    body: { lead_id: leadId, to_state: toState, reason: `Fixture step to ${toState} for the M2 approval trail.` },
  });
}

async function seedLead(call) {
  const leadId = await ingest(call, seedIngestionBody().items[0]);
  const qualified = await transition(call, leadId, 'review');
  assert.equal(qualified.status, 200, `qualifying the fixture lead failed: ${JSON.stringify(qualified.body)}`);
  return { leadId };
}

async function generateForLead(call, { templateId = 'landscaping', attempt = 1, intake = SEED_ITEM.intake } = {}) {
  const brief = buildBriefFromIntake(intake, templateId);
  // A different but still valid operator copy per attempt keeps the bytes
  // distinct while the lead_ref (and therefore the lineage) stays the same.
  brief.copy = {
    headline: `Verified local service in ${brief.facts.city} (attempt ${attempt})`,
    about: `${brief.facts.business_name} is a fictional fixture business used to rehearse the M2 approval trail; no customer is contacted.`,
  };
  brief.copy_source = 'operator';
  return call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
}

async function generateOk(call, options) {
  const response = await generateForLead(call, options);
  assert.equal(response.status, 200, `generation failed: ${JSON.stringify(response.body)}`);
  return response.body;
}

async function readArtifact(call, artifactId, token = TOKENS.admin) {
  return call('GET', ROUTES.artifact(artifactId), { token });
}

async function artifactHash(call, artifactId, token = TOKENS.admin) {
  const artifact = await readArtifact(call, artifactId, token);
  return artifact.body.bundle_zip_sha256 ?? artifact.body.generation?.bundle_zip_sha256;
}

const eligibleOf = async (call, artifactId) => (await readArtifact(call, artifactId)).body.outreach_eligible;

async function artifactCount(call, token = TOKENS.admin) {
  const response = await call('GET', ROUTES.artifacts, { token });
  assert.equal(response.status, 200);
  return listOf(response.body).length;
}

async function decide(call, artifactId, decision, token = TOKENS.admin) {
  return call('POST', ROUTES.artifactDecisions(artifactId), { token, body: decision });
}

async function approve(call, artifactId) {
  const response = await decide(call, artifactId, buildDecision({
    artifactId,
    decision: 'approve',
    bundleZipSha256: await artifactHash(call, artifactId),
  }));
  assert.equal(response.status, 200, `approval failed: ${JSON.stringify(response.body)}`);
}

async function rawStatus(base, pathname, token = TOKENS.admin) {
  const response = await fetch(`${base}${pathname}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  await response.arrayBuffer();
  return response.status;
}

async function decisionsFor(call, artifactId, token = TOKENS.admin) {
  const response = await call('GET', ROUTES.artifactDecisions(artifactId), { token });
  if (response.status !== 200) return [];
  return response.body.decisions ?? response.body.results ?? response.body.rows ?? [];
}

test('AC-003: a rejected version refuses approval, preview, ZIP and eligibility',() => withApprovalApi(async ({ call, base }) => {
  await seedLead(call);
  const first = await generateOk(call, { attempt: 1 });
  const second = await generateOk(call, { attempt: 2 });
  assert.notEqual(first.artifact_id, second.artifact_id);
  await approve(call, first.artifact_id);

  // The rejection and every read after it reach no outbound transport.
  const guarded = await withOutboundGuard({ allow: [base] }, async () => {
    const rejected = await decide(call, second.artifact_id, buildDecision({
      artifactId: second.artifact_id,
      decision: 'reject',
      reason: 'Wrong city in the footer contact block.',
    }));
    assert.equal(rejected.status, 200);
    const record = (await readArtifact(call, second.artifact_id)).body;
    assert.equal(record.approval_state, 'rejected');
    assert.equal(record.outreach_eligible, false, 'rejected output is never outreach-eligible');

    // The closed version cannot be reopened, and no byte of it may be served.
    const reopen = await decide(call, second.artifact_id, buildDecision({
      artifactId: second.artifact_id,
      decision: 'approve',
      bundleZipSha256: await artifactHash(call, second.artifact_id),
    }));
    assert.equal(reopen.status, 409);
    assert.equal(reopen.body.error, 'already_decided');
    assert.equal(await eligibleOf(call, second.artifact_id), false, 'a refused reopen changes nothing');
    assert.equal(await rawStatus(base, ROUTES.artifactFile(second.artifact_id, 'index.html')), 409);
    assert.equal(await rawStatus(base, ROUTES.artifactBundle(second.artifact_id)), 409);
  });
  assert.deepEqual(guarded.attempts, [], 'a rejection contacts nobody');

  // The approved sibling is untouched: the only eligible version of the lead.
  assert.equal(await eligibleOf(call, first.artifact_id), true);
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(first.artifact_id)), 200);
}));

test('AC-003: a stale or replaced approval never authorizes the old bytes',() => withApprovalApi(async ({ call, base }) => {
  await seedLead(call);
  const first = await generateOk(call, { attempt: 1 });
  const second = await generateOk(call, { attempt: 2 });
  const firstHash = await artifactHash(call, first.artifact_id);
  const secondHash = await artifactHash(call, second.artifact_id);
  assert.notEqual(firstHash, secondHash, 'the two attempts are different bytes');

  await approve(call, first.artifact_id);

  // Stale evidence: the old hash cannot approve the new bytes.
  const stale = await decide(call, second.artifact_id, buildDecision({
    artifactId: second.artifact_id,
    decision: 'approve',
    bundleZipSha256: firstHash,
  }));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, 'hash_mismatch');
  assert.equal((await readArtifact(call, second.artifact_id)).body.approval_state, 'draft');
  assert.equal(await eligibleOf(call, second.artifact_id), false);

  // The new bytes approve with their own pin, then replace the old approval.
  assert.equal((await decide(call, second.artifact_id, buildDecision({
    artifactId: second.artifact_id,
    decision: 'approve',
    bundleZipSha256: secondHash,
  }))).status, 200);
  assert.equal((await decide(call, first.artifact_id, buildDecision({
    artifactId: first.artifact_id,
    decision: 'revoke',
    reason: 'Superseded by the newer approved version.',
  }))).status, 200);

  assert.equal(await eligibleOf(call, first.artifact_id), false, 'a revoked approval is no longer eligible');
  assert.equal(await rawStatus(base, ROUTES.artifactFile(first.artifact_id, 'index.html')), 409);
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(first.artifact_id)), 409);
  assert.equal(await eligibleOf(call, second.artifact_id), true, 'only the newest approved version may be contacted');
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(second.artifact_id)), 200);
}));

test('AC-003: cross-tenant identifiers cannot decide, serve or list another workspace',() => withApprovalApi(async ({ call, base }) => {
  await seedLead(call);
  const generated = await generateOk(call, { attempt: 1 });
  await approve(call, generated.artifact_id);

  assert.equal((await readArtifact(call, generated.artifact_id, TOKENS.otherAdmin)).status, 404);
  assert.equal((await decide(call, generated.artifact_id, buildDecision({
    artifactId: generated.artifact_id,
    decision: 'revoke',
    reason: 'Cross-tenant attempt.',
  }), TOKENS.otherAdmin)).status, 404);
  assert.equal(await rawStatus(base, ROUTES.artifactFile(generated.artifact_id, 'index.html'), TOKENS.otherAdmin), 404);
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(generated.artifact_id), TOKENS.otherAdmin), 404);
  assert.equal(await artifactCount(call, TOKENS.otherAdmin), 0, 'workspace B lists nothing of A');

  // The owning workspace still sees the approved version untouched.
  assert.equal((await readArtifact(call, generated.artifact_id)).body.approval_state, 'approved');
  assert.equal((await decisionsFor(call, generated.artifact_id)).length, 1, 'the refused revoke left no record');
  assert.equal(await eligibleOf(call, generated.artifact_id), true);
}));

test('AC-003: duplicate and concurrent decisions produce one durable record',() => withApprovalApi(async ({ call, base }) => {
  await seedLead(call);
  const generated = await generateOk(call, { attempt: 1 });

  const reject = () => decide(call, generated.artifact_id, buildDecision({
    artifactId: generated.artifact_id,
    decision: 'reject',
    reason: 'Duplicate delivery check.',
  }));
  const results = await Promise.all([reject(), reject()]);
  assert.equal(results.filter((result) => result.status === 200).length, 1, 'exactly one decision wins');
  assert.equal(results.filter((result) => result.status === 409 && result.body.error === 'already_decided').length, 1);
  assert.equal((await readArtifact(call, generated.artifact_id)).body.approval_state, 'rejected');
  assert.equal((await decisionsFor(call, generated.artifact_id)).length, 1, 'the duplicate leaves one decision record');
  assert.equal(await eligibleOf(call, generated.artifact_id), false);
  assert.equal(await rawStatus(base, ROUTES.artifactFile(generated.artifact_id, 'index.html')), 409);
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(generated.artifact_id)), 409);
}));

test('AC-003: the five-attempt cap refuses a direct sixth generation and a regenerate decision, writing no version',() => withApprovalApi(async ({ call, base }) => {
  await seedLead(call);
  assert.equal(MAX_ATTEMPTS_PER_LEAD, 5, 'the frozen cap this test asserts');
  const attempts = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_LEAD; attempt += 1) {
    attempts.push(await generateOk(call, { attempt }));
  }
  const beforeCount = await artifactCount(call);

  // The direct route: a sixth generation for the same lineage is refused.
  const sixth = await generateForLead(call, { attempt: 6 });
  assert.equal(sixth.status, 409, `a sixth attempt must be refused, got ${sixth.status}`);
  assert.equal(sixth.body.error, 'cap_exhausted');
  assert.equal(sixth.body.artifact_id, undefined);
  assert.equal(await artifactCount(call), beforeCount, 'a refused generation writes no version');

  // The decision route refuses the same way.
  const last = attempts.at(-1).artifact_id;
  const refused = await decide(call, last, buildDecision({
    artifactId: last,
    decision: 'regenerate',
    reason: 'One more try past the cap.',
  }));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'cap_exhausted');
  assert.equal(await artifactCount(call), beforeCount, 'a refused regeneration creates no new version');
  assert.equal((await readArtifact(call, last)).body.approval_state, 'draft', 'a refusal changes no state');
  assert.equal(await eligibleOf(call, last), false, 'a cap-exhausted draft is not outreach-eligible');
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(last)), 409);

  // The cap is per lineage: another lead in the same workspace still generates.
  const other = secondLeadItem();
  await ingest(call, other);
  assert.equal((await generateForLead(call, { intake: other.intake })).status, 200);
}));

test('AC-003: the $5.00 lineage budget refuses a direct generation and a regenerate decision before the model is called',async () => {
  assert.equal(BUDGET_MICRO_USD_PER_LEAD, 5_000_000, 'the frozen budget this test asserts');
  // $2.50 per attempt: two attempts spend exactly $5.00 (spent >= budget), well under the cap.
  const adapter = createStubCopyAdapter({ costUsd: 2.5 });
  await withApprovalApi(async ({ call, base }) => {
    await seedLead(call);
    const brief = buildBrief('landscaping', {
      facts: { business_name: SEED_ITEM.intake.business_name, city: SEED_ITEM.intake.city },
      copy: null, // no brief copy, so the configured adapter is the copy source
    });
    const generate = () => call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });

    const guarded = await withOutboundGuard({ allow: [base] }, async () => {
      const ids = [];
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const response = await generate();
        assert.equal(response.status, 200, `attempt ${attempt}: ${JSON.stringify(response.body)}`);
        const record = (await readArtifact(call, response.body.artifact_id)).body;
        assert.equal(record.generation?.cost_micro_usd, 2_500_000, 'the adapter cost is recorded per attempt');
        ids.push(response.body.artifact_id);
      }
      assert.equal(adapter.calls, 2);
      const beforeCount = await artifactCount(call);

      const third = await generate();
      assert.equal(third.status, 409, `a generation past the budget must be refused, got ${third.status}`);
      assert.equal(third.body.error, 'budget_exhausted');
      assert.equal(third.body.artifact_id, undefined);

      const regenerate = await decide(call, ids[1], buildDecision({
        artifactId: ids[1],
        decision: 'regenerate',
        reason: 'One more try past the budget.',
      }));
      assert.equal(regenerate.status, 409);
      assert.equal(regenerate.body.error, 'budget_exhausted');

      assert.equal(adapter.calls, 2, 'a refused attempt never reaches the paid model');
      assert.equal(await artifactCount(call), beforeCount, 'a refused attempt writes no version');
      assert.equal((await readArtifact(call, ids[1])).body.approval_state, 'draft', 'a refusal changes no state');
    });
    assert.deepEqual(guarded.attempts, [], 'no default model provider is reached when an adapter is configured');
  }, { copyAdapter: adapter });
});

// Live today: the outreach probe below speaks the frozen outreach shapes, so
// its expectations are checked against the exported rules now, not later.
test('AC-003: the outreach probe uses the frozen request and record shapes', () => {
  const body = buildOutreachDraftBody({ leadId: 'mi:demo lawn care:caledonia' });
  assert.ok(!('artifact_id' in body), 'the HTTP body names the lead and the draft content only');
  const prepared = prepareOutreachDraft(buildOutreachRuleRequest());
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(checkOutreachDraftRecord(prepared.draft).ok, true);
  assert.equal(
    checkOutreachDraftRecord({ ...prepared.draft, artifact_id: 'b7f3a2c1-4d5e-4f60-8a9b-0c1d2e3f4a5b' }).refusal,
    'draft_record_overprivileged',
    'a draft record never carries an artifact id, so the probe must not expect one',
  );
});

test('AC-003: a lead whose only version was rejected cannot reach an outreach draft; an approved one can', () => withApprovalApi(async ({ call, base }) => {
  // Lead A: its only version is approved. Lead B: its only version is rejected.
  const { leadId: approvedLead } = await seedLead(call);
  const rejectedItem = secondLeadItem();
  const rejectedLead = await ingest(call, rejectedItem);
  assert.equal((await transition(call, rejectedLead, 'review')).status, 200);

  const good = await generateOk(call, { attempt: 1 });
  await approve(call, good.artifact_id);
  const bad = await generateOk(call, { attempt: 1, intake: rejectedItem.intake });
  assert.equal((await decide(call, bad.artifact_id, buildDecision({
    artifactId: bad.artifact_id,
    decision: 'reject',
    reason: 'Invented service area in the hero copy.',
  }))).status, 200);

  const rejectedName = rejectedItem.intake.business_name;
  const rejectedBody = buildOutreachDraftBody({
    leadId: rejectedLead,
    draftId: 'draft_m2_acceptance_rejected',
    subject: `A website concept for ${rejectedName}`,
    body: `Hello ${rejectedName}, a concept preview is ready. Reply unsubscribe to stop follow-up. ${SENDER.business_name}, ${SENDER.postal_address}`,
  });

  const guarded = await withOutboundGuard({ allow: [base] }, async () => {
    // The rejected lead walks the real gates as far as they let it (a gate may
    // refuse it first); wherever it stops, preparation must refuse.
    for (const toState of ['site_approved', 'outreach_ready']) {
      if ((await transition(call, rejectedLead, toState)).status !== 200) break;
    }
    const prepared = await call('POST', OUTREACH_DRAFTS_PATH, { token: TOKENS.admin, body: rejectedBody });
    assert.ok([409, 422].includes(prepared.status), `rejected output must not be drafted, got ${prepared.status}`);
    assert.equal(prepared.body.draft_id, undefined);
    assert.equal(prepared.body.draft, undefined);
    const stored = await call('GET', `${OUTREACH_DRAFTS_PATH}?lead_id=${encodeURIComponent(rejectedLead)}`, { token: TOKENS.admin });
    assert.equal(stored.status, 200);
    assert.deepEqual(stored.body.drafts ?? listOf(stored.body), [], 'no draft is stored for the rejected lead');

    // Control: the same-shaped request for the approved lead walks every gate and prepares.
    for (const toState of ['site_approved', 'outreach_ready']) {
      const step = await transition(call, approvedLead, toState);
      assert.equal(step.status, 200, `${toState}: ${JSON.stringify(step.body)}`);
    }
    const ok = await call('POST', OUTREACH_DRAFTS_PATH, { token: TOKENS.admin, body: buildOutreachDraftBody({ leadId: approvedLead }) });
    assert.equal(ok.status, 200, `the approved lead must stay contactable: ${JSON.stringify(ok.body)}`);
    assert.equal(checkOutreachDraftRecord(ok.body.draft ?? ok.body).ok, true, 'the record passes the frozen allowlist');
  });
  assert.deepEqual(guarded.attempts, [], 'preparation never reaches an outbound transport');
}, M3_API_CONFIG));

// G4 re-reads G3: a draft prepared while its version was approved cannot be
// approved for sending once that version is revoked. The refusal stores no
// approved snapshot and reaches no outbound transport.
test('AC-003: a version revoked after preparation closes G4; no approved snapshot is stored', () => withApprovalApi(async ({ call, base }) => {
  const { leadId } = await seedLead(call);
  const good = await generateOk(call, { attempt: 1 });
  await approve(call, good.artifact_id);
  for (const toState of ['site_approved', 'outreach_ready']) {
    const step = await transition(call, leadId, toState);
    assert.equal(step.status, 200, `${toState}: ${JSON.stringify(step.body)}`);
  }

  const guarded = await withOutboundGuard({ allow: [base] }, async () => {
    const prepared = await call('POST', OUTREACH_DRAFTS_PATH, { token: TOKENS.admin, body: buildOutreachDraftBody({ leadId }) });
    assert.equal(prepared.status, 200, `the approved lead prepares: ${JSON.stringify(prepared.body)}`);
    const draftId = (prepared.body.draft ?? prepared.body).draft_id;

    const revoked = await decide(call, good.artifact_id, buildDecision({
      artifactId: good.artifact_id,
      decision: 'revoke',
      reason: 'Owner asked us to pull the concept.',
    }));
    assert.equal(revoked.status, 200, `revoke: ${JSON.stringify(revoked.body)}`);
    assert.equal(await eligibleOf(call, good.artifact_id), false, 'a revoked version is not outreach-eligible');

    const g4 = await approveDraft(call, draftId);
    assert.ok([409, 422].includes(g4.status), `G4 must refuse revoked output, got ${g4.status}`);
    assert.equal(g4.body.draft, undefined);
    assert.equal(g4.body.reason, 'no_outreach_eligible_artifact', JSON.stringify(g4.body));

    const stored = await call('GET', `${OUTREACH_DRAFTS_PATH}?lead_id=${encodeURIComponent(leadId)}`, { token: TOKENS.admin });
    assert.equal(stored.status, 200);
    const drafts = stored.body.drafts ?? listOf(stored.body);
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].status, 'prepared', 'the refused G4 wrote no approved snapshot');
    assert.ok(!('approved_at' in drafts[0]) && !('approved_by' in drafts[0]));
    const g4Again = await approveDraft(call, draftId);
    assert.equal(g4Again.body.reason, 'no_outreach_eligible_artifact', 'G4 keeps refusing on every retry');

    // With the live draft superseded (so the one-draft guard is out of the
    // way), a fresh preparation for the same lead refuses on G3 too.
    const superseded = await call('POST', `${OUTREACH_DRAFTS_PATH}/${encodeURIComponent(draftId)}/supersede`, { token: TOKENS.admin, body: {} });
    assert.equal(superseded.status, 200, `supersede: ${JSON.stringify(superseded.body)}`);
    const again = await call('POST', OUTREACH_DRAFTS_PATH, {
      token: TOKENS.admin,
      body: buildOutreachDraftBody({ leadId, draftId: 'draft_m2_acceptance_after_revoke' }),
    });
    assert.ok([409, 422].includes(again.status), `revoked output must not be drafted, got ${again.status}`);
    assert.equal(again.body.reason, 'no_outreach_eligible_artifact', JSON.stringify(again.body));
  });
  assert.deepEqual(guarded.attempts, [], 'neither preparation nor G4 reaches an outbound transport');
}, M3_API_CONFIG));
