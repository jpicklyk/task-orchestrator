// dispatch-overlay.mjs - the project dispatch overlay: `.taskorchestrator/dispatch-policy.json` beside the
// located PROJECT-scope config (a user-level config is ignored). It overrides the model and effort of a
// dispatch class (`classes`) and the tier-classification data (`tiers`) of the plugin's dispatch-policy.json.
// It is a client file: read by scripts, never pushed to the server. The legacy
// `.taskorchestrator/tier-policy.json` still supplies `tiers` when the overlay has none.
//
// dispatch-policy.mjs stays plugin-data only (the generator imports it); this module owns where the
// overlay lives, its legacy alias and which of the two wins. No caching: every call re-reads the files.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { locateConfig } from '../../hooks/config-locator.mjs';
import { loadPolicy, forClass, canonicalClassName, mergeClassOverlay, loadTierOverride } from './dispatch-policy.mjs';

export const OVERLAY_FILE = 'dispatch-policy.json';
export const LEGACY_TIERS_FILE = 'tier-policy.json';

const OVERLAY_KEYS = ['classes', 'tiers'];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function readOverlay(file) {
  let value;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`dispatch overlay ${file}: not valid JSON (${e.message})`);
  }
  if (!isObj(value)) throw new Error(`dispatch overlay ${file}: not an object`);
  for (const k of Object.keys(value)) {
    if (!OVERLAY_KEYS.includes(k)) throw new Error(`dispatch overlay ${file}: ${k} is an unknown key`);
  }
  if (has(value, 'classes') && !isObj(value.classes)) throw new Error(`dispatch overlay ${file}: classes is not an object`);
  if (has(value, 'tiers') && !isObj(value.tiers)) throw new Error(`dispatch overlay ${file}: tiers is not an object`);
  return value;
}

/**
 * The project overlay beside the located project config -> { file, classes, tiers, tiersSource, warnings }.
 * file: the overlay path, or null when there is none; classes: the overlay's `classes` or null; tiers: the
 * overlay's `tiers`, else the legacy tier-policy.json object, else null (the overlay's `tiers` wins and the
 * legacy file is then ignored, never merged); tiersSource: the path `tiers` came from, or null.
 * Throws on a file that is not valid JSON or not shaped as described.
 */
export function loadProjectOverlay({ cwd, env } = {}) {
  const out = { file: null, classes: null, tiers: null, tiersSource: null, warnings: [] };
  const located = locateConfig({ cwd, env });
  if (located.scope !== 'project' || !located.path) return out;
  const dir = dirname(located.path);
  const overlayPath = join(dir, OVERLAY_FILE);
  const legacyPath = join(dir, LEGACY_TIERS_FILE);
  if (existsSync(overlayPath)) {
    const overlay = readOverlay(overlayPath);
    out.file = overlayPath;
    if (has(overlay, 'classes')) out.classes = overlay.classes;
    if (has(overlay, 'tiers')) {
      out.tiers = overlay.tiers;
      out.tiersSource = overlayPath;
    }
  }
  if (existsSync(legacyPath)) {
    if (out.tiersSource) {
      out.warnings.push(`${legacyPath} is ignored: ${overlayPath} sets tiers`);
    } else {
      out.tiers = loadTierOverride(legacyPath);
      out.tiersSource = legacyPath;
      out.warnings.push(`${legacyPath} is deprecated: move its content under "tiers" in ${overlayPath}`);
    }
  }
  return out;
}

/**
 * The full classes map of the plugin's dispatch-policy.json with the project overlay applied: canonical
 * keys, `use` kept, a fresh object each call. `overlay` undefined locates it (loadProjectOverlay({ cwd, env })),
 * null means no overlay, an object is that overlay document. Throws on an overlay entry mergeClassOverlay rejects.
 */
export function projectClasses({ overlay, cwd, env } = {}) {
  const doc = overlay === undefined ? loadProjectOverlay({ cwd, env }) : overlay;
  const policy = loadPolicy();
  if (!doc || !doc.classes) return JSON.parse(JSON.stringify(policy.classes));
  return mergeClassOverlay(policy, doc.classes, doc.file || 'overlay');
}

/**
 * The { model, effort } of a dispatch class with the project overlay applied (see projectClasses for
 * `overlay`). An unknown class name throws the forClass message.
 */
export function projectForClass(name, { overlay, cwd, env } = {}) {
  const merged = projectClasses({ overlay, cwd, env });
  const canon = canonicalClassName(name);
  if (!has(merged, canon)) return forClass(name);
  const { model, effort } = merged[canon];
  return { model, effort };
}
