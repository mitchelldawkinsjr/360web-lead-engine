// The claim CTA projection and its two controls (M4 workstream A).
//
// docs/contracts/CLAIM-CTA-AND-TIER-OFFERS.md (schema_version 1): present the
// whole offer — $0 ZIP ownership, the configured guided launch, and the
// configured introductory professional launch — inside the claim chrome,
// with no paywall, no required call and no assistance step on the free route,
// and record the tier choice and the assistance request as two separate acts.
//
// The contract's rules in src/claim/claim-cta-rules.mjs own the offer set,
// the free route, the tier-choice and assistance allowlists, and the CTA
// composition; this module does not restate them. It owns the runtime the
// contract leaves open: reading the frozen artifact manifest and the
// workspace's versioned pricing config, composing the projection, and
// persisting the two records behind one authenticated HTTP seam.
//
// Prices are never hardcoded here. Every rendered price is the configured
// value; the offer statements are generated from those values (or taken from
// the config's own optional wording) and then judged by the rules, so a
// config that hides a price or misstates an introductory pair refuses rather
// than renders.

import fs from 'node:fs';
import path from 'node:path';

import {
  CLAIM_TIERS,
  composeClaimCta,
  recordAssistanceRequest,
  recordTierChoice,
} from '../../../../src/claim/claim-cta-rules.mjs';
import { transaction } from '../store/db.mjs';
import { pricingEntryFor, pricingSourceFromConfig } from './pricing-config.mjs';
import {
  CLAIM_ASSISTANCE_TABLE,
  CLAIM_TIER_CHOICE_TABLE,
  ensureClaimCtaSchema,
  tierChoiceId,
} from './schema.mjs';

const HEX64 = /^[a-f0-9]{64}$/;
const ARTIFACT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CTA_QUERY_FIELDS = Object.freeze(['lead_ref', 'artifact_id']);

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;

/** The offer's display name, from the frozen provisional key. */
export function displayNameFromLeadRef(leadRef) {
  if (typeof leadRef !== 'string') return 'your business';
  const parts = leadRef.split(':');
  const name = parts.length >= 2 ? parts[1].trim() : '';
  if (!name) return 'your business';
  return name.split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const money = (value) => `$${value}`;

function freeStatement(businessName) {
  return `Your completed website ZIP for ${businessName} is yours for $0 — download it, keep it, host it anywhere. No payment and no call are required to claim it.`;
}

function guidedStatement(businessName, price) {
  return `Guided launch for ${money(price)} — we assist while you launch the same website ZIP for ${businessName} on your own accounts, at your pace.`;
}

function doneForYouStatement(businessName, price, { introductory, standard_price_usd: standard }) {
  if (introductory) {
    return `Introductory professional done-for-you launch for ${money(price)} — we handle the hands-on launch end to end (our standard price is ${money(standard)} after the introductory period), and your website ZIP for ${businessName} stays yours to keep.`;
  }
  return `Professional done-for-you launch for ${money(price)} — we handle the hands-on launch end to end, and your website ZIP for ${businessName} stays yours to keep.`;
}

/**
 * Project one workspace's configured prices onto the frozen tier vocabulary.
 * The returned offer set is judged by `checkClaimOfferSet` inside
 * `composeClaimCta`; any wording the config supplied that hides a price is
 * therefore refused, not papered over.
 */
export function offersFromPricing(pricing, leadRef) {
  const businessName = displayNameFromLeadRef(leadRef);
  const statements = pricing.statements ?? {};
  const offer = (tier) => (statements[tier] ?? null);
  const guided = pricing.guided;
  const doneForYou = pricing.done_for_you;

  const free = {
    tier: 'free',
    price_usd: 0,
    statement: offer('free') ?? freeStatement(businessName),
  };
  const guidedOffer = {
    tier: 'guided',
    price_usd: guided.price_usd,
    statement: guided.statement ?? offer('guided') ?? guidedStatement(businessName, guided.price_usd),
  };
  const doneForYouOffer = {
    tier: 'done_for_you',
    price_usd: doneForYou.price_usd,
    statement: doneForYou.statement ?? offer('done_for_you')
      ?? doneForYouStatement(businessName, doneForYou.price_usd, doneForYou),
  };
  if (doneForYou.introductory === true) {
    doneForYouOffer.introductory = true;
    doneForYouOffer.standard_price_usd = doneForYou.standard_price_usd;
  }
  return [free, guidedOffer, doneForYouOffer];
}

/** The free route §2 freezes: verification → choice → download. */
export function freeClaimRoute() {
  return {
    tier: 'free',
    steps: [
      { kind: 'owner_verification' },
      { kind: 'tier_choice' },
      { kind: 'zip_download' },
    ],
  };
}

/** Compose the CTA for one frozen artifact from configured prices. */
export function composeArtifactCta({ workspaceId, leadRef, artifactId, bundleSha256, pricing }) {
  const verdict = composeClaimCta({
    offer_set: {
      schema_version: 1,
      kind: 'claim-offer-set',
      workspace_id: workspaceId,
      lead_ref: leadRef,
      pricing_config_version: pricing.pricing_config_version,
      artifact_id: artifactId,
      bundle_sha256: bundleSha256,
      offers: offersFromPricing(pricing, leadRef),
    },
    free_route: freeClaimRoute(),
    preselected_tier: 'free',
    controls: { tier_choice: true, assistance_request: true },
  });
  return verdict;
}

function artifactManifestPath(artifactsDir, artifactId) {
  if (!isNonEmptyString(artifactsDir) || !ARTIFACT_ID.test(artifactId)) return null;
  const root = path.resolve(artifactsDir);
  const manifest = path.resolve(root, artifactId, 'manifest.json');
  if (!manifest.startsWith(`${root}${path.sep}`)) return null;
  return manifest;
}

function readArtifactManifest(artifactsDir, artifactId) {
  const manifestPath = artifactManifestPath(artifactsDir, artifactId);
  if (!manifestPath) return { ok: false, refusal: 'artifact_not_found' };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return { ok: false, refusal: 'artifact_not_found' };
  }
  if (!isPlainObject(parsed)
    || parsed.schema_version !== 1
    || parsed.kind !== 'site-bundle-manifest'
    || !Array.isArray(parsed.files)
    || !HEX64.test(parsed.bundle_sha256 ?? '')) {
    return { ok: false, refusal: 'artifact_version_mismatch' };
  }
  return { ok: true, manifest: parsed };
}

function tableExists(db, name) {
  return db.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

/**
 * Verify an assistance request's optional claim reference when the claim
 * store is present. The claim table belongs to the verification/binding
 * stream; when it is not mounted yet the reference is stored as the opaque
 * link the contract defines, and the claim stream's linker resolves it later.
 */
function claimReferenceVerdict(db, workspaceId, claimRef) {
  if (claimRef === null) return { ok: true };
  for (const table of ['claim_record', 'claim']) {
    if (!tableExists(db, table)) continue;
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
    if (!columns.includes('workspace_id') || !columns.includes('claim_id')) continue;
    const row = db.prepare(`SELECT 1 AS present FROM ${table} WHERE workspace_id = ? AND claim_id = ?`)
      .get(workspaceId, claimRef);
    return row ? { ok: true } : { ok: false, refusal: 'claim_unauthorized' };
  }
  return { ok: true };
}

function leadExists(db, workspaceId, leadRef) {
  if (!isNonEmptyString(leadRef)) return false;
  return db.prepare('SELECT 1 AS present FROM lead WHERE workspace_id = ? AND lead_id = ?')
    .get(workspaceId, leadRef) !== undefined;
}

const refuse = (status, error, extra = {}) => ({ status, body: { error, ...extra } });

/**
 * Build the claim-CTA service. `db` is the live SQLite store; `config` is the
 * app config, which supplies `artifactsDir` and one of the pricing sources
 * `pricing-config.mjs` recognises. No value is read from the request body for
 * the workspace or the actor: both come from the authenticated context.
 */
export function createClaimCtaService({ db, config = {}, now = () => new Date().toISOString() } = {}) {
  if (!db) throw new Error('createClaimCtaService needs the live SQLite store');
  ensureClaimCtaSchema(db);

  function readCta(ctx, params) {
    const query = {};
    for (const [key, value] of params.entries()) {
      if (!CTA_QUERY_FIELDS.includes(key)) return refuse(400, 'cta_request_malformed');
      if (key in query) return refuse(400, 'cta_request_malformed');
      query[key] = value;
    }
    const leadRef = query.lead_ref ?? '';
    const artifactId = query.artifact_id ?? '';
    if (!isNonEmptyString(leadRef) || !isNonEmptyString(artifactId)) {
      return refuse(400, 'cta_request_malformed');
    }
    if (!leadExists(db, ctx.workspaceId, leadRef)) return refuse(404, 'lead_not_found');

    const artifactsDir = config.artifactsDir ?? config.artifactRoot ?? null;
    const artifact = readArtifactManifest(artifactsDir, artifactId);
    if (!artifact.ok) {
      return refuse(artifact.refusal === 'artifact_not_found' ? 404 : 409, artifact.refusal);
    }
    const manifest = artifact.manifest;
    if (manifest.workspace_id !== ctx.workspaceId
      || manifest.lead_ref !== leadRef
      || manifest.artifact_id !== artifactId) {
      return refuse(409, 'artifact_version_mismatch');
    }

    const pricing = pricingEntryFor(pricingSourceFromConfig(config), ctx.workspaceId);
    if (!pricing.ok) {
      if (pricing.refusal === 'free_tier_priced' || pricing.refusal === 'price_not_configured'
        || pricing.refusal === 'pricing_config_malformed') {
        return refuse(422, pricing.refusal);
      }
      return refuse(503, pricing.refusal);
    }

    const composed = composeArtifactCta({
      workspaceId: ctx.workspaceId,
      leadRef,
      artifactId,
      bundleSha256: manifest.bundle_sha256,
      pricing: pricing.entry,
    });
    if (!composed.ok) return refuse(422, composed.refusal);
    return { status: 200, body: { cta: composed.cta } };
  }

  function recordChoice(ctx, body) {
    const wrapped = isPlainObject(body) && body.choice !== undefined;
    if (wrapped && Object.keys(body).some((key) => key !== 'choice')) {
      return refuse(422, 'claim_bundles_assistance');
    }
    const request = wrapped ? body.choice : body;
    if (!isPlainObject(request)) return refuse(400, 'tier_choice_malformed');
    if (request.workspace_id !== undefined && request.workspace_id !== ctx.workspaceId) {
      return refuse(403, 'workspace_mismatch');
    }
    const verdict = recordTierChoice({ ...request, workspace_id: ctx.workspaceId });
    if (!verdict.ok) return refuse(422, verdict.refusal);
    if (!leadExists(db, ctx.workspaceId, verdict.choice.lead_ref)) {
      return refuse(404, 'lead_not_found');
    }
    const recordedAt = now();
    const choiceId = tierChoiceId(verdict.choice);
    transaction(db, () => {
      db.prepare(`
        INSERT OR IGNORE INTO ${CLAIM_TIER_CHOICE_TABLE}
          (workspace_id, choice_id, lead_ref, tier, chosen_at, recorded_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        verdict.choice.workspace_id, choiceId, verdict.choice.lead_ref,
        verdict.choice.tier, verdict.choice.chosen_at, recordedAt,
      );
    });
    return { status: 200, body: { choice: verdict.choice } };
  }

  function recordAssistance(ctx, body) {
    const wrapped = isPlainObject(body) && body.assistance !== undefined;
    if (wrapped && Object.keys(body).some((key) => key !== 'assistance')) {
      return refuse(403, 'assistance_request_overprivileged');
    }
    const request = wrapped ? body.assistance : body;
    if (!isPlainObject(request)) return refuse(400, 'assistance_request_malformed');
    if (request.workspace_id !== undefined && request.workspace_id !== ctx.workspaceId) {
      return refuse(403, 'workspace_mismatch');
    }
    const verdict = recordAssistanceRequest({ ...request, workspace_id: ctx.workspaceId });
    if (!verdict.ok) {
      const overprivileged = verdict.refusal === 'assistance_request_overprivileged';
      return refuse(overprivileged ? 403 : 422, verdict.refusal);
    }
    if (!leadExists(db, ctx.workspaceId, verdict.record.lead_ref)) {
      return refuse(404, 'lead_not_found');
    }
    const claimVerdict = claimReferenceVerdict(db, ctx.workspaceId, verdict.record.claim_ref);
    if (!claimVerdict.ok) return refuse(404, claimVerdict.refusal);
    const recordedAt = now();
    try {
      transaction(db, () => {
        const inserted = db.prepare(`
          INSERT OR IGNORE INTO ${CLAIM_ASSISTANCE_TABLE}
            (workspace_id, assistance_id, lead_ref, requested_at, claim_ref, recorded_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          verdict.record.workspace_id, verdict.record.assistance_id, verdict.record.lead_ref,
          verdict.record.requested_at, verdict.record.claim_ref, recordedAt,
        );
        if (inserted.changes === 0) {
          const existing = db.prepare(`
            SELECT assistance_id, lead_ref, requested_at, claim_ref
            FROM ${CLAIM_ASSISTANCE_TABLE}
            WHERE workspace_id = ? AND assistance_id = ?
          `).get(verdict.record.workspace_id, verdict.record.assistance_id);
          if (!existing
            || existing.lead_ref !== verdict.record.lead_ref
            || existing.requested_at !== verdict.record.requested_at
            || existing.claim_ref !== verdict.record.claim_ref) {
            throw Object.assign(new Error('assistance id collision'), { refusal: 'assistance_request_conflict' });
          }
        }
      });
    } catch (error) {
      if (error.refusal) return refuse(409, error.refusal);
      throw error;
    }
    return { status: 200, body: { record: verdict.record } };
  }

  return {
    readCta,
    recordTierChoice: recordChoice,
    recordAssistance,
    /** The declared tier vocabulary, for the wiring stream and diagnostics. */
    tiers: [...CLAIM_TIERS],
  };
}
