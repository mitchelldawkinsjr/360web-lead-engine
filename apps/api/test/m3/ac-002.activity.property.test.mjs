// AC-002 acceptance properties — classification, filtering and dedupe.
//
// The target rules already exist in src/events/preview-activity-rules.mjs and
// stay pinned by tests/preview-activity-check.mjs. These properties
// generalize the milestone's line: a scanner-like GET never becomes a
// qualifying signal, and a replayed log yields the same events and ids.
//
// Each test carries a `skip` option naming the M3 activity stream. The
// implementing stream turns them on with the HTTP suite.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIVITY_NOTICE_HTML,
  checkActivityNotice,
  checkEventRecord,
  checkIdentityInvariant,
  replayActivityLog,
  wrapWithActivityNotice,
} from '../../../../src/events/preview-activity-rules.mjs';
import { wrapServedPage } from '../../../../src/preview/preview-link-rules.mjs';
import { forAll, gen } from '../../../../tests/helpers/property.mjs';
import {
  ACTIVITY,
  PREVIEW,
  buildEventRecord,
} from '../../../../tests/helpers/m3-fixture.mjs';

const SKIP_ACTIVITY_RULES =
  'AC-002 awaits the M3 preview-activity stream: the API route and its persistence are not implemented yet. '
  + 'Enable by removing this skip option when the route classifies the origin log.';

const WORKSPACE_ID = ACTIVITY.workspace_id;
const LEAD_REF = ACTIVITY.lead_ref;
const PATHS = [ACTIVITY.paths.entry, ACTIVITY.paths.style, ACTIVITY.paths.script, ACTIVITY.paths.pricing];
const HUMAN_AGENTS = [ACTIVITY.human_user_agent, ACTIVITY.phone_user_agent];
// Pure-rule rehearsal tokens: the rule takes attribution as an argument, so
// these are never resolved to a link here (the HTTP tests issue their own).
const SECOND_RULE_TOKEN = 'Pz8Mc3Ka6Jt1Wd5Ns9Ge2Bh7';

const genEntry = {
  name: 'activityEntry',
  draw: (rng) => ({
    at: new Date(Date.parse(ACTIVITY.human_at) + gen.int(0, 600).draw(rng) * 1000).toISOString(),
    method: gen.oneOf([gen.constant('GET'), gen.constant('GET'), gen.constant('HEAD'), gen.constant('POST')], 'method').draw(rng),
    status: gen.oneOf([gen.constant(200), gen.constant(200), gen.constant(404), gen.constant(500)], 'status').draw(rng),
    token: gen.pick([ACTIVITY.rule_token, SECOND_RULE_TOKEN], 'token').draw(rng),
    path: gen.pick(PATHS, 'path').draw(rng),
    user_agent: gen.pick(HUMAN_AGENTS.concat(ACTIVITY.scanner_user_agents), 'userAgent').draw(rng),
  }),
};

const genLog = gen.array(genEntry, { min: 0, max: 12, name: 'activityLog' });

test('AC-002 (property): every replay keeps the event allowlist and is byte-identical when repeated', { skip: SKIP_ACTIVITY_RULES }, () => {
  forAll(
    'AC-002: replayActivityLog is deterministic and emits only contract-shaped records',
    { seed: 20261217, cases: 200 },
    [genLog],
    (log) => {
      const first = replayActivityLog(log, { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.equal(first.ok, true);
      const second = replayActivityLog(log, { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.deepEqual(second, first, 'the same log yields the same events and ids');

      const forbidden = ['ip', 'ip_address', 'user_agent', 'referrer', 'cookie', 'session_id', 'contact_email', 'message'];
      for (const event of first.events) {
        assert.equal(checkEventRecord(event).ok, true, `event ${event.event_type} must pass the allowlist`);
        assert.equal(event.workspace_id, WORKSPACE_ID, 'an event stays in its workspace');
        assert.equal(event.lead_ref, LEAD_REF, 'an event stays on its lead');
        for (const field of forbidden) {
          assert.ok(!(field in event), `event must not carry ${field}`);
        }
      }
    },
  );
});

test('AC-002 (property): declared robots never produce an event', { skip: SKIP_ACTIVITY_RULES }, () => {
  const genBotLog = gen.array({
    name: 'botEntry',
    draw: (rng) => ({
      at: new Date(Date.parse(ACTIVITY.human_at) + gen.int(0, 600).draw(rng) * 1000).toISOString(),
      method: 'GET',
      status: 200,
      token: ACTIVITY.rule_token,
      path: gen.pick(PATHS, 'path').draw(rng),
      user_agent: gen.pick(ACTIVITY.scanner_user_agents, 'scannerUserAgent').draw(rng),
    }),
  }, { min: 1, max: 10, name: 'botLog' });

  forAll(
    'AC-002: a bot-only log yields no event and no drop other than filtered_bot',
    { seed: 20261218, cases: 150 },
    [genBotLog],
    (log) => {
      const result = replayActivityLog(log, { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.equal(result.ok, true);
      assert.deepEqual(result.events, [], 'a declared robot is never a human signal');
      assert.ok(result.drops.length > 0);
      assert.ok(result.drops.every((drop) => drop.drop === 'filtered_bot'));
    },
  );
});

test('AC-002 (property): non-GET, HEAD and refused requests are never activity', { skip: SKIP_ACTIVITY_RULES }, () => {
  const genNonActivity = gen.array({
    name: 'nonActivityEntry',
    draw: (rng) => ({
      at: new Date(Date.parse(ACTIVITY.human_at) + gen.int(0, 600).draw(rng) * 1000).toISOString(),
      method: gen.pick(['HEAD', 'POST', 'PUT', 'DELETE'], 'method').draw(rng),
      status: gen.pick([200, 404, 500], 'status').draw(rng),
      token: ACTIVITY.rule_token,
      path: gen.pick(PATHS, 'path').draw(rng),
      user_agent: ACTIVITY.human_user_agent,
    }),
  }, { min: 1, max: 10, name: 'nonActivityLog' });

  forAll(
    'AC-002: only a GET with a served response is activity',
    { seed: 20261219, cases: 150 },
    [genNonActivity],
    (log) => {
      const result = replayActivityLog(log, { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      assert.deepEqual(result.events, []);
      assert.ok(result.drops.every((drop) => drop.drop === 'not_activity'));
    },
  );
});

test('AC-002 (property): the same path re-served inside the dedupe window is one event', { skip: SKIP_ACTIVITY_RULES }, () => {
  forAll(
    'AC-002: a retry inside sixty seconds dedupes',
    { seed: 20261220, cases: 150 },
    [gen.int(0, 59)],
    (seconds) => {
      const at = ACTIVITY.human_at;
      const retryAt = new Date(Date.parse(at) + seconds * 1000).toISOString();
      const log = [
        { at, method: 'GET', token: ACTIVITY.rule_token, path: ACTIVITY.paths.entry, status: 200, user_agent: ACTIVITY.human_user_agent },
        { at: retryAt, method: 'GET', token: ACTIVITY.rule_token, path: ACTIVITY.paths.entry, status: 200, user_agent: ACTIVITY.human_user_agent },
      ];
      const result = replayActivityLog(log, { workspace_id: WORKSPACE_ID, lead_ref: LEAD_REF });
      const visits = result.events.filter((event) => event.event_type === 'raw_visit' || event.event_type === 'return_visit');
      assert.equal(visits.length, 1, `a ${seconds}s retry must not mint a second visit`);
    },
  );
});

test('AC-002 (property): raw_visit never notifies, and the activity notice follows the banner', { skip: SKIP_ACTIVITY_RULES }, () => {
  forAll(
    'AC-002: a raw visit cannot drive notify-operator',
    { seed: 20261221, cases: 80 },
    [gen.int(0, 59)],
    () => {
      const raw = buildEventRecord('raw_visit');
      assert.deepEqual(
        checkIdentityInvariant({ event_type: raw.event_type, derived_action: 'notify-operator' }),
        { ok: false, refusal: 'event_not_qualifying' },
      );
    },
  );

  const page = '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>'
    + '<header><h1>Concept</h1></header></body></html>';
  const wrapped = wrapServedPage(page, { business_name: PREVIEW.business_name });
  assert.equal(wrapped.ok, true);
  const withNotice = wrapWithActivityNotice(wrapped.html);
  assert.equal(withNotice.ok, true);
  assert.ok(withNotice.html.includes(ACTIVITY_NOTICE_HTML), 'the canonical notice bytes are injected');
  assert.equal(checkActivityNotice(withNotice.html).ok, true, 'the notice follows the banner and carries its wording');
  assert.ok(withNotice.html.indexOf('unofficial-preview-banner') < withNotice.html.indexOf('preview-activity-notice'));
});
