// The three v1 template packs, loaded once per process.
//
// docs/contracts/SITE-TEMPLATES-AND-RENDERER.md §2: a pack is
// `templates/sites/<template_id>/` and `loadPack` (src/render/render.mjs) is
// the only reader — it enforces the manifest/file-set agreement and slot
// discipline the renderer relies on. This module adds nothing to those rules;
// it resolves the pack directory, loads each pack on first use, and turns a
// load failure into the contract's `pack_invalid` code so a broken pack is a
// refused request, never a crash at registration time.
//
// The pack root is repository data, not runtime state: it is resolved from
// this module's own URL so the API starts from any working directory. An
// operator override exists only so a test can point at a fixture pack without
// copying the repository.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadPack } from '../../../../src/render/render.mjs';
import { RenderError } from '../../../../src/render/errors.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PACKS_DIR = path.resolve(HERE, '../../../../templates/sites');
export const TEMPLATE_IDS = Object.freeze(['landscaping', 'cleaning', 'auto-detailing']);

/**
 * Load the declared packs from `packDir`.
 *
 * Returns a Map template_id → loaded pack. Every declared pack must load; a
 * pack whose manifest disagrees with its files refuses the whole set with
 * `pack_invalid`, because a partially usable template set would silently
 * change which industries the milestone can render.
 */
export function loadPacks({ packDir = DEFAULT_PACKS_DIR, templateIds = TEMPLATE_IDS } = {}) {
  const packs = new Map();
  for (const templateId of templateIds) {
    const directory = path.join(packDir, templateId);
    if (!fs.existsSync(directory)) {
      throw new RenderError('pack_invalid', 'template pack is missing: ' + directory);
    }
    packs.set(templateId, loadPack(directory));
  }
  return packs;
}

/**
 * Resolve packs lazily, for a long-running process. The first request loads
 * them; a load failure is remembered and answered as `pack_invalid` until
 * the process restarts (a pack is versioned repository data, so retrying on
 * every request would only re-read the same broken bytes).
 */
export function createPackRegistry(options = {}) {
  let loaded = null;
  let failure = null;
  const get = () => {
    if (failure) throw failure;
    if (loaded) return loaded;
    try {
      loaded = loadPacks(options);
    } catch (error) {
      failure = error instanceof RenderError
        ? error
        : new RenderError('pack_invalid', 'template packs could not be loaded: ' + error.message);
      throw failure;
    }
    return loaded;
  };
  return {
    get,
    ids: () => [...get().keys()],
    has: (templateId) => get().has(templateId),
    pack: (templateId) => get().get(templateId),
  };
}
