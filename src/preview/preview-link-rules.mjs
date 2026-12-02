// Executable rules for docs/contracts/PREVIEW-LINKS-AND-SAFETY.md
// (schema_version: 1). The first M3 bullet: opaque high-entropy
// per-prospect preview links, expiry and revocation, no searchable
// directory, noindex/noarchive and cache controls, the unofficial marking
// of unsolicited concepts, and no active business forms, payments, or
// misleading impersonation.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage. Callers project a stored link record to
// { revoked_at, expires_at } plus the pinned version's
// { approval_state, qa_result }, the lead's suppression flag, and the
// served file's SHA-256 against the manifest's; requests arrive as plain
// records and read back a serve decision or a refusal with a stable code.
// The serve-time preview flow and tests/preview-links-check.mjs import
// this same module so the contract cannot drift from its enforcement —
// the role src/lead-rules.js plays for V1 and src/approval/approval-rules.mjs
// for the G3 gate.
//
// Layering: the artifact versions and storage contract owns the stored
// versions and the single-bytes guarantee; the generation approval
// contract owns the human gate and the outreach-eligibility derivation
// mirrored below; the public contact verification and lead store
// contracts own suppression. Nothing here restates their fields; a
// disagreement loses to the owning contract.

import { createHash } from 'node:crypto';

export const PREVIEW_LINK_RULES_VERSION = 1;

// §1 Token shape: 22–64 chars of an URL-safe unpadded charset covers
// base64url of ≥16 CSPRNG bytes (22 chars = 128 bits) and base32/hex
// spellings of the same entropy. The CSPRNG itself is a serve-time
// property offline checks cannot observe; the guards below refuse every
// guessable spelling a generator could produce instead.
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
export const TOKEN_MIN_ENTROPY_BITS = 128;

// §2 Expiry: every link is issued with the frozen default TTL. A longer
// grant is refused; per-workspace configuration is an open point, not a
// per-lead adjustment by the pipeline.
export const DEFAULT_TTL_DAYS = 30;
export const MAX_TTL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// §5 Payment denylist: defense-in-depth over the served page — the
// export contract already forbids external references outright, so this
// layer exists so an accident fails loudly and offline.
export const PAYMENT_DENYLIST = [
  'paypal.com', 'stripe.com', 'venmo.com', 'cash.app', 'squareup.com'
];

// Stable refusal vocabulary (contract §3, §4, §5). Adding a code is a
// contract change and needs a fixture re-freeze.
export const REFUSAL_CODES = [
  // issuance (§3)
  'malformed_token', 'derived_token', 'invalid_expiry', 'ttl_exceeds_max',
  'version_not_eligible', 'live_link_exists', 'unknown_supersedes',
  // resolution (§4)
  'method_not_handled', 'unknown_token', 'link_revoked', 'link_expired',
  'lead_suppressed', 'hash_mismatch',
  // serve-time chrome (§5)
  'business_name_required', 'not_html_page', 'banner_missing',
  'banner_hidden', 'banner_wording', 'banner_not_text',
  'robots_meta_missing', 'form_method_post', 'formaction_attribute',
  'payment_mechanism'
];

// §5 The serve-time chrome, canonical: the preview origin injects exactly
// these bytes and this header set; they are never stored under files/ or
// baked into the export. The banner is plain visible markup — no
// stylesheet is needed to see it, and none may hide it.
export const PREVIEW_CHROME = {
  bannerHtml:
    '<div id="unofficial-preview-banner" role="note"><p>'
    + '<strong>Concept preview — unofficial.</strong> '
    + '360Web Solutions prepared this unsolicited website concept for {business_name}. '
    + 'It is not {business_name}\'s website and is not affiliated with or endorsed by {business_name}. '
    + 'Nothing here is for sale; no payment or account is required.'
    + '</p></div>',
  robotsMetaHtml: '<meta name="robots" content="noindex, noarchive">',
  safeFailureHtml:
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    + '<title>Preview unavailable</title>\n'
    + '<meta name="robots" content="noindex, noarchive">\n</head>\n<body>\n'
    + '<p>This preview link is not available.</p>\n</body>\n</html>\n',
  safeFailureStatus: 404
};

// §4/§5 Headers on every response the origin sends — served pages and
// safe failures alike. noindex/noarchive are the bullet's exclusion
// signal; private/no-store makes expiry and revocation take effect on
// the next request.
export const SERVE_HEADERS = {
  'X-Robots-Tag': 'noindex, noarchive',
  'Cache-Control': 'private, no-store'
};

// §1 The origin's robots.txt: disallow everything — the real no-directory
// guarantees are the unguessable token and fail-closed resolution.
export const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

const BANNER_ID = 'unofficial-preview-banner';
export const BANNER_MARKERS = ['unofficial', 'unsolicited', 'not affiliated'];
const HEX64 = /^[a-f0-9]{64}$/;

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
export const tokenSha256 = (token) => sha256(token);

const isoInstant = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value));

// Mirrors the generation approval contract §4 outreach-eligibility
// derivation (approved + QA pass only). That contract owns the rule;
// keep this copy in sync by contract review, not drift — the offline
// check cross-rehearses both derivations over the same frozen versions.
const outreachEligible = (version) =>
  version?.approval_state === 'approved' && version?.qa_result === 'pass';

// §3 guard 2: a token must never encode what it points at. The internal
// identifiers in full, plus every ≥4-letter word of the business name
// and city, are refused as substrings — a refused token is re-rolled,
// never weakened.
const identifierFragments = (identifiers) => {
  const { workspace_id, lead_ref, artifact_id, business_name, city } = identifiers ?? {};
  const words = `${business_name ?? ''} ${city ?? ''}`
    .toLowerCase().split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4);
  return [workspace_id, lead_ref, artifact_id]
    .filter((value) => typeof value === 'string' && value).concat(words);
};

// §3 Issuance, guards in the contract's order; the first refusal wins.
// Only an outreach-eligible version may get a live link, so rejected
// output cannot be previewed by construction (the approval contract's
// derived rule), and at most one live link exists per prospect: a
// reissue must name the link it supersedes.
export function issueLink(input) {
  const { token, identifiers, version, issued_at, expires_at,
    supersedes = null, live_link = null } = input ?? {};
  // 1. Token shape: unguessable by spelling, not by hope.
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    return { ok: false, refusal: 'malformed_token' };
  }
  // 2. Opacity: no internal identifiers, no name/city fragments.
  const lower = token.toLowerCase();
  if (identifierFragments(identifiers)
    .some((fragment) => lower.includes(String(fragment).toLowerCase()))) {
    return { ok: false, refusal: 'derived_token' };
  }
  // 3/4. Expiry: a valid instant after issuance, bounded by the TTL.
  if (!isoInstant(issued_at) || !isoInstant(expires_at)
    || Date.parse(expires_at) <= Date.parse(issued_at)) {
    return { ok: false, refusal: 'invalid_expiry' };
  }
  if (Date.parse(expires_at) - Date.parse(issued_at) > MAX_TTL_DAYS * DAY_MS) {
    return { ok: false, refusal: 'ttl_exceeds_max' };
  }
  // 5. The human gate already spoke: only an approved, QA-passed version.
  if (!outreachEligible(version)) return { ok: false, refusal: 'version_not_eligible' };
  // 6/7. One live link per prospect; supersede it explicitly and by name.
  if (live_link && !supersedes) return { ok: false, refusal: 'live_link_exists' };
  if (supersedes && supersedes !== live_link) return { ok: false, refusal: 'unknown_supersedes' };
  return {
    ok: true,
    record: {
      schema_version: 1,
      kind: 'preview-link-record',
      workspace_id: identifiers.workspace_id,
      lead_ref: identifiers.lead_ref,
      artifact_id: identifiers.artifact_id,
      token_sha256: sha256(token),
      issued_at,
      expires_at,
      supersedes,
      revoked_at: null,
      revoked_by: null,
      revoke_reason: null
    }
  };
}

// §3 Explicit revocation — the safe direction: it only ever removes
// access, so the guard set is minimal and auditable. A revocation is an
// append-only record; the caller's store keeps every field the contract
// §2 requires (a valid instant, a non-empty identity, a reason).
export function revokeLink(record) {
  if (!record || typeof record.token_sha256 !== 'string' || !HEX64.test(record.token_sha256)) {
    return { ok: false, refusal: 'unknown_token' };
  }
  if (record.revoked_at) return { ok: false, refusal: 'link_revoked' };
  return { ok: true, revoked_at: null, revoked_by: null, revoke_reason: null };
}

// §4 Resolution, guards in the contract's order; the first refusal wins
// and every refusal is answered with the one indistinguishable safe
// failure (§5) — never with a reason. The origin projects the stored
// link, the pinned version's stored approval/QA state, the lead's
// suppression, and the served file's hash against the manifest's.
export function resolveLink(request, now) {
  const { method, token, link, version, suppressed, file_sha256, manifest_sha256 } = request ?? {};
  // 1. The preview origin serves static files only: no form handler, no
  //    checkout, no payment path exists to probe.
  if (method !== 'GET' && method !== 'HEAD') return { ok: false, refusal: 'method_not_handled' };
  // 2. Token shape before lookup, so probing learns nothing about the store.
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    return { ok: false, refusal: 'malformed_token' };
  }
  // 3. Lookup by hash — the caller found the record; the module re-pins it.
  if (!link || typeof link.token_sha256 !== 'string' || link.token_sha256 !== sha256(token)) {
    return { ok: false, refusal: 'unknown_token' };
  }
  // 4/5. Revocation and expiry, revocation binding first.
  if (link.revoked_at) return { ok: false, refusal: 'link_revoked' };
  if (!isoInstant(now) || !isoInstant(link.expires_at) || Date.parse(now) >= Date.parse(link.expires_at)) {
    return { ok: false, refusal: 'link_expired' };
  }
  // 6. Eligibility re-derived at serve: a G3 revoke after issuance, or a
  //    stored invariant violation, dies here.
  if (!outreachEligible(version)) return { ok: false, refusal: 'version_not_eligible' };
  // 7. Suppression read at serve, never cached on the link — an opt-out
  //    takes effect on the next request without touching any record.
  if (suppressed) return { ok: false, refusal: 'lead_suppressed' };
  // 8. Serve-time byte re-verification (storage contract §5): unverified
  //    bytes are never served, whatever the reason.
  if (typeof file_sha256 !== 'string' || typeof manifest_sha256 !== 'string'
    || file_sha256 !== manifest_sha256) {
    return { ok: false, refusal: 'hash_mismatch' };
  }
  return { ok: true, headers: SERVE_HEADERS };
}

// §5 Wrap a delivered HTML page with the serve-time chrome: robots meta
// into <head>, the unofficial banner as the first content in <body>.
// The delivered bytes are untouched otherwise — the export stays exactly
// what the ZIP holds.
export function wrapServedPage(html, { business_name } = {}) {
  if (typeof html !== 'string' || !/<\/head>/i.test(html) || !/<body\b[^>]*>/i.test(html)) {
    return { ok: false, refusal: 'not_html_page' };
  }
  if (typeof business_name !== 'string' || !business_name.trim()) {
    return { ok: false, refusal: 'business_name_required' };
  }
  const name = business_name.trim();
  const banner = PREVIEW_CHROME.bannerHtml.replaceAll('{business_name}', () => name);
  const wrapped = html
    .replace(/<\/head>/i, (closing) => PREVIEW_CHROME.robotsMetaHtml + closing)
    .replace(/(<body\b[^>]*>)/i, (opening) => opening + banner);
  // Self-checking: the injection must actually have happened.
  if (!wrapped.includes(PREVIEW_CHROME.robotsMetaHtml) || !wrapped.includes(banner)) {
    return { ok: false, refusal: 'not_html_page' };
  }
  return { ok: true, html: wrapped };
}

// §5 Validate a served page against the chrome and content-safety rules,
// first refusal by the contract's precedence. The banner checks come
// first because an unmarked concept preview is the worst failure, then
// robots, then forms and payments.
export function checkServedPage(html) {
  if (typeof html !== 'string') return { ok: false, refusal: 'banner_missing' };
  // The banner element, opening tag in full: the id anchors it and the
  // tag itself is what may or may not hide it.
  const bannerMatch = /<div\b[^>]*\bid="unofficial-preview-banner"[^>]*>/i.exec(html);
  if (!bannerMatch) return { ok: false, refusal: 'banner_missing' };
  const anchorIndex = bannerMatch.index;
  const bodyOpen = /<body\b[^>]*>/i.exec(html);
  if (!bodyOpen) return { ok: false, refusal: 'banner_missing' };
  // The banner is the first content in <body>: nothing but whitespace may
  // precede it, or it is treated as missing.
  const between = html.slice(bodyOpen.index + bodyOpen[0].length, anchorIndex);
  if (!/^\s*$/.test(between)) return { ok: false, refusal: 'banner_missing' };
  // The opening tag may not hide it.
  const openTag = bannerMatch[0];
  if (/\b(display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(\.0+)?)\b/i.test(openTag)
    || /\bhidden\b/i.test(openTag)) {
    return { ok: false, refusal: 'banner_hidden' };
  }
  // The banner text carries the markers; the id does not count as wording.
  const textStart = anchorIndex + openTag.length;
  const blockEnd = html.indexOf('</div>', textStart);
  const block = html.slice(textStart, blockEnd < 0 ? html.length : blockEnd).toLowerCase();
  if (!BANNER_MARKERS.every((marker) => block.includes(marker))) {
    return { ok: false, refusal: 'banner_wording' };
  }
  // Text-only: a banner carrying a form, link, image, or script becomes
  // its own outreach or tracking vector.
  if (/<(form|script|img|iframe|a|button|input|svg)\b/i.test(block)) {
    return { ok: false, refusal: 'banner_not_text' };
  }
  // noindex/noarchive on every served page.
  if (!html.includes(PREVIEW_CHROME.robotsMetaHtml)) {
    return { ok: false, refusal: 'robots_meta_missing' };
  }
  // No active business forms or payments, defense-in-depth over the
  // export contract's own no-network rules.
  if (/<form\b[^>]*\bmethod\s*=\s*["']?\s*post\b/i.test(html)) {
    return { ok: false, refusal: 'form_method_post' };
  }
  if (/\bformaction\s*=/i.test(html)) return { ok: false, refusal: 'formaction_attribute' };
  const lower = html.toLowerCase();
  if (PAYMENT_DENYLIST.some((host) => lower.includes(host))) {
    return { ok: false, refusal: 'payment_mechanism' };
  }
  return { ok: true };
}

// §4 The one safe failure: expired, revoked, unknown, suppressed,
// ineligible, and unverified all answer with this — so a scanner learns
// nothing about which tokens exist or why a token died.
export function safeFailureResponse() {
  return {
    status: PREVIEW_CHROME.safeFailureStatus,
    headers: SERVE_HEADERS,
    html: PREVIEW_CHROME.safeFailureHtml
  };
}
