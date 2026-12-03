// Executable rules for docs/contracts/VERSIONED-CLAIM-EXCHANGE.md
// (schema_version: 1). The fourth M4 bullet: the versioned claim
// exchange — a short-lived single-use opaque token, redeemed
// server-to-server, bound to one audience and one workspace tenant,
// that retrieves the private artifact with checksum and manifest
// verification, consumes retry-safely, and can be revoked. No
// arbitrary URL fetch or SSRF, no secrets or PII in query strings,
// no trusting client-supplied artifact IDs — and the exchange
// authorizes a delivery only, never a deployment.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage, no imports at all. Bridge requests, exchange tokens, claim
// logs, exchange logs and stored artifact records arrive as plain
// records and read back a verdict with a stable refusal code. The
// authenticated server origin's serve-time flow and
// tests/claim-exchange-check.mjs import this same module so the
// contract cannot drift from its enforcement — the role
// src/claim/direct-download-rules.mjs plays for the third M4 bullet.
//
// The cross-contract reads are imported at the check, not restated
// here: the claim states are the handoff contract's own nine,
// partitioned exactly as the direct-download contract partitions them;
// the owner-facing ticket's AAD and single-use rule are that
// contract's own; the stored bytes and digests are the artifact
// storage contract's own — the check derives each from the owning
// contract's own frozen text so this module cannot drift from the
// boundaries it serves.
//
// Layering: the artifact and claim records contract owns the claim
// record this exchange reads (no second record shape is added here);
// the owner verification contract owns the authorization that minted
// it; the handoff contract owns the owner-facing ticket, its
// presentation and its single-use consumption at L&O (this exchange
// consumes its own token, never the claim); the artifact storage
// contract owns the bytes and digests the delivery carries; the
// claim CTA contract owns the optional lo_handoff step that leads
// here; the M4 events workstream owns the vocabulary a consumed
// exchange projects into.

export const CLAIM_EXCHANGE_RULES_VERSION = 1;

// §2/§3 The two exchange seal purposes — per-purpose AAD, the shipped
// sealed-ticket pattern the handoff contract grounded. Each shape can
// only ever open under its own AAD: the owner-facing ticket
// (lead-engine-claim-ticket:v1, that contract's own) can never be
// replayed as a bridge request or a token, and neither exchange shape
// can be replayed as the other.
export const EXCHANGE_REQUEST_AAD = 'lead-engine-claim-exchange-request:v1';
export const EXCHANGE_TOKEN_AAD = 'lead-engine-claim-exchange-token:v1';

// §3 The audiences, one per direction: the bridge request is for Lead
// Engine's redemption service alone, and the token is issued to Launch
// & Own's bridge alone. A token minted for another provider's bridge
// is another token's audience and never redeems here — the audience
// binding is a field with its own refusal, never a comment.
export const EXCHANGE_REQUEST_AUDIENCE = 'lead-engine';
export const EXCHANGE_TOKEN_AUDIENCE = 'launch-and-own';

// §2 The 60-second bridge lifetime the handoff contract already named
// ("a server-to-server re-mint uses L&O's 60-second bridge-ticket
// lifetime — not the 24-hour owner-facing ticket"). The live window is
// [iat, exp): exp exclusive, no skew allowance (contract open point 6).
export const EXCHANGE_TOKEN_LIFETIME_SECONDS = 60;

// §3/§4 The exchange route pair: two frozen literals, POST-only, never
// a query string. Nothing identity-shaped ever rides a URL at this
// boundary — the sealed blobs ride POST bodies.
export const EXCHANGE_ROUTES = {
  mint: '/v1/claim-exchange/mint',
  redeem: '/v1/claim-exchange/redeem'
};

// §3 The bridge request allowlist: the opened owner-facing ticket's
// binding, sealed. aad rides the presented record as the seal parameter
// the way the handoff fixture's own ticket carries it. An invented
// field — a url, an account hint, a session id — refuses by shape
// before it can imply anything.
export const EXCHANGE_REQUEST_FIELDS = [
  'aad', 'v', 'kind', 'aud', 'claim_id', 'workspace_id', 'owner_ref',
  'artifact_id', 'bundle_sha256', 'iat', 'exp'
];

// §2 The token allowlist: binding only, never a copy of the claim. No
// lead_ref, no owner_ref, no tier — the owner-facing ticket already
// carried the lead and the tier to L&O; the token is an
// artifact-delivery credential and cannot leak what it never carried.
export const EXCHANGE_TOKEN_FIELDS = [
  'aad', 'v', 'kind', 'aud', 'exchange_id', 'claim_id', 'workspace_id',
  'artifact_id', 'bundle_sha256', 'iat', 'exp'
];

// §4 The redemption body allowlist: the opaque blob alone. There is
// nothing to fetch and nowhere to point; an artifact id or a url
// riding the body refuses by shape — never trust a client-supplied
// artifact id, and never hand anyone a place to fetch from.
export const REDEEM_REQUEST_FIELDS = ['token'];

// §2 The exchange id pattern: fresh per mint, the single-use
// idempotency key the exchange log records under a unique constraint.
export const EXCHANGE_ID_PATTERN = /^xch_[0-9a-f]{20}$/;

// The claim and claimant patterns are the owning contracts' own
// (records §3, verification §1).
export const CLAIM_ID_PATTERN = /^claim_[0-9a-f]{20}$/;
export const OWNER_REF_PATTERN = /^ovr_[0-9a-f]{20}$/;

// §3/§4 The handoff contract's own §5 claim states, partitioned exactly
// as the direct-download contract partitions them: every live,
// outcome or security-recorded state still exchanges (no ownership
// ends at the provider boundary, and a consumed or replay-denied
// ticket never consumed the site), while the ownership-ending two
// alone refuse. The check asserts the partition covers the handoff
// nine exactly and still equals the direct-download module's own, so
// a new state there fails here until this contract is re-frozen.
export const EXCHANGEABLE_CLAIM_STATES = [
  'minted', 'presented', 'exchanged', 'delivered', 'launched', 'abandoned', 'replay_denied'
];
export const EXCHANGE_REFUSING_STATES = ['revoked', 'expired'];

// §5 The delivery envelope allowlist: the manifest and the digests,
// never a pointer. A url, an account or repository grant, a deploy or
// publish authorization riding the envelope refuses overprivileged —
// the exchange hands over bytes, it never grants anything.
export const DELIVERY_FIELDS = [
  'schema_version', 'kind', 'exchange_id', 'manifest', 'bundle_zip_sha256'
];

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'exchange_route_forbidden',
  'exchange_request_malformed', 'exchange_request_invalid', 'exchange_audience_mismatch',
  'claim_unauthorized', 'artifact_version_mismatch', 'claim_revoked', 'claim_expired',
  'exchange_redeem_malformed', 'exchange_token_malformed', 'exchange_token_invalid',
  'exchange_token_expired', 'exchange_replay_denied',
  'bundle_unavailable', 'bundle_mismatch',
  'exchange_delivery_malformed', 'exchange_delivery_overprivileged'
];

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const BUNDLE_SHA256_PATTERN = /^[0-9a-f]{64}$/;

// The sealed-shape discipline shared by both messages: the presented
// record must be an object carrying exactly the frozen field set —
// shape before values, so an invented field refuses before it can
// imply anything.
const hasExactFields = (record, allowlist) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const keys = Object.keys(record);
  if (keys.length !== allowlist.length) return false;
  for (const field of allowlist) {
    if (!(field in record)) return false;
  }
  for (const key of keys) {
    if (!allowlist.includes(key)) return false;
  }
  return true;
};

// The live-window rule both sealed shapes share: an integer window of
// at most the bridge lifetime, and the clock inside [iat, exp).
const hasLiveWindow = (shape, now) => Number.isInteger(shape.iat) && Number.isInteger(shape.exp)
  && shape.exp > shape.iat
  && (shape.exp - shape.iat) <= EXCHANGE_TOKEN_LIFETIME_SECONDS
  && now >= shape.iat && now < shape.exp;

// §3 authorizeMint — the bridge request gate. The request's ids are
// claims to verify against the workspace's own claim log, never
// addresses to resolve; the minted binding is projected from the
// record's own values. Guards in order; the first refusal wins: the
// frozen route, the shape, the seal and purpose, the audience, then
// the record: no log, a foreign workspace, a tampered binding, the
// ownership-ending states — then the mint, repeatable by design.
export function authorizeMint(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'exchange_request_malformed' };
  }
  // The frozen route: POST only, the mint literal as-is, never a
  // query string — nothing identity-shaped rides a URL here.
  if (input.method !== 'POST'
    || typeof input.route !== 'string'
    || input.route.includes('?')
    || input.route !== EXCHANGE_ROUTES.mint) {
    return { ok: false, refusal: 'exchange_route_forbidden' };
  }
  const presented = input.presented;
  if (!hasExactFields(presented, EXCHANGE_REQUEST_FIELDS)) {
    return { ok: false, refusal: 'exchange_request_malformed' };
  }
  // The seal and the purpose: a blob sealed under another purpose's
  // AAD — the owner-facing ticket's, an exchange token's — can never
  // open at the mint.
  if (presented.aad !== EXCHANGE_REQUEST_AAD) {
    return { ok: false, refusal: 'exchange_request_invalid' };
  }
  if (presented.v !== 1 || presented.kind !== 'claim-exchange-request') {
    return { ok: false, refusal: 'exchange_request_invalid' };
  }
  // The audience: the request is for Lead Engine's bridge alone.
  if (presented.aud !== EXCHANGE_REQUEST_AUDIENCE) {
    return { ok: false, refusal: 'exchange_audience_mismatch' };
  }
  if (!isNonEmptyString(presented.workspace_id) || !isNonEmptyString(presented.artifact_id)
    || !CLAIM_ID_PATTERN.test(presented.claim_id)
    || !OWNER_REF_PATTERN.test(presented.owner_ref)
    || !BUNDLE_SHA256_PATTERN.test(presented.bundle_sha256)) {
    return { ok: false, refusal: 'exchange_request_invalid' };
  }
  const now = input.now;
  if (!Number.isInteger(now) || !hasLiveWindow(presented, now)) {
    return { ok: false, refusal: 'exchange_request_invalid' };
  }
  const claims = input.claims ?? [];
  if (!Array.isArray(claims)) {
    return { ok: false, refusal: 'exchange_request_malformed' };
  }
  // The no-record refusal: only a claim in this workspace's own log
  // authorizes an exchange — a record from another workspace is not a
  // match at all; scope by workspace from day one.
  const matches = [];
  for (const claim of claims) {
    if (!claim || typeof claim !== 'object' || Array.isArray(claim)) continue;
    if (claim.claim_id !== presented.claim_id) continue;
    if (claim.workspace_id !== presented.workspace_id) continue;
    matches.push(claim);
  }
  if (matches.length === 0) {
    return { ok: false, refusal: 'claim_unauthorized' };
  }
  const claim = matches[0];
  // The binding cross-check: the client-supplied ids are verified
  // against the record, never used to resolve storage. A different
  // artifact id is another version's claim; a changed digest under
  // the same id is tampering, not a version.
  if (claim.owner_ref !== presented.owner_ref
    || claim.artifact_id !== presented.artifact_id
    || claim.bundle_sha256 !== presented.bundle_sha256) {
    return { ok: false, refusal: 'artifact_version_mismatch' };
  }
  // The ownership-ending states refuse, each with its own name; every
  // other frozen state still exchanges — no ownership ends at the
  // provider boundary. Out-of-vocabulary fails closed.
  if (claim.state === 'revoked') return { ok: false, refusal: 'claim_revoked' };
  if (claim.state === 'expired') return { ok: false, refusal: 'claim_expired' };
  if (!EXCHANGEABLE_CLAIM_STATES.includes(claim.state)) {
    return { ok: false, refusal: 'claim_unauthorized' };
  }
  // The mint: projected from the record's own values, never echoed
  // from the request. The runtime seals exactly this, plus a fresh
  // exchange_id and an iat/exp window within the bridge lifetime.
  return {
    ok: true,
    mint: {
      v: 1,
      kind: 'claim-exchange-token',
      aud: EXCHANGE_TOKEN_AUDIENCE,
      claim_id: claim.claim_id,
      workspace_id: claim.workspace_id,
      artifact_id: claim.artifact_id,
      bundle_sha256: claim.bundle_sha256,
      lifetime_seconds: EXCHANGE_TOKEN_LIFETIME_SECONDS
    }
  };
}

// §2 checkExchangeToken — the token's own shape, checked at the seal.
// Shape and values only: the claim log, the exchange log and the
// clock are the redemption's business. A token that cannot pass this
// was never minted by this contract.
export function checkExchangeToken(presented = {}) {
  if (!hasExactFields(presented, EXCHANGE_TOKEN_FIELDS)) {
    return { ok: false, refusal: 'exchange_token_malformed' };
  }
  if (presented.aad !== EXCHANGE_TOKEN_AAD) {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  if (presented.v !== 1 || presented.kind !== 'claim-exchange-token') {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  if (presented.aud !== EXCHANGE_TOKEN_AUDIENCE) {
    return { ok: false, refusal: 'exchange_audience_mismatch' };
  }
  if (!isNonEmptyString(presented.workspace_id) || !isNonEmptyString(presented.artifact_id)
    || !CLAIM_ID_PATTERN.test(presented.claim_id)
    || !EXCHANGE_ID_PATTERN.test(presented.exchange_id)
    || !BUNDLE_SHA256_PATTERN.test(presented.bundle_sha256)) {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  if (!Number.isInteger(presented.iat) || !Number.isInteger(presented.exp)
    || presented.exp <= presented.iat
    || (presented.exp - presented.iat) > EXCHANGE_TOKEN_LIFETIME_SECONDS) {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  return { ok: true, token: { ...presented } };
}

// §4 authorizeRedemption — the server-to-server redemption gate. The
// claim record is re-read at the counter (the mint's approval is worth
// nothing here), the store is verified before anything is consumed,
// and consumption is recorded exactly once: a retry inside the token's
// live window returns the identical delivery, a replay after it
// refuses. Guards in order; the first refusal wins.
export function authorizeRedemption(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'exchange_redeem_malformed' };
  }
  // The frozen route: POST only, the redeem literal as-is, never a
  // query string.
  if (input.method !== 'POST'
    || typeof input.route !== 'string'
    || input.route.includes('?')
    || input.route !== EXCHANGE_ROUTES.redeem) {
    return { ok: false, refusal: 'exchange_route_forbidden' };
  }
  // The outer body allowlist: the opaque blob alone. An artifact id, a
  // url, an account hint riding the body refuses by shape — there is
  // nothing to fetch and nowhere to point.
  const body = input.body;
  if (!hasExactFields(body, REDEEM_REQUEST_FIELDS)
    || !isNonEmptyString(body.token)) {
    return { ok: false, refusal: 'exchange_redeem_malformed' };
  }
  // The unseal: a blob that does not open under the token AAD — wrong
  // key, or a blob sealed for another purpose — is dead on arrival.
  const token = input.token;
  if (token === null || token === undefined) {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  if (!hasExactFields(token, EXCHANGE_TOKEN_FIELDS)) {
    return { ok: false, refusal: 'exchange_token_malformed' };
  }
  if (token.aad !== EXCHANGE_TOKEN_AAD) {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  if (token.v !== 1 || token.kind !== 'claim-exchange-token') {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  // The audience binding: a token minted for another bridge never
  // redeems here.
  if (token.aud !== EXCHANGE_TOKEN_AUDIENCE) {
    return { ok: false, refusal: 'exchange_audience_mismatch' };
  }
  if (!isNonEmptyString(token.workspace_id) || !isNonEmptyString(token.artifact_id)
    || !CLAIM_ID_PATTERN.test(token.claim_id)
    || !EXCHANGE_ID_PATTERN.test(token.exchange_id)
    || !BUNDLE_SHA256_PATTERN.test(token.bundle_sha256)) {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  // A token claiming a longer life than the bridge lifetime was never
  // minted by this contract.
  if (!Number.isInteger(token.iat) || !Number.isInteger(token.exp)
    || token.exp <= token.iat
    || (token.exp - token.iat) > EXCHANGE_TOKEN_LIFETIME_SECONDS) {
    return { ok: false, refusal: 'exchange_token_invalid' };
  }
  const claims = input.claims ?? [];
  if (!Array.isArray(claims)) {
    return { ok: false, refusal: 'exchange_redeem_malformed' };
  }
  // The record is re-read at the counter: only a claim in this
  // workspace's own log authorizes anything, whatever the mint said.
  const matches = [];
  for (const claim of claims) {
    if (!claim || typeof claim !== 'object' || Array.isArray(claim)) continue;
    if (claim.claim_id !== token.claim_id) continue;
    if (claim.workspace_id !== token.workspace_id) continue;
    matches.push(claim);
  }
  if (matches.length === 0) {
    return { ok: false, refusal: 'claim_unauthorized' };
  }
  const claim = matches[0];
  // The binding cross-check, again from the record.
  if (claim.artifact_id !== token.artifact_id
    || claim.bundle_sha256 !== token.bundle_sha256) {
    return { ok: false, refusal: 'artifact_version_mismatch' };
  }
  // Revocation is immediate at the counter — it outranks a retry, so
  // a claim revoked between mint and redemption never delivers.
  if (claim.state === 'revoked') return { ok: false, refusal: 'claim_revoked' };
  if (claim.state === 'expired') return { ok: false, refusal: 'claim_expired' };
  if (!EXCHANGEABLE_CLAIM_STATES.includes(claim.state)) {
    return { ok: false, refusal: 'claim_unauthorized' };
  }
  // The store is verified before anything is consumed: fail closed,
  // and nothing is consumed when nothing can be delivered.
  const artifact = input.artifact;
  if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)
    || !artifact.manifest || typeof artifact.manifest !== 'object'
    || Array.isArray(artifact.manifest)) {
    return { ok: false, refusal: 'bundle_unavailable' };
  }
  const manifest = artifact.manifest;
  if (manifest.workspace_id !== claim.workspace_id
    || manifest.artifact_id !== claim.artifact_id
    || manifest.bundle_sha256 !== claim.bundle_sha256
    || !BUNDLE_SHA256_PATTERN.test(artifact.bundle_zip_sha256 ?? '')) {
    return { ok: false, refusal: 'bundle_mismatch' };
  }
  // Consumption, recorded exactly once: an exchange record for this
  // exchange_id decides. Within the token's live window a retry is an
  // answer, not a replay — the identical delivery again, first false;
  // at or past exp the window is closed and the replay refuses. A
  // token never consumed and past its window simply expired.
  const exchanges = input.exchanges ?? [];
  if (!Array.isArray(exchanges)) {
    return { ok: false, refusal: 'exchange_redeem_malformed' };
  }
  const now = input.now;
  if (!Number.isInteger(now)) {
    return { ok: false, refusal: 'exchange_redeem_malformed' };
  }
  const consumed = exchanges.some((entry) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
    && entry.exchange_id === token.exchange_id);
  if (consumed) {
    if (now >= token.exp) {
      return { ok: false, refusal: 'exchange_replay_denied' };
    }
    return { ok: true, first: false, delivery: {
      schema_version: 1,
      kind: 'claim-exchange-delivery',
      exchange_id: token.exchange_id,
      manifest,
      bundle_zip_sha256: artifact.bundle_zip_sha256
    } };
  }
  if (now >= token.exp) {
    return { ok: false, refusal: 'exchange_token_expired' };
  }
  return { ok: true, first: true, delivery: {
    schema_version: 1,
    kind: 'claim-exchange-delivery',
    exchange_id: token.exchange_id,
    manifest,
    bundle_zip_sha256: artifact.bundle_zip_sha256
  } };
}

// §5 checkDeliveryEnvelope — the delivery's own shape. The allowlist
// is the anti-grant teeth: a url, an account or repository grant, a
// deploy or publish authorization riding the envelope refuses
// overprivileged — the exchange hands over bytes, it never grants
// anything, and the envelope cannot even claim authority it must
// never have.
export function checkDeliveryEnvelope(delivery = {}) {
  if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery)) {
    return { ok: false, refusal: 'exchange_delivery_malformed' };
  }
  for (const field of Object.keys(delivery)) {
    if (!DELIVERY_FIELDS.includes(field)) {
      return { ok: false, refusal: 'exchange_delivery_overprivileged' };
    }
  }
  for (const field of DELIVERY_FIELDS) {
    if (!(field in delivery)) return { ok: false, refusal: 'exchange_delivery_malformed' };
  }
  if (delivery.schema_version !== 1 || delivery.kind !== 'claim-exchange-delivery') {
    return { ok: false, refusal: 'exchange_delivery_malformed' };
  }
  if (!EXCHANGE_ID_PATTERN.test(delivery.exchange_id)) {
    return { ok: false, refusal: 'exchange_delivery_malformed' };
  }
  if (!delivery.manifest || typeof delivery.manifest !== 'object'
    || Array.isArray(delivery.manifest)) {
    return { ok: false, refusal: 'exchange_delivery_malformed' };
  }
  if (!BUNDLE_SHA256_PATTERN.test(delivery.bundle_zip_sha256 ?? '')) {
    return { ok: false, refusal: 'exchange_delivery_malformed' };
  }
  return { ok: true, delivery: { ...delivery } };
}
