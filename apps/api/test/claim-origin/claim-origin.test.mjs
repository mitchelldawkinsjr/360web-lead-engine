// Claim invites and the claim origin's server-to-server edge.
//
// Contract: docs/architecture/CLAIM-ORIGIN.md, over
// docs/contracts/OWNER-VERIFICATION-AND-CLAIM-BINDING.md §3–§4 and
// docs/contracts/ORIGIN-SEPARATION-AND-PREVIEW-TOKENS.md §1, §5–§6.
//
// The store is the live SQLite file and the artifact is the frozen fictional
// claim-bundle fixture. No real lead, contact, credential or price is used.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { seedArtifact, seedLead, withM4Api } from '../m4/m4-api.mjs';
import { testConfig, TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';
import { buildLeadItem } from '../../../../tests/helpers/m4-fixture.mjs';

const CLAIM_TOKEN = 'test-claim-origin-token';
const OTHER_CLAIM_TOKEN = 'test-other-claim-origin-token';
const ORIGIN = 'https://claim.fixture.invalid';
const sha = (value) => createHash('sha256').update(value).digest('hex');

const TOKENS_WITH_CLAIM = [
  ...testConfig().tokens,
  { sha256: sha(CLAIM_TOKEN), scope: 'claim', actor: 'service:claim-origin', workspace_id: WORKSPACE },
  { sha256: sha(OTHER_CLAIM_TOKEN), scope: 'claim', actor: 'service:claim-origin', workspace_id: OTHER_WORKSPACE },
];

const BASE_CONFIG = {
  tokens: TOKENS_WITH_CLAIM,
  claimOrigin: ORIGIN,
  claimInviteEligibility: () => true,
};

const PATHS = {
  invites: '/v1/claims/invites',
  resolve: '/v1/claim-origin/entries/resolve',
  complete: '/v1/claim-origin/entries/complete',
  cta: '/v1/claim-origin/cta',
  tierChoice: '/v1/claim-origin/tier-choice',
  assistance: '/v1/claim-origin/assistance',
};

async function seedWorld({ call, artifactsDir }) {
  const artifact = seedArtifact(artifactsDir);
  const leadRef = await seedLead(call, buildLeadItem());
  return { artifact, leadRef };
}

async function invite(call, world) {
  const response = await call('POST', PATHS.invites, {
    token: TOKENS.admin,
    body: { invite: { lead_ref: world.leadRef, artifact_id: world.artifact.artifactId } },
  });
  assert.equal(response.status, 201, `invite prepared: ${JSON.stringify(response.body)}`);
  const message = response.body.prepared_message;
  const link = new RegExp(`${ORIGIN.replace(/\./g, '\\.')}/c/(cle_[A-Za-z0-9_-]{43})`).exec(message.body);
  const code = /enter (\d{6})/.exec(message.body);
  assert.ok(link, 'the prepared email carries the claim link on the claim origin');
  assert.ok(code, 'the prepared email carries the single-use code');
  return { response, token: link[1], code: code[1] };
}

async function signIn(call, world) {
  const issued = await invite(call, world);
  const done = await call('POST', PATHS.complete, {
    token: CLAIM_TOKEN,
    body: { entry_token: issued.token, code: issued.code },
  });
  assert.equal(done.status, 200, `entry completed: ${JSON.stringify(done.body)}`);
  return { ...issued, grant: done.body.grant };
}

test('an invite is a prepared email with the claim link and code, and nothing is sent', () =>
  withM4Api(async ({ call, artifactsDir, db }) => {
    const world = await seedWorld({ call, artifactsDir });
    const { response, token, code } = await invite(call, world);
    const message = response.body.prepared_message;
    assert.equal(message.kind, 'claim-invite-message');
    assert.equal(message.channel_kind, 'public_email');
    assert.ok(message.to.includes('@'), 'addressed to the lead\'s verified public email');
    assert.equal(response.body.invite.lead_ref, world.leadRef);
    assert.equal(response.body.invite.bundle_sha256, world.artifact.bundleSha256);

    const stored = db.prepare('SELECT * FROM claim_invite').all();
    assert.equal(stored.length, 1);
    const flat = JSON.stringify(stored);
    assert.ok(!flat.includes(token), 'the clear entry token is never stored');
    assert.equal(stored[0].token_sha256, sha(token));
    const challenge = db.prepare('SELECT * FROM owner_verification_challenge').get();
    assert.ok(challenge, 'the invite issues one owner challenge');
    assert.ok(!JSON.stringify(challenge).includes(`"${code}"`), 'the clear code is never stored');
  }, { config: BASE_CONFIG }));

test('an invite fails closed without a claim origin, an artifact or a G3-eligible version', () =>
  withM4Api(async ({ call, artifactsDir }) => {
    const world = await seedWorld({ call, artifactsDir });
    const body = { invite: { lead_ref: world.leadRef, artifact_id: world.artifact.artifactId } };

    const missing = await call('POST', PATHS.invites, {
      token: TOKENS.admin,
      body: { invite: { lead_ref: world.leadRef, artifact_id: 'no-such-version' } },
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'artifact_not_found');

    // The real G3 gate: the fixture version has no approval record, so it is
    // not outreach-eligible and cannot be invited.
    const unapproved = await call('POST', PATHS.invites, { token: TOKENS.admin, body });
    assert.equal(unapproved.status, 409);
    assert.equal(unapproved.body.error, 'artifact_not_approved');

    const malformed = await call('POST', PATHS.invites, { token: TOKENS.admin, body: { invite: { lead_ref: world.leadRef } } });
    assert.equal(malformed.status, 400);
  }, { config: { tokens: TOKENS_WITH_CLAIM, claimOrigin: ORIGIN } }));

test('without CLAIM_ORIGIN an invite is refused before anything is issued', () =>
  withM4Api(async ({ call, artifactsDir, db }) => {
    const world = await seedWorld({ call, artifactsDir });
    const response = await call('POST', PATHS.invites, {
      token: TOKENS.admin,
      body: { invite: { lead_ref: world.leadRef, artifact_id: world.artifact.artifactId } },
    });
    assert.equal(response.status, 503);
    assert.equal(response.body.error, 'claim_origin_unconfigured');
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_invite').get().n, 0);
  }, { config: { tokens: TOKENS_WITH_CLAIM, claimInviteEligibility: () => true } }));

test('the entry link alone grants nothing: the code is required and wrong codes spend attempts', () =>
  withM4Api(async ({ call, artifactsDir, db }) => {
    const world = await seedWorld({ call, artifactsDir });
    const { token, code } = await invite(call, world);

    const resolved = await call('POST', PATHS.resolve, { token: CLAIM_TOKEN, body: { entry_token: token } });
    assert.equal(resolved.status, 200);
    assert.ok(resolved.body.entry.business_name, 'the entry names the business');
    assert.deepEqual(Object.keys(resolved.body.entry).sort(), ['business_name', 'expires_at']);
    assert.equal(db.prepare('SELECT count(*) AS n FROM claim_record').get().n, 0, 'resolving mints no claim');

    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await call('POST', PATHS.complete, { token: CLAIM_TOKEN, body: { entry_token: token, code: wrong } });
    assert.equal(bad.status, 403);
    assert.equal(bad.body.error, 'challenge_code_invalid');
    assert.equal(bad.body.attempts_remaining, 4);

    const good = await call('POST', PATHS.complete, { token: CLAIM_TOKEN, body: { entry_token: token, code } });
    assert.equal(good.status, 200);
    const { grant } = good.body;
    assert.equal(grant.workspace_id, WORKSPACE);
    assert.equal(grant.lead_ref, world.leadRef);
    assert.equal(grant.artifact_id, world.artifact.artifactId);
    assert.equal(grant.bundle_sha256, world.artifact.bundleSha256);
    assert.match(grant.claim_id, /^claim_[0-9a-f]{20}$/);
    assert.match(grant.owner_ref, /^ovr_[0-9a-f]{20}$/);
    const verification = db.prepare('SELECT method FROM owner_verification_record').get();
    assert.equal(verification.method, 'email_challenge', 'the verification record is the email challenge');

    const again = await call('POST', PATHS.complete, { token: CLAIM_TOKEN, body: { entry_token: token, code } });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, 'entry_already_used');
    const replay = await call('POST', PATHS.resolve, { token: CLAIM_TOKEN, body: { entry_token: token } });
    assert.equal(replay.status, 409);
  }, { config: BASE_CONFIG }));

test('unknown, foreign-workspace and expired entry links refuse', () =>
  withM4Api(async ({ call, artifactsDir, clock }) => {
    const world = await seedWorld({ call, artifactsDir });
    const { token, code } = await invite(call, world);

    const unknown = await call('POST', PATHS.resolve, { token: CLAIM_TOKEN, body: { entry_token: `cle_${'A'.repeat(43)}` } });
    assert.equal(unknown.status, 404);
    const malformed = await call('POST', PATHS.resolve, { token: CLAIM_TOKEN, body: { entry_token: 'nope' } });
    assert.equal(malformed.status, 404);
    const foreign = await call('POST', PATHS.resolve, { token: OTHER_CLAIM_TOKEN, body: { entry_token: token } });
    assert.equal(foreign.status, 404, 'another workspace\'s claim origin cannot see the entry');

    clock.advanceSeconds(7 * 24 * 60 * 60 + 1);
    const expired = await call('POST', PATHS.complete, { token: CLAIM_TOKEN, body: { entry_token: token, code } });
    assert.equal(expired.status, 410);
    assert.equal(expired.body.error, 'entry_expired');
  }, { config: BASE_CONFIG }));

test('the claim scope reaches only the claim-origin routes and the bound ZIP', () =>
  withM4Api(async ({ call, raw, artifactsDir }) => {
    const world = await seedWorld({ call, artifactsDir });
    const { grant } = await signIn(call, world);

    // admin cannot use the claim origin's edge; claim cannot use admin's.
    assert.equal((await call('POST', PATHS.resolve, { token: TOKENS.admin, body: { entry_token: 'x' } })).status, 403);
    assert.equal((await call('POST', PATHS.invites, {
      token: CLAIM_TOKEN,
      body: { invite: { lead_ref: world.leadRef, artifact_id: world.artifact.artifactId } },
    })).status, 403);
    assert.equal((await call('GET', '/v1/leads', { token: CLAIM_TOKEN })).status, 403);
    assert.equal((await call('GET', `/v1/claims/${grant.claim_id}/download`, { token: CLAIM_TOKEN })).status, 403,
      'the notice step stays the operator\'s');
    assert.equal((await call('POST', PATHS.resolve, { body: { entry_token: 'x' } })).status, 401);

    const query = new URLSearchParams({
      owner_ref: grant.owner_ref,
      artifact_id: grant.artifact_id,
      bundle_sha256: grant.bundle_sha256,
    });
    const zip = await raw('GET', `/v1/claims/${grant.claim_id}/zip?${query}`, { token: CLAIM_TOKEN });
    assert.equal(zip.status, 200);
    assert.ok(zip.bytes.equals(world.artifact.zip), 'the owner receives the exact stored bundle');

    const forged = new URLSearchParams({ ...Object.fromEntries(query), owner_ref: `ovr_${'0'.repeat(20)}` });
    const refused = await raw('GET', `/v1/claims/${grant.claim_id}/zip?${forged}`, { token: CLAIM_TOKEN });
    assert.notEqual(refused.status, 200, 'another claimant cannot download');
  }, { config: BASE_CONFIG }));

test('a held claim reads its CTA and records the owner\'s tier choice and help request', () =>
  withM4Api(async ({ call, artifactsDir, clock }) => {
    const world = await seedWorld({ call, artifactsDir });
    const { grant } = await signIn(call, world);
    const held = { claim_id: grant.claim_id, owner_ref: grant.owner_ref };

    const cta = await call('GET', `${PATHS.cta}?${new URLSearchParams(held)}`, { token: CLAIM_TOKEN });
    assert.equal(cta.status, 200, JSON.stringify(cta.body));
    assert.equal(cta.body.cta.lead_ref, grant.lead_ref);

    const choice = await call('POST', PATHS.tierChoice, {
      token: CLAIM_TOKEN,
      body: { ...held, choice: { workspace_id: WORKSPACE, lead_ref: grant.lead_ref, tier: 'free', chosen_at: clock.now() } },
    });
    assert.ok([200, 201].includes(choice.status), JSON.stringify(choice.body));

    const assistance = await call('POST', PATHS.assistance, {
      token: CLAIM_TOKEN,
      body: {
        ...held,
        assistance: {
          schema_version: 1,
          kind: 'assistance-request-record',
          assistance_id: `asr_${'a'.repeat(20)}`,
          workspace_id: WORKSPACE,
          lead_ref: grant.lead_ref,
          requested_at: clock.now(),
          claim_ref: grant.claim_id,
        },
      },
    });
    assert.ok([200, 201].includes(assistance.status), JSON.stringify(assistance.body));

    // The caller never addresses another lead through a held claim.
    const otherLead = await call('POST', PATHS.tierChoice, {
      token: CLAIM_TOKEN,
      body: { ...held, choice: { workspace_id: WORKSPACE, lead_ref: 'lead_someone_else', tier: 'free', chosen_at: clock.now() } },
    });
    assert.equal(otherLead.status, 403);

    const wrongOwner = await call('GET', `${PATHS.cta}?${new URLSearchParams({ ...held, owner_ref: `ovr_${'1'.repeat(20)}` })}`, { token: CLAIM_TOKEN });
    assert.equal(wrongOwner.status, 403);
    const extra = await call('GET', `${PATHS.cta}?${new URLSearchParams({ ...held, lead_ref: grant.lead_ref })}`, { token: CLAIM_TOKEN });
    assert.equal(extra.status, 400);

    clock.advanceSeconds(24 * 60 * 60 + 1);
    const lapsed = await call('GET', `${PATHS.cta}?${new URLSearchParams(held)}`, { token: CLAIM_TOKEN });
    assert.equal(lapsed.status, 410);
    assert.equal(lapsed.body.error, 'claim_expired');
  }, { config: BASE_CONFIG }));
