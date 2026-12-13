// The generation runtime: one structured business brief → one immutable,
// QA'd artifact version.
//
// This is the `apps/api` face of docs/contracts/SITE-TEMPLATES-AND-RENDERER.md:
// it drives the real deterministic renderer in `src/render/`, resolves the
// configured copy/model adapter for the brief's pack, adds the in-set rights
// summary, runs the offline QA gate, and commits the version through the
// private write-once store.
//
// What this module guarantees, in the order it does the work:
//
// 1. **Tenancy from the token.** `intake.mjs` applies the authenticated
//    workspace; the body can never pick another tenant.
// 2. **Retry cap and budget bind before any model call.** GENERATION-APPROVAL
//    §5's frozen numbers (`MAX_ATTEMPTS_PER_LEAD`, `BUDGET_MICRO_USD_PER_LEAD`)
//    are read from the lead's stored lineage and checked before the adapter is
//    invoked, because the adapter may cost money. A refused attempt writes no
//    version and advances no ordinal.
// 3. **Fail closed on the render.** A brief, pack or adapter refusal throws
//    out of `src/render/render.mjs` and nothing is written — never a partial
//    site.
// 4. **QA before storage.** All seven gate checks (offline rules plus the
//    injected browser worker) judge the exact bytes to be stored; a failed check stores the version as
//    `qa_failed`, which G3 can never approve and outreach can never resolve.
// 5. **Write once.** The store renames a staging directory into place; an
//    artifact id is committed exactly once, and a version's bytes never change.
//
// Per-lead generation is serialized in-process so two concurrent attempts for
// one lead cannot both see ordinal 1 or both slip past the cap. (One API
// process per VPS is the MVP topology, ADR 0006.)

import { randomUUID } from 'node:crypto';

import { renderSite } from '../../../../src/render/render.mjs';
import { validateBrief } from '../../../../src/render/brief.mjs';
import { RenderError } from '../../../../src/render/errors.mjs';
import { BUDGET_MICRO_USD_PER_LEAD, MAX_ATTEMPTS_PER_LEAD } from '../../../../src/approval/approval-rules.mjs';
import { adapterBudget, resolveCopyAdapter } from './adapter.mjs';
import { normalizeBrief } from './intake.mjs';
import { createPackRegistry } from './packs.mjs';
import { runQa } from './qa.mjs';
import {
  GENERATOR,
  buildGenerationRecord,
  buildLicenseRecord,
  buildManifest,
  normalizeFiles,
  sha256Hex,
  withLicenses,
} from './records.mjs';

export const GENERATION_REFUSAL_STATUS = Object.freeze({
  artifacts_unconfigured: 503,
  brief_invalid: 400,
  template_unknown: 400,
  pack_invalid: 422,
  slot_unknown: 422,
  render_failed: 422,
  budget_exceeded: 409,
  adapter_invalid: 500,
  adapter_unavailable: 502,
  artifact_exists: 409,
  artifact_invalid: 500,
  cap_exhausted: 409,
  budget_exhausted: 409,
});

const refusal = (code, detail) => ({
  status: GENERATION_REFUSAL_STATUS[code] ?? 500,
  body: { error: code, ...(detail ? { detail } : {}) },
});

const seedFor = (brief, ordinal) =>
  'v1:' + sha256Hex(Buffer.from(`${brief.lead_ref}|${brief.template_id}|${ordinal}`, 'utf8')).slice(0, 16);

/** Best-effort diagnosis for the renderer's own failure class. */
function mapRenderError(error) {
  if (error instanceof RenderError) {
    if (error.code === 'brief_invalid' || error.code === 'pack_invalid'
      || error.code === 'slot_unknown' || error.code === 'budget_exceeded'
      || error.code === 'adapter_invalid') {
      return refusal(error.code, error.message);
    }
    return refusal('render_failed', error.message);
  }
  throw error; // unexpected: let the HTTP edge answer internal_error
}

function refusalFor(error) {
  if (error instanceof RenderError) return mapRenderError(error);
  if (error && typeof error.code === 'string' && Object.hasOwn(GENERATION_REFUSAL_STATUS, error.code)) {
    return refusal(error.code, error.message);
  }
  throw error;
}

const COPY_SOURCE_PATTERN = /^(?:operator|template-default|model:[a-z0-9][a-z0-9._/-]{0,63})$/;
const HAS_SLOT_TOKEN = /\{\{\s*[^{}]*?\s*\}\}/;

/**
 * Ask the configured adapter for one proposal and hand the renderer validated
 * model copy.
 *
 * The renderer's adapter port is synchronous (`src/render/copy.mjs` calls
 * `proposeCopy` inline), while Ollama is an HTTP call. So the runtime awaits
 * the proposal here and passes the values to the renderer as a brief `copy`
 * block labeled `model:<adapter>/<model>` — the renderer then applies the same
 * §4 copy rules (declared slots, final text, no slot tokens) and the label
 * rule, so nothing about a proposal is trusted just because it came from a
 * model. The proposal's shape, cost and budget are validated here with the
 * port's own failure vocabulary (`slot_unknown`, `brief_invalid`,
 * `adapter_invalid`, `budget_exceeded`).
 */
async function resolveModelCopy({ pack, brief, adapter, maxAdapterCostUsd }) {
  const declared = pack.slots.copy;
  const where = pack.template_id + ':copy';
  const facts = Object.freeze({ ...brief.facts });

  let proposal;
  try {
    proposal = await adapter.proposeCopy(facts);
  } catch (error) {
    if (error instanceof RenderError) throw error;
    if (error && typeof error.code === 'string') throw error;
    throw new RenderError('adapter_unavailable', 'copy adapter failed: ' + (error?.message ?? String(error)));
  }

  const source = 'model:' + adapter.id + '/' + adapter.model;
  if (!COPY_SOURCE_PATTERN.test(source)) {
    throw new RenderError('adapter_invalid', 'adapter id/model produce an invalid copy_source label: ' + source);
  }
  const proposed = proposal && typeof proposal === 'object' ? (proposal.values ?? {}) : null;
  if (!proposed || typeof proposed !== 'object' || Array.isArray(proposed)) {
    throw new RenderError('brief_invalid', where + ': adapter proposal must be { values: { slot: string } }');
  }
  for (const slot of Object.keys(proposed)) {
    if (!declared.includes(slot)) {
      throw new RenderError('slot_unknown', where + ': adapter proposed undeclared copy slot: ' + slot);
    }
  }
  const missing = declared.filter((slot) => typeof proposed[slot] !== 'string');
  if (missing.length > 0) {
    throw new RenderError('brief_invalid', where + ': adapter copy is missing declared slots: ' + missing.join(', '));
  }
  for (const slot of declared) {
    const value = proposed[slot];
    if (value.trim().length === 0 || value.length > 500) {
      throw new RenderError('brief_invalid', where + ': adapter copy.' + slot + ' must be a non-empty string up to 500 characters');
    }
    if (HAS_SLOT_TOKEN.test(value)) {
      throw new RenderError('brief_invalid', where + ': adapter copy.' + slot + ' must be final text, not slot tokens');
    }
  }

  const costUsd = proposal.cost_usd ?? 0;
  if (!Number.isFinite(costUsd) || costUsd < 0) {
    throw new RenderError('adapter_invalid', where + ': adapter cost_usd must be a non-negative number');
  }
  if (typeof maxAdapterCostUsd !== 'undefined' && costUsd > maxAdapterCostUsd) {
    throw new RenderError('budget_exceeded', where + ': adapter cost $' + costUsd + ' exceeds the $' + maxAdapterCostUsd + ' budget for this render');
  }

  const copy = {};
  for (const slot of declared) copy[slot] = proposed[slot];
  const adapterRecord = { id: adapter.id, model: adapter.model, cost_usd: costUsd };
  if (typeof proposal.prompt_version === 'string') adapterRecord.prompt_version = proposal.prompt_version;
  if (Number.isInteger(proposal.tokens)) adapterRecord.tokens = proposal.tokens;

  return { brief: { ...brief, copy, copy_source: source }, adapter: adapterRecord };
}

/**
 * Build the generation service.
 *
 * @param {object} options
 * @param {object} [options.packs]       Map template_id → loaded pack (defaults to the repo's three)
 * @param {object} [options.store]       artifact store; `null` ⇒ route fails closed
 * @param {object} [options.config]      API config (`copyAdapter`, `renderer`, `artifactsDir`, `qaWorker`)
 * @param {() => string} [options.now]    clock; injected by createApp so tests freeze time
 * @param {object} [options.env]         validated renderer env (defaults to process.env)
 * @param {Function} [options.packRegistry] alternate pack registry (tests)
 */
export function createGenerationService({
  packs,
  store,
  config = {},
  now = () => new Date().toISOString(),
  env,
  packRegistry,
} = {}) {
  const registry = packRegistry
    ?? (packs
      ? { has: (id) => packs.has(id), pack: (id) => packs.get(id), ids: () => [...packs.keys()] }
      : createPackRegistry());
  const locks = new Map();

  const serialize = async (key, run) => {
    const previous = locks.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const queued = previous.then(() => gate);
    locks.set(key, queued);
    await previous;
    try {
      return await run();
    } finally {
      release();
      if (locks.get(key) === queued) locks.delete(key);
    }
  };

  async function generateOnce(ctx, body) {
    if (!store) return refusal('artifacts_unconfigured', 'ARTIFACTS_DIR is not configured for this process');

    const brief = normalizeBrief(body, { workspaceId: ctx.workspaceId });
    if (!registry.has(brief.template_id)) {
      return refusal('template_unknown', 'template_id does not name a declared pack: ' + brief.template_id);
    }
    const pack = registry.pack(brief.template_id);

    const leadRef = String(brief.lead_ref ?? '');
    const lineage = store.readLineage(ctx.workspaceId, leadRef);
    if (lineage.attempts >= MAX_ATTEMPTS_PER_LEAD) {
      return refusal('cap_exhausted', `this lead already has ${lineage.attempts} generation attempts (cap ${MAX_ATTEMPTS_PER_LEAD})`);
    }
    if (lineage.spent_micro_usd >= BUDGET_MICRO_USD_PER_LEAD) {
      return refusal('budget_exhausted', `this lead has spent ${lineage.spent_micro_usd} micro-USD of the ${BUDGET_MICRO_USD_PER_LEAD} budget`);
    }

    // Validate the brief before anything can cost money: the §4 rules run
    // first, so a brief carrying a fake review or a typo'd fact is refused
    // without ever reaching the model. `renderSite` re-runs the same rules;
    // this call exists to order the refusal ahead of the adapter.
    const violations = validateBrief(brief, { [pack.template_id]: { slots: pack.slots } });
    if (violations.length > 0) {
      throw new RenderError(
        'brief_invalid',
        'brief for ' + pack.template_id + ' violates the contract:\n  - ' + violations.join('\n  - '),
      );
    }

    // Operator copy in the brief always wins and never reaches a model (§6:
    // model output is operator-editable, so a brief that already carries copy
    // is the approved text). Only a brief without copy may use the adapter.
    const wantsModelCopy = typeof brief.copy === 'undefined';
    const adapter = wantsModelCopy ? resolveCopyAdapter({ config, env, pack }) : null;
    const maxAdapterCostUsd = adapterBudget(config, env);
    let modelCopy = null;
    if (adapter) {
      try {
        modelCopy = await resolveModelCopy({ pack, brief, adapter, maxAdapterCostUsd });
      } catch (error) {
        // A deployment-default model endpoint that cannot be reached is an
        // operational condition, not a contract violation: the pack's own
        // deterministic copy exists for exactly this case. The fallback is
        // recorded truthfully (`copy_source: template-default`, no cost), so a
        // reviewer can see the page was not model-written. A proposal that is
        // malformed, over budget, or comes from a *configured* (injected)
        // adapter still refuses the render — no silent substitution there.
        const unreachable = error instanceof RenderError
          && error.code === 'adapter_unavailable'
          && adapter.deployment_default === true;
        if (!unreachable) throw error;
        modelCopy = null;
      }
    }

    const rendered = renderSite(pack, modelCopy ? modelCopy.brief : brief, { maxAdapterCostUsd });
    const provenance = modelCopy
      ? { ...rendered.provenance, copy_source: modelCopy.brief.copy_source, adapter: modelCopy.adapter }
      : rendered.provenance;

    const delivered = withLicenses(rendered.files);
    const artifactId = randomUUID();
    const generatedAt = now();
    const qa = await runQa(delivered, config.qaWorker, { workspaceId: ctx.workspaceId, artifactId, generatedAt });
    const bundleZipSha256 = sha256Hex(qa.zip);
    const costMicroUsd = Math.round((provenance.adapter?.cost_usd ?? 0) * 1_000_000);
    const manifest = buildManifest({
      workspaceId: ctx.workspaceId,
      artifactId,
      leadRef,
      generatedAt,
      files: delivered,
    });
    const licenses = buildLicenseRecord({ workspaceId: ctx.workspaceId, artifactId, leadRef, files: delivered });
    const generation = buildGenerationRecord({
      workspaceId: ctx.workspaceId,
      artifactId,
      leadRef,
      generatedAt,
      lineageOrdinal: lineage.next_ordinal,
      supersedes: lineage.latest_artifact_id,
      templateId: pack.template_id,
      templateVersion: pack.version,
      provenance,
      seed: seedFor(brief, lineage.next_ordinal),
      costMicroUsd,
      qa,
      approvalState: qa.result === 'pass' ? 'draft' : 'qa_failed',
      bundleZipSha256,
      finishedAt: now(),
    });

    store.writeVersion({
      workspaceId: ctx.workspaceId,
      artifactId,
      files: delivered,
      manifest,
      licenses,
      generation,
      zip: qa.zip,
    });

    return { status: 200, body: buildResponse({ artifactId, manifest, generation, files: delivered, provenance }) };
  }

  async function generate(ctx, body) {
    // The lineage key must be known before the lock: derive it from the body
    // without trusting it (the renderer still validates the lead_ref shape).
    const key = `${ctx.workspaceId}|${typeof body?.lead_ref === 'string' ? body.lead_ref : ''}`;
    try {
      return await serialize(key, () => generateOnce(ctx, body));
    } catch (error) {
      return refusalFor(error);
    }
  }

  return {
    generate,
    listVersions: (workspaceId) => (store ? store.listVersions(workspaceId) : []),
    readVersion: (workspaceId, artifactId) => (store ? store.readVersion(workspaceId, artifactId) : null),
  };
}

const decodeText = (bytes) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
};

function buildResponse({ artifactId, manifest, generation, files, provenance }) {
  const normalized = normalizeFiles(files);
  return {
    generator: GENERATOR,
    workspace_id: manifest.workspace_id,
    artifact_id: artifactId,
    lead_ref: manifest.lead_ref,
    template_id: generation.template_id,
    template_version: generation.template_version,
    lineage_ordinal: generation.lineage_ordinal,
    supersedes: generation.supersedes,
    approval_state: generation.approval_state,
    generated_at: generation.generated_at,
    bundle_zip_sha256: generation.bundle_zip_sha256,
    copy_source: provenance.copy_source,
    manifest,
    generation,
    qa: generation.qa,
    files: normalized.map((file) => ({
      path: file.path,
      bytes: file.bytes.byteLength,
      sha256: file.sha256,
      text: decodeText(file.bytes),
    })),
    outreach_eligible: false, // derived at read time; a fresh draft is never eligible
  };
}
