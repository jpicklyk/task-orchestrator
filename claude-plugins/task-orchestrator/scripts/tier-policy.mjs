#!/usr/bin/env node
// tier-policy.mjs - prints the tier-classification table in force: the plugin defaults merged with
// `tiers` of the project dispatch overlay (.taskorchestrator/dispatch-policy.json beside the located
// PROJECT-scope config; a user-level config is ignored), the deprecated tier-policy.json in its place
// when the overlay has no `tiers`, or an explicit --override file.
//
//   node tier-policy.mjs [--override <file>]
//
// Stdout is exactly the rendered block. Warnings (deprecated or ignored legacy file) go to stderr.
// Any error: message on stderr, nothing on stdout, exit 1.
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { tierPolicy, loadTierOverride, mergeTierOverride, renderTierBlock } from './lib/dispatch-policy.mjs';
import { loadProjectOverlay } from './lib/dispatch-overlay.mjs';

export function run(argv, { warn = (m) => process.stderr.write(`${m}\n`) } = {}) {
  let explicit = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--override' && i + 1 < argv.length) explicit = argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  const base = tierPolicy();
  if (explicit) {
    const override = loadTierOverride(explicit);
    if (override === null) throw new Error(`tier policy ${explicit}: file not found`);
    return renderTierBlock(mergeTierOverride(base, override, explicit));
  }
  const overlay = loadProjectOverlay();
  for (const w of overlay.warnings) warn(w);
  if (overlay.tiers === null) return renderTierBlock(base);
  return renderTierBlock(mergeTierOverride(base, overlay.tiers, overlay.tiersSource));
}

let isMain = false;
try {
  isMain = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
} catch {
  isMain = false;
}
if (isMain) {
  try {
    process.stdout.write(run(process.argv.slice(2)));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
