// Shared fictional fixtures and builders for the M3 acceptance suites.
//
// The preview constants and link records come from the preview links
// contract's frozen fixture, and the served bytes from the artifact storage
// contract's frozen version, so the preview tests exercise the stored bytes
// rather than a parallel copy. The API activity tests seed their own lead
// through the existing ingestion entry point and use these builders for the
// request log, event records, suppression row and outreach request.
//
// Everything here is fictional. URLs use the reserved .invalid TLD (RFC
// 2606); tokens are rehearsal constants, never issued to anyone.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { issueLink, tokenSha256 } from '../../src/preview/preview-link-rules.mjs';
import {
  SOURCE_BY_TYPE,
  eventContextKey,
  eventId,
} from '../../src/events/preview-activity-rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const ARTIFACTS_ROOT = path.join(REPO_ROOT, 'tests', 'fixtures', 'artifacts');

const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8'));

export const SCENARIO = readJson('tests/fixtures/m3-acceptance/scenario.json');
export const PREVIEW = SCENARIO.preview;
export const ACTIVITY = SCENARIO.activity;
export const SENDER = SCENARIO.sender;
export const SUPPRESSION = SCENARIO.suppression;

export const PREVIEW_LINKS_FIXTURE = readJson('tests/fixtures/preview/preview-links.json');
export const ARTIFACT_GENERATION = readJson(`tests/fixtures/artifacts/${PREVIEW.artifact_id}/generation.json`);
export const ARTIFACT_MANIFEST = readJson(`tests/fixtures/artifacts/${PREVIEW.artifact_id}/manifest.json`);

export const ELIGIBLE_VERSION = Object.freeze({
  approval_state: ARTIFACT_GENERATION.approval_state,
  qa_result: ARTIFACT_GENERATION.qa.result,
});

export const ELIGIBLE_FILES = Object.freeze(
  ARTIFACT_MANIFEST.files.map((file) => Object.freeze({ path: file.path, sha256: file.sha256 })),
);

const storedLink = (name) => {
  const entry = PREVIEW_LINKS_FIXTURE.stored_links.find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`preview fixture has no stored link named ${name}`);
  return structuredClone(entry.record);
};

export function previewLinkRecord(name) {
  return storedLink(name);
}

export function buildLinkRecord({
  token,
  workspaceId = PREVIEW.workspace_id,
  leadRef = PREVIEW.lead_ref,
  artifactId = PREVIEW.artifact_id,
  issuedAt,
  expiresAt,
  version = ELIGIBLE_VERSION,
  supersedes = null,
  liveLink = null,
} = {}) {
  const live = storedLink('live-link');
  const result = issueLink({
    token,
    identifiers: {
      workspace_id: workspaceId,
      lead_ref: leadRef,
      artifact_id: artifactId,
      business_name: PREVIEW.business_name,
      city: PREVIEW.city,
    },
    version,
    issued_at: issuedAt ?? live.issued_at,
    expires_at: expiresAt ?? live.expires_at,
    supersedes,
    live_link: liveLink,
  });
  if (!result.ok) throw new Error(`fixture link ${token} was refused: ${result.refusal}`);
  return result.record;
}

function projectionEntry(link, { version = ELIGIBLE_VERSION, suppressed = false, files = ELIGIBLE_FILES } = {}) {
  return {
    link: structuredClone(link),
    version: { ...version },
    lead: { suppressed: Boolean(suppressed) },
    files: files.map((file) => ({ ...file })),
  };
}

export function buildPreviewProjection() {
  const wrongHash = ELIGIBLE_FILES.map((file, index) => (
    index === 0 ? { ...file, sha256: '0'.repeat(64) } : { ...file }
  ));
  return {
    schema_version: 1,
    kind: 'preview-resolution-projection',
    links: [
      projectionEntry(storedLink('live-link')),
      projectionEntry(storedLink('owner-revoked-link')),
      projectionEntry(storedLink('expired-first-link')),
      projectionEntry(storedLink('superseded-link')),
      projectionEntry(buildLinkRecord({ token: PREVIEW.stale_approval_token }), {
        version: { approval_state: 'rejected', qa_result: 'fail' },
      }),
      projectionEntry(buildLinkRecord({ token: PREVIEW.suppressed_token }), { suppressed: true }),
      projectionEntry(buildLinkRecord({ token: PREVIEW.hash_mismatch_token }), { files: wrongHash }),
    ],
  };
}

export function createPreviewFixtureDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-preview-'));
  const projectionPath = path.join(dir, 'projection.json');
  fs.writeFileSync(projectionPath, `${JSON.stringify(buildPreviewProjection(), null, 2)}\n`);
  return {
    dir,
    projectionPath,
    artifactRoot: ARTIFACTS_ROOT,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

export function previewConfigEnv(fixture) {
  return {
    PORT: '0',
    PREVIEW_PROJECTION_FILE: fixture.projectionPath,
    PREVIEW_ARTIFACT_ROOT: fixture.artifactRoot,
    PREVIEW_NOW: PREVIEW.now,
  };
}

export function deviceHeaders(kind) {
  if (kind === 'phone') return { 'user-agent': PREVIEW.phone_user_agent };
  if (kind === 'desktop') return { 'user-agent': PREVIEW.desktop_user_agent };
  if (kind === 'scanner') return { 'user-agent': ACTIVITY.scanner_user_agents[0] };
  throw new Error(`unknown device kind: ${kind}`);
}

const isoOffset = (instant, milliseconds) => new Date(Date.parse(instant) + milliseconds).toISOString();

export function buildHumanActivityLog({
  at = ACTIVITY.human_at,
  token = PREVIEW.live_token,
  userAgent = ACTIVITY.human_user_agent,
  includePricing = true,
} = {}) {
  const paths = ACTIVITY.paths;
  const entries = [
    { at, method: 'GET', token, path: paths.entry, status: 200, user_agent: userAgent },
    { at: isoOffset(at, 400), method: 'GET', token, path: paths.style, status: 200, user_agent: userAgent },
    { at: isoOffset(at, 800), method: 'GET', token, path: paths.script, status: 200, user_agent: userAgent },
  ];
  if (includePricing) {
    entries.push({ at: isoOffset(at, 6000), method: 'GET', token, path: paths.pricing, status: 200, user_agent: userAgent });
  }
  entries.push({ at: isoOffset(at, 30000), method: 'GET', token, path: paths.entry, status: 200, user_agent: userAgent });
  return entries;
}

export function buildScannerActivityLog({ at = ACTIVITY.human_at, token = PREVIEW.live_token } = {}) {
  return ACTIVITY.scanner_user_agents.map((userAgent, index) => ({
    at: isoOffset(at, index * 5000),
    method: 'GET',
    token,
    path: ACTIVITY.paths.entry,
    status: 200,
    user_agent: userAgent,
  }));
}

export function buildSingleGetLog({ at = ACTIVITY.human_at, token = PREVIEW.live_token, userAgent = ACTIVITY.human_user_agent } = {}) {
  return [{ at, method: 'GET', token, path: ACTIVITY.paths.entry, status: 200, user_agent: userAgent }];
}

export function buildNonActivityLog({ at = ACTIVITY.human_at, token = PREVIEW.live_token } = {}) {
  return [
    { at, method: 'HEAD', token, path: ACTIVITY.paths.entry, status: 200, user_agent: ACTIVITY.human_user_agent },
    { at: isoOffset(at, 30000), method: 'GET', token, path: ACTIVITY.paths.entry, status: 404, user_agent: ACTIVITY.human_user_agent },
    { at: isoOffset(at, 90000), method: 'POST', token, path: ACTIVITY.paths.entry, status: 200, user_agent: ACTIVITY.human_user_agent },
  ];
}

export function buildActivityBatch(entries, { leadRef = ACTIVITY.lead_ref } = {}) {
  return {
    schema_version: 1,
    kind: 'preview-activity-batch',
    lead_ref: leadRef,
    entries: entries.map((entry) => ({ ...entry })),
  };
}

export function buildEventRecord(eventType, {
  at = ACTIVITY.human_at,
  workspaceId = ACTIVITY.workspace_id,
  leadRef = ACTIVITY.lead_ref,
  token = PREVIEW.live_token,
  path,
  visitNumber,
  channelKind,
  recordedBy,
  claimRef,
} = {}) {
  const fields = {};
  if (eventType === 'raw_visit' || eventType === 'likely_human_interaction') {
    fields.token_sha256 = tokenSha256(token);
  } else if (eventType === 'return_visit') {
    fields.token_sha256 = tokenSha256(token);
    fields.visit_number = visitNumber ?? 2;
  } else if (eventType === 'pricing_view') {
    fields.token_sha256 = tokenSha256(token);
    fields.path = path ?? ACTIVITY.paths.pricing;
  } else if (eventType === 'assistance_request' || eventType === 'consultation_request') {
    fields.channel_kind = channelKind ?? 'email-reply';
    fields.recorded_by = recordedBy ?? 'operator:fixture';
  } else if (eventType === 'claim_started' || eventType === 'claim_completed') {
    fields.claim_ref = claimRef ?? 'claim_m3_acceptance';
  } else {
    throw new Error(`unfrozen event type: ${eventType}`);
  }
  const context = eventContextKey(eventType, fields);
  return {
    schema_version: 1,
    kind: 'engagement-event-record',
    event_id: eventId({ workspace_id: workspaceId, lead_ref: leadRef, event_type: eventType, occurred_at: at, context }),
    workspace_id: workspaceId,
    lead_ref: leadRef,
    event_type: eventType,
    source: SOURCE_BY_TYPE[eventType],
    occurred_at: at,
    ...fields,
  };
}

export function buildSuppressionRow({
  workspaceId = ACTIVITY.workspace_id,
  leadId = ACTIVITY.lead_ref,
  reason = SUPPRESSION.reason,
  note = SUPPRESSION.note,
} = {}) {
  return {
    workspace_id: workspaceId,
    lead_id: leadId,
    reason,
    note,
    suppressed_at: ACTIVITY.human_at,
    suppressed_by: 'operator:fixture',
  };
}

export function buildOutreachDraftRequest({
  workspaceId = ACTIVITY.workspace_id,
  leadId = ACTIVITY.lead_ref,
  preparedAt = ACTIVITY.human_at,
  suppressionRows = [],
  liveDrafts = [],
} = {}) {
  return {
    workspace_id: workspaceId,
    lead_ref: leadId,
    business_name: ACTIVITY.business_name,
    draft_id: 'draft_m3_acceptance_001',
    recipient_email: 'owner@demolawn.invalid',
    subject: `A website concept for ${ACTIVITY.business_name}`,
    body: `Hello ${ACTIVITY.business_name}, a concept preview is ready. `
      + `Reply unsubscribe to stop follow-up. ${SENDER.business_name}, ${SENDER.postal_address}`,
    sender_business: SENDER.business_name,
    postal_address: SENDER.postal_address,
    contact_verified: true,
    suppression_rows: suppressionRows,
    live_drafts: liveDrafts,
    prepared_at: preparedAt,
  };
}

export function buildHandoffDisplay() {
  return { business_name: ACTIVITY.business_name, city: ACTIVITY.city };
}

export const ACTIVITY_PATH = '/v1/events/preview-activity';
export const NOTIFICATIONS_PATH = '/v1/notifications';
export const OUTREACH_DRAFTS_PATH = '/v1/outreach/drafts';

export default {
  ACTIVITY,
  ACTIVITY_PATH,
  ARTIFACTS_ROOT,
  ELIGIBLE_FILES,
  ELIGIBLE_VERSION,
  NOTIFICATIONS_PATH,
  OUTREACH_DRAFTS_PATH,
  PREVIEW,
  SCENARIO,
  SENDER,
  SUPPRESSION,
  buildActivityBatch,
  buildEventRecord,
  buildHandoffDisplay,
  buildHumanActivityLog,
  buildLinkRecord,
  buildNonActivityLog,
  buildOutreachDraftRequest,
  buildPreviewProjection,
  buildScannerActivityLog,
  buildSingleGetLog,
  buildSuppressionRow,
  createPreviewFixtureDir,
  deviceHeaders,
  previewConfigEnv,
  previewLinkRecord,
};
