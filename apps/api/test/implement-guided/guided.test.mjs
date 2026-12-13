// Guided/done-for-you requests and consultation tracking over the real API
// (M5 bullet 1, workstream A).
//
// Contract: docs/contracts/SERVICE-ORDERS-AND-PAID-TRACKING.md §1–§2. The
// expected records are the frozen orders fixture's own, loaded through
// tests/helpers/m5-fixture.mjs — never re-typed here. The store is the live
// file-backed SQLite database the API opens (ADR 0006) and the migration is
// migrations/0003_guided_service_intent.sql.
//
// What this proves: a request and a consultation are recorded intent-only,
// workspace-scoped and append-only, on the closed status table — and neither
// carries a field money could ride, so an intent can never be a sale. A green
// run records nothing real, charges nothing and books no revenue.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { TOKENS, WORKSPACE, OTHER_WORKSPACE } from '../helpers.mjs';
import { DatabaseSync } from 'node:sqlite';
import { openStore, provisionWorkspace, migrate } from '../../src/store/db.mjs';
import {
  CANONICAL,
  ROUTES,
  buildConsultation,
  buildServiceRequest,
  checkoutShapedKeys,
  ORDERS_FIXTURE,
} from '../../../../tests/helpers/m5-fixture.mjs';
import { GUIDED_ROUTES, GUIDED_SCOPE, registerGuidedRoutes } from '../../src/implement-guided/guided.mjs';
import { withGuidedApi } from './helpers.mjs';

const { consultation_requested: REQUESTED, consultation_scheduled: SCHEDULED, consultation_held: HELD } = CANONICAL;
const TWINS = ORDERS_FIXTURE.twins;

// openStore counts applied migration files in PRAGMA user_version, so the
// expectation is derived from migrations/, never a hand-bumped literal.
const MIGRATIONS_URL = new URL('../../../../migrations/', import.meta.url);
const MIGRATION_FILES = fs.readdirSync(MIGRATIONS_URL).filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort();
const EXPECTED_USER_VERSION = MIGRATION_FILES.length;

test('migration prefixes are unique and contiguous, so a new file only ever appends', () => {
  assert.deepEqual(MIGRATION_FILES.map((name) => Number(name.slice(0, 4))),
    MIGRATION_FILES.map((_, index) => index + 1));
});

test('a store already migrated by main (0001 + 0002_owner) gains the guided tables and trigger', () => {
  const db = new DatabaseSync(':memory:');
  for (const name of MIGRATION_FILES.filter((n) => !n.startsWith('0003_'))) {
    db.exec(fs.readFileSync(new URL(name, MIGRATIONS_URL), 'utf8'));
  }
  db.exec('PRAGMA user_version = 2');
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, EXPECTED_USER_VERSION);
  const names = db.prepare(`SELECT name FROM sqlite_master WHERE name IN
    ('service_request','service_consultation','service_consultation_follows_frozen_table')`).all()
    .map((row) => row.name).sort();
  assert.deepEqual(names, ['service_consultation', 'service_consultation_follows_frozen_table', 'service_request']);
  db.close();
});

const postRequest = (call, request, token = TOKENS.admin) =>
  call('POST', GUIDED_ROUTES.requests, { token, body: { request } });
const postConsultation = (call, consultation, token = TOKENS.admin) =>
  call('POST', GUIDED_ROUTES.consultations, { token, body: { consultation } });
const ok = (status) => status === 200 || status === 201;

test('the migration stores intent only — no price, payment, checkout, contact or note column', () =>
  withGuidedApi(async ({ db }) => {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, EXPECTED_USER_VERSION);
    const moneyOrCopy = /price|amount|payment|revenue|refund|checkout|provider|card|secret|token|contact|email|phone|note|message|url|body/i;
    for (const table of ['service_request', 'service_consultation']) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
      assert.ok(columns.length > 0, `${table} exists`);
      assert.deepEqual(columns.filter((name) => moneyOrCopy.test(name)), [],
        `${table} carries no field money or a conversation could ride`);
    }
    // The shared intent log is the one the manual-order slice reads: the
    // contract record plus the authenticated actor, never a second column set.
    const requestColumns = db.prepare('PRAGMA table_info(service_request)').all().map((column) => column.name);
    assert.deepEqual(requestColumns, ['workspace_id', 'request_id', 'requested_at', 'service', 'record', 'actor']);
    // The closed vocabularies are enforced at the store as well as by the
    // contract validator.
    assert.throws(() => db.exec(`INSERT INTO service_request
      (workspace_id, request_id, requested_at, service, record, actor)
      VALUES ('${WORKSPACE}', 'srq_${'1'.repeat(20)}', '2026-12-02T17:30:00.000Z', 'free', '{}', 'operator:fixture')`),
    /service_request_service_domain/);
    assert.throws(() => db.exec(`INSERT INTO service_consultation
      (workspace_id, consultation_id, status_at, status_at_ms, status, record, actor)
      VALUES ('${WORKSPACE}', 'con_${'2'.repeat(20)}', '2026-12-02T17:30:00.000Z',
        ${Date.parse('2026-12-02T17:30:00.000Z')}, 'booked', '{}', 'operator:fixture')`),
    /consultation_status_domain/);
  }));

test('migration 0003 applies once, and reopening the same store never re-applies it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-guided-mig-'));
  const file = path.join(dir, 'store.sqlite');
  try {
    for (let run = 0; run < 2; run += 1) {
      const db = openStore(file);
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, EXPECTED_USER_VERSION);
      assert.deepEqual(
        db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
          AND name IN ('service_request','service_consultation') ORDER BY name`).all().map((row) => row.name),
        ['service_consultation', 'service_request'],
      );
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('both paid kinds are recorded as intent against the token workspace, and replay idempotently', () =>
  withGuidedApi(async ({ call }) => {
    const guided = buildServiceRequest();
    const created = await postRequest(call, guided);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.deepEqual(created.body.request, guided, 'the stored record is the contract record, field for field');
    assert.deepEqual(checkoutShapedKeys(created.body), [], 'no checkout-, card- or provider-shaped field rides an intent');

    const doneForYou = TWINS.done_for_you_request;
    const second = await postRequest(call, doneForYou);
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal(second.body.request.service, 'done_for_you');

    // An owner may ask inbound before claiming: claim_ref is nullable.
    const standalone = buildServiceRequest({
      request_id: `srq_${'a'.repeat(20)}`,
      requested_at: '2026-12-02T19:50:00.000Z',
      claim_ref: null,
    });
    assert.equal((await postRequest(call, standalone)).status, 201);

    // The same intent replayed is idempotent; a different body under a
    // recorded id is a conflict, never an edit.
    const replay = await postRequest(call, guided);
    assert.ok(ok(replay.status));
    assert.equal(replay.body.recorded, false);
    const edited = await postRequest(call, { ...guided, service: 'done_for_you' });
    assert.equal(edited.status, 409);
    assert.equal(edited.body.error, 'service_request_malformed');

    const listed = await call('GET', GUIDED_ROUTES.requests, { token: TOKENS.admin });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.requests.length, 3, 'intent is tracked, one row per ask');

    const single = await call('GET', `${GUIDED_ROUTES.requests}?request_id=${guided.request_id}`, { token: TOKENS.admin });
    assert.equal(single.status, 200);
    assert.deepEqual(single.body.request, guided);
  }));

test('a price, a checkout url, a free claim or an invented service refuses the request', () =>
  withGuidedApi(async ({ call }) => {
    const cases = [
      [{ ...buildServiceRequest(), price_usd: 99 }, 422, 'service_request_overprivileged'],
      [{ ...buildServiceRequest(), checkout_url: 'https://checkout.example.invalid/pay' }, 422, 'service_request_overprivileged'],
      [buildServiceRequest({ service: 'free' }), 422, 'service_unknown'],
      [buildServiceRequest({ service: 'seo_plan' }), 422, 'service_unknown'],
      [buildServiceRequest({ kind: 'help-ticket' }), 422, 'service_request_malformed'],
      [buildServiceRequest({ request_id: 'req-42' }), 422, 'service_request_malformed'],
      [buildServiceRequest({ claim_ref: 'claim_nothex' }), 422, 'service_request_malformed'],
    ];
    for (const [request, status, error] of cases) {
      const response = await postRequest(call, request);
      assert.equal(response.status, status, JSON.stringify(response.body));
      assert.equal(response.body.error, error);
    }
    // A body with no record under its name is malformed, never a 500.
    assert.equal((await call('POST', GUIDED_ROUTES.requests, { token: TOKENS.admin, body: {} })).status, 422);
    assert.equal((await call('POST', GUIDED_ROUTES.requests, { token: TOKENS.admin, body: { request: null } })).status, 422);
    const listed = await call('GET', GUIDED_ROUTES.requests, { token: TOKENS.admin });
    assert.deepEqual(listed.body.requests, [], 'no refused intent is stored');
  }));

test('consultation tracking walks the frozen table and keeps every snapshot', () =>
  withGuidedApi(async ({ call }) => {
    const walked = [REQUESTED, SCHEDULED, HELD, TWINS.declined_consultation_held, TWINS.declined_consultation_declined];
    // requested -> scheduled -> held on the canonical consultation.
    for (const snapshot of walked.slice(0, 3)) {
      const response = await postConsultation(call, snapshot);
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.deepEqual(response.body.consultation, snapshot);
    }
    // The talk is tracked as snapshots, never as a single mutable row.
    const read = await call('GET',
      `${GUIDED_ROUTES.consultations}?consultation_id=${REQUESTED.consultation_id}`, { token: TOKENS.admin });
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.snapshots, walked.slice(0, 3));
    assert.deepEqual(read.body.consultation, HELD, 'the latest snapshot is the current status');

    // A second consultation records its own held -> declined story.
    assert.equal((await postConsultation(call, TWINS.declined_consultation_held)).status, 201);
    assert.equal((await postConsultation(call, TWINS.declined_consultation_declined)).status, 201);

    // Replaying an exact snapshot is idempotent; an altered copy of a
    // recorded snapshot refuses its own shape before the store is touched.
    const replay = await postConsultation(call, HELD);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.recorded, false);
    const rewritten = await postConsultation(call, { ...HELD, scheduled_for: '2026-12-02T18:00:00.000Z' });
    assert.equal(rewritten.status, 422, 'a non-scheduled snapshot cannot gain an appointment');

    const all = await call('GET', GUIDED_ROUTES.consultations, { token: TOKENS.admin });
    assert.equal(all.status, 200);
    assert.equal(all.body.consultations.length, 2);
    assert.deepEqual(checkoutShapedKeys(all.body), [], 'consultation tracking carries no money or checkout shape');
  }));

test('a skipped step, a no-op, a terminal exit, a frozen-field edit or a stopped clock refuses', () =>
  withGuidedApi(async ({ call }) => {
    assert.equal((await postConsultation(call, REQUESTED)).status, 201);

    const skipped = await postConsultation(call, HELD);
    assert.equal(skipped.status, 409, 'requested -> held is a skipped step');
    assert.equal(skipped.body.error, 'consultation_transition_unknown');

    const stoppedClock = await postConsultation(call, { ...SCHEDULED, status_at: '2026-12-02T15:30:00.000Z' });
    assert.equal(stoppedClock.status, 409, 'a transition must advance status_at');
    assert.equal(stoppedClock.body.error, 'consultation_transition_malformed');

    const rewrittenLead = await postConsultation(call, { ...SCHEDULED, lead_ref: 'mi:lakeside cleaning:grandrapids' });
    assert.equal(rewrittenLead.status, 409, 'the link fields are immutable');
    assert.equal(rewrittenLead.body.error, 'consultation_transition_malformed');

    assert.equal((await postConsultation(call, SCHEDULED)).status, 201);
    assert.equal((await postConsultation(call, HELD)).status, 201);
    const noOp = await postConsultation(call, { ...HELD, status_at: '2026-12-02T18:00:00.000Z' });
    assert.equal(noOp.status, 409, 'held -> held is a no-op, not a transition');
    assert.equal(noOp.body.error, 'consultation_transition_unknown');
    // The canonical cancelled twin walks its own path.
    assert.equal((await postConsultation(call, TWINS.cancelled_consultation_requested)).status, 201);
    assert.equal((await postConsultation(call, TWINS.cancelled_consultation_cancelled)).status, 201);
    const afterTerminal = await postConsultation(call, { ...TWINS.cancelled_consultation_cancelled,
      status_at: '2026-12-02T20:30:00.000Z', status: 'scheduled', scheduled_for: '2026-12-03T10:00:00.000Z' });
    assert.equal(afterTerminal.status, 409, 'cancelled is terminal');
    assert.equal(afterTerminal.body.error, 'consultation_transition_unknown');
  }));

test('the conversation stays outside: notes, prices and appointment slots refuse', () =>
  withGuidedApi(async ({ call }) => {
    const cases = [
      [{ ...buildConsultation(), note: 'owner mentioned a budget' }, 422, 'consultation_record_overprivileged'],
      [{ ...buildConsultation(), quoted_price_usd: 99 }, 422, 'consultation_record_overprivileged'],
      [{ ...buildConsultation(), status: 'booked' }, 422, 'consultation_status_unknown'],
      [{ ...buildConsultation(), status: 'scheduled', scheduled_for: null }, 422, 'consultation_record_malformed'],
      [{ ...buildConsultation(), status: 'requested', scheduled_for: '2026-12-02T17:00:00.000Z' }, 422, 'consultation_record_malformed'],
      [{ ...buildConsultation(), assistance_ref: 'ask-7' }, 422, 'consultation_record_malformed'],
    ];
    for (const [consultation, status, error] of cases) {
      const response = await postConsultation(call, consultation);
      assert.equal(response.status, status, JSON.stringify(response.body));
      assert.equal(response.body.error, error);
    }
    const listed = await call('GET', GUIDED_ROUTES.consultations, { token: TOKENS.admin });
    assert.deepEqual(listed.body.consultations, []);
  }));

test('unauthenticated, ingest-scoped and cross-workspace callers cannot record intent', () =>
  withGuidedApi(async ({ call, db }) => {
    assert.equal((await call('POST', GUIDED_ROUTES.requests, { body: { request: buildServiceRequest() } })).status, 401);
    assert.equal((await postConsultation(call, buildConsultation(), TOKENS.ingest)).status, 403);
    assert.equal((await postRequest(call, buildServiceRequest(), TOKENS.ingest)).status, 403);

    // Workspace B cannot record workspace A's intent, and sees nothing.
    const foreign = await postRequest(call, buildServiceRequest(), TOKENS.otherAdmin);
    assert.equal(foreign.status, 403);
    assert.equal(foreign.body.error, 'service_request_malformed');
    provisionWorkspace(db, { workspaceId: OTHER_WORKSPACE, slug: 'other-fixture-workspace' });
    const own = await postRequest(call, buildServiceRequest({ workspace_id: OTHER_WORKSPACE,
      request_id: `srq_${'b'.repeat(20)}` }), TOKENS.otherAdmin);
    assert.equal(own.status, 201, 'a workspace records its own intent');

    const mine = await call('GET', GUIDED_ROUTES.requests, { token: TOKENS.admin });
    assert.deepEqual(mine.body.requests, []);
    const theirs = await call('GET', GUIDED_ROUTES.requests, { token: TOKENS.otherAdmin });
    assert.equal(theirs.body.requests.length, 1);
    assert.equal(theirs.body.requests[0].workspace_id, OTHER_WORKSPACE);
  }));

test('the store is append-only and the declared surface is the wiring contract', () =>
  withGuidedApi(async ({ call, db }) => {
    assert.equal((await postRequest(call, buildServiceRequest())).status, 201);
    assert.equal((await postConsultation(call, REQUESTED)).status, 201);
    assert.throws(() => db.exec(`UPDATE service_request SET service = 'done_for_you'`), /append-only/);
    assert.throws(() => db.exec('DELETE FROM service_request'), /never deleted/);
    assert.throws(() => db.exec('UPDATE service_consultation SET status = status'), /append-only/);
    assert.throws(() => db.exec('DELETE FROM service_consultation'), /never deleted/);

    // The store trigger holds the frozen table even when the API validator is
    // bypassed: requested -> held never inserts.
    const id = `con_${'c'.repeat(20)}`;
    const insert = (status, at) => {
      const record = JSON.stringify({
        schema_version: 1, kind: 'consultation-record', consultation_id: id, workspace_id: WORKSPACE,
        lead_ref: 'mi:x:y', claim_ref: null, assistance_ref: null,
        status, scheduled_for: null, status_at: at,
      });
      db.exec(`INSERT INTO service_consultation
        (workspace_id, consultation_id, status_at, status_at_ms, status, record, actor)
        VALUES ('${WORKSPACE}', '${id}', '${at}', ${Date.parse(at)}, '${status}', '${record}', 'operator:fixture')`);
    };
    insert('requested', '2026-12-02T15:45:00.000Z');
    assert.throws(() => insert('held', '2026-12-02T17:05:00.000Z'), /frozen table/);

    // A wiring call registers exactly the declared paths behind the owner's
    // edge wrappers, with the admin scope and no other route.
    const added = [];
    const fakeRouter = { add: (method, path, handler) => added.push({ method, path, handler }) };
    registerGuidedRoutes(fakeRouter, {
      scoped: (scope, handler) => ({ scope, handler }),
      db,
    });
    assert.deepEqual(added.map(({ method, path }) => `${method} ${path}`), [
      `GET ${ROUTES.serviceRequests}`,
      `GET ${ROUTES.consultations}`,
    ]);
    assert.ok(added.every(({ handler }) => handler.scope === GUIDED_SCOPE));
    assert.ok(!JSON.stringify(GUIDED_ROUTES).match(/revenue|payment|price|checkout/i),
      'the intent slice registers no money path');
  }));
