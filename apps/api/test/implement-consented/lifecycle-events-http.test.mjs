// M4 workstream F regression — consented lifecycle events over HTTP.
//
// The milestone acceptance suite in test/m4 stays skipped until the claim,
// download, CTA, import and wiring streams land. This suite proves this
// slice's own behavior over the real SQLite store and the mounted routes:
// all seven frozen types project from the owning roots, the record allowlist
// carries referrals only, replays are idempotent, the tables are append-only,
// and the free claim is never a purchase.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CONTEXT_FIELDS_BY_TYPE,
  EVENT_ENVELOPE_FIELDS,
  LIFECYCLE_EVENT_TYPES,
  checkEventRecord,
} from '../../../../src/events/lifecycle-events-rules.mjs';
import {
  LIFECYCLE_EVENT_TABLE,
  LIFECYCLE_LEDGER_TABLE,
} from '../../src/implement-consented/schema.mjs';
import {
  CANONICAL,
  CLAIM_REF,
  EXPECTED_BY_TYPE,
  OTHER_WORKSPACE,
  TOKENS,
  WORKSPACE,
  emitAll,
  emissionInputs,
  withConsentedApi,
} from './support.mjs';

const count = (db, table, workspaceId = WORKSPACE) =>
  db.prepare(`SELECT count(*) AS n FROM ${table} WHERE workspace_id = ?`).get(workspaceId).n;

const adminEvents = (call, claimRef = CLAIM_REF, token = TOKENS.admin) =>
  call('GET', `/v1/lifecycle-events?claim_id=${encodeURIComponent(claimRef)}`, { token });

test('AC-003: all seven consented event types project from the frozen roots and read back over HTTP', () =>
  withConsentedApi(async ({ call, db, service }) => {
    const results = emitAll(service);

    for (const input of emissionInputs()) {
      const verdict = results[input.type];
      assert.equal(verdict.ok, true, `${input.type} projects: ${JSON.stringify(verdict)}`);
      assert.equal(verdict.created, true, `${input.type} is stored once`);
      assert.deepEqual(verdict.event, EXPECTED_BY_TYPE[input.type],
        `${input.type} is the frozen fixture's own event`);
      assert.equal(checkEventRecord(verdict.event).ok, true,
        `${input.type} answers the one record validator`);
    }

    const response = await adminEvents(call);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const events = response.body.events;
    assert.equal(events.length, 7, 'the claim timeline carries all seven');
    assert.deepEqual(events.map((event) => event.type).sort(), [...LIFECYCLE_EVENT_TYPES].sort());
    assert.deepEqual(events.map((event) => event.event_id).sort(),
      CANONICAL.expected_events.map((event) => event.event_id).sort());

    // The allowlist is the whole record: no credential-, account-, URL-,
    // channel- or price-shaped field can ride an event, ever.
    for (const event of events) {
      const allowlist = [...EVENT_ENVELOPE_FIELDS, ...CONTEXT_FIELDS_BY_TYPE[event.type]].sort();
      assert.deepEqual(Object.keys(event).sort(), allowlist, `${event.type}: exactly the frozen allowlist`);
    }
    const serialized = JSON.stringify(events).toLowerCase();
    for (const forbidden of ['"url"', '"email"', '"phone"', '"price', '"repository"',
      '"provider_credentials"', '"session_id"', '"account_id"', 'checkout']) {
      assert.ok(!serialized.includes(forbidden), `no ${forbidden} rides a lifecycle event`);
    }

    // A replay is the same event, never a second row.
    const replay = service.emit(emissionInputs()[0]);
    assert.equal(replay.ok, true);
    assert.equal(replay.created, false, 'the deterministic event id is the dedupe');
    assert.equal(count(db, LIFECYCLE_EVENT_TABLE), 7);
  }));

test('AC-003: the event and ledger tables are append-only', () =>
  withConsentedApi(async ({ db, service }) => {
    assert.equal(service.emit(emissionInputs()[0]).ok, true);
    assert.throws(
      () => db.exec(`UPDATE ${LIFECYCLE_EVENT_TABLE} SET type = 'hot_lead'`),
      /append-only/i,
    );
    assert.throws(
      () => db.exec(`DELETE FROM ${LIFECYCLE_EVENT_TABLE}`),
      /never deleted|append-only/i,
    );
    assert.equal(count(db, LIFECYCLE_EVENT_TABLE), 1, 'the record survives both attempted rewrites');
  }));

test('AC-003: a root the owning gate would refuse stores nothing', () =>
  withConsentedApi(async ({ db, service }) => {
    const baseline = emissionInputs()[0];
    const claim = CANONICAL.claim;
    const delivery = CANONICAL.delivery_evidence;

    const cases = [
      ['a foreign claimant verifies nothing', {
        ...baseline,
        verification: { ...CANONICAL.verification, owner_ref: `ovr_${'1'.repeat(20)}` },
      }, 'claim_unverified'],
      ['a completion before its proof is not a completion', {
        ...baseline,
        verification: { ...CANONICAL.verification, completed_at: '2026-12-02T12:30:00.000Z' },
      }, 'claim_unverified'],
      ['a claim with no chosen tier is incomplete', {
        ...baseline,
        claim: { ...claim, tier: 'free trial' },
      }, 'claim_tier_unchosen'],
      ['evidence for another claim completes nothing', {
        ...baseline,
        delivery: { ...delivery, claim_id: `claim_${'a'.repeat(20)}` },
      }, 'claim_undelivered'],
      ['an invented delivery door delivers nothing', {
        ...baseline,
        delivery: { ...delivery, via: 'email_attachment' },
      }, 'claim_undelivered'],
      ['tampered delivered bytes are a content mismatch', {
        ...baseline,
        delivery: { ...delivery, bundle_sha256: '0'.repeat(64) },
      }, 'event_content_mismatch'],
      ['the manual import door is unbound and crosses nothing', {
        type: 'site.imported',
        staged: CANONICAL.manual_staged,
        binding: null,
        occurred_at: CANONICAL.moments.imported_at,
      }, 'event_unbound'],
      ['a false approval is not the G6 moment', {
        type: 'launch.approved',
        approval: { ...CANONICAL.approval, approved: false },
        binding: CANONICAL.binding,
        occurred_at: CANONICAL.moments.approved_at,
      }, 'event_root_malformed'],
      ['a free-riding order is not a purchase', {
        type: 'service.purchased',
        order: { ...CANONICAL.order, service: 'free' },
      }, 'service_not_paid'],
      ['an invented service kind is an invented offer', {
        type: 'service.purchased',
        order: { ...CANONICAL.order, service: 'concierge' },
      }, 'event_root_malformed'],
      ['an invented hot_lead type cannot project', {
        type: 'hot_lead',
        binding: CANONICAL.binding,
        occurred_at: CANONICAL.moments.published_at,
      }, 'event_type_unknown'],
    ];

    for (const [label, input, refusal] of cases) {
      const verdict = service.emit(input);
      assert.equal(verdict.ok, false, `${label}: expected ${refusal}`);
      assert.equal(verdict.refusal, refusal, label);
    }

    assert.equal(count(db, LIFECYCLE_EVENT_TABLE), 0, 'no refused root leaves a record');
    assert.equal(count(db, LIFECYCLE_LEDGER_TABLE), 0, 'no refused root enters the delivery ledger');
  }));

test('AC-003: a paid order projects a purchase and a free tier never does', () =>
  withConsentedApi(async ({ db, service }) => {
    const free = service.emit({
      type: 'service.purchased',
      order: { ...CANONICAL.order, service: 'free' },
    });
    assert.equal(free.ok, false);
    assert.equal(free.refusal, 'service_not_paid');
    assert.equal(count(db, LIFECYCLE_EVENT_TABLE), 0, 'a free journey records no purchase');

    const guided = service.emit({ type: 'service.purchased', order: CANONICAL.order });
    assert.equal(guided.ok, true, JSON.stringify(guided));
    assert.equal(guided.event.service, 'guided');
    assert.deepEqual(Object.keys(guided.event).sort(),
      [...EVENT_ENVELOPE_FIELDS, ...CONTEXT_FIELDS_BY_TYPE['service.purchased']].sort());

    const professional = service.emit({
      type: 'service.purchased',
      order: {
        ...CANONICAL.order,
        order_id: `ord_${'9'.repeat(20)}`,
        service: 'done_for_you',
        purchased_at: '2026-12-02T18:30:00.000Z',
      },
    });
    assert.equal(professional.ok, true, JSON.stringify(professional));
    assert.equal(professional.event.service, 'done_for_you');
    assert.equal(count(db, LIFECYCLE_EVENT_TABLE), 2, 'both paid kinds are distinct events');
  }));

test('AC-003: the timeline read is workspace-scoped from the bearer token', () =>
  withConsentedApi(async ({ call, service }) => {
    assert.equal(service.emit(emissionInputs()[0]).ok, true);

    const anonymous = await call('GET', `/v1/lifecycle-events?claim_id=${encodeURIComponent(CLAIM_REF)}`);
    assert.equal(anonymous.status, 401, 'anonymous reads nothing');

    const ingest = await adminEvents(call, CLAIM_REF, TOKENS.ingest);
    assert.equal(ingest.status, 403, 'an ingest token is not an operator read');

    const otherWorkspace = await call(
      'GET',
      `/v1/lifecycle-events?claim_id=${encodeURIComponent(CLAIM_REF)}`,
      { token: TOKENS.otherAdmin },
    );
    assert.equal(otherWorkspace.status, 200);
    assert.deepEqual(otherWorkspace.body.events, [], `another tenant sees nothing (${OTHER_WORKSPACE})`);

    const own = await adminEvents(call);
    assert.equal(own.status, 200);
    assert.equal(own.body.events.length, 1);
  }));
