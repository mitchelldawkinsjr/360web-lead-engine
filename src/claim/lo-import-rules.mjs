// Executable rules for
// docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md
// (schema_version: 1). The fifth M4 bullet: L&O must use its existing
// ZIP security/import path, preserve imported content, show a private
// preview, and require separate provider OAuth and explicit
// publication approval — no automatic repo creation, deployment or
// account access, and the ZIP download/manual upload stays the
// fallback when the automated handoff is unavailable.
//
// Pure and offline by design: no filesystem, no network, no clock, no
// storage, no imports at all. Import attempts, staged imports,
// private previews, provider connections and publication approvals
// arrive as plain records and read back a verdict with a stable
// refusal code. The check tests/lo-import-check.mjs imports this same
// module so the contract cannot drift from its rehearsal — the role
// src/claim/claim-exchange-rules.mjs plays for the fourth M4 bullet.
//
// This module decides only. It never validates ZIP bytes (the
// existing importer's own table does that, in the launch-and-own
// repository's onboarding/website-zip.mjs — extractWebsiteZip,
// isSitePath, the limits), never stages a file, never serves a
// preview, never provisions an account and never publishes anything.
// The validator literal names that importer; the attempt carries the
// importer's own verdict, and this gate's business is which door the
// bytes entered, whether they are the delivered bytes, and whether
// the journey to publication carried every explicit act the
// milestone demands.
//
// The cross-contract reads are imported at the check, not restated
// here: the delivered manifest is the frozen manifest's own shape
// (the records contract's field set, checked against the fixture
// itself and against the claim-exchange module's own allowlist — one
// manifest shape, every contract); the exchange, its routes and its
// consumption are the claim-exchange contract's own; the ticket and
// its single use are the handoff contract's own; the offer and its
// manual fallback mode are the direct-download contract's own; G6 is
// the lifecycle's own row; the events vocabulary (site.imported,
// launch.approved, site.published) is the M4 events workstream's.
//
// Layering: L&O owns the importer, the staging, the preview origin,
// the provider OAuth sessions and the launch job this contract's
// tables rehearse the boundaries of — this module is the Lead Engine
// side of that boundary, frozen so both products can rehearse the
// same journey offline against the same frozen fixture. A green
// rehearsal says nothing about L&O's live importer, its preview
// worker, its launch jobs or a real publication.

export const LO_IMPORT_RULES_VERSION = 1;

// §1 The two doors, and only these: a consumed claim-exchange
// delivery (the claim-exchange contract's own delivered bytes), or the
// owner's manual upload of the downloaded ZIP (the direct-download
// contract's own delivery, uploaded by hand — the fallback the
// milestone keeps). A third door is an invention and fails closed:
// no api push, no partner feed, no trusted lane ever enters.
export const IMPORT_SOURCES = ['exchange_delivery', 'manual_upload'];

// §1 The existing ZIP security/import path's own name — L&O's
// onboarding/website-zip.mjs, extractWebsiteZip: the limits (6 MiB
// archive / 8 MiB expanded / 2 MiB per file / 128 files), isSitePath,
// the UTF-8 and duplicate checks, the hosting-configuration
// rejection. A delivery is never pre-trusted: whatever its seal
// proved upstream, its bytes pass this same path or they do not
// enter, exactly where an untrusted stranger's upload enters.
export const IMPORT_VALIDATOR = 'extract-website-zip';

// §1 The import attempt allowlist: the door, the validator's name,
// the staged content identity and the imported file set, plus the
// delivered manifest on the exchange door alone. An invented field —
// a url, a provider account grant, a repository id, a publish
// authorization — refuses by shape before it can imply anything.
export const IMPORT_ATTEMPT_FIELDS = [
  'v', 'kind', 'source', 'validator', 'bundle_sha256', 'files', 'delivered_manifest'
];

// §2 The delivered manifest's own allowlist — the frozen manifest's
// exact field set ([records §2](ARTIFACT-AND-CLAIM-RECORDS.md)),
// checked rather than restated: the check derives it from the frozen
// manifest fixture itself and requires it to equal the
// claim-exchange module's own DELIVERY_MANIFEST_FIELDS, in the
// fixture's own order. One manifest shape, every contract.
export const IMPORT_MANIFEST_FIELDS = [
  'schema_version', 'kind', 'generator', 'note', 'workspace_id',
  'artifact_id', 'lead_ref', 'entry_point', 'generated_at', 'files',
  'bundle_sha256'
];

// §2 Each manifest file entry is the records contract's own triple —
// a path, a byte count and a SHA-256 — and nothing else.
export const IMPORT_MANIFEST_FILE_FIELDS = ['path', 'bytes', 'sha256'];

// The staged import record the gate projects and the publication gate
// reads back: the door, the content identity, and the staged shape's
// own counts — mirroring the staged artifact L&O's own code records
// (fileCount, totalBytes; onboarding/zip-artifacts.mjs), minus the
// internal id this rehearsal does not need (minimize data).
export const STAGED_IMPORT_FIELDS = [
  'v', 'kind', 'source', 'bundle_sha256', 'file_count', 'total_bytes'
];

// §3 The private preview record: the two stages L&O's own preview
// access knows (onboarding/zip-preview-access.mjs: draft, approved),
// bound to the staged content identity. The preview is private by
// construction — no field of this shape can carry a visibility, and
// a stage outside the two is not a stage this contract knows.
export const PREVIEW_STAGES = ['draft', 'approved'];
export const PREVIEW_FIELDS = ['v', 'kind', 'stage', 'bundle_sha256'];

// §4 The owner's own provider connections — the fact that the owner
// connected each account by explicit OAuth at L&O, never a
// credential, never a grant from anyone else. Both are required:
// the repository needs the one, the deployment the other.
export const CONNECTION_FIELDS = ['github', 'cloudflare'];

// §5 The explicit publication approval: the content identity the
// owner approved, marked approved. Nothing else rides it — who the
// approver was, on which session, lives in L&O's own tables, not in
// this rehearsal shape.
export const APPROVAL_FIELDS = ['v', 'kind', 'bundle_sha256', 'approved'];

// §4/§5 The publication attempt allowlist: the staged import, the
// private preview, the owner's connections and the approval — four
// slots, each null until its moment of the journey happened, and no
// field anywhere that could name a repository, a deploy target or an
// account: the attempt structurally cannot point at anything. The
// no-automation tooth is the allowlist.
export const PUBLICATION_ATTEMPT_FIELDS = [
  'v', 'kind', 'staged', 'preview', 'connections', 'approval'
];

// Stable refusal vocabulary. Adding a code is a contract change and
// needs a fixture re-freeze.
export const REFUSAL_CODES = [
  'import_attempt_malformed', 'import_attempt_overprivileged',
  'import_source_forbidden', 'import_path_bypassed', 'import_content_mismatch',
  'publication_attempt_malformed', 'publication_attempt_overprivileged',
  'publication_unimported', 'publication_without_preview', 'publication_preview_mismatch',
  'publication_without_oauth', 'publication_without_approval', 'publication_snapshot_mismatch'
];

const BUNDLE_SHA256_PATTERN = /^[0-9a-f]{64}$/;
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

// The allowlist discipline every shape answers to: an invented key is
// overreach (its own refusal — a grant, a pointer, a visibility can
// never ride a frozen shape), a missing or mis-typed frozen key is
// malformed. Shape before values, so nothing can imply anything the
// contract never said.
const keysOf = (record) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  return Object.keys(record);
};
const exactFields = (record, allowlist) => {
  const keys = keysOf(record);
  if (keys === null || keys.length !== allowlist.length) return false;
  for (const field of allowlist) {
    if (!(field in record)) return false;
  }
  for (const key of keys) {
    if (!allowlist.includes(key)) return false;
  }
  return true;
};
// Three-way shape verdict for the sub-records: 'ok', 'overprivileged'
// (an invented key), 'malformed' (anything else wrong with the shape).
const shapeVerdict = (record, allowlist) => {
  const keys = keysOf(record);
  if (keys === null) return 'malformed';
  for (const key of keys) {
    if (!allowlist.includes(key)) return 'overprivileged';
  }
  if (!exactFields(record, allowlist)) return 'malformed';
  return 'ok';
};

// The file-entry shape the manifest, the imported set and the staged
// read share: a path, a byte count and a SHA-256, all well-formed —
// the records contract's own triple. An extra key (a url, a grant)
// inside a file entry is overreach, never a shape error.
const fileEntryVerdict = (entry) => {
  const verdict = shapeVerdict(entry, IMPORT_MANIFEST_FILE_FIELDS);
  if (verdict !== 'ok') return verdict;
  if (!isNonEmptyString(entry.path)
    || !Number.isInteger(entry.bytes) || entry.bytes < 0
    || !BUNDLE_SHA256_PATTERN.test(entry.sha256 ?? '')) return 'malformed';
  return 'ok';
};

// A file set's own shape: non-empty, ascending by path, no duplicate
// paths, every entry the frozen triple alone. The manifest's own
// ordering rule (sorted ascending by path) is the importer's and the
// staged set's own too — extractWebsiteZip returns sorted — so an
// unsorted or duplicated set refuses here before any comparison.
const filesVerdict = (files) => {
  if (!Array.isArray(files) || files.length === 0) return 'malformed';
  let previous = '';
  for (const entry of files) {
    const verdict = fileEntryVerdict(entry);
    if (verdict !== 'ok') return verdict;
    if (entry.path <= previous) return 'malformed';
    previous = entry.path;
  }
  return 'ok';
};

// §2 The delivered manifest's own shape, re-checked at the import
// counter, never trusted from the delivery: the frozen manifest's
// exact field set, its own v/kind identity, and a well-shaped file
// set. The exchange contract verified this manifest at redemption
// ([claim-exchange §5](VERSIONED-CLAIM-EXCHANGE.md)); this counter
// runs the same allowlist again — the cross-product teeth are
// everyone's teeth.
const deliveredManifestVerdict = (manifest) => {
  const verdict = shapeVerdict(manifest, IMPORT_MANIFEST_FIELDS);
  if (verdict !== 'ok') return verdict;
  if (manifest.schema_version !== 1 || manifest.kind !== 'site-bundle-manifest'
    || !BUNDLE_SHA256_PATTERN.test(manifest.bundle_sha256 ?? '')) return 'malformed';
  return filesVerdict(manifest.files);
};

// §2 Content preservation: the imported file set must equal the
// delivered manifest's own, entry for entry, in the one order both
// contracts freeze (ascending by path) — a tampered file, a missing
// file and an extra file all refuse; and the staged content identity
// must be the delivered manifest's own. The import mutates nothing:
// what L&O stages is what Lead Engine delivered, byte for byte, and
// the preview and the approval will bind this same identity.
const filesMatchExactly = (imported, delivered) => {
  if (!Array.isArray(imported) || !Array.isArray(delivered)
    || imported.length !== delivered.length) return false;
  for (let index = 0; index < imported.length; index += 1) {
    const own = imported[index];
    const theirs = delivered[index];
    if (own.path !== theirs.path || own.bytes !== theirs.bytes
      || own.sha256 !== theirs.sha256) return false;
  }
  return true;
};

// §1 authorizeImport — the import gate. Two doors, one security path,
// and on the exchange door the preservation cross-check against the
// delivered manifest. Guards in order; the first refusal wins.
export function authorizeImport(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'import_attempt_malformed' };
  }
  // The allowlist is the anti-grant tooth: an invented field — a url
  // to fetch from, a provider account grant, a repository id, a
  // publish or deploy authorization — refuses before any value is
  // read. The attempt cannot even claim authority this gate must
  // never accept.
  const attemptVerdict = shapeVerdict(input, IMPORT_ATTEMPT_FIELDS);
  if (attemptVerdict === 'overprivileged') {
    return { ok: false, refusal: 'import_attempt_overprivileged' };
  }
  if (attemptVerdict !== 'ok') {
    return { ok: false, refusal: 'import_attempt_malformed' };
  }
  if (input.v !== 1 || input.kind !== 'lo-import-attempt') {
    return { ok: false, refusal: 'import_attempt_malformed' };
  }
  // The door: the two frozen sources, never a third. A string outside
  // the two has its own refusal; anything not a string at all is a
  // malformed value, not a forbidden door.
  if (!isNonEmptyString(input.source)) {
    return { ok: false, refusal: 'import_attempt_malformed' };
  }
  if (!IMPORT_SOURCES.includes(input.source)) {
    return { ok: false, refusal: 'import_source_forbidden' };
  }
  // The existing security path, by name: any other validator —
  // pre-validated, exchange-trusted, skipped — is a bypass attempt,
  // whatever it calls itself. This is the tooth that keeps a delivery
  // from ever being pre-trusted past the same door an untrusted
  // upload enters.
  if (input.validator !== IMPORT_VALIDATOR) {
    return { ok: false, refusal: 'import_path_bypassed' };
  }
  if (!BUNDLE_SHA256_PATTERN.test(input.bundle_sha256 ?? '')) {
    return { ok: false, refusal: 'import_attempt_malformed' };
  }
  // The imported file set's own shape: the frozen triple per entry,
  // ascending, unique. An extra key inside an entry is overreach; a
  // broken triple, an unsorted set or a duplicate is malformed.
  const files = input.files;
  const filesShape = filesVerdict(files);
  if (filesShape === 'overprivileged') {
    return { ok: false, refusal: 'import_attempt_overprivileged' };
  }
  if (filesShape !== 'ok') {
    return { ok: false, refusal: 'import_attempt_malformed' };
  }
  // The delivered manifest slot: present on the exchange door alone.
  // The manual door verifies nothing against a delivery it never
  // made — its authority is the owner's own hands at L&O's own
  // authenticated upload — and the exchange door without its
  // manifest cannot run the preservation cross-check at all.
  const manifest = input.delivered_manifest;
  if (input.source === 'exchange_delivery') {
    if (manifest === null || manifest === undefined) {
      return { ok: false, refusal: 'import_attempt_malformed' };
    }
    const manifestShape = deliveredManifestVerdict(manifest);
    if (manifestShape === 'overprivileged') {
      return { ok: false, refusal: 'import_attempt_overprivileged' };
    }
    if (manifestShape !== 'ok') {
      return { ok: false, refusal: 'import_attempt_malformed' };
    }
    // Content preservation, the acceptance line's first link: the
    // imported bytes are the delivered bytes — the file sets equal
    // entry for entry, and the staged identity is the delivered
    // manifest's own. A tampered, missing or extra file, or a staged
    // digest that disagrees with what was delivered, refuses and
    // nothing is staged.
    if (!filesMatchExactly(files, manifest.files)
      || input.bundle_sha256 !== manifest.bundle_sha256) {
      return { ok: false, refusal: 'import_content_mismatch' };
    }
  } else if (manifest !== null && manifest !== undefined) {
    return { ok: false, refusal: 'import_attempt_malformed' };
  }
  // The staged projection: the door, the content identity, and the
  // staged counts the publication gate will read back. The import
  // grants nothing — no account, no repository, no deployment — it
  // stages bytes for a preview that has not happened yet.
  let totalBytes = 0;
  for (const entry of files) totalBytes += entry.bytes;
  return {
    ok: true,
    staged: {
      v: 1,
      kind: 'lo-staged-import',
      source: input.source,
      bundle_sha256: input.bundle_sha256,
      file_count: files.length,
      total_bytes: totalBytes
    }
  };
}

// The staged record's own shape, re-read at the publication gate:
// the door it entered, the content identity, and integer counts.
// A staged record this gate did not project — wrong kind, a door
// that does not exist, counts that are not integers — is malformed,
// never a pass.
const stagedVerdict = (staged) => {
  const verdict = shapeVerdict(staged, STAGED_IMPORT_FIELDS);
  if (verdict !== 'ok') return verdict;
  if (staged.v !== 1 || staged.kind !== 'lo-staged-import'
    || !isNonEmptyString(staged.source) || !IMPORT_SOURCES.includes(staged.source)
    || !BUNDLE_SHA256_PATTERN.test(staged.bundle_sha256 ?? '')
    || !Number.isInteger(staged.file_count) || staged.file_count < 1
    || !Number.isInteger(staged.total_bytes) || staged.total_bytes < 0) return 'malformed';
  return 'ok';
};

// §3 The private preview record's own shape: the two stages L&O's
// own preview access freezes, bound to one content identity. A stage
// outside the two — a stage named public — is not a stage this
// contract knows, and a visibility field cannot even enter the
// shape: the preview this gate reads is private by construction.
const previewVerdict = (preview) => {
  const verdict = shapeVerdict(preview, PREVIEW_FIELDS);
  if (verdict !== 'ok') return verdict;
  if (preview.v !== 1 || preview.kind !== 'lo-private-preview'
    || !PREVIEW_STAGES.includes(preview.stage)
    || !BUNDLE_SHA256_PATTERN.test(preview.bundle_sha256 ?? '')) return 'malformed';
  return 'ok';
};

// §4 The owner's connections: two booleans, both true, nothing else.
// A credential or token cannot even enter the shape — the fact of a
// connection is the journey's business, never the secret behind it.
const connectionsVerdict = (connections) => {
  const verdict = shapeVerdict(connections, CONNECTION_FIELDS);
  if (verdict !== 'ok') return verdict;
  if (typeof connections.github !== 'boolean'
    || typeof connections.cloudflare !== 'boolean') return 'malformed';
  return 'ok';
};

// §5 The approval record's own shape: the content identity the owner
// approved, marked approved. approved false is not a malformed
// record — it is the absence of an approval, and the gate reads it
// exactly as no record at all.
const approvalVerdict = (approval) => {
  const verdict = shapeVerdict(approval, APPROVAL_FIELDS);
  if (verdict !== 'ok') return verdict;
  if (approval.v !== 1 || approval.kind !== 'lo-publication-approval'
    || !BUNDLE_SHA256_PATTERN.test(approval.bundle_sha256 ?? '')) return 'malformed';
  return 'ok';
};

// §4/§5 authorizePublication — the G6 rehearsal. The journey is the
// guard order: a staged import, a private preview of those bytes, the
// owner's own connected accounts, and the owner's explicit approval
// of the previewed content — each in its turn, each with its own
// refusal, and no field anywhere that could name what publication
// would target. Guards in order; the first refusal wins.
export function authorizePublication(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, refusal: 'publication_attempt_malformed' };
  }
  // The allowlist is the no-automation tooth: the attempt carries
  // four slots and no target. A repository name, a provider
  // credential, a deploy or hosting target riding the attempt
  // refuses by shape — publication aims itself at the owner's own
  // connected accounts, resolved by L&O's own launch job after the
  // approval, and nothing in this shape can redirect it.
  const attemptVerdict = shapeVerdict(input, PUBLICATION_ATTEMPT_FIELDS);
  if (attemptVerdict === 'overprivileged') {
    return { ok: false, refusal: 'publication_attempt_overprivileged' };
  }
  if (attemptVerdict !== 'ok') {
    return { ok: false, refusal: 'publication_attempt_malformed' };
  }
  if (input.v !== 1 || input.kind !== 'lo-publication-attempt') {
    return { ok: false, refusal: 'publication_attempt_malformed' };
  }
  // The staged import: nothing publishes that was not imported
  // through the frozen doors. A missing staged record — null — is
  // the journey's first refusal; a malformed one fails closed the
  // same way, with the shape's own code.
  const staged = input.staged;
  if (staged === null || staged === undefined) {
    return { ok: false, refusal: 'publication_unimported' };
  }
  const stagedShape = stagedVerdict(staged);
  if (stagedShape === 'overprivileged') {
    return { ok: false, refusal: 'publication_attempt_overprivileged' };
  }
  if (stagedShape !== 'ok') {
    return { ok: false, refusal: 'publication_attempt_malformed' };
  }
  // The private preview: the owner saw the imported bytes before
  // anything publishes. No preview record, no publication; and a
  // preview that binds other bytes than the staged identity never
  // showed the owner what publication would put live — the
  // acceptance line (imported bytes match approved preview) refuses
  // here as a mismatch, its own code.
  const preview = input.preview;
  if (preview === null || preview === undefined) {
    return { ok: false, refusal: 'publication_without_preview' };
  }
  const previewShape = previewVerdict(preview);
  if (previewShape === 'overprivileged') {
    return { ok: false, refusal: 'publication_attempt_overprivileged' };
  }
  if (previewShape !== 'ok') {
    return { ok: false, refusal: 'publication_attempt_malformed' };
  }
  if (preview.bundle_sha256 !== staged.bundle_sha256) {
    return { ok: false, refusal: 'publication_preview_mismatch' };
  }
  // Separate provider OAuth: the owner's own GitHub and Cloudflare
  // accounts, connected by explicit OAuth at L&O — never granted by
  // the exchange, the delivery or the import (no shape of this
  // contract ever carried an account field), and never assumed. A
  // missing connection set, or either account unconnected, refuses
  // here: there is no automatic account access to fall back on.
  const connections = input.connections;
  if (connections === null || connections === undefined) {
    return { ok: false, refusal: 'publication_without_oauth' };
  }
  const connectionsShape = connectionsVerdict(connections);
  if (connectionsShape === 'overprivileged') {
    return { ok: false, refusal: 'publication_attempt_overprivileged' };
  }
  if (connectionsShape !== 'ok') {
    return { ok: false, refusal: 'publication_attempt_malformed' };
  }
  if (connections.github !== true || connections.cloudflare !== true) {
    return { ok: false, refusal: 'publication_without_oauth' };
  }
  // Explicit publication approval: the one act that authorizes
  // publication, the milestone's own word and the lifecycle's own
  // G6 row (Did the customer authorize publication?). No record, no
  // approval; an unmarked record is no approval; and an approval of
  // other bytes than the previewed, staged identity is a snapshot
  // mismatch — the owner approved what they saw, or nothing.
  const approval = input.approval;
  if (approval === null || approval === undefined) {
    return { ok: false, refusal: 'publication_without_approval' };
  }
  const approvalShape = approvalVerdict(approval);
  if (approvalShape === 'overprivileged') {
    return { ok: false, refusal: 'publication_attempt_overprivileged' };
  }
  if (approvalShape !== 'ok') {
    return { ok: false, refusal: 'publication_attempt_malformed' };
  }
  if (approval.approved !== true) {
    return { ok: false, refusal: 'publication_without_approval' };
  }
  if (approval.bundle_sha256 !== staged.bundle_sha256) {
    return { ok: false, refusal: 'publication_snapshot_mismatch' };
  }
  // The launch verdict: publication may run at L&O's own gate, for
  // exactly the content identity the whole journey bound — delivered,
  // staged, previewed and approved. The verdict grants nothing else:
  // the repository creation and the deployment are L&O's own launch
  // job on the owner's own connected accounts, and this gate's ok is
  // the last offline word, never a live publication.
  return {
    ok: true,
    launch: {
      v: 1,
      kind: 'lo-launch-authorized',
      bundle_sha256: staged.bundle_sha256
    }
  };
}
