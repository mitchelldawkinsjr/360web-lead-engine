import fs from 'node:fs';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs the mock Launch & Own adapter: an offline test double for the provider
// side of the launch-provider adapter port
// (docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md §§4-5). The mock seals and
// opens the claim ticket under the fixture-only handoff key, enforces the
// port's validation order and failure vocabulary, consumes the single-use
// claim, recomputes the shared bundle digest from the imported file set, and
// reproduces the frozen launch outcome event from the claim record.
//
// It runs entirely against the shared frozen fixture
// tests/fixtures/claim-bundle/ and proves CONTRACT SHAPE ONLY: no network
// call, account authorization, provisioning, import, or publication happens
// or is implied, and no review gate is approved. A green run says nothing
// about a live L&O exchange.
//
// After a deliberate, reviewed contract change, update the fixture files
// together and include the full diff in the pull request. Never re-freeze to
// make an unexplained failure green.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundleDir = path.join(root, 'tests', 'fixtures', 'claim-bundle');
const fail = (message) => { console.error('FAIL: ' + message); process.exit(1); };

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

// 1. Load the shared fixture: artifact record, claim record, frozen outcome
//    event, and the mock adapter's fixture-only key and AAD.
const manifest = JSON.parse(fs.readFileSync(path.join(bundleDir, 'manifest.json'), 'utf8'));
const handoff = JSON.parse(fs.readFileSync(path.join(bundleDir, 'claim-handoff.json'), 'utf8'));
const mockAdapter = JSON.parse(fs.readFileSync(path.join(bundleDir, 'mock-adapter.json'), 'utf8'));
const record = handoff.ticket.claims;
if (mockAdapter.schema_version !== 1) fail('mock-adapter.schema_version must be 1');
if (mockAdapter.aad !== handoff.ticket.aad) fail('mock adapter AAD must match the ticket AAD');
if (!/^[a-f0-9]{64}$/.test(mockAdapter.handoff_key_hex))
  fail('mock adapter handoff_key_hex must be 64 lowercase hex (a fixture-only key)');
const key = Buffer.from(mockAdapter.handoff_key_hex, 'hex');
const aad = Buffer.from(mockAdapter.aad, 'utf8');
const clock = Date.parse(manifest.generated_at);
if (!Number.isFinite(clock)) fail('manifest.generated_at is not an instant');
if (record.iat * 1000 !== clock)
  fail('the frozen example must be a fresh mint at manifest.generated_at');
if (record.exp - record.iat !== 86400)
  fail('the frozen example must use the 24 h owner-facing lifetime');

// 2. The mock's seal/open pair per the sealed-ticket pattern (handoff §4):
//    AES-256-GCM under the 64-hex key, per-purpose AAD, base64url token,
//    plaintext bound to 2048 characters. Fixture key, never an environment key.
const seal = (claims) => {
  const plaintext = Buffer.from(JSON.stringify(claims), 'utf8');
  if (plaintext.byteLength > 2048) fail('ticket plaintext exceeds the 2048-character bound');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const sealed = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([iv, sealed]).toString('base64url');
};
const openWith = (keyBuffer, aadBuffer, token) => {
  const raw = Buffer.from(token, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', keyBuffer, raw.subarray(0, 12));
  decipher.setAAD(aadBuffer);
  decipher.setAuthTag(raw.subarray(raw.byteLength - 16));
  return JSON.parse(Buffer.concat([
    decipher.update(raw.subarray(12, raw.byteLength - 16)),
    decipher.final(),
  ]).toString('utf8'));
};

// 3. Round trip: sealing the provider-independent claim record and opening it
//    yields the identical record; wrong AAD and wrong key both fail closed.
const token = seal(record);
if (JSON.stringify(openWith(key, aad, token)) !== JSON.stringify(record))
  fail('seal/open round trip changed the claim record');
let rejected = false;
try { openWith(key, Buffer.from('lead-engine-claim-ticket:v0', 'utf8'), token); }
catch { rejected = true; }
if (!rejected) fail('opening with the wrong AAD must fail as ticket_invalid');
rejected = false;
try { openWith(createHash('sha256').update('not the fixture key').digest(), aad, token); }
catch { rejected = true; }
if (!rejected) fail('opening with the wrong key must fail as ticket_invalid');

// 4. The mock provider side: validation order and failure vocabulary exactly
//    as the port defines them (ARTIFACT-AND-CLAIM-RECORDS.md §4).
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const id20 = (prefix) => new RegExp('^' + prefix + '_[a-f0-9]{20}$');
const leadRef = /^mi:[a-z0-9]+(?: [a-z0-9]+)*:[a-z0-9]+(?: [a-z0-9]+)*$/;
const tiers = new Set(['free', 'guided', 'done_for_you']);
const shapeOk = (c) => c.v === 1
  && id20('claim').test(c.claim_id)
  && uuid.test(c.workspace_id) && leadRef.test(c.lead_ref)
  && id20('ovr').test(c.owner_ref) && tiers.has(c.tier)
  && uuid.test(c.artifact_id) && /^[a-f0-9]{64}$/.test(c.bundle_sha256)
  && Number.isSafeInteger(c.iat) && Number.isSafeInteger(c.exp)
  && c.exp > c.iat && c.exp - c.iat <= 86400;

// The mock's artifact store: the one frozen bundle from the shared fixture.
// The digest is recomputed from the imported file set exactly as the handoff
// contract stages it ({path, offset, size, hash} key order, paths ascending);
// tests/handoff-check.mjs owns freezing the manifest's copy.
const walk = (dir, base = '') => {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relative = base ? base + '/' + entry.name : entry.name;
    if (entry.isDirectory()) found.push(...walk(path.join(dir, entry.name), relative));
    else found.push({ path: relative, bytes: fs.readFileSync(path.join(dir, entry.name)) });
  }
  return found;
};
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const siteFiles = walk(path.join(bundleDir, 'site')).sort(byPath);
if (!siteFiles.length) fail('fixture site/ is empty');
const digestOf = (files) => {
  let offset = 0;
  const staged = [];
  for (const file of files) {
    staged.push({ path: file.path, offset, size: file.bytes.byteLength, hash: sha256Hex(file.bytes) });
    offset += file.bytes.byteLength;
  }
  return sha256Hex(Buffer.from(JSON.stringify([1, staged]), 'utf8'));
};
const store = new Map([[manifest.artifact_id, { frozen: true, files: siteFiles }]]);

// One exchange: unseal, then the provider-side steps in port order — shape,
// revocation, lifetime, availability, digest, single-use consume — and on
// success the frozen launch outcome event reproduced from the record.
const exchange = (claims, { consumed, revoked }) => {
  if (!shapeOk(claims)) return { code: 'ticket_invalid' };
  if (revoked.has(claims.claim_id)) return { code: 'revoked_claim' };
  if (claims.exp * 1000 <= clock) return { code: 'ticket_expired' };
  const artifact = store.get(claims.artifact_id);
  if (!artifact || !artifact.frozen) return { code: 'bundle_unavailable' };
  if (digestOf(artifact.files) !== claims.bundle_sha256) return { code: 'bundle_mismatch' };
  if (consumed.has(claims.claim_id)) return { code: 'claim_consumed' };
  consumed.add(claims.claim_id);
  const frozen = handoff.launch_outcome_event;
  return { code: 'ok', event: {
    event_id: frozen.event_id,
    schema_version: frozen.schema_version,
    type: frozen.type,
    workspace_id: claims.workspace_id,
    claim_id: claims.claim_id,
    artifact_id: claims.artifact_id,
    bundle_sha256: claims.bundle_sha256,
    status: frozen.status,
    occurred_at: frozen.occurred_at,
  } };
};
// Presentation always travels the sealed channel, as a real redirect does.
const present = (claims, state) => exchange(openWith(key, aad, seal(claims)), state);

// 5. The frozen example exchange: mint → present → open → import → consume →
//    launch, then the replay denial.
const state = { consumed: new Set(), revoked: new Set() };
const ok = present(record, state);
if (ok.code !== 'ok') fail('the frozen example exchange must succeed, got ' + ok.code);
if (JSON.stringify(ok.event) !== JSON.stringify(handoff.launch_outcome_event))
  fail('the exchange must reproduce the frozen launch outcome event exactly');
if (present(record, state).code !== 'claim_consumed')
  fail('a replayed claim_id must return claim_consumed');

// 6. The rest of the failure vocabulary, each through a freshly sealed clone
//    with its own unused claim_id so consume state cannot mask the code.
const caseId = (n) => 'claim_' + n.toString(16).padStart(20, '0');
const clone = (over) => ({ ...record, ...over });
const cases = [
  ['ticket_expired', clone({
    claim_id: caseId(1),
    iat: Math.floor(clock / 1000) - 7200,
    exp: Math.floor(clock / 1000) - 3600,
  })],
  ['revoked_claim', clone({ claim_id: caseId(2) })],
  ['bundle_unavailable', clone({ claim_id: caseId(3), artifact_id: '00000000-0000-4000-8000-000000000000' })],
  ['bundle_mismatch', clone({ claim_id: caseId(4), bundle_sha256: 'f'.repeat(64) })],
];
state.revoked.add(caseId(2));
for (const [expected, claims] of cases) {
  const result = present(claims, state);
  if (result.code !== expected)
    fail('expected ' + expected + ' from the mock exchange, got ' + result.code);
}

console.log('PASS: mock L&O adapter — seal/open round trip, ticket_invalid on wrong key/AAD, '
  + 'single-use consume with replay denied, digest recomputed from the file set, full failure '
  + 'vocabulary, and the frozen launch outcome event reproduced from the claim record');
