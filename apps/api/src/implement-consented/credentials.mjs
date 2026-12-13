// Delivery credentials for the consented lifecycle events boundary
// (docs/contracts/CONSENTED-LIFECYCLE-EVENTS.md §3).
//
// One credential per workspace per direction. The contract's credential read
// is exactly three fields — `direction`, `workspace_id`, `key` — and the
// workspace always comes from the credential, never from the envelope body
// (the ingestion contract's own discipline).
//
// A deployment provisioned by an operator adds one operator-only field:
// `token_sha256`, the SHA-256 of the bearer token the receiving product
// presents. Only the hash is configured; the token itself lives in the
// caller's credential store (n8n Header Auth, the other product's secret
// config), never in this repository. A token that resolves to no credential
// authenticates nothing, and the envelope never becomes its own authority.
//
// The signing key is the same direction's key. The emitter signs; the
// receiver recomputes under its own provisioning. A key the receiver never
// provisioned cannot authenticate, however valid the arithmetic.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  DELIVERY_DIRECTIONS,
  DELIVERY_KIND,
  canonicalDeliveryBytes,
  checkEventRecord,
} from '../../../../src/events/lifecycle-events-rules.mjs';

const HEX64 = /^[0-9a-f]{64}$/;
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

function assertEntry(entry, index) {
  const label = `lifecycle credential[${index}]`;
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`${label} must be an object`);
  }
  if (!DELIVERY_DIRECTIONS.includes(entry.direction)) {
    throw new Error(`${label}.direction must be one of ${DELIVERY_DIRECTIONS.join(', ')}`);
  }
  if (!isNonEmptyString(entry.workspace_id)) {
    throw new Error(`${label}.workspace_id is required`);
  }
  if (!HEX64.test(entry.key ?? '')) {
    throw new Error(`${label}.key must be 64 lowercase hex characters`);
  }
  if (entry.token_sha256 !== undefined && entry.token_sha256 !== null
    && !HEX64.test(entry.token_sha256)) {
    throw new Error(`${label}.token_sha256 must be 64 lowercase hex characters when present`);
  }
}

/**
 * Validate and copy the configured credentials. A malformed entry refuses at
 * registration, never at delivery time, so a bad key cannot silently disable
 * authentication for one workspace.
 */
export function normalizeLifecycleCredentials(credentials = []) {
  if (!Array.isArray(credentials)) {
    throw new Error('lifecycle credentials must be an array');
  }
  return credentials.map((entry, index) => {
    assertEntry(entry, index);
    return Object.freeze({
      direction: entry.direction,
      workspace_id: entry.workspace_id,
      key: entry.key,
      token_sha256: entry.token_sha256 ?? null,
    });
  });
}

/**
 * The receiver's key-store read: resolve the presented bearer token to the
 * contract's three-field credential. No match is `null` — never a default
 * credential — and the comparison is timing-safe over the SHA-256 hashes.
 */
export function resolveLifecycleCredential({ token, credentials = [] } = {}) {
  if (typeof token !== 'string' || token.length === 0) return null;
  const presented = createHash('sha256').update(token, 'utf8').digest();
  for (const entry of credentials) {
    if (!entry || !HEX64.test(entry.token_sha256 ?? '')) continue;
    const expected = Buffer.from(entry.token_sha256, 'hex');
    if (expected.length !== presented.length) continue;
    if (timingSafeEqual(expected, presented)) {
      return {
        direction: entry.direction,
        workspace_id: entry.workspace_id,
        key: entry.key,
      };
    }
  }
  return null;
}

/** The emitter's credential read for one workspace and direction. */
export function credentialForDirection({ credentials = [], workspaceId, direction } = {}) {
  const entry = credentials.find((candidate) => candidate
    && candidate.direction === direction
    && candidate.workspace_id === workspaceId
    && HEX64.test(candidate.key ?? ''));
  return entry
    ? { direction: entry.direction, workspace_id: entry.workspace_id, key: entry.key }
    : null;
}

/**
 * Sign one event as a delivery envelope (§3): the frozen envelope allowlist,
 * HMAC-SHA256 over the contract's canonical bytes. A record the contract's own
 * validator would refuse is never signed — the emitter and the receiver answer
 * to the same `checkEventRecord`.
 */
export function signLifecycleDelivery({ event, deliveredAt, key } = {}) {
  if (!checkEventRecord(event).ok) {
    throw new Error('refusing to sign a lifecycle event the record gate would refuse');
  }
  if (typeof deliveredAt !== 'string' || !Number.isFinite(Date.parse(deliveredAt))) {
    throw new Error('refusing to sign a delivery without a finite delivered_at');
  }
  if (!HEX64.test(key ?? '')) {
    throw new Error('refusing to sign a delivery without a 64-hex key');
  }
  const signature = createHmac('sha256', key)
    .update(canonicalDeliveryBytes(event, deliveredAt), 'utf8')
    .digest('hex');
  return {
    schema_version: 1,
    kind: DELIVERY_KIND,
    event,
    delivered_at: deliveredAt,
    signature,
  };
}
