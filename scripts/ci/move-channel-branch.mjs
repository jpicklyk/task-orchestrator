#!/usr/bin/env node
// Moves a channel branch (stable, stable-<major>) to a release commit without a force push.
//
//   node scripts/ci/move-channel-branch.mjs <branch> <commit> [--remote origin]
//
// The branch is set to the commit when it is absent or an ancestor of the commit. Otherwise (a
// fix cherry-picked onto a release line, then a later release from main) the commit does not
// descend from the branch tip, so a new commit is pushed: the commit's tree, with the branch tip
// and the commit as parents. That is a fast-forward of the branch, and its tree is the release's.
// A branch already at the commit, or at a descendant with the same tree, is left alone.
//
// The merge commit is authored as github-actions[bot] only inside GitHub Actions; run by hand it
// takes the local git identity.

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BOT = {
  GIT_AUTHOR_NAME: 'github-actions[bot]',
  GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
  GIT_COMMITTER_NAME: 'github-actions[bot]',
  GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
};

// Returns what it pushed: 'created' | 'set' | 'merged' | 'current'.
export function moveChannelBranch({ cwd, remote = 'origin', branch, commit }) {
  const git = (args, opts = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', ...opts }).trim();
  const ok = (args) => {
    try {
      execFileSync('git', args, { cwd, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  const target = git(['rev-parse', `${commit}^{commit}`]);
  const ref = `refs/heads/${branch}`;
  const push = (sha) => git(['push', remote, `${sha}:${ref}`], { stdio: 'pipe' });

  const listed = git(['ls-remote', '--heads', remote, ref]);
  if (!listed) {
    push(target);
    return 'created';
  }
  git(['fetch', '--no-tags', remote, `+${ref}:refs/remotes/${remote}/${branch}`]);
  const tip = git(['rev-parse', `refs/remotes/${remote}/${branch}`]);
  const sameTree = git(['rev-parse', `${tip}^{tree}`]) === git(['rev-parse', `${target}^{tree}`]);
  if (tip === target || (sameTree && ok(['merge-base', '--is-ancestor', target, tip]))) return 'current';
  if (ok(['merge-base', '--is-ancestor', tip, target])) {
    push(target);
    return 'set';
  }
  const merged = git(
    ['commit-tree', `${target}^{tree}`, '-p', tip, '-p', target, '-m', `Move ${branch} to ${target.slice(0, 12)}`],
    { env: process.env.GITHUB_ACTIONS === 'true' ? { ...process.env, ...BOT } : process.env },
  );
  push(merged);
  return 'merged';
}

function main(argv) {
  const [branch, commit] = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--remote');
  const r = argv.indexOf('--remote');
  if (!branch || !commit) {
    console.error('usage: move-channel-branch.mjs <branch> <commit> [--remote <name>]');
    return 2;
  }
  const result = moveChannelBranch({ cwd: process.cwd(), remote: r >= 0 ? argv[r + 1] : 'origin', branch, commit });
  console.log(`move-channel-branch: ${branch} ${result}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
