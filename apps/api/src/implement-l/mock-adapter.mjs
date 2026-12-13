// The mock Launch & Own adapter (M4 workstream E).
//
// The offline test double for the provider side of the launch-provider
// adapter port (docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md §4–§5). It:
//
//   - applies the shared import/identity rule: recompute `bundle_sha256`
//     from the imported file set and reject a mismatch (`bundle_mismatch`);
//   - seals and opens the provider ticket under the sealed-ticket pattern
//     (AES-256-GCM, base64url, per-purpose AAD, plaintext <= 2048 bytes);
//   - enforces §4's consume order — shape, revocation, lifetime, artifact
//     availability, digest, single-use consumption — before any account act;
//   - emits the versioned `launch_outcome` event with a deterministic id.
//
// It is a rehearsal: no network call, account authorization, provisioning,
// import or publication happens or is implied. The handoff key is supplied by
// configuration in the rehearsal (a fixture-only value in tests); nothing
// here may stand in for an environment key or a live L&O exchange.
//
// The mock must not invent provider behavior beyond §4/§5. Its failure codes
// are exactly the contract's; the ticket's allowlist is the handoff
// contract's ten fields and no field can name a repository, account, URL or
// deployment target.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import {
  LAUNCH_ADAPTER_PORT_VERSION,
  adapterFailure,
} from './adapter-port.mjs';

export const MOCK_ADAPTER_ID = 'mock-launch-and-own';
export const HANDOFF_AAD = 'lead-engine-claim-ticket:v1';
export const HANDOFF_MAX_PLAINTEXT_BYTES = 2048;
export const HANDOFF_MAX_LIFETIME_SECONDS = 86400;
export const CONSUMPTION_TABLE = 'lo_adapter_consumption';

// Handoff §4's complete ticket allowlist, in the contract's own order.
export const TICKET_FIELDS = Object.freeze([
  'v', 'claim_id', 'workspace_id', 'lead_ref', 'owner_ref',
  'tier', 'artifact_id', 'bundle_sha256', 'iat', 'exp',
]);

const CLAIM_ID = /^claim_[0-9a-f]{20}$/;
const OWNER_REF = /^ovr_[0-9a-f]{20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LEAD_REF = /^mi:[a-z0-9]+(?: [a-z0-9]+)*:[a-z0-9]+(?: [a-z0-9]+)*$/;
const SHA256 = /^[0-9a-f]{64}$/;
const TIERS = new Set(['free', 'guided', 'done_for_you']);
const OUTCOME_STATUSES = new Set(['launched', 'abandoned']);

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The cross-product artifact identity formula (records §2 / handoff §3):
 * entries `{path, offset, size, hash}` in that key order, paths ascending,
 * `bundle_sha256 = sha256(UTF-8 JSON.stringify([1, entries]))`. This is
 * byte-identical to L&O's `manifestDigest`; the adapter maps nothing.
 */
export function bundleDigest(files) {
  let offset = 0;
  const entries = [];
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const size = Buffer.isBuffer(file.bytes) ? file.bytes.byteLength : file.bytes;
    const hash = Buffer.isBuffer(file.bytes) ? sha256Hex(file.bytes) : file.sha256;
    if (!Number.isInteger(size) || size < 0 || !SHA256.test(hash ?? '')) {
      throw new Error(`bundleDigest: ${file.path} needs a byte size and a 64-hex sha256`);
    }
    entries.push({ path: file.path, offset, size, hash });
    offset += size;
  }
  return sha256Hex(Buffer.from(JSON.stringify([1, entries]), 'utf8'));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactFields(record, allowlist) {
  if (!isPlainObject(record)) return false;
  const keys = Object.keys(record);
  if (keys.length !== allowlist.length) return false;
  for (const field of allowlist) {
    if (!(field in record)) return false;
  }
  return keys.every((key) => allowlist.includes(key));
}

/** Handoff §4's ticket shape: ten fields, frozen patterns, <= 24 h. */
export function validateTicketClaims(claims) {
  if (!exactFields(claims, TICKET_FIELDS)) return false;
  return claims.v === 1
    && CLAIM_ID.test(claims.claim_id ?? '')
    && UUID.test(claims.workspace_id ?? '')
    && LEAD_REF.test(claims.lead_ref ?? '')
    && OWNER_REF.test(claims.owner_ref ?? '')
    && TIERS.has(claims.tier)
    && UUID.test(claims.artifact_id ?? '')
    && SHA256.test(claims.bundle_sha256 ?? '')
    && Number.isSafeInteger(claims.iat)
    && Number.isSafeInteger(claims.exp)
    && claims.exp > claims.iat
    && claims.exp - claims.iat <= HANDOFF_MAX_LIFETIME_SECONDS;
}

function keyOf(keyHex) {
  if (typeof keyHex !== 'string' || !/^[0-9a-f]{64}$/.test(keyHex)) return null;
  return Buffer.from(keyHex, 'hex');
}

/** Seal a validated claims set under the port's own AAD. */
function sealWithKey(claims, key) {
  const plaintext = Buffer.from(JSON.stringify(claims), 'utf8');
  if (plaintext.byteLength > HANDOFF_MAX_PLAINTEXT_BYTES) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(HANDOFF_AAD, 'utf8'));
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([iv, sealed]).toString('base64url');
}

/**
 * Open a sealed ticket. Returns `{ ok: true, claims }` or the contract's
 * `ticket_invalid`, never a partially trusted record. The AAD is fixed: a
 * seal for another purpose cannot be replayed as a claim ticket.
 */
export function openHandoffTicket(ticket, { keyHex } = {}) {
  const key = keyOf(keyHex);
  if (!key || typeof ticket !== 'string' || ticket.length === 0) {
    return adapterFailure('ticket_invalid');
  }
  try {
    const raw = Buffer.from(ticket, 'base64url');
    if (raw.byteLength < 12 + 16) return adapterFailure('ticket_invalid');
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(HANDOFF_AAD, 'utf8'));
    decipher.setAuthTag(raw.subarray(raw.byteLength - 16));
    const plaintext = Buffer.concat([
      decipher.update(raw.subarray(12, raw.byteLength - 16)),
      decipher.final(),
    ]);
    if (plaintext.byteLength > HANDOFF_MAX_PLAINTEXT_BYTES) return adapterFailure('ticket_invalid');
    const claims = JSON.parse(plaintext.toString('utf8'));
    if (!validateTicketClaims(claims)) return adapterFailure('ticket_invalid');
    return { ok: true, claims };
  } catch {
    return adapterFailure('ticket_invalid');
  }
}

/**
 * The single-use ledger. The live SQLite store is the default in the app
 * (ADR 0006); a process-local set keeps the adapter usable in a pure module
 * test. Every entry is workspace-scoped: a claim id from another tenant is
 * never a match.
 */
function createConsumptionStore(db) {
  if (!db) {
    const seen = new Set();
    return {
      consume(workspaceId, claimId) {
        const key = `${workspaceId}:${claimId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      },
    };
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${CONSUMPTION_TABLE} (
      workspace_id TEXT NOT NULL,
      claim_id TEXT NOT NULL,
      consumed_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, claim_id)
    );
    CREATE TRIGGER IF NOT EXISTS ${CONSUMPTION_TABLE}_no_update
      BEFORE UPDATE ON ${CONSUMPTION_TABLE}
      BEGIN SELECT RAISE(ABORT, '${CONSUMPTION_TABLE} is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS ${CONSUMPTION_TABLE}_no_delete
      BEFORE DELETE ON ${CONSUMPTION_TABLE}
      BEGIN SELECT RAISE(ABORT, '${CONSUMPTION_TABLE} is append-only'); END;
  `);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO ${CONSUMPTION_TABLE} (workspace_id, claim_id, consumed_at)
    VALUES (?, ?, ?)
  `);
  return {
    consume(workspaceId, claimId, consumedAt) {
      return insert.run(workspaceId, claimId, consumedAt).changes === 1;
    },
    count(workspaceId, claimId) {
      return db.prepare(`
        SELECT count(*) AS n FROM ${CONSUMPTION_TABLE}
        WHERE workspace_id = ? AND claim_id = ?
      `).get(workspaceId, claimId).n;
    },
  };
}

function artifactVerdict(artifact, claims) {
  if (!artifact || artifact.frozen !== true) return 'bundle_unavailable';
  if (!Array.isArray(artifact.files) || artifact.files.length === 0) return 'bundle_unavailable';
  let recomputed;
  try {
    recomputed = bundleDigest(artifact.files);
  } catch {
    return 'bundle_mismatch';
  }
  if (recomputed !== claims.bundle_sha256) return 'bundle_mismatch';
  if (artifact.bundle_sha256 !== undefined && artifact.bundle_sha256 !== claims.bundle_sha256) {
    return 'bundle_mismatch';
  }
  if (artifact.manifest !== undefined && artifact.manifest !== null
    && artifact.manifest.bundle_sha256 !== claims.bundle_sha256) {
    return 'bundle_mismatch';
  }
  return 'ok';
}

function eventIdFor(claim, status, occurredAt) {
  const material = [
    claim.workspace_id, claim.claim_id, claim.artifact_id,
    claim.bundle_sha256, status, occurredAt,
  ].join('\u0000');
  return `evt_${sha256Hex(Buffer.from(material, 'utf8')).slice(0, 20)}`;
}

/**
 * Build the mock adapter. Options:
 *
 *   keyHex       rehearsal handoff key (64 hex), or null to fail closed
 *   db           live SQLite store for the single-use ledger (optional)
 *   now          () => epoch milliseconds, for lifetime checks
 *   fetchBundle  (claims) => ({ frozen, files, bundle_sha256?, manifest? })
 *   isRevoked    (claims) => boolean, Lead Engine's revocation check
 *
 * The adapter does not fetch from a URL and cannot name an account: the
 * caller supplies the already-stored artifact, exactly as L&O's server-side
 * retrieval does.
 */
export function createMockLaunchAdapter({
  keyHex = null,
  db = null,
  now = () => Date.now(),
  fetchBundle = () => null,
  isRevoked = () => false,
} = {}) {
  const store = createConsumptionStore(db);

  return Object.freeze({
    id: MOCK_ADAPTER_ID,
    schema_version: LAUNCH_ADAPTER_PORT_VERSION,

    /** §4 validate_bundle: identity only; the importer owns ZIP-byte rules. */
    validate_bundle({ files, bundle_sha256 } = {}) {
      if (!Array.isArray(files) || files.length === 0 || !SHA256.test(bundle_sha256 ?? '')) {
        return adapterFailure('bundle_mismatch');
      }
      let recomputed;
      try {
        recomputed = bundleDigest(files);
      } catch {
        return adapterFailure('bundle_mismatch');
      }
      if (recomputed !== bundle_sha256) return adapterFailure('bundle_mismatch');
      let totalBytes = 0;
      for (const file of files) {
        totalBytes += Buffer.isBuffer(file.bytes) ? file.bytes.byteLength : file.bytes;
      }
      return {
        ok: true,
        kind: 'launch-bundle-validated',
        schema_version: LAUNCH_ADAPTER_PORT_VERSION,
        bundle_sha256,
        file_count: files.length,
        total_bytes: totalBytes,
      };
    },

    /** §4 seal_handoff: project the claim record into the provider ticket. */
    seal_handoff({ claim } = {}) {
      const key = keyOf(keyHex);
      if (!key || !validateTicketClaims(claim)) return adapterFailure('ticket_invalid');
      const token = sealWithKey(claim, key);
      if (!token) return adapterFailure('ticket_invalid');
      return {
        ok: true,
        ticket: token,
        aad: HANDOFF_AAD,
        claim_id: claim.claim_id,
        exp: claim.exp,
      };
    },

    /** §4 consume_handoff: open -> shape -> revoked -> lifetime -> available
     * -> digest -> consume. Every check precedes any account authorization;
     * a refused attempt spends nothing.
     */
    consume_handoff({ ticket, at = now(), revoked = false, artifact } = {}) {
      const opened = openHandoffTicket(ticket, { keyHex });
      if (!opened.ok) return opened;
      const claims = opened.claims;

      const revocation = typeof revoked === 'function' ? revoked(claims) : revoked;
      if (revocation === true || isRevoked(claims) === true) return adapterFailure('revoked_claim');
      const instant = Number.isFinite(at) ? at : Date.parse(at);
      if (!Number.isFinite(instant) || claims.exp * 1000 <= instant) return adapterFailure('ticket_expired');

      const bundle = artifact ?? fetchBundle(claims);
      const verdict = artifactVerdict(bundle, claims);
      if (verdict !== 'ok') return adapterFailure(verdict);

      const consumed = store.consume(
        claims.workspace_id,
        claims.claim_id,
        new Date(instant).toISOString(),
      );
      if (!consumed) return adapterFailure('claim_consumed');
      return {
        ok: true,
        claims,
        artifact: bundle,
        bundle_sha256: claims.bundle_sha256,
      };
    },

    /**
     * §4 report_outcome: the versioned, workspace-scoped `launch_outcome`
     * event. Its id is deterministic so a repeated report is the same fact,
     * never a second event. Lead Engine maps the event onto the claim record.
     */
    report_outcome({ claim, status = 'launched', occurred_at } = {}) {
      if (!validateTicketClaims(claim)) return { ok: false, refusal: 'outcome_malformed' };
      if (!OUTCOME_STATUSES.has(status)) return { ok: false, refusal: 'outcome_malformed' };
      const at = occurred_at ?? new Date(now()).toISOString();
      if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) {
        return { ok: false, refusal: 'outcome_malformed' };
      }
      return {
        ok: true,
        event: {
          event_id: eventIdFor(claim, status, at),
          schema_version: 1,
          type: 'launch_outcome',
          workspace_id: claim.workspace_id,
          claim_id: claim.claim_id,
          artifact_id: claim.artifact_id,
          bundle_sha256: claim.bundle_sha256,
          status,
          occurred_at: at,
        },
      };
    },
  });
}
