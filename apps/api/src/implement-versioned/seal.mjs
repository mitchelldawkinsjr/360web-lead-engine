// The shipped sealed-ticket mechanism, parameterised by purpose.
//
// docs/contracts/VERSIONED-CLAIM-EXCHANGE.md §2/§3 and
// docs/contracts/SITE-BUNDLE-AND-CLAIM-HANDOFF.md §4: AES-256-GCM under a
// per-environment 64-hex key, one base64url blob of `iv | ciphertext | tag`,
// and a per-purpose AAD. The AAD is the cross-purpose replay tooth: a blob
// sealed for the owner-facing ticket can never open as a bridge request or an
// exchange token, and the two exchange purposes cannot open as each other.
//
// The plaintext cap is the handoff contract's own (2048 characters). A key
// that is absent or malformed fails closed: the sealer reports itself
// unavailable and every route that needs it refuses rather than inventing a
// key. This module never reads the environment; the key is injected by the
// API config.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const SEALED_PLAINTEXT_LIMIT = 2048;
export const SEAL_IV_BYTES = 12;
export const SEAL_TAG_BYTES = 16;
const KEY_PATTERN = /^[0-9a-f]{64}$/i;

export class SealUnavailableError extends Error {
  constructor(message = 'claim exchange seal key is unavailable') {
    super(message);
    this.name = 'SealUnavailableError';
  }
}

export class SealInvalidError extends Error {
  constructor(message = 'sealed blob did not open') {
    super(message);
    this.name = 'SealInvalidError';
  }
}

/**
 * Build the per-process sealer. `keyHex` is the 64-hex rehearsal/deployment
 * key. An absent or malformed key yields `available: false`; `seal` and
 * `open` then throw, so a caller can only fail closed.
 */
export function createSealer(keyHex) {
  const valid = typeof keyHex === 'string' && KEY_PATTERN.test(keyHex);
  const key = valid ? Buffer.from(keyHex, 'hex') : null;
  if (valid && key.byteLength !== 32) {
    return { available: false, keyHex: null, seal: unavailable, open: unavailable };
  }
  if (!valid) return { available: false, keyHex: null, seal: unavailable, open: unavailable };

  function unavailable() {
    throw new SealUnavailableError();
  }

  function seal(record, aad) {
    const plaintext = Buffer.from(JSON.stringify(record), 'utf8');
    if (plaintext.byteLength > SEALED_PLAINTEXT_LIMIT) {
      throw new SealInvalidError('sealed plaintext exceeds the 2048-character contract limit');
    }
    const iv = randomBytes(SEAL_IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const sealed = Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return Buffer.concat([iv, sealed]).toString('base64url');
  }

  function open(blob, aad) {
    if (typeof blob !== 'string' || blob === '') throw new SealInvalidError('sealed blob must be a non-empty string');
    let raw;
    try {
      raw = Buffer.from(blob, 'base64url');
    } catch {
      throw new SealInvalidError();
    }
    if (raw.byteLength < SEAL_IV_BYTES + SEAL_TAG_BYTES) throw new SealInvalidError('sealed blob is too short');
    let plaintext;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, SEAL_IV_BYTES));
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(raw.subarray(raw.byteLength - SEAL_TAG_BYTES));
      plaintext = Buffer.concat([
        decipher.update(raw.subarray(SEAL_IV_BYTES, raw.byteLength - SEAL_TAG_BYTES)),
        decipher.final(),
      ]);
    } catch {
      throw new SealInvalidError();
    }
    let record;
    try {
      record = JSON.parse(plaintext.toString('utf8'));
    } catch {
      throw new SealInvalidError('sealed plaintext is not JSON');
    }
    return record;
  }

  return { available: true, keyHex, seal, open };
}
