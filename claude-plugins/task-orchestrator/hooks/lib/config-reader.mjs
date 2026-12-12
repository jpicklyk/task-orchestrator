// The one plugin reader of .taskorchestrator/config.yaml facts. Every hook and script that needs a value from the
// config text reads it here; nothing else imports yaml-lite.mjs. Pure module: no I/O, no import-time side effects,
// and no function here throws (an absent or malformed fact answers null or the documented default).
//
// Keys may be written bare or in single or double quotes; every fact below reads both, so a config reads the same
// wherever it is consumed.

import { readSection, scalar, inlineScalar, childBlock } from '../yaml-lite.mjs';

export { readSection, scalar, inlineScalar, childBlock };

/** A project root id is a plain token, so a config-supplied value can never reshape a request path. */
export function isValidRootId(value) {
  try {
    return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(value);
  } catch {
    return false;
  }
}

/** `{ rootId, name }` of the top-level `project:` block; rootId only when isValidRootId accepts it. */
export function projectFacts(text) {
  try {
    const section = readSection(typeof text === 'string' ? text.replace(/^\uFEFF/, '') : text, 'project', { blockOnly: true });
    if (!section) return { rootId: null, name: null };
    const rawRootId = scalar(section.lines, 'rootId');
    return { rootId: isValidRootId(rawRootId) ? rawRootId : null, name: scalar(section.lines, 'name') || null };
  } catch {
    return { rootId: null, name: null };
  }
}

/** project.rootId of the config text; null when absent or not a plain token. */
export function parseRootId(text) {
  return projectFacts(text).rootId;
}

// The block lines of `extensions` -> `claude-code`, or null (absent, inline form or bad input).
function claudeCodeLines(configText) {
  if (typeof configText !== 'string' || configText === '') return null;
  const ext = readSection(configText, 'extensions', { blockOnly: true });
  if (!ext) return null;
  const cc = childBlock(ext.lines, 'claude-code');
  if (!cc || cc.inline !== null) return null;
  return cc.lines;
}

/**
 * Reads `extensions:` -> `claude-code:` -> `<name>:` from config text. Returns the `{ inline, lines }` shape of
 * `readSection` (so `scalar` / `inlineScalar` apply), or null. Block form for `extensions` and `claude-code`
 * (any consistent indent width); `<name>` in block or inline `{ k: v }` form. Never throws.
 */
export function readClaudeCodeSection(configText, name) {
  try {
    if (typeof name !== 'string' || name === '') return null;
    const cc = claudeCodeLines(configText);
    if (!cc) return null;
    return childBlock(cc, name.replace(/[^A-Za-z0-9_-]/g, ''));
  } catch {
    return null;
  }
}

/** Reads `key` from a `{ inline, lines }` section, whichever form it has. */
export function sectionScalar(section, key) {
  if (!section) return null;
  return section.inline !== null ? inlineScalar(section.inline, key) : scalar(section.lines, key);
}

export const ORCHESTRATION_MODES = Object.freeze(['workflow', 'schema', 'off']);
export const DEFAULT_ORCHESTRATION_MODE = 'workflow';

export const PLAN_APPROVAL_VALUES = Object.freeze(['materialize', 'inline', 'dispatch']);
export const DEFAULT_PLAN_APPROVAL = 'dispatch';

/**
 * `{ mode, source, planApproval }` of `extensions.claude-code`: `mode` is `steering` (`source` is 'steering' or
 * 'default' for it) and `planApproval` is `plan_approval`, what plan approval sets in motion.
 */
export function parseOrchestrationConfig(configText) {
  const result = { mode: DEFAULT_ORCHESTRATION_MODE, source: 'default', planApproval: DEFAULT_PLAN_APPROVAL };
  try {
    const cc = claudeCodeLines(configText);
    if (!cc) return result;
    const raw = scalar(cc, 'steering');
    const val = raw === null || raw === undefined ? null : String(raw).trim().toLowerCase();
    if (val !== null && ORCHESTRATION_MODES.includes(val)) {
      result.mode = val;
      result.source = 'steering';
    }
    const approval = String(scalar(cc, 'plan_approval') ?? '').trim().toLowerCase();
    if (PLAN_APPROVAL_VALUES.includes(approval)) result.planApproval = approval;
  } catch {
    // fail open to the default
  }
  return result;
}

const RETRO_MODES = ['nudge', 'dispatch', 'off'];
const RETRO_BOUNDARIES = ['scope', 'run'];

/**
 * `{ mode, minItems, boundary }` of `extensions.claude-code.retrospective` (block form, or the inline
 * `{ mode: dispatch }` form at the leaf). `dispatchThreshold` is the older name of `minItems`, read when
 * `minItems` is absent. A top-level `retrospective:` block is not read. Absent or invalid values fall back to
 * the documented default for that key.
 */
export function parseRetrospectiveConfig(configContent) {
  const result = { mode: 'nudge', minItems: 3, boundary: 'scope' };
  try {
    const section = readClaudeCodeSection(configContent, 'retrospective');
    if (!section) return result;
    const read = (key) => sectionScalar(section, key);

    const rawMode = read('mode');
    if (rawMode !== null && RETRO_MODES.includes(rawMode.toLowerCase())) result.mode = rawMode.toLowerCase();

    const rawMin = read('minItems');
    const rawThreshold = rawMin !== null ? rawMin : read('dispatchThreshold');
    if (rawThreshold !== null) {
      const n = Number(rawThreshold);
      if (Number.isInteger(n) && n >= 0) result.minItems = n;
    }

    const rawBoundary = read('boundary');
    if (rawBoundary !== null && RETRO_BOUNDARIES.includes(rawBoundary.toLowerCase())) result.boundary = rawBoundary.toLowerCase();
  } catch {
    // defaults
  }
  return result;
}
