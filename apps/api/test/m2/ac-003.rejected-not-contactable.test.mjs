// AC-003 acceptance tests — rejected output cannot be contacted.
//
// Acceptance line (milestone M2): "rejected output cannot be contacted".
// Proven through the authenticated generation, G3 decision, preview-file,
// bundle ZIP and outreach-preparation entry points. A version a human
// rejected has no state a preview or outreach flow may resolve to; the
// outreach route must refuse before it reaches any provider, and the
// outbound-call guard records every attempt so a refusal cannot hide a send.
//
// The tests are written ahead of the M2 approval and M3 outreach streams, so
// each one lands with a skip option naming those streams. Enable by removing
// the option when the routes exist. The generation approval contract's
// decision table and eligibility derivation are not adjustable here.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FIXTURE, TOKENS, withApi } from '../helpers.mjs';
import {
  ROUTES,
  SEED_ITEM,
  buildBriefFromIntake,
  buildDecision,
  buildOutreachRequest,
  createTempDir,
  removeTempDir,
  seedIngestionBody,
  withOutboundGuard,
} from '../../../../tests/helpers/m2-fixture.mjs';

const SKIP_APPROVAL =
  'AC-003 awaits the M2 approval stream and the M3 outreach-preparation stream: the decision, eligibility and outreach routes are not implemented yet. '
  + 'Enable by removing this skip option when a rejected version refuses both preview and outreach.';

const seedItem = FIXTURE.cases.find((candidate) => candidate.name === 'create_eligible_from_intake').request.items[0] ?? SEED_ITEM;

const withApprovalApi = (run) => {
  const artifactsDir = createTempDir('m2-ac-003-');
  return withApi(run, { artifactsDir }).finally(() => removeTempDir(artifactsDir));
};

async function seedLead(call) {
  const response = await call('POST', '/v1/ingest/leads', { token: TOKENS.ingest, body: seedIngestionBody() });
  assert.equal(response.status, 200, `seeding the fixture lead failed: ${JSON.stringify(response.body)}`);
  const result = response.body.results?.[0];
  const leadId = result?.lead_id ?? buildBriefFromIntake(seedItem.intake).lead_ref;
  const qualified = await call('POST', '/v1/lead/transitions', {
    token: TOKENS.admin,
    body: {
      lead_id: leadId,
      to_state: 'review',
      reason: 'Fixture qualification recorded for the M2 approval trail.',
    },
  });
  assert.equal(qualified.status, 200, `qualifying the fixture lead failed: ${JSON.stringify(qualified.body)}`);
  return { leadId, result };
}

async function generateForLead(call, { templateId = 'landscaping', attempt = 1 } = {}) {
  const brief = buildBriefFromIntake(seedItem.intake, templateId);
  // A different but still valid operator copy per attempt keeps the bytes
  // distinct while the lead_ref (and therefore the lineage) stays the same.
  brief.copy = {
    headline: `Verified local service in ${brief.facts.city} (attempt ${attempt})`,
    about: `${brief.facts.business_name} is a fictional fixture business used to rehearse the M2 approval trail; no customer is contacted.`,
  };
  brief.copy_source = 'operator';
  const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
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

async function decide(call, artifactId, decision, token = TOKENS.admin) {
  return call('POST', ROUTES.artifactDecisions(artifactId), { token, body: decision });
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

test('AC-003: a rejected version refuses approval, preview, ZIP and outreach preparation', { skip: SKIP_APPROVAL }, () => withApprovalApi(async ({ call, base }) => {
  const { leadId } = await seedLead(call);
  const first = await generateForLead(call, { attempt: 1 });
  const second = await generateForLead(call, { attempt: 2 });
  assert.notEqual(first.artifact_id, second.artifact_id);

  const firstHash = await artifactHash(call, first.artifact_id);
  assert.equal((await decide(call, first.artifact_id, buildDecision({
    artifactId: first.artifact_id,
    decision: 'approve',
    bundleZipSha256: firstHash,
  }))).status, 200);

  const rejected = await decide(call, second.artifact_id, buildDecision({
    artifactId: second.artifact_id,
    decision: 'reject',
    reason: 'Wrong city in the footer contact block.',
  }));
  assert.equal(rejected.status, 200);
  assert.equal((await readArtifact(call, second.artifact_id)).body.approval_state, 'rejected');

  // The closed version cannot be reopened, and no byte of it may be served.
  const reopen = await decide(call, second.artifact_id, buildDecision({
    artifactId: second.artifact_id,
    decision: 'approve',
    bundleZipSha256: await artifactHash(call, second.artifact_id),
  }));
  assert.equal(reopen.status, 409);
  assert.equal(reopen.body.error, 'already_decided');
  assert.equal(await rawStatus(base, ROUTES.artifactFile(second.artifact_id, 'index.html')), 409);
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(second.artifact_id)), 409);

  // Outreach preparation for the rejected artifact fails closed before any
  // provider call. The first (approved) version is the only eligible one.
  const guarded = await withOutboundGuard({ allow: [base] }, async () => {
    const refused = await call('POST', ROUTES.outreach, {
      token: TOKENS.admin,
      body: buildOutreachRequest({ leadRef: leadId, artifactId: second.artifact_id }),
    });
    assert.ok([409, 422].includes(refused.status), `expected a refusal, got ${refused.status}`);
    assert.ok(['version_not_eligible', 'rejected_not_eligible', 'no_eligible_version'].includes(refused.body.error), JSON.stringify(refused.body));
    assert.equal(refused.body.draft_id, undefined);
    assert.equal(refused.body.draft, undefined);

    const eligible = await call('POST', ROUTES.outreach, {
      token: TOKENS.admin,
      body: buildOutreachRequest({ leadRef: leadId, artifactId: first.artifact_id }),
    });
    assert.equal(eligible.status, 200, `the approved version must remain contactable: ${JSON.stringify(eligible.body)}`);
    const draft = eligible.body.draft ?? eligible.body;
    assert.equal(draft.artifact_id, first.artifact_id, 'outreach resolves the approved bytes, never the rejected ones');
    assert.notEqual(draft.artifact_id, second.artifact_id);
    return { draft };
  });
  assert.deepEqual(guarded.attempts, [], 'a refused contact attempt reaches no outbound transport');
}));

test('AC-003: a stale or replaced approval never authorizes the old bytes', { skip: SKIP_APPROVAL }, () => withApprovalApi(async ({ call, base }) => {
  const { leadId } = await seedLead(call);
  const first = await generateForLead(call, { attempt: 1 });
  const second = await generateForLead(call, { attempt: 2 });
  const firstHash = await artifactHash(call, first.artifact_id);
  const secondHash = await artifactHash(call, second.artifact_id);

  assert.equal((await decide(call, first.artifact_id, buildDecision({
    artifactId: first.artifact_id,
    decision: 'approve',
    bundleZipSha256: firstHash,
  }))).status, 200);

  // Stale evidence: the old hash cannot approve the new bytes.
  const stale = await decide(call, second.artifact_id, buildDecision({
    artifactId: second.artifact_id,
    decision: 'approve',
    bundleZipSha256: firstHash,
  }));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, 'hash_mismatch');
  assert.equal((await readArtifact(call, second.artifact_id)).body.approval_state, 'draft');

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

  assert.equal(await rawStatus(base, ROUTES.artifactFile(first.artifact_id, 'index.html')), 409);
  assert.equal(await rawStatus(base, ROUTES.artifactFile(second.artifact_id, 'index.html')), 200);

  const outreach = await call('POST', ROUTES.outreach, {
    token: TOKENS.admin,
    body: buildOutreachRequest({ leadRef: leadId }),
  });
  assert.equal(outreach.status, 200, JSON.stringify(outreach.body));
  const draft = outreach.body.draft ?? outreach.body;
  assert.equal(draft.artifact_id, second.artifact_id, 'only the newest approved version may be contacted');
}));

test('AC-003: cross-tenant identifiers cannot decide, serve or contact another workspace', { skip: SKIP_APPROVAL }, () => withApprovalApi(async ({ call, base }) => {
  const { leadId } = await seedLead(call);
  const generated = await generateForLead(call, { attempt: 1 });
  const hash = await artifactHash(call, generated.artifact_id);
  assert.equal((await decide(call, generated.artifact_id, buildDecision({
    artifactId: generated.artifact_id,
    decision: 'approve',
    bundleZipSha256: hash,
  }))).status, 200);

  assert.equal((await readArtifact(call, generated.artifact_id, TOKENS.otherAdmin)).status, 404);
  assert.equal((await decide(call, generated.artifact_id, buildDecision({
    artifactId: generated.artifact_id,
    decision: 'revoke',
    reason: 'Cross-tenant attempt.',
  }), TOKENS.otherAdmin)).status, 404);
  assert.equal(await rawStatus(base, ROUTES.artifactFile(generated.artifact_id, 'index.html'), TOKENS.otherAdmin), 404);
  assert.equal(await rawStatus(base, ROUTES.artifactBundle(generated.artifact_id), TOKENS.otherAdmin), 404);

  const cross = await call('POST', ROUTES.outreach, {
    token: TOKENS.otherAdmin,
    body: buildOutreachRequest({ leadRef: leadId, artifactId: generated.artifact_id }),
  });
  assert.ok([403, 404, 409, 422].includes(cross.status), `cross-tenant outreach must fail closed, got ${cross.status}`);
  assert.equal(cross.body.draft_id, undefined);
  assert.equal(cross.body.draft, undefined);

  // The owning workspace still sees the approved version untouched.
  assert.equal((await readArtifact(call, generated.artifact_id)).body.approval_state, 'approved');
  assert.equal(await rawStatus(base, ROUTES.artifactFile(generated.artifact_id, 'index.html')), 200);
}));

test('AC-003: duplicate and concurrent decisions produce one durable record', { skip: SKIP_APPROVAL }, () => withApprovalApi(async ({ call, base }) => {
  const { leadId } = await seedLead(call);
  const generated = await generateForLead(call, { attempt: 1 });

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
  assert.equal(await rawStatus(base, ROUTES.artifactFile(generated.artifact_id, 'index.html')), 409);

  const outreach = await call('POST', ROUTES.outreach, {
    token: TOKENS.admin,
    body: buildOutreachRequest({ leadRef: leadId, artifactId: generated.artifact_id }),
  });
  assert.ok([409, 422].includes(outreach.status));
  assert.equal(outreach.body.draft_id, undefined);
}));

test('AC-003: regeneration is refused at the five-attempt cap without creating or contacting a version', { skip: SKIP_APPROVAL }, () => withApprovalApi(async ({ call, base }) => {
  await seedLead(call);
  const attempts = [];
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    attempts.push(await generateForLead(call, { attempt }));
  }

  const before = await call('GET', ROUTES.artifacts, { token: TOKENS.admin });
  const listOf = (body) => body.artifacts ?? body.results ?? body.rows ?? [];
  const beforeCount = listOf(before.body).length;

  const refused = await decide(call, attempts.at(-1).artifact_id, buildDecision({
    artifactId: attempts.at(-1).artifact_id,
    decision: 'regenerate',
    reason: 'One more try past the cap.',
  }));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'cap_exhausted');

  const after = await call('GET', ROUTES.artifacts, { token: TOKENS.admin });
  assert.equal(listOf(after.body).length, beforeCount, 'a refused regeneration creates no new version');
  assert.equal((await readArtifact(call, attempts.at(-1).artifact_id)).body.approval_state, 'draft', 'a refusal changes no state');

  // A cap-exhausted draft is not outreach-eligible.
  assert.equal(await rawStatus(base, ROUTES.artifactFile(attempts.at(-1).artifact_id, 'index.html')), 409);
}));
