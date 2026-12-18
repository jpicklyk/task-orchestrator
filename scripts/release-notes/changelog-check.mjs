#!/usr/bin/env node
// Changelog fragment check for one pull request. Installed by the release-notes skill; run by CI.
//
//   BASE_SHA=<sha> HEAD_SHA=<sha> HEAD_REF=<branch> PR_BODY=<text> node <dir>/changelog-check.mjs
//   node <dir>/changelog-check.mjs changelog.d/<id>.md ...     (check fragments locally, before committing)
//
// Reads changelog.d/config.json. Fails when a fragment the pull request adds or changes is malformed, when the
// changelog is edited outside a release pull request, when a release pull request's version section cannot build
// a release page, or when the change touches a behaviour path with no fragment and no
// `Changelog: none (<why>)` line in the pull request body. A pure rename of a fragment is not checked.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkChangelog, checkFragment, loadConfig } from './lib.mjs';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function checkFiles(paths) {
  const config = loadConfig();
  let bad = 0;
  for (const path of paths) {
    const problems = checkFragment(readFileSync(path, 'utf8'), config);
    bad += problems.length;
    for (const p of problems) console.error(`changelog-check: ${path}: ${p}`);
  }
  if (bad) return 1;
  console.log(`changelog-check: ${paths.length} fragment(s) ok`);
  return 0;
}

function main() {
  if (process.argv.length > 2) return checkFiles(process.argv.slice(2));
  const { BASE_SHA: base, HEAD_SHA: head, HEAD_REF: headRef = '', PR_BODY: body = '' } = process.env;
  if (!base || !head) {
    console.error('changelog-check: BASE_SHA and HEAD_SHA are required');
    return 2;
  }
  const config = loadConfig();
  const files = git('diff', '--name-status', '-M', `${base}...${head}`)
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [status, ...rest] = l.split('\t');
      if (status[0] === 'R') return { status: 'R', from: rest[0], path: rest[1], pure: status === 'R100' };
      return { status: status[0], path: rest.join('\t') };
    });
  const problems = checkChangelog({ files, read: (p) => git('show', `${head}:${p}`), body, headRef, config });
  if (problems.length) {
    for (const p of problems) console.error(`changelog-check: ${p}`);
    console.error('changelog-check: the format is in changelog.d/README.md');
    return 1;
  }
  console.log('changelog-check: ok');
  return 0;
}

process.exit(main());
