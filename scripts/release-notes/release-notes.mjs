#!/usr/bin/env node
// Builds the release page body for a stable tag from the changelog. Installed by the release-notes skill.
//
//   node <dir>/release-notes.mjs --tag v1.2.0 --out release-notes.md
//
// The body is the version section's summary, its Highlights, its Upgrading when present, and a link to the full
// section at the tag. Fails when the section, its summary or its Highlights is missing, so a release workflow that
// runs this before publishing stops before anything ships. Reads changelog.d/config.json and the changelog from
// the current directory; repo-relative links are rewritten to point at the files at the tag.

import { readFileSync, writeFileSync } from 'node:fs';
import { buildReleaseNotes, loadConfig } from './lib.mjs';

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const tag = arg('--tag');
  const out = arg('--out');
  if (!tag || !out) {
    console.error('usage: release-notes.mjs --tag <tag> --out <file>');
    return 2;
  }
  const config = loadConfig();
  const result = buildReleaseNotes(readFileSync(config.changelog, 'utf8'), tag, config);
  if (result.problems) {
    for (const p of result.problems) console.error(`release-notes: ${p}`);
    console.error('release-notes: the section format is in changelog.d/README.md');
    return 1;
  }
  writeFileSync(out, result.body);
  console.log(`release-notes: wrote ${out} (${result.body.length} characters)`);
  return 0;
}

process.exit(main(process.argv.slice(2)));
