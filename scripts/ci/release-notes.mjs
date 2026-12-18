#!/usr/bin/env node
// Builds the GitHub release body for a stable tag from CHANGELOG.md.
//
//   node scripts/ci/release-notes.mjs --tag v5.0.0 --out "$RUNNER_TEMP/release-notes.md"
//
// The body is the section's summary, its `### Highlights`, its `### Upgrading` when present, and a link to
// the full section at the tag. Fails when the section, its summary or its Highlights is missing, so a
// release with no notes fails before any image is pushed. The section format is owned by changelog.d/README.md.
// It always reads the CHANGELOG.md of the working tree it runs in (CI: the tag's checkout; a manual correction:
// main), while the links it writes point at the tag. A repo-relative markdown link in the copied text is
// rewritten to a GitHub URL at the tag, because a release page does not resolve repo paths.
// The header is matched as a plain string: a version holds `.` and sits inside `[`...`]`, which a regex
// built from it would misread.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parseTag } from './release-check.mjs';

export const REPO_URL = 'https://github.com/jpicklyk/task-orchestrator';

// Lines of the `## [version]` section without its header line, or null when there is none.
export function extractSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## ['));
  return end < 0 ? rest : rest.slice(0, end);
}

// Splits a section into its summary (text before the first ###) and its `###` subsections by name.
export function splitSection(lines) {
  const subs = new Map();
  const summary = [];
  let current = null;
  for (const line of lines) {
    const h = /^### (.+?)\s*$/.exec(line);
    if (h) {
      current = [];
      subs.set(h[1], current);
    } else if (current) current.push(line);
    else summary.push(line);
  }
  const text = (ls) => ls.join('\n').replace(/\n---\s*$/, '').trim();
  const sub = (name) => (subs.has(name) ? text(subs.get(name)) : '');
  return { summary: text(summary), highlights: sub('Highlights'), upgrading: sub('Upgrading') };
}

// Rewrites `](repo/relative/path)` markdown link targets to `${REPO_URL}/blob/<tag>/<path>`. Targets with a URL
// scheme (http, https, mailto, ...), a protocol-relative `//` target and `#anchor` targets are left alone.
export function absolutizeLinks(text, tag) {
  return text.replace(/\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g, (whole, target, title) => {
    if (target.startsWith('#') || target.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return whole;
    const path = target.replace(/^(?:\.\/|\/)+/, '');
    return `](${REPO_URL}/blob/${tag}/${path}${title})`;
  });
}

// Returns { body } or { problems }.
export function buildReleaseNotes(changelog, tag) {
  const t = parseTag(tag);
  if (!t || t.rc !== null) return { problems: [`${tag} is not a stable vX.Y.Z tag`] };
  const section = extractSection(changelog, t.base);
  if (section === null) return { problems: [`CHANGELOG.md has no "## [${t.base}]" section`] };
  const { summary, highlights, upgrading } = splitSection(section);
  const problems = [];
  if (!summary) problems.push(`the ${t.base} section has no summary between its header and its first ### heading`);
  if (!/^- /m.test(highlights)) problems.push(`the ${t.base} section has no "### Highlights" bullets`);
  if (problems.length) return { problems };
  const parts = [summary, `### Highlights\n\n${highlights}`];
  if (upgrading) parts.push(`### Upgrading\n\n${upgrading}`);
  const body = absolutizeLinks(parts.join('\n\n'), tag);
  return { body: `${body}\n\n[Full changelog for ${t.base}](${REPO_URL}/blob/${tag}/CHANGELOG.md)\n` };
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const tag = arg('--tag');
  const out = arg('--out');
  if (!tag || !out) {
    console.error('usage: release-notes.mjs --tag vX.Y.Z --out <file> [--changelog <file>]');
    return 2;
  }
  const changelog = arg('--changelog') ?? resolve(fileURLToPath(new URL('../..', import.meta.url)), 'CHANGELOG.md');
  const result = buildReleaseNotes(readFileSync(changelog, 'utf8'), tag);
  if (result.problems) {
    for (const p of result.problems) console.error(`release-notes: ${p}`);
    console.error('release-notes: the section format is in changelog.d/README.md');
    return 1;
  }
  writeFileSync(out, result.body);
  console.log(`release-notes: wrote ${out} (${result.body.length} characters)`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
