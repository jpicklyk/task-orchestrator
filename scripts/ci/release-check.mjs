#!/usr/bin/env node
// Release consistency check, shared by the pull-request run and the tag-triggered release workflow.
//
//   node scripts/ci/release-check.mjs                 version files agree with each other
//   node scripts/ci/release-check.mjs --tag v5.0.0    ... and the tag matches them
//   node scripts/ci/release-check.mjs --tag v5.0.0-rc.1
//
// Claude Code caches a plugin by its version string, so a candidate must change it: a vX.Y.Z-rc.N
// tag needs the core plugin at a version ending -rc.N (and any other -rc. plugin version at the
// same N), and a stable tag needs every plugin version free of a prerelease suffix.
//
// With --tag and GITHUB_OUTPUT set it writes `prerelease=true|false` for the workflow.
// Plugin versions are independent of the server's, so the check is consistency only: each
// marketplace entry equals its plugin.json (plugin.json wins silently at install, so a drift
// is invisible), each relative source exists, and the core plugin shares the server's major.

import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/;
const CORE_PLUGIN = 'task-orchestrator';

export function parseTag(tag) {
  const m = TAG_RE.exec(tag);
  if (!m) return null;
  return { base: `${m[1]}.${m[2]}.${m[3]}`, major: m[1], rc: m[4] === undefined ? null : Number(m[4]) };
}

export function parseVersionProperties(text) {
  const get = (k) => new RegExp(`^${k}=(\\d+)\\s*$`, 'm').exec(text)?.[1];
  const [a, b, c] = ['VERSION_MAJOR', 'VERSION_MINOR', 'VERSION_PATCH'].map(get);
  if (a === undefined || b === undefined || c === undefined) return null;
  return { base: `${a}.${b}.${c}`, major: a };
}

// Returns a list of problem strings; empty means consistent.
export function checkRelease({ root, tag }) {
  const problems = [];
  const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
  const props = parseVersionProperties(readFileSync(join(root, 'version.properties'), 'utf8'));
  if (!props) return ['version.properties has no VERSION_MAJOR/MINOR/PATCH'];

  if (tag !== undefined) {
    const t = parseTag(tag);
    if (!t) problems.push(`tag ${tag} is not vX.Y.Z or vX.Y.Z-rc.N`);
    else if (t.base !== props.base) {
      problems.push(`tag ${tag} base ${t.base} does not match version.properties ${props.base}`);
    }
  }

  const rc = tag === undefined ? null : parseTag(tag)?.rc ?? null;
  const stableTag = tag !== undefined && parseTag(tag)?.rc === null;
  const marketplace = read('.claude-plugin/marketplace.json');
  for (const entry of marketplace.plugins ?? []) {
    const src = typeof entry.source === 'string' ? entry.source : null;
    if (!src || !src.startsWith('./')) {
      problems.push(`${entry.name}: source must be a ./ relative path so it follows the marketplace ref`);
      continue;
    }
    const manifest = join(root, src, '.claude-plugin/plugin.json');
    if (!existsSync(manifest)) {
      problems.push(`${entry.name}: ${src}/.claude-plugin/plugin.json does not exist`);
      continue;
    }
    const plugin = JSON.parse(readFileSync(manifest, 'utf8'));
    if (plugin.name !== entry.name) problems.push(`${entry.name}: plugin.json name is ${plugin.name}`);
    if (plugin.version !== entry.version) {
      problems.push(`${entry.name}: marketplace version ${entry.version} != plugin.json ${plugin.version}`);
    }
    const version = String(plugin.version);
    if (rc !== null) {
      if (entry.name === CORE_PLUGIN && !version.endsWith(`-rc.${rc}`)) {
        problems.push(`${CORE_PLUGIN} ${version} must end in -rc.${rc} for tag ${tag}`);
      } else if (version.includes('-rc.') && !version.endsWith(`-rc.${rc}`)) {
        problems.push(`${entry.name} ${version} must end in -rc.${rc} for tag ${tag}`);
      }
    } else if (stableTag && version.includes('-')) {
      problems.push(`${entry.name} ${version} has a prerelease suffix; tag ${tag} is a stable release`);
    }
    if (entry.name === CORE_PLUGIN) {
      const major = String(plugin.version).split('.')[0];
      if (major !== props.major) {
        problems.push(`${CORE_PLUGIN} ${plugin.version} must share the server major ${props.major}`);
      }
    }
  }
  if (!(marketplace.plugins ?? []).some((p) => p.name === CORE_PLUGIN)) {
    problems.push(`marketplace.json does not list ${CORE_PLUGIN}`);
  }
  return problems;
}

function main(argv) {
  const i = argv.indexOf('--tag');
  const tag = i >= 0 ? argv[i + 1] : undefined;
  if (i >= 0 && !tag) {
    console.error('--tag needs a value');
    return 2;
  }
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const problems = checkRelease({ root, tag });
  if (problems.length) {
    for (const p of problems) console.error(`release-check: ${p}`);
    return 1;
  }
  if (tag !== undefined && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `prerelease=${parseTag(tag).rc !== null}\n`);
  }
  console.log(`release-check: ok${tag ? ` (${tag})` : ''}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
