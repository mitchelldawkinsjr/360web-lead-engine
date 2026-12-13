// The L&O import and publication rehearsal (M4 workstream E).
//
// docs/contracts/LO-IMPORT-PREVIEW-AND-PUBLICATION-GATES.md §1–§7 behind the
// launch-provider adapter port (docs/contracts/ARTIFACT-AND-CLAIM-RECORDS.md
// §4):
//
//   POST /v1/launch-and-own/imports       one ZIP, two doors, one path
//   POST /v1/launch-and-own/publications  the owner's explicit G6 approval
//   GET  /v1/launch-and-own/adapter       the port's availability (read only)
//
// The gate decisions are NOT re-implemented here. `authorizeImport` and
// `authorizePublication` in src/claim/lo-import-rules.mjs are the contract's
// own executable tables and `node tests/lo-import-check.mjs` pins them. This
// module owns only the runtime the contract leaves open: the request
// envelope, the adapter calls, the refusal-to-HTTP mapping and the fallback
// mode.
//
// Two properties are load-bearing:
//
//   - The adapter only ever sees the frozen attempt fields. No route accepts
//     a URL, a repository, provider credentials, a deploy target or a
//     purchase; the pure gate refuses any invented field before the adapter
//     is called.
//   - The manual upload door remains open when the automated handoff is
//     unavailable. It is the same gate minus the delivered manifest, and the
//     adapter still recomputes the bundle identity, so the fallback is never
//     a lesser security path.
//
// Nothing here contacts L&O, fetches a URL, authorizes an account, provisions
// a repository or publishes a site. `status` is a rehearsal fact, not a live
// probe.

import { authorizeImport, authorizePublication } from '../../../../src/claim/lo-import-rules.mjs';

import { MANUAL_FALLBACK_SOURCE, createLaunchAdapterSelection } from './adapter-registry.mjs';

export const IMPORT_REQUEST_FIELD = 'attempt';
export const PUBLICATION_REQUEST_FIELD = 'attempt';
export const HANDOFF_UNAVAILABLE = 'handoff_unavailable';

// The runtime's refusal-to-status mapping. Contract refusal codes keep their
// frozen names; only the transport status is this module's choice.
const REFUSAL_STATUS = Object.freeze({
  import_request_malformed: 422,
  import_request_overprivileged: 422,
  import_attempt_malformed: 422,
  import_attempt_overprivileged: 422,
  import_source_forbidden: 422,
  import_path_bypassed: 422,
  import_content_mismatch: 409,
  bundle_mismatch: 409,
  bundle_unavailable: 404,
  handoff_unavailable: 409,
  workspace_mismatch: 403,
  publication_request_malformed: 422,
  publication_request_overprivileged: 422,
  publication_attempt_malformed: 422,
  publication_attempt_overprivileged: 422,
  publication_unimported: 409,
  publication_without_preview: 409,
  publication_preview_mismatch: 409,
  publication_without_oauth: 409,
  publication_without_approval: 409,
  publication_snapshot_mismatch: 409,
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The request envelope is exactly one named field. An invented envelope key
 * (a URL, a destination, a purchase) refuses before the attempt is read; a
 * missing or non-object envelope is malformed.
 */
function readEnvelope(body, field, malformedCode, overprivilegedCode) {
  if (!isPlainObject(body) || !(field in body)) {
    return { ok: false, refusal: malformedCode };
  }
  const keys = Object.keys(body);
  if (keys.length !== 1) return { ok: false, refusal: overprivilegedCode };
  if (!isPlainObject(body[field])) return { ok: false, refusal: malformedCode };
  return { ok: true, value: body[field] };
}

function refusal(code, extra = {}) {
  return {
    status: REFUSAL_STATUS[code] ?? 422,
    body: { error: code, refusal: code, ...extra },
  };
}

/**
 * Build the import/publication service for one app instance.
 *
 * `selection` may be injected (a test or a future real integration); when
 * omitted it is built from `config` and the live SQLite store. The service is
 * stateless by design: staging consumes nothing and an identical import
 * answers identically (LO-IMPORT §1). The only ledger the rehearsal keeps is
 * the adapter's single-use ticket consumption, which is the provider side.
 */
export function createLaunchAndOwnService({ db = null, config = {}, now = () => Date.now(), selection } = {}) {
  const resolved = selection ?? createLaunchAdapterSelection({ db, config, now });

  const status = () => resolved.status();

  /** Map an adapter verdict onto the HTTP refusal vocabulary. */
  const adapterRefusal = (verdict) => refusal(verdict.refusal ?? 'bundle_mismatch');

  return {
    selection: resolved,
    status,
    mode: resolved.mode,
    available: resolved.available,

    /**
     * §1's import gate. The pure rules decide shape, door and preservation;
     * the adapter recomputes the content identity from the imported file set
     * (the manual door has no delivered manifest, so this is its guard too).
     */
    importBundle(ctx, body) {
      const envelope = readEnvelope(
        body,
        IMPORT_REQUEST_FIELD,
        'import_request_malformed',
        'import_request_overprivileged',
      );
      if (!envelope.ok) return refusal(envelope.refusal);
      const attempt = envelope.value;

      const verdict = authorizeImport(attempt);
      if (!verdict.ok) return refusal(verdict.refusal);

      // The delivered manifest is the exchange door's own record. When it is
      // present it must belong to the token's workspace; the manual door has
      // no manifest and no cross-tenant reference to check.
      if (attempt.delivered_manifest
        && attempt.delivered_manifest.workspace_id !== ctx.workspaceId) {
        return refusal('workspace_mismatch');
      }

      // The automated door is not offered while the handoff is unavailable.
      // The manual fallback below stays open.
      if (attempt.source === 'exchange_delivery' && !resolved.available) {
        return refusal(HANDOFF_UNAVAILABLE, {
          fallback: MANUAL_FALLBACK_SOURCE,
          message: 'The automated handoff is unavailable; upload the downloaded ZIP to the manual import path.',
        });
      }

      // §2 content identity, re-verified at the import counter. The adapter
      // maps nothing: it recomputes the same `bundle_sha256` L&O's
      // `manifestDigest` computes. One changed byte stages nothing.
      const validated = resolved.adapter.validate_bundle({
        files: attempt.files,
        bundle_sha256: attempt.bundle_sha256,
      });
      if (!validated.ok) return adapterRefusal(validated);
      if (validated.bundle_sha256 !== verdict.staged.bundle_sha256) {
        return refusal('bundle_mismatch');
      }

      return {
        status: 200,
        body: { staged: verdict.staged, adapter: status() },
      };
    },

    /**
     * §3–§5's publication gate, in the journey's guard order. The adapter is
     * consulted only for availability: imported bytes are already identity-
     * checked, and the approval is Lead Engine's own record, not a provider
     * event. The actual launch stays L&O's job.
     */
    publish(ctx, body) {
      const envelope = readEnvelope(
        body,
        PUBLICATION_REQUEST_FIELD,
        'publication_request_malformed',
        'publication_request_overprivileged',
      );
      if (!envelope.ok) return refusal(envelope.refusal);
      const attempt = envelope.value;

      const verdict = authorizePublication(attempt);
      if (!verdict.ok) return refusal(verdict.refusal);

      // A publication whose staged record claims the automated door cannot
      // exist while that door is unavailable; the manual path publishes
      // exactly as before.
      if (attempt.staged.source === 'exchange_delivery' && !resolved.available) {
        return refusal(HANDOFF_UNAVAILABLE, {
          fallback: MANUAL_FALLBACK_SOURCE,
          message: 'The automated handoff is unavailable; publish the staged manual upload instead.',
        });
      }

      // No purchase, price, checkout, credential or target field can ride
      // this answer: the launch record is the pure gate's one identity and
      // the adapter status names only availability.
      return {
        status: 200,
        body: { launch: verdict.launch, adapter: status() },
      };
    },
  };
}
