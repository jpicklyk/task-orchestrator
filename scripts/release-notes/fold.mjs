#!/usr/bin/env node
// Folds the changelog fragments into a version section and deletes them. Installed by the release-notes skill.
//
//   node <dir>/fold.mjs --version 1.2.0 [--date YYYY-MM-DD] [--dry-run] [--legacy]
//
// Every fragment is checked first; one bad fragment stops the fold with nothing changed. --legacy folds fragments
// written before the project adopted the format anyway and lists them, for the person folding to rewrite. The bullets land under
// their headings in the configured order. The summary and `### Highlights` (and `### Upgrading` when the reader
// must act) are written by hand afterwards: release-notes.mjs and the release pull request check fail until they are.

import { readdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { FRAGMENTS_DIR, foldFragments, isFragment, loadConfig } from './lib.mjs';

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const version = arg('--version')?.replace(/^v/, '');
  const date = arg('--date') ?? new Date().toISOString().slice(0, 10);
  const dry = argv.includes('--dry-run');
  const legacy = argv.includes('--legacy');
  if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
    console.error('usage: fold.mjs --version X.Y.Z [--date YYYY-MM-DD] [--dry-run] [--legacy]');
    return 2;
  }
  const config = loadConfig();
  const paths = readdirSync(FRAGMENTS_DIR)
    .map((n) => `${FRAGMENTS_DIR}/${n}`)
    .filter(isFragment)
    .sort();
  if (paths.length === 0) {
    console.error(`fold: no fragments in ${FRAGMENTS_DIR}/`);
    return 1;
  }
  const changelog = existsSync(config.changelog) ? readFileSync(config.changelog, 'utf8') : '# Changelog\n';
  const fragments = paths.map((path) => ({ path, text: readFileSync(path, 'utf8') }));
  const result = foldFragments(changelog, fragments, version, date, config, { legacy });
  if (result.problems) {
    for (const p of result.problems) console.error(`fold: ${p}`);
    console.error('fold: nothing was changed (fragments written before the format: --legacy)');
    return 1;
  }
  for (const w of result.warnings) console.error(`fold: legacy, rewrite by hand: ${w}`);
  if (dry) {
    process.stdout.write(result.changelog);
    return 0;
  }
  writeFileSync(config.changelog, result.changelog);
  for (const p of paths) rmSync(p);
  console.log(`fold: ${paths.length} fragments folded into ${config.changelog} ## [${version}] and deleted`);
  console.log('fold: now write the summary and ### Highlights (and ### Upgrading if the reader must act)');
  return 0;
}

process.exit(main(process.argv.slice(2)));
