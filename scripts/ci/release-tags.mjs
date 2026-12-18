#!/usr/bin/env node
// Decides which moving refs a release tag owns, from the tag and the repository's v* tags.
//
//   node scripts/ci/release-tags.mjs --tag v5.0.1
//
// A moving ref follows the newest stable release of its scope, so a patch on an older release
// line moves only the scopes where it is still the newest:
//   image X.Y        the tag is the highest stable X.Y.*
//   image X, branch stable-X   the tag is the highest stable X.*
//   image latest, branch stable   the tag is the highest stable overall
// A release candidate (-rc.N) owns none. With GITHUB_OUTPUT set the CLI writes minor, major,
// latest, stable and major_branch (empty or `false` when not owned) for the workflow.

import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const STABLE_RE = /^v(\d+)\.(\d+)\.(\d+)$/;

const parseStable = (tag) => {
  const m = STABLE_RE.exec(tag);
  return m ? { tag, nums: [Number(m[1]), Number(m[2]), Number(m[3])] } : null;
};

const compare = (a, b) => a.nums[0] - b.nums[0] || a.nums[1] - b.nums[1] || a.nums[2] - b.nums[2];

// `tags` is every v* tag of the repository; the release's own tag is counted even when absent.
export function decideRelease(tag, tags) {
  const none = { minor: '', major: '', latest: false, stable: false, majorBranch: '' };
  const self = parseStable(tag);
  if (!self) return none; // a candidate, or not a release tag
  const stable = [...new Set([...tags, tag])].map(parseStable).filter(Boolean);
  const highest = (pool) => pool.reduce((a, b) => (compare(b, a) > 0 ? b : a)).tag === tag;
  const [major, minor] = self.nums;
  const inMajor = stable.filter((s) => s.nums[0] === major);
  const inMinor = inMajor.filter((s) => s.nums[1] === minor);
  const ownsMajor = highest(inMajor);
  return {
    minor: highest(inMinor) ? `${major}.${minor}` : '',
    major: ownsMajor ? `${major}` : '',
    latest: highest(stable),
    stable: highest(stable),
    majorBranch: ownsMajor ? `stable-${major}` : '',
  };
}

function main(argv) {
  const i = argv.indexOf('--tag');
  const tag = i >= 0 ? argv[i + 1] : undefined;
  if (!tag) {
    console.error('release-tags: --tag needs a value');
    return 2;
  }
  const tags = execFileSync('git', ['tag', '-l', 'v*'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const d = decideRelease(tag, tags);
  console.log(`release-tags: ${tag} -> ${JSON.stringify(d)}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `minor=${d.minor}\nmajor=${d.major}\nlatest=${d.latest}\nstable=${d.stable}\nmajor_branch=${d.majorBranch}\n`,
    );
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
