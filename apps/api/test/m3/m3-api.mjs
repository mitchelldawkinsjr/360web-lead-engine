// Shared HTTP seam for the M3 API acceptance suites (not a test file).
//
// Every declared M3 route and config knob the suites rely on is named here
// once, so a feature stream whose landed shape differs adjusts this file,
// not the assertions. The invariants the suites prove do not move:
//
//   - attribution: an activity entry is attributed by the token hash of the
//     link the API itself issued, in the bearer token's workspace. Nothing in
//     the body (workspace, lead) decides it.
//   - outreach: the recipient is the lead's stored verified channel, and
//     suppression and live drafts are read from the store. Nothing in the
//     body decides those.

import assert from 'node:assert/strict';

import { FIXTURE, OTHER_WORKSPACE, TOKENS } from '../helpers.mjs';
import { provisionWorkspace } from '../../src/store/db.mjs';
import {
  ACTIVITY_PATH,
  EVENTS_PATH,
  NOTIFICATIONS_PATH,
  OUTREACH_DRAFTS_PATH,
  PREVIEW,
  PREVIEW_LINKS_PATH,
  SENDER,
} from '../../../../tests/helpers/m3-fixture.mjs';

/** The ingestion fixture's eligible lead: Demo Lawn Care, verified channel. */
export const SEED_ITEM = FIXTURE.cases.find((entry) => entry.name === 'create_eligible_from_intake').request.items[0];

/** Same key, but the channel was NOT verified by a human (`contact_verified: no`). */
export const UNVERIFIED_ITEM = FIXTURE.cases.find((entry) => entry.name === 'unverified_channel_ingests_without_channel_fields')
  .request.items[0];

/** The one channel a correct API may address a draft for SEED_ITEM to. */
export const VERIFIED_CHANNEL = SEED_ITEM.intake.public_email;

/**
 * A second, distinct fictional lead in the same workspace (different
 * name + city key, otherwise the same verified facts so V1 scoring agrees).
 */
export function secondLeadItem() {
  const item = structuredClone(SEED_ITEM);
  item.intake.business_name = 'Demo Gutter Works';
  item.intake.source_url = 'https://example.invalid/sources/demo-gutter';
  item.intake.public_email = 'office@example.invalid';
  return item;
}

/**
 * The declared M3 config knob: the workspace's recorded sender identity and
 * business postal address (outreach contract §5). Passed to withApi as the
 * config override; the draft body carries the postal address verbatim.
 */
export const M3_API_CONFIG = Object.freeze({
  sender: Object.freeze({ business_name: SENDER.business_name, postal_address: SENDER.postal_address }),
});

export async function seedLead(call, { item = SEED_ITEM, token = TOKENS.ingest } = {}) {
  const response = await call('POST', '/v1/ingest/leads', { token, body: { schema_version: 1, items: [item] } });
  assert.equal(response.status, 200, `the fictional lead seeds through the existing ingestion entry point: ${JSON.stringify(response.body)}`);
  assert.equal(response.body.summary.created, 1, `seed created: ${JSON.stringify(response.body.results)}`);
  return response.body.results[0].lead_id;
}

/** Seeds SEED_ITEM in the second fixture workspace (provisioned on demand). */
export async function seedOtherWorkspaceLead(call, db) {
  provisionWorkspace(db, { workspaceId: OTHER_WORKSPACE, slug: 'fixture-workspace-b' });
  return seedLead(call, { token: TOKENS.otherIngest });
}

const ISSUED_URL = /\/p\/([A-Za-z0-9_-]{22,64})$/;

/**
 * Issues the preview link for one lead through the declared admin route and
 * returns the cleartext token parsed from the issued URL (the only place the
 * cleartext exists, preview links §1). The test never chooses the token.
 */
export async function issuePreviewLink(call, leadId, { token = TOKENS.admin } = {}) {
  const response = await call('POST', PREVIEW_LINKS_PATH, {
    token,
    body: { lead_id: leadId, artifact_id: PREVIEW.artifact_id },
  });
  assert.equal(response.status, 200, `the link issues for the lead in the caller's workspace: ${JSON.stringify(response.body)}`);
  const match = ISSUED_URL.exec(String(response.body.url ?? ''));
  assert.ok(match, `issuance returns the issued URL /p/{token}, got ${JSON.stringify(response.body.url)}`);
  return match[1];
}

export async function postActivity(call, body, token = TOKENS.ingest) {
  return call('POST', ACTIVITY_PATH, { token, body });
}

export async function readLead(call, leadId, token = TOKENS.admin) {
  return call('GET', `/v1/lead?lead_id=${encodeURIComponent(leadId)}`, { token });
}

const rowsOf = (body, key) => body?.[key] ?? body?.results ?? body?.rows ?? [];

/** Raw notification read: callers assert the status themselves (cross-tenant). */
export async function getNotifications(call, leadId, token = TOKENS.admin) {
  return call('GET', `${NOTIFICATIONS_PATH}?lead_id=${encodeURIComponent(leadId)}`, { token });
}

export async function readNotifications(call, leadId, token = TOKENS.admin) {
  const response = await getNotifications(call, leadId, token);
  assert.equal(response.status, 200, `notification read: ${JSON.stringify(response.body)}`);
  return rowsOf(response.body, 'notifications');
}

/** The stored engagement-event records of one lead (append-only, deduped by event_id). */
export async function readStoredEvents(call, leadId, token = TOKENS.admin) {
  const response = await call('GET', `${EVENTS_PATH}?lead_id=${encodeURIComponent(leadId)}`, { token });
  assert.equal(response.status, 200, `event read: ${JSON.stringify(response.body)}`);
  return rowsOf(response.body, 'events');
}

export async function getDrafts(call, leadId, token = TOKENS.admin) {
  return call('GET', `${OUTREACH_DRAFTS_PATH}?lead_id=${encodeURIComponent(leadId)}`, { token });
}

export async function readDrafts(call, leadId, token = TOKENS.admin) {
  const response = await getDrafts(call, leadId, token);
  assert.equal(response.status, 200, `draft read: ${JSON.stringify(response.body)}`);
  return rowsOf(response.body, 'drafts');
}

export async function prepareDraft(call, body, token = TOKENS.admin) {
  return call('POST', OUTREACH_DRAFTS_PATH, { token, body });
}

export async function approveDraft(call, draftId, token = TOKENS.admin) {
  return call('POST', `${OUTREACH_DRAFTS_PATH}/${encodeURIComponent(draftId)}/approve`, {
    token,
    body: { approved_by: 'operator:fixture' },
  });
}

export async function recordOptOut(call, leadId, note) {
  const response = await call('POST', '/v1/suppression', {
    token: TOKENS.admin,
    body: { lead_id: leadId, reason: 'reply_opt_out', note },
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.action, 'recorded');
  return response;
}

export const refusalOf = (body) => body?.error ?? body?.refusal;

/** Sorted event ids of one response; asserts the set has no internal duplicate. */
export function eventIdSet(events, label) {
  const ids = (Array.isArray(events) ? events : []).map((event) => event.event_id).sort();
  assert.equal(new Set(ids).size, ids.length, `${label}: no event id repeats inside one set`);
  return ids;
}

/** A refused cross-tenant read: 403/404, or an empty 200. Never the rows. */
export function assertNothingVisible(response, key, label) {
  if (response.status === 200) {
    assert.deepEqual(rowsOf(response.body, key), [], `${label}: another workspace sees no rows`);
  } else {
    assert.ok([403, 404].includes(response.status), `${label}: refused, got ${response.status}`);
  }
}
