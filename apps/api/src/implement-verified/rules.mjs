// Business facts and licensed assets, frozen acceptance rules (M2).
//
// docs/contracts/BUSINESS-FACTS-AND-ASSETS.md §2-§6, executable form. These
// are the pure decision tables the store applies before it writes: a brief
// that carries a prohibited or uncontracted fact kind is refused whole
// (`refuse_brief`); a fact the pipeline cannot verify with complete
// provenance is omitted with a reason and no value; an asset outside the
// licensed set is refused and never materialized.
//
// The rules are pure so the HTTP slice, the store and the offline rehearsal
// (`tests/facts-check.mjs`, pinned to the same fixture) can agree without a
// database. Nothing here renders, fetches a URL, or trusts a search result:
// `verified: true` is a judgment the recording human made, recorded with the
// provenance they cited.

export const PROHIBITED_FACT_KINDS = Object.freeze(['review', 'testimonial', 'rating', 'claim', 'award']);
export const REGISTRATION_FACT_KINDS = Object.freeze(['business_name', 'city', 'registered_date', 'industry']);
export const NON_FILING_FACT_KINDS = Object.freeze([
  'hours', 'services', 'service_area', 'website_url', 'public_email', 'contact_url',
]);
export const FACT_KINDS = Object.freeze([...REGISTRATION_FACT_KINDS, ...NON_FILING_FACT_KINDS, 'credential']);
export const SOURCE_KINDS = Object.freeze([
  'state_filing', 'business_website', 'public_directory', 'operator_verification',
]);
export const CHANNEL_FACT_KINDS = Object.freeze(['public_email', 'contact_url']);
export const CREDENTIAL_TYPES = Object.freeze(['state_trade_license', 'certification']);

export const ASSET_KINDS = Object.freeze(['photo', 'icon', 'font']);
export const ASSET_LICENSES = Object.freeze(['CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'purchased-commercial']);

export const DAYS = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const HTTP_URL = /^https?:\/\/[^\s]+$/i;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const LEAD_ID = /^mi:.+:.+$/;
const FACT_KEYS = Object.freeze(['kind', 'value', 'source_kind', 'source_url', 'observed_at', 'verified']);
const ASSET_KEYS = Object.freeze([
  'kind', 'path', 'license', 'source_url', 'observed_at', 'verified', 'attribution', 'proof',
]);
const ENVELOPE_KEYS = Object.freeze(['schema_version', 'kind', 'workspace_id', 'lead_id', 'facts', 'assets']);

export const MAX_FACTS_PER_BRIEF = 32;
export const MAX_ASSETS_PER_BRIEF = 64;
const MAX_PATH_LENGTH = 240;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value) => typeof value === 'string' && value.trim() !== '';

// §3 source table. Registration facts may come from any allowed source;
// operation and channel facts never from a filing; a credential only from an
// operator citing a public registry.
export function sourceAllowed(kind, sourceKind) {
  if (kind === 'credential') return sourceKind === 'operator_verification';
  if (REGISTRATION_FACT_KINDS.includes(kind)) return true;
  return sourceKind !== 'state_filing';
}

// Provenance is the evidence the operator reviewed: a source kind, the
// licensor's/public page URL, the observation date, and `verified: true`.
// An incomplete citation is not a fact worth storing, so it is omitted.
export function provenanceComplete(record) {
  return nonEmpty(record?.source_kind)
    && citationComplete(record);
}

// An asset record has no source kind: it must cite the licensor's own page,
// the observation date and the human verification (§5).
export function citationComplete(record) {
  return typeof record?.source_url === 'string'
    && HTTP_URL.test(record.source_url.trim())
    && nonEmpty(record.observed_at)
    && Number.isFinite(Date.parse(record.observed_at))
    && record.verified === true;
}

// §6 fact decision table, in contract order. `context` carries the live
// lead row the brief belongs to:
//   { lead: { business_name, city }, channel: { public_email, contact_url, contact_verified } }
// The two extra checks after the contracted ones only tighten acceptance:
// a brief may not rename the lead it is filed under, and a channel fact is
// usable only at the exact value the ingestion contract stored as verified.
export function classifyFact(fact, context = {}) {
  if (PROHIBITED_FACT_KINDS.includes(fact?.kind)) {
    return { decision: 'refuse_brief', reason: 'prohibited_kind' };
  }
  if (!FACT_KINDS.includes(fact?.kind)) {
    return { decision: 'refuse_brief', reason: 'uncontracted_kind' };
  }
  if (fact.value === null || fact.value === undefined) {
    return { decision: 'omit_fact', reason: 'unknown' };
  }
  if (!provenanceComplete(fact)) {
    return { decision: 'omit_fact', reason: 'provenance_incomplete_or_unverified' };
  }
  if (!SOURCE_KINDS.includes(fact.source_kind)) {
    return { decision: 'omit_fact', reason: 'unknown_source' };
  }
  if (fact.source_kind === 'state_filing' && !REGISTRATION_FACT_KINDS.includes(fact.kind)) {
    return { decision: 'omit_fact', reason: 'filing_is_not_operation' };
  }
  if (!sourceAllowed(fact.kind, fact.source_kind)) {
    return { decision: 'omit_fact', reason: 'source_not_allowed_for_kind' };
  }
  const lead = context.lead;
  if (lead && (fact.kind === 'business_name' || fact.kind === 'city')) {
    const stored = String(lead[fact.kind] ?? '').trim().toLowerCase();
    if (stored !== String(fact.value).trim().toLowerCase()) {
      return { decision: 'omit_fact', reason: 'conflicts_with_lead_record' };
    }
  }
  if (CHANNEL_FACT_KINDS.includes(fact.kind)) {
    const channel = context.channel;
    const usable = channel?.contact_verified === 'yes' ? channel[fact.kind] : '';
    if (String(usable ?? '') !== String(fact.value)) {
      return { decision: 'omit_fact', reason: 'channel_not_accepted_by_ingestion' };
    }
  }
  return { decision: 'accept_fact', reason: 'verified_public_fact' };
}

// §6 asset decision table, in contract order.
export function classifyAsset(asset) {
  if (!ASSET_KINDS.includes(asset?.kind)) {
    return { decision: 'refuse_asset', reason: 'uncontracted_asset_kind' };
  }
  if (!ASSET_LICENSES.includes(asset.license)) {
    return { decision: 'refuse_asset', reason: 'license_not_allowed' };
  }
  if (!citationComplete(asset)) {
    return { decision: 'refuse_asset', reason: 'provenance_incomplete_or_unverified' };
  }
  if (asset.license === 'CC-BY-4.0' && !nonEmpty(asset.attribution)) {
    return { decision: 'refuse_asset', reason: 'attribution_required' };
  }
  if (asset.license === 'purchased-commercial' && !nonEmpty(asset.proof)) {
    return { decision: 'refuse_asset', reason: 'proof_required' };
  }
  return { decision: 'accept_asset', reason: 'licensed_asset' };
}

// §3 value shapes, checked only for a fact the decision table accepted. A
// malformed accepted value is invalid input (not an unknown), so the caller
// refuses the whole brief rather than silently rewriting it.
export function validateFactValue(fact) {
  switch (fact.kind) {
    case 'hours': {
      const value = fact.value;
      if (!isObject(value)) return { ok: false, reason: 'hours_must_be_a_day_map' };
      const days = Object.keys(value);
      if (days.length === 0) return { ok: false, reason: 'hours_map_empty' };
      for (const day of days) {
        if (!DAYS.includes(day)) return { ok: false, reason: 'hours_day_unknown' };
        const intervals = value[day];
        if (intervals === 'closed') continue;
        if (!Array.isArray(intervals) || intervals.length === 0) {
          return { ok: false, reason: 'hours_interval_required' };
        }
        for (const interval of intervals) {
          if (!Array.isArray(interval) || interval.length !== 2
            || !TIME.test(interval[0]) || !TIME.test(interval[1])
            || !(interval[0] < interval[1])) {
            return { ok: false, reason: 'hours_interval_invalid' };
          }
        }
      }
      return { ok: true };
    }
    case 'services': {
      const value = fact.value;
      if (!Array.isArray(value) || value.length === 0) {
        return { ok: false, reason: 'services_must_be_non_empty' };
      }
      if (new Set(value).size !== value.length) return { ok: false, reason: 'services_duplicate' };
      if (value.some((service) => !nonEmpty(service))) {
        return { ok: false, reason: 'services_name_invalid' };
      }
      return { ok: true };
    }
    case 'credential': {
      const value = fact.value;
      if (!isObject(value)
        || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(['identifier', 'type'])) {
        return { ok: false, reason: 'credential_shape_invalid' };
      }
      if (!CREDENTIAL_TYPES.includes(value.type)) return { ok: false, reason: 'credential_type_not_allowed' };
      if (!nonEmpty(value.identifier)) return { ok: false, reason: 'credential_identifier_invalid' };
      return { ok: true };
    }
    default:
      return nonEmpty(fact.value)
        ? { ok: true }
        : { ok: false, reason: 'fact_value_must_be_non_empty_string' };
  }
}

// A bundle path is site-relative and cannot climb out of the delivered file
// set. A path that fails this is not an asset to refuse -- it is a malformed
// brief, refused before anything is written.
export function assetPathValid(path) {
  if (!nonEmpty(path) || path.length > MAX_PATH_LENGTH) return false;
  if (/[\u0000-\u001f\\]/.test(path)) return false;
  if (path.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(path)) return false;
  if (path.includes('?') || path.includes('#') || path.includes('..')) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

const exactKeys = (value, keys) => isObject(value)
  && Object.keys(value).length === keys.length
  && Object.keys(value).every((key) => keys.includes(key));

export function leadIdValid(leadId) {
  return typeof leadId === 'string' && LEAD_ID.test(leadId);
}

function invalid(field, reason) {
  return { status: 422, error: 'brief_invalid', field, reason };
}

/**
 * Validate the contract §1 envelope against the token's workspace and the
 * pure rules. Returns `{ ok: true, ... }` on success, or `{ ok: false,
 * status, error, ... }`. A prohibited or uncontracted kind refuses the whole
 * brief with `error: 'brief_refused'` before any other shape is considered.
 *
 * The workspace in the body never decides: it must equal the token's, or the
 * request is refused (`workspace_mismatch`) and nothing is written.
 */
export function validateBriefEnvelope(body, workspaceId) {
  if (!isObject(body)) return { ok: false, ...invalid('body', 'must_be_an_object') };
  if (body.schema_version !== 1) {
    return { ok: false, status: 422, error: 'unsupported_schema_version' };
  }
  if (!Object.keys(body).every((key) => ENVELOPE_KEYS.includes(key))) {
    const field = Object.keys(body).find((key) => !ENVELOPE_KEYS.includes(key));
    return { ok: false, ...invalid(field, 'unknown_field') };
  }
  if (body.kind !== undefined && body.kind !== 'business-brief') {
    return { ok: false, ...invalid('kind', 'kind_invalid') };
  }
  if (!UUID.test(body.workspace_id ?? '')) {
    return { ok: false, ...invalid('workspace_id', 'workspace_id_must_be_a_lowercase_uuid') };
  }
  if (body.workspace_id !== workspaceId) {
    return { ok: false, status: 403, error: 'workspace_mismatch' };
  }
  if (!leadIdValid(body.lead_id)) {
    return { ok: false, ...invalid('lead_id', 'lead_id_must_be_the_mi_name_city_key') };
  }
  if (!Array.isArray(body.facts) || body.facts.length === 0) {
    return { ok: false, ...invalid('facts', 'facts_must_be_a_non_empty_array') };
  }
  if (body.facts.length > MAX_FACTS_PER_BRIEF) {
    return { ok: false, ...invalid('facts', 'facts_exceed_limit') };
  }
  if (body.assets !== undefined && !Array.isArray(body.assets)) {
    return { ok: false, ...invalid('assets', 'assets_must_be_an_array') };
  }
  const assets = body.assets ?? [];
  if (assets.length > MAX_ASSETS_PER_BRIEF) {
    return { ok: false, ...invalid('assets', 'assets_exceed_limit') };
  }

  const refusedKinds = [];
  const seenKinds = new Set();
  for (const [index, fact] of body.facts.entries()) {
    if (!isObject(fact)) return { ok: false, ...invalid(`facts[${index}]`, 'must_be_an_object') };
    const unknownKey = Object.keys(fact).find((key) => !FACT_KEYS.includes(key));
    if (unknownKey) return { ok: false, ...invalid(`facts[${index}].${unknownKey}`, 'unknown_field') };
    if (!nonEmpty(fact.kind)) return { ok: false, ...invalid(`facts[${index}].kind`, 'kind_required') };
    if (PROHIBITED_FACT_KINDS.includes(fact.kind)) {
      refusedKinds.push(fact.kind);
      continue;
    }
    if (!FACT_KINDS.includes(fact.kind)) {
      refusedKinds.push(fact.kind);
      continue;
    }
    if (!('value' in fact)) return { ok: false, ...invalid(`facts[${index}].value`, 'value_required') };
    if (seenKinds.has(fact.kind)) {
      return { ok: false, ...invalid(`facts[${index}].kind`, 'duplicate_fact_kind') };
    }
    seenKinds.add(fact.kind);
  }
  if (refusedKinds.length > 0) {
    const prohibited = refusedKinds.some((kind) => PROHIBITED_FACT_KINDS.includes(kind));
    return {
      ok: false,
      status: 422,
      error: 'brief_refused',
      reason: prohibited ? 'prohibited_kind' : 'uncontracted_kind',
      kinds: [...new Set(refusedKinds)].sort(),
    };
  }

  const seenPaths = new Set();
  for (const [index, asset] of assets.entries()) {
    if (!isObject(asset)) return { ok: false, ...invalid(`assets[${index}]`, 'must_be_an_object') };
    const unknownKey = Object.keys(asset).find((key) => !ASSET_KEYS.includes(key));
    if (unknownKey) return { ok: false, ...invalid(`assets[${index}].${unknownKey}`, 'unknown_field') };
    if (!assetPathValid(asset.path)) {
      return { ok: false, ...invalid(`assets[${index}].path`, 'asset_path_invalid') };
    }
    if (seenPaths.has(asset.path)) {
      return { ok: false, ...invalid(`assets[${index}].path`, 'duplicate_asset_path') };
    }
    seenPaths.add(asset.path);
    if (asset.attribution !== undefined && typeof asset.attribution !== 'string') {
      return { ok: false, ...invalid(`assets[${index}].attribution`, 'attribution_must_be_a_string') };
    }
    if (asset.proof !== undefined && typeof asset.proof !== 'string') {
      return { ok: false, ...invalid(`assets[${index}].proof`, 'proof_must_be_a_string') };
    }
  }

  return {
    ok: true,
    body: { ...body, assets },
    facts: body.facts,
    assets,
    refused: refusedKinds,
  };
}

// A recorded verification belongs to a human, not a self-reporting pipeline.
// This mirrors the G3 reviewer guard (src/approval/approval-rules.mjs): an
// actor whose first segment names automation is refused fail-closed. It is a
// guard against obvious self-verification, not identity proof.
export const NON_HUMAN_ACTORS = Object.freeze([
  'agent', 'automation', 'auto', 'bot', 'pipeline', 'system', 'workflow', 'ai', 'n8n',
]);

export function isHumanActor(actor) {
  const value = typeof actor === 'string' ? actor.trim().toLowerCase() : '';
  if (value === '') return false;
  return !NON_HUMAN_ACTORS.includes(value.split(':')[0]);
}
