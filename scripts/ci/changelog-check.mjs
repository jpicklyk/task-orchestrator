#!/usr/bin/env node
// Changelog fragment check for pull requests (workflow changelog.yml, job `changelog`).
//
//   BASE_SHA=<sha> HEAD_SHA=<sha> HEAD_REF=<branch> PR_BODY=<text> node scripts/ci/changelog-check.mjs
//
// The format is owned by changelog.d/README.md. This check reads only the fragments the pull request
// adds or changes (an untouched fragment is never checked) and fails when
//   - a fragment has a heading outside the six it may use, no heading, or no bullet;
//   - a top-level bullet is not `- **<Area>: <headline>.** <text>` with Area Server, Plugin, Engineering or Docs;
//   - CHANGELOG.md is edited outside a release pull request (head branch release-pr/...);
//   - the change touches behaviour (server source, plugin content outside tests and evals, Dockerfile,
//     docker-compose.yml, server.json) and adds no fragment, unless the body has a `Changelog: none (<why>)` line.
// It does not count the sentences of a bullet or judge its wording; the author and the reviewer do.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const FRAGMENT_HEADINGS = ['Breaking Changes', 'Added', 'Changed', 'Fixed', 'Removed', 'Security'];
export const AREAS = ['Server', 'Plugin', 'Engineering', 'Docs'];

const FRAGMENT_RE = /^changelog\.d\/(?!README\.md$)[^/]+\.md$/;
const BULLET_RE = new RegExp(`^- \\*\\*(?:${AREAS.join('|')}): [^*]*[^*\\s]\\.\\*\\* \\S`);
const OPT_OUT_RE = /^Changelog: none \(\s*\S.*\)\s*$/m;
const RELEASE_REF_RE = /^release-pr\//;

export function isFragment(path) {
  return FRAGMENT_RE.test(path);
}

export function isBehaviourPath(path) {
  if (path.startsWith('current/src/main/')) return true;
  if (['Dockerfile', 'docker-compose.yml', 'server.json'].includes(path)) return true;
  if (/^claude-plugins\/[^/]+\//.test(path)) {
    return !/(^|\/)(tests?|evals)\//.test(path) && !/\.test\.[cm]?[jt]s$/.test(path);
  }
  return false;
}

// Problems of one fragment's text; empty means it passes.
export function checkFragment(text) {
  const problems = [];
  let headings = 0;
  let bullets = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const h = /^(#{1,6}) (.*)$/.exec(line);
    if (h) {
      const name = h[2].trim();
      if (h[1] !== '###' || !FRAGMENT_HEADINGS.includes(name)) {
        problems.push(`heading "${line.trim()}" is not one of ${FRAGMENT_HEADINGS.map((n) => `### ${n}`).join(', ')}`);
      } else headings += 1;
    } else if (/^- /.test(line)) {
      bullets += 1;
      if (!BULLET_RE.test(line)) {
        problems.push(`bullet "${line.slice(0, 60)}" is not "- **<Area>: <headline>.** <text>" with Area one of ${AREAS.join(', ')}`);
      }
    } else if (!/^\s/.test(line)) {
      problems.push(`line "${line.slice(0, 60)}" is neither a heading, a bullet nor an indented continuation`);
    }
  }
  if (headings === 0) problems.push('no heading: start with one of the six fragment headings');
  if (bullets === 0) problems.push('no bullet');
  return problems;
}

// files: [{ status, path }] from `git diff --name-status`; read(path) returns the fragment text at the head.
export function checkChangelog({ files, read, body = '', headRef = '' }) {
  const problems = [];
  const release = RELEASE_REF_RE.test(headRef);
  const changed = files.filter((f) => f.status !== 'D');
  const fragments = changed.filter((f) => isFragment(f.path));

  for (const f of fragments) {
    for (const p of checkFragment(read(f.path))) problems.push(`${f.path}: ${p}`);
  }
  if (!release && files.some((f) => f.path === 'CHANGELOG.md')) {
    problems.push('CHANGELOG.md is edited outside a release pull request: write a fragment under changelog.d/ instead');
  }
  if (!release && fragments.length === 0 && !OPT_OUT_RE.test(body)) {
    const touched = files.filter((f) => isBehaviourPath(f.path));
    if (touched.length > 0) {
      problems.push(
        `the change touches behaviour (${touched.slice(0, 3).map((f) => f.path).join(', ')}${touched.length > 3 ? ', ...' : ''}) ` +
          'but adds no changelog.d/<item-short>.md fragment; add one, or put a "Changelog: none (<why>)" line in the pull request body',
      );
    }
  }
  return problems;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function main() {
  const { BASE_SHA: base, HEAD_SHA: head, HEAD_REF: headRef = '', PR_BODY: body = '' } = process.env;
  if (!base || !head) {
    console.error('changelog-check: BASE_SHA and HEAD_SHA are required');
    return 2;
  }
  const files = git('diff', '--name-status', '--no-renames', `${base}...${head}`)
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [status, ...rest] = l.split('\t');
      return { status: status[0], path: rest.join('\t') };
    });
  const problems = checkChangelog({ files, read: (p) => git('show', `${head}:${p}`), body, headRef });
  if (problems.length) {
    for (const p of problems) console.error(`changelog-check: ${p}`);
    console.error('changelog-check: the format is in changelog.d/README.md');
    return 1;
  }
  console.log('changelog-check: ok');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
